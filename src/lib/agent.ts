// The assistant's tool loop for one user turn, on a self-hosted open-source model (Ollama).
//
// The model can call four tools, all run here: web_search (SearXNG), fetch_page (read a page),
// load_skill and read_skill_file (the skills/ folder). Each web page it sees gets a number,
// and it cites facts with that number, e.g. [2].

import crypto from "node:crypto";
import { z } from "zod";
import { config } from "./config";
import { chat, parseArguments, type OllamaMessage, type ToolCall, type ToolDefinition } from "./ollama";
import { readSkillFile, renderSkill, type Skill } from "./skills";
import type { Activity, ChatMessage, Source, StreamEvent, TurnView } from "./transcript";
import { readPage, SearchUnavailableError, webSearch, type Recency } from "./web";

/** Rough size of a token, used to keep requests inside the context window. */
const CHARS_PER_TOKEN = 3.5;

const TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the web. Returns numbered results with a title, URL and short snippet. Use it for anything " +
        "recent, changeable or that you are not sure of. Cite results by their number, like [1]. If the " +
        "snippets answer the question, answer straight away.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keywords, as you would type them into a search engine" },
          recency: {
            type: "string",
            enum: ["day", "week", "month", "year"],
            description: "Optional: only results from the past day, week, month or year",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_page",
      description:
        "Read the text of a web page. Use it only when the search snippets don't answer the question, or to check " +
        "an important fact on the most authoritative page. Pass a full URL, usually one from web_search results.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "Full http(s) URL of the page" } },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "load_skill",
      description:
        "Load the full playbook for one of the team's skills. Call this before starting any task that matches a " +
        "skill in the skills list, then follow the playbook. Pass the skill's exact name.",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "Skill name from the skills list" } },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_skill_file",
      description:
        "Read a reference file (template, example, checklist) that belongs to a skill. Call this when a skill you " +
        "loaded tells you to use one of its files.",
      parameters: {
        type: "object",
        properties: {
          skill: { type: "string", description: "Skill name" },
          path: { type: "string", description: "File path as listed by load_skill" },
        },
        required: ["skill", "path"],
      },
    },
  },
];

const RECENCY = ["day", "week", "month", "year"] as const;
const WebSearchInput = z.object({
  query: z.string().trim().min(1).max(400),
  recency: z.unknown().optional(),
});
const FetchPageInput = z.object({ url: z.string().trim().min(1).max(2048) });
const LoadSkillInput = z.object({ name: z.string().trim().min(1).max(64) });
const ReadSkillFileInput = z.object({ skill: z.string().trim().min(1).max(64), path: z.string().trim().min(1).max(256) });

/** Opaque per-user id for logs. */
export function hashUser(login: string): string {
  return crypto.createHash("sha256").update(`github:${login}`).digest("hex").slice(0, 32);
}

/** Numbers each page the model sees, so the same URL keeps the same citation number. */
class Sources {
  readonly list: Source[] = [];
  private byUrl = new Map<string, Source>();

  add(url: string, title: string): Source {
    const key = normalise(url);
    let source = this.byUrl.get(key);
    if (!source) {
      source = { n: this.list.length + 1, url, title: title || url };
      this.list.push(source);
      this.byUrl.set(key, source);
    } else if (source.title === source.url && title) {
      source.title = title;
    }
    return source;
  }

  alias(url: string, source: Source) {
    this.byUrl.set(normalise(url), source);
  }

  find(url: string): Source | undefined {
    return this.byUrl.get(normalise(url));
  }
}

function normalise(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.href.replace(/\/$/, "");
  } catch {
    return url;
  }
}

type TurnState = {
  skills: Skill[];
  sources: Sources;
  searches: number;
  reads: number;
  searchDown: boolean;
  signal: AbortSignal;
};

