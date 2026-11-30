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

/** ASSISTANT_THINK: unset = the model's default; true/false; or low | medium | high. */
function think(value: string | undefined): Think | undefined {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "true" || v === "on") return true;
  if (v === "false" || v === "off") return false;
  if (v === "low" || v === "medium" || v === "high") return v;
  return undefined;
}

const url = (value: string | undefined, fallback: string) => (value || fallback).replace(/\/+$/, "");

/** Server-side settings, read from environment variables. See .env.example. */
export const config = {
  orgName: process.env.ORG_DISPLAY_NAME || "Aada",
  timeZone: process.env.ORG_TIMEZONE || "UTC",
  // Who may sign in: GitHub usernames on the allowlist, plus (optionally) active members of an org.
  allowedGithubUsers: list(process.env.ALLOWED_GITHUB_USERS).map((u) => u.toLowerCase()),
  allowedGithubOrg: (process.env.ALLOWED_GITHUB_ORG ?? "").trim(),

  // The model: any Ollama model with tool calling (https://ollama.com/search?c=tools).
  ollamaUrl: url(process.env.OLLAMA_URL, "http://localhost:11434"),
  model: process.env.ASSISTANT_MODEL || "qwen3.5:9b",
  think: think(process.env.ASSISTANT_THINK),
  /** Tokens the model can hold at once: the conversation, search results and pages read. */
  contextLength: int(process.env.ASSISTANT_CONTEXT_LENGTH, 32768),

  // Web search through SearXNG, and reading pages.
  searxngUrl: url(process.env.SEARXNG_URL, "http://localhost:8080"),
  searchResults: int(process.env.SEARCH_RESULTS, 6),
  searchLanguage: (process.env.SEARCH_LANGUAGE ?? "").trim(),
  maxSearches: int(process.env.MAX_SEARCHES_PER_ANSWER, 6),
  maxPageReads: int(process.env.MAX_PAGE_READS_PER_ANSWER, 6),
  pageMaxChars: int(process.env.PAGE_MAX_CHARS, 12000),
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
