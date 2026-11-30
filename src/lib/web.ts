// The assistant's two web tools: search (through a self-hosted SearXNG instance) and reading
// a page (fetched here, with the article text pulled out by Mozilla Readability).

import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { config, isBlockedDomain } from "./config";
import { BlockedUrlError, readLimited, safeGet } from "./safe-fetch";

export type SearchResult = { title: string; url: string; snippet: string; published?: string };
export type Recency = "day" | "week" | "month" | "year";

export class SearchUnavailableError extends Error {}

/** Query SearXNG's JSON API. See https://docs.searxng.org/dev/search_api.html */
export async function webSearch(query: string, recency: Recency | undefined, signal: AbortSignal): Promise<SearchResult[]> {
  const url = new URL(`${config.searxngUrl}/search`);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("safesearch", "1");
  if (recency) url.searchParams.set("time_range", recency);
  if (config.searchLanguage) url.searchParams.set("language", config.searchLanguage);

  let res: globalThis.Response;
  try {
    // The SearXNG URL is set by the operator, so it is fetched directly (it is usually on the private network).
    res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new SearchUnavailableError(`Couldn't reach the search engine at ${config.searxngUrl}.`);
  }
  if (res.status === 403) {
    throw new SearchUnavailableError("The search engine refused the request. Enable the json format in searxng/settings.yml.");
  }
  if (!res.ok) throw new SearchUnavailableError(`The search engine returned HTTP ${res.status}.`);

  const data = (await res.json()) as {
    results?: { title?: string; url?: string; content?: string; publishedDate?: string | null }[];
    answers?: (string | { answer?: string })[];
  };

  const seen = new Set<string>();
  const results: SearchResult[] = [];
  for (const r of data.results ?? []) {
    if (!r.url || !/^https?:\/\//.test(r.url) || seen.has(r.url)) continue;
    try {
      if (isBlockedDomain(new URL(r.url).hostname)) continue;
    } catch {
      continue;
    }
    seen.add(r.url);
    results.push({
      title: (r.title ?? "").trim() || r.url,
      url: r.url,
      snippet: (r.content ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
      ...(r.publishedDate && { published: r.publishedDate.slice(0, 10) }),
    });
    if (results.length >= config.searchResults) break;
  }
  return results;
}

export type Page = { url: string; title: string; text: string; truncated: boolean };

const MAX_DOWNLOAD = 3 * 1024 * 1024;
const TEXT_TYPES = /^(text\/(plain|markdown|csv|x-markdown)|application\/(json|xml|rss\+xml|atom\+xml)|text\/xml)/;

/** Fetch a page and return its readable text. Throws with a message meant for the model. */
export async function readPage(raw: string, signal: AbortSignal): Promise<Page> {
  let hostname = "";
  try {
    hostname = new URL(raw).hostname;
  } catch {
    // checkUrl below reports it
  }
  if (hostname && isBlockedDomain(hostname)) throw new BlockedUrlError("That site is on the blocked list.");

  const { response, url } = await safeGet(raw, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
    headers: {
      "User-Agent": config.userAgent,
      Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
      "Accept-Language": "en;q=0.9,*;q=0.5",
    },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`The page returned HTTP ${response.status}.`);
  }

  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  const isHtml = type === "" || type.includes("html");
  if (!isHtml && !TEXT_TYPES.test(type)) {
    await response.body?.cancel();
    const what = type.includes("pdf") ? "PDF files" : `Files of type ${type.split(";")[0]}`;
    throw new Error(`${what} can't be read with this tool. Try another source.`);
  }

  const { bytes, truncated: cutDownload } = await readLimited(response, MAX_DOWNLOAD);
  const charset = /charset=([\w-]+)/.exec(type)?.[1] ?? "utf-8";
  let body: string;
  try {
    body = new TextDecoder(charset).decode(bytes);
  } catch {
    body = new TextDecoder("utf-8").decode(bytes);
  }

  let title = url.hostname;
  let text: string;
  if (isHtml) {
    ({ title, text } = extractArticle(body, url));
  } else {
    text = body;
  }
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new Error("The page had no readable text (it may need JavaScript). Try another source.");

  const truncated = cutDownload || text.length > config.pageMaxChars;
  return { url: url.href, title, text: text.slice(0, config.pageMaxChars), truncated };
}

/** Main content of an HTML page as plain text with light markdown (headings, lists). */
export function extractArticle(html: string, url: URL): { title: string; text: string } {
  const { document } = parseHTML(html);
  const pageTitle = document.querySelector("title")?.textContent?.trim() ?? "";

  let article: ReturnType<Readability["parse"]> = null;
  try {
    // Readability modifies the document it is given, so give it its own copy.
    article = new Readability(parseHTML(html).document as unknown as Document, { charThreshold: 300 }).parse();
  } catch {
    // fall back to the whole page below
  }

  if (article?.content) {
    const { document: content } = parseHTML(`<!doctype html><html><body>${article.content}</body></html>`);
    const text = toText(content.body as unknown as Node);
    if (text.trim().length > 200) {
      return { title: article.title?.trim() || pageTitle || url.hostname, text: withByline(text, article) };
    }
  }

  for (const el of document.querySelectorAll("script, style, noscript, svg, nav, header, footer, aside, form, iframe")) {
    el.remove();
  }
  return { title: pageTitle || url.hostname, text: toText(document.body as unknown as Node) };
}

function withByline(text: string, article: { byline?: string | null; publishedTime?: string | null; siteName?: string | null }) {
  const meta = [article.siteName, article.byline, article.publishedTime?.slice(0, 10)].filter(Boolean).join(" · ");
  return meta ? `${meta}\n\n${text}` : text;
}

const BLOCK = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIGCAPTION", "FIGURE", "FOOTER",
  "FORM", "HEADER", "HR", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TBODY", "THEAD", "TFOOT", "UL",
]);

/** Walk a DOM subtree and produce readable text: block elements on their own lines, headings and list items marked. */
function toText(root: Node): string {
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      out += (node.textContent ?? "").replace(/\s+/g, " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "SVG") return;
    if (tag === "BR") {
      out += "\n";
      return;
    }
    const heading = /^H([1-6])$/.exec(tag);
    if (heading) {
      out += `\n\n${"#".repeat(Number(heading[1]))} ${(el.textContent ?? "").replace(/\s+/g, " ").trim()}\n\n`;
      return;
    }
    if (tag === "LI") out += "\n- ";
    else if (tag === "TR") out += "\n";
    else if (tag === "TD" || tag === "TH") out += " | ";
    else if (BLOCK.has(tag)) out += "\n\n";
    for (const child of Array.from(el.childNodes)) walk(child);
    if (BLOCK.has(tag)) out += "\n\n";
  };
  walk(root);
  return out
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