async function runTool(call: ToolCall, state: TurnState): Promise<{ content: string; activity?: Activity }> {
  const name = call.function.name;
  const args = parseArguments(call.function.arguments);
  const invalid = (shape: string) => ({ content: `Error: invalid arguments for ${name}. Expected ${shape}.` });

  switch (name) {
    case "web_search": {
      const input = WebSearchInput.safeParse(args);
      if (!input.success) return invalid('{"query": "search keywords"}');
      const { query } = input.data;
      const recency = RECENCY.includes(input.data.recency as Recency) ? (input.data.recency as Recency) : undefined;
      const activity: Activity = { kind: "search", label: query };
      if (state.searches >= config.maxSearches) {
        return { activity, content: `Search limit reached (${config.maxSearches} per answer). Answer with what you have.` };
      }
      state.searches++;
      try {
        const results = await webSearch(query, recency, state.signal);
        if (!results.length) return { activity, content: `No results for "${query}". Try different keywords.` };
        const lines = results.map((r) => {
          const source = state.sources.add(r.url, r.title);
          return [`[${source.n}] ${r.title}`, r.url, r.published && `Published: ${r.published}`, r.snippet]
            .filter(Boolean)
            .join("\n");
        });
        return { activity, content: `Results for "${query}" (cite by number):\n\n${lines.join("\n\n")}` };
      } catch (err) {
        if (state.signal.aborted) throw err;
        if (err instanceof SearchUnavailableError) state.searchDown = true;
        return { activity, content: `Error: web search failed: ${(err as Error).message}` };
      }
    }

    case "fetch_page": {
      const input = FetchPageInput.safeParse(args);
      if (!input.success) return invalid('{"url": "https://..."}');
      const { url } = input.data;
      const activity: Activity = { kind: "fetch", label: url };
      if (state.reads >= config.maxPageReads) {
        return { activity, content: `Page limit reached (${config.maxPageReads} per answer). Answer with what you have.` };
      }
      state.reads++;
      try {
        const page = await readPage(url, state.signal);
        const source = state.sources.find(url) ?? state.sources.add(page.url, page.title);
        state.sources.alias(page.url, source);
        if (source.title === source.url) source.title = page.title;
        const note = page.truncated ? `\n\n(Only the first ${config.pageMaxChars.toLocaleString()} characters are shown.)` : "";
        return { activity, content: `[${source.n}] ${page.title}\n${page.url}\n\n${page.text}${note}` };
      } catch (err) {
        if (state.signal.aborted) throw err;
        return { activity, content: `Error: couldn't read ${url}: ${(err as Error).message}` };
      }
    }

    case "load_skill": {
      const input = LoadSkillInput.safeParse(args);
      if (!input.success) return invalid('{"name": "skill-name"}');
      const activity: Activity = { kind: "skill", label: input.data.name };
      const skill = state.skills.find((s) => s.name === input.data.name);
      return { activity, content: skill ? renderSkill(skill) : unknownSkill(input.data.name, state.skills) };
    }

    case "read_skill_file": {
      const input = ReadSkillFileInput.safeParse(args);
      if (!input.success) return invalid('{"skill": "skill-name", "path": "references/file.md"}');
      const activity: Activity = { kind: "skill", label: `${input.data.skill}/${input.data.path}` };
      const skill = state.skills.find((s) => s.name === input.data.skill);
      if (!skill) return { activity, content: unknownSkill(input.data.skill, state.skills) };
      try {
        return { activity, content: readSkillFile(skill, input.data.path) };
      } catch (err) {
        return { activity, content: `Error: couldn't read ${input.data.path}: ${(err as Error).message}` };
      }
    }

    default:
      return { content: `Error: there is no tool named "${name}". Use web_search, fetch_page, load_skill or read_skill_file.` };
  }
}

function unknownSkill(name: string, skills: Skill[]): string {
  return `Error: there is no skill named "${name}". Available skills: ${skills.map((s) => s.name).join(", ") || "none"}.`;
}

// ---------- keeping requests inside the context window ----------

const sizeOf = (m: OllamaMessage) =>
  m.content.length + ("thinking" in m && m.thinking ? m.thinking.length : 0) +
  ("tool_calls" in m && m.tool_calls ? JSON.stringify(m.tool_calls).length : 0) + 20;

/** Tokens kept free for the model's reply. */
const outputReserve = () => Math.min(config.maxOutputTokens, Math.floor(config.contextLength / 2));
const budgetChars = () => (config.contextLength - outputReserve()) * CHARS_PER_TOKEN - JSON.stringify(TOOLS).length;

/** The most recent part of the earlier conversation that fits in a share of the context window. */
export function fitHistory(history: ChatMessage[], maxChars: number): ChatMessage[] {
  const kept: ChatMessage[] = [history.at(-1)!];
  let used = history.at(-1)!.content.length;
  for (let i = history.length - 2; i >= 0; i--) {
    used += history[i].content.length + 20;
    if (used > maxChars) break;
    kept.unshift(history[i]);
  }
  while (kept.length > 1 && kept[0].role !== "user") kept.shift();
  return kept;
}

/**
 * Shrink this turn's oldest material until the request fits: first earlier reasoning, then the
 * text of older tool results (newest are kept whole), then earlier conversation.
 */
