import path from "node:path";

export type Think = boolean | "low" | "medium" | "high";

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * ASSISTANT_THINK: off unless set. Step-by-step reasoning makes the model write hundreds of extra
 * words before it answers, which takes minutes on a CPU. "default" leaves it to the model.
 */
function think(value: string | undefined): Think | undefined {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "true" || v === "on" || v === "yes" || v === "1") return true;
  if (v === "low" || v === "medium" || v === "high") return v;
  if (v === "default") return undefined;
  return false;
}

const thinkSetting = think(process.env.ASSISTANT_THINK);

const url = (value: string | undefined, fallback: string) => (value || fallback).replace(/\/+$/, "");

/** Server-side settings, read from environment variables. See .env.example. */
export const config = {
  orgName: process.env.ORG_DISPLAY_NAME || "Aada",
  timeZone: process.env.ORG_TIMEZONE || "UTC",
  // Who may sign in: GitHub usernames on the allowlist, plus (optionally) active members of an org.
  allowedGithubUsers: list(process.env.ALLOWED_GITHUB_USERS).map((u) => u.toLowerCase()),
  allowedGithubOrg: (process.env.ALLOWED_GITHUB_ORG ?? "").trim(),

  // The model: any Ollama model with tool calling (https://ollama.com/search?c=tools).
  // The defaults are sized for an ordinary server with no GPU (4 CPU cores, 8 GB RAM).
  ollamaUrl: url(process.env.OLLAMA_URL, "http://localhost:11434"),
  model: process.env.ASSISTANT_MODEL || "qwen3.5:4b",
  think: thinkSetting,
  /** Tokens the model can hold at once: the conversation, search results and pages read. */
  contextLength: int(process.env.ASSISTANT_CONTEXT_LENGTH, 16384),
  /**
   * Longest reply the model may write in one go, in tokens (reasoning counts too, so allow more
   * when it's on). Stops a runaway reply from tying up a slow CPU.
   */
  maxOutputTokens: int(process.env.ASSISTANT_MAX_OUTPUT_TOKENS, thinkSetting === false ? 2048 : 6144),
  /** Model requests per answer (each search or page read is usually one). */
  maxSteps: int(process.env.ASSISTANT_MAX_STEPS, 6),

  // Web search through SearXNG, and reading pages. On a CPU every word the model reads takes time,
  // so it answers from search snippets and reads at most a couple of short pages.
  searxngUrl: url(process.env.SEARXNG_URL, "http://localhost:8080"),
  searchResults: int(process.env.SEARCH_RESULTS, 5),
  searchLanguage: (process.env.SEARCH_LANGUAGE ?? "").trim(),
  maxSearches: int(process.env.MAX_SEARCHES_PER_ANSWER, 3),
  maxPageReads: int(process.env.MAX_PAGE_READS_PER_ANSWER, 2),
  pageMaxChars: int(process.env.PAGE_MAX_CHARS, 6000),
  blockedDomains: list(process.env.WEB_BLOCKED_DOMAINS).map((d) => d.toLowerCase().replace(/^\*?\./, "")),
  userAgent: process.env.FETCH_USER_AGENT || "Mozilla/5.0 (compatible; TeamResearchAssistant/1.0)",

  skillsDir: process.env.SKILLS_DIR || path.join(process.cwd(), "skills"),
  systemPromptFile:
    process.env.SYSTEM_PROMPT_FILE || path.join(process.cwd(), "prompts", "system.md"),
};

/** True if `hostname` is a blocked domain or a subdomain of one. */
export function isBlockedDomain(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  return config.blockedDomains.some((d) => host === d || host.endsWith(`.${d}`));
}