function fitTurn(messages: OllamaMessage[], turnStart: number): number {
  const total = () => messages.reduce((n, m) => n + sizeOf(m), 0);
  const budget = budgetChars();
  if (total() <= budget) return turnStart;

  for (let i = turnStart; i < messages.length && total() > budget; i++) {
    const m = messages[i];
    if (m.role === "assistant" && m.thinking) messages[i] = { ...m, thinking: undefined };
  }
  const lastTool = messages.findLastIndex((m) => m.role === "tool");
  for (let i = turnStart; i < lastTool && total() > budget; i++) {
    const m = messages[i];
    if (m.role === "tool" && m.content.length > 600) {
      messages[i] = { ...m, content: `${m.content.slice(0, 500)}\n\n(Rest removed to make room. Use what you noted above.)` };
    }
  }
  // Earlier conversation sits between the system prompt and the turn's user message. Drop it a
  // question-and-answer pair at a time so it still starts with a question.
  while (total() > budget && turnStart >= 3) {
    messages.splice(1, 2);
    turnStart -= 2;
  }
  return turnStart;
}

// ---------- the loop ----------

export type TurnOptions = {
  /** The conversation so far, ending with the new user message. */
  history: ChatMessage[];
  systemPrompt: string;
  skills: Skill[];
  userId: string;
  signal: AbortSignal;
  emit: (event: StreamEvent) => void;
};

/** Run one user turn to completion, streaming progress through `emit`. */
export async function runTurn(opts: TurnOptions): Promise<void> {
  const { systemPrompt, skills, userId, signal, emit } = opts;
  const history = fitHistory(opts.history, budgetChars() * 0.4 - systemPrompt.length);
  const messages: OllamaMessage[] = [{ role: "system", content: systemPrompt }, ...history];
  let turnStart = messages.length - 1; // the new user message

  const state: TurnState = { skills, sources: new Sources(), searches: 0, reads: 0, searchDown: false, signal };
  const view: TurnView = { text: "", thinking: "", activities: [], sources: [] };
  const started = Date.now();
  const usage = { promptTokens: 0, outputTokens: 0 };
  let doneReason = "";

  const log = (outcome: string, steps: number) =>
    console.log(
      JSON.stringify({
        event: "chat_turn",
        user: userId,
        model: config.model,
        outcome,
        steps,
        searches: state.searches,
        page_reads: state.reads,
        ms: Date.now() - started,
        ...usage,
      }),
    );

  const maxSteps = config.maxSteps;
  for (let step = 0; step < maxSteps; step++) {
    emit({ type: "step" });
    turnStart = fitTurn(messages, turnStart);
    const lastStep = step === maxSteps - 1;

    let content = "";
    let thinking = "";
    const toolCalls: ToolCall[] = [];
    for await (const chunk of chat({ messages, tools: lastStep ? undefined : TOOLS, signal })) {
      const m = chunk.message;
      if (m?.thinking) {
        thinking += m.thinking;
        emit({ type: "thinking", text: m.thinking });
      }
      if (m?.content) {
        content += m.content;
        emit({ type: "text", text: m.content });
      }
      if (m?.tool_calls?.length) toolCalls.push(...m.tool_calls);
      if (chunk.done) {
        usage.promptTokens += chunk.prompt_eval_count ?? 0;
        usage.outputTokens += chunk.eval_count ?? 0;
        doneReason = chunk.done_reason ?? "";
      }
    }

    if (thinking) view.thinking += (view.thinking ? "\n\n" : "") + thinking.trim();
    if (content.trim()) view.text += (view.text && !view.text.endsWith("\n") ? "\n\n" : "") + content;
    messages.push({
      role: "assistant",
      content,
      ...(thinking && { thinking }),
      ...(toolCalls.length && { tool_calls: toolCalls }),
    });

    if (!toolCalls.length) {
      view.sources = state.sources.list;
      const notices = [
        doneReason === "length" && "This answer reached the length limit and may be cut off. Ask it to continue.",
        state.searchDown && "Web search was unavailable, so parts of this answer may rely on the model's own knowledge. Check them.",
        !view.text.trim() && "The model returned an empty answer. Try rephrasing the question.",
      ].filter(Boolean);
      log("done", step + 1);
      emit({ type: "done", view, ...(notices.length && { notice: notices.join(" ") }) });
      return;
    }

    const before = state.sources.list.length;
    for (const call of toolCalls) {
      const { content: result, activity } = await runTool(call, state);
      if (activity) {
        view.activities.push(activity);
        emit({ type: "activity", activity });
      }
      messages.push({ role: "tool", tool_name: call.function.name, content: result });
    }
    if (state.sources.list.length !== before) emit({ type: "sources", sources: [...state.sources.list] });
  }

  // Unreachable in practice: the last step offers no tools, so it ends with an answer.
  view.sources = state.sources.list;
  log("max_steps", maxSteps);
  emit({ type: "done", view, notice: "The assistant stopped after many steps. Ask a follow-up to continue." });
}
