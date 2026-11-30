"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { signOutAction } from "@/app/actions";
import {
  citedSources,
  linkCitations,
  stripCitations,
  type Activity,
  type ChatMessage,
  type Source,
  type StreamEvent,
  type TurnView,
} from "@/lib/transcript";
import { Markdown } from "./Markdown";

type User = { name: string; login: string };
type SkillInfo = { name: string; description: string };

type TurnStatus = "done" | "error" | "stopped";
type Turn = {
  id: string;
  prompt: string;
  status: TurnStatus;
  /** The finished answer. Only "done" turns are sent back as conversation history. */
  view?: TurnView;
  /** Text streamed before a turn failed or was stopped. */
  partial?: string;
  error?: string;
  notice?: string;
};
type Chat = { id: string; title: string; updatedAt: number; turns: Turn[] };

type Live = {
  chatId: string;
  prompt: string;
  text: string;
  thinking: string;
  activities: Activity[];
  sources: Source[];
};

const SUGGESTIONS = [
  "What are the latest data protection rules for companies that handle client data? Cite sources.",
  "Draft a polite follow-up email to a client who hasn't replied to our proposal in two weeks.",
  "Summarise these meeting notes into decisions, action items and open questions: …",
  "Compare the pricing of the top three project-management tools for a 20-person team.",
];

// ---------- persistence (per user, in this browser) ----------

const storageKey = (login: string) => `tech-assistant:chats:v2:${login}`;

function loadChats(login: string): Chat[] {
  try {
    const raw = localStorage.getItem(storageKey(login));
    return raw ? (JSON.parse(raw) as Chat[]) : [];
  } catch {
    return [];
  }
}

function saveChats(login: string, chats: Chat[]) {
  // Newest first; if storage is full, drop the oldest chats until it fits.
  let list = [...chats].sort((a, b) => b.updatedAt - a.updatedAt);
  for (;;) {
    try {
      localStorage.setItem(storageKey(login), JSON.stringify(list));
      return;
    } catch {
      if (list.length <= 1) return;
      list = list.slice(0, -1);
    }
  }
}

/** The conversation sent with each question: every successful turn's prompt and answer. */
function historyFor(chat: Chat | undefined): ChatMessage[] {
  return (chat?.turns ?? [])
    .filter((t) => t.status === "done" && t.view)
    .flatMap((t): ChatMessage[] => [
      { role: "user", content: t.prompt },
      { role: "assistant", content: t.view!.text },
    ]);
}

async function readEvents(res: Response, onEvent: (event: StreamEvent) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) onEvent(JSON.parse(line) as StreamEvent);
    }
  }
}

// crypto.randomUUID only exists on HTTPS or localhost; fall back for plain-HTTP intranet hosts.
const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const newChat = (prompt: string): Chat => ({
  id: newId(),
  title: prompt.slice(0, 60),
  updatedAt: Date.now(),
  turns: [],
});

// ---------- app ----------

export default function ChatApp({ user, orgName }: { user: User; orgName: string }) {
  const [chats, setChats] = useState<Chat[]>(() => loadChats(user.login));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [input, setInput] = useState("");
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const router = useRouter();

  const liveRef = useRef<Live | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const activeChat = chats.find((c) => c.id === activeId);
  const streaming = live !== null;

  useEffect(() => saveChats(user.login, chats), [user.login, chats]);

  useEffect(() => {
    fetch("/api/skills")
      .then((r) => (r.ok ? r.json() : { skills: [] }))
      .then((d: { skills: SkillInfo[] }) => setSkills(d.skills))
      .catch(() => {});
  }, []);

  // Follow the answer as it streams, unless the user has scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [live, activeChat?.turns.length]);

  const updateLive = (fn: (l: Live) => void) => {
    if (!liveRef.current) return;
    const next = { ...liveRef.current, activities: [...liveRef.current.activities] };
    fn(next);
    liveRef.current = next;
    setLive(next);
  };

  async function send(prompt: string, replaceTurnId?: string) {
    prompt = prompt.trim();
    if (!prompt || liveRef.current) return;

    let chat = activeChat;
    if (!chat) {
      const created = newChat(prompt);
      chat = created;
      setChats((prev) => [created, ...prev]);
      setActiveId(created.id);
    }
    if (replaceTurnId) {
      const kept = chat.turns.filter((t) => t.id !== replaceTurnId);
      chat = { ...chat, turns: kept };
      const id = chat.id;
      setChats((prev) => prev.map((c) => (c.id === id ? { ...c, turns: kept } : c)));
    }
    const chatId = chat.id;
    const baseTurns = chat.turns;

    const start: Live = { chatId, prompt, text: "", thinking: "", activities: [], sources: [] };
    liveRef.current = start;
    setLive(start);
    setInput("");
    if (inputRef.current) inputRef.current.style.height = "auto";
    stickRef.current = true;

    let finished = false;
    const finish = (turn: Omit<Turn, "id" | "prompt">) => {
      if (finished) return;
      finished = true;
      const done: Turn = { id: newId(), prompt, ...turn };
      setChats((prev) =>
        prev.map((c) => (c.id === chatId ? { ...c, turns: [...baseTurns, done], updatedAt: Date.now() } : c)),
      );
      liveRef.current = null;
      setLive(null);
      abortRef.current = null;
    };
    const partial = () => liveRef.current?.text.trim() || undefined;

    const abort = new AbortController();
    abortRef.current = abort;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [...historyFor(chat), { role: "user", content: prompt }] }),
        signal: abort.signal,
      });
      if (res.status === 401) {
        finish({ status: "error", error: "Your session expired. Sign in again." });
        router.replace("/signin");
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        finish({ status: "error", error: data.error || `Request failed (${res.status}).` });
        return;
      }

      await readEvents(res, (event) => {
        switch (event.type) {
          case "step":
            updateLive((l) => {
              if (l.text.trim() && !l.text.endsWith("\n")) l.text += "\n\n";
              if (l.thinking.trim() && !l.thinking.endsWith("\n")) l.thinking += "\n\n";
            });
            break;
          case "text":
            updateLive((l) => void (l.text += event.text));
            break;
          case "thinking":
            updateLive((l) => void (l.thinking += event.text));
            break;
          case "activity":
            updateLive((l) => void l.activities.push(event.activity));
            break;
          case "sources":
            updateLive((l) => void (l.sources = event.sources));
            break;
          case "done":
            finish({ status: "done", view: event.view, notice: event.notice });
            break;
          case "error":
            finish({ status: "error", error: event.message, partial: partial() });
            break;
        }
      });
      finish({ status: "error", error: "The connection closed before the answer finished.", partial: partial() });
    } catch (err) {
      if (abort.signal.aborted) finish({ status: "stopped", partial: partial() });
      else finish({ status: "error", error: (err as Error).message, partial: partial() });
    }
  }

  function startNewChat() {
    if (streaming) return;
    setActiveId(null);
    setSidebarOpen(false);
    inputRef.current?.focus();
  }

  function deleteChat(id: string) {
    if (!confirm("Delete this chat? This can't be undone.")) return;
    setChats((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) setActiveId(null);
  }

  const sortedChats = [...chats].sort((a, b) => b.updatedAt - a.updatedAt);
  const turns = activeChat?.turns ?? [];
  const showLive = live && live.chatId === (activeChat?.id ?? live.chatId);
  const empty = turns.length === 0 && !showLive;

  return (
    <div className="flex h-full">
      {/* Sidebar */}
      <aside
        className={`${sidebarOpen ? "flex" : "hidden"} fixed inset-y-0 left-0 z-20 w-72 flex-col border-r border-border bg-panel md:static md:flex`}
      >
        <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
          <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-sm font-semibold text-accent-fg">
            {orgName.charAt(0)}
          </div>
          <span className="font-semibold">{orgName} Assistant</span>
          <button className="ml-auto text-muted md:hidden" onClick={() => setSidebarOpen(false)} aria-label="Close menu">
            ✕
          </button>
        </div>
        <div className="px-3">
          <button
            onClick={startNewChat}
            disabled={streaming}
            className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm font-medium hover:bg-subtle disabled:opacity-50"
          >
            + New chat
          </button>
        </div>

        <nav className="mt-3 flex-1 overflow-y-auto px-3" aria-label="Chats">
          {sortedChats.length > 0 && <p className="px-2 pb-1 text-xs font-medium text-muted">Recent</p>}
          {sortedChats.map((c) => (
            <div
              key={c.id}
              className={`group flex items-center rounded-lg ${c.id === activeId ? "bg-subtle" : "hover:bg-subtle"}`}
            >
              <button
                className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-sm"
                onClick={() => {
                  if (!streaming) {
                    setActiveId(c.id);
                    setSidebarOpen(false);
                  }
                }}
                title={c.title}
              >
                {c.title}
              </button>
              <button
                className="px-2 text-muted opacity-0 group-hover:opacity-100 hover:text-danger focus:opacity-100"
                onClick={() => deleteChat(c.id)}
                aria-label={`Delete chat: ${c.title}`}
              >
                ×
              </button>
            </div>
          ))}
        </nav>

        <details className="border-t border-border px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">
            Skills <span className="text-muted">({skills.length})</span>
          </summary>
          <ul className="mt-2 max-h-56 space-y-2 overflow-y-auto">
            {skills.map((s) => (
              <li key={s.name}>
                <p className="font-mono text-xs">{s.name}</p>
                <p className="text-xs leading-snug text-muted">{s.description}</p>
              </li>
            ))}
            {skills.length === 0 && <li className="text-xs text-muted">No skills installed.</li>}
          </ul>
        </details>

        <div className="flex items-center gap-2 border-t border-border px-4 py-3 text-sm">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{user.name}</p>
            <p className="truncate text-xs text-muted">@{user.login}</p>
          </div>
          <form action={signOutAction}>
            <button type="submit" className="rounded-md px-2 py-1 text-xs text-muted hover:bg-subtle hover:text-fg">
              Sign out
            </button>
          </form>
        </div>
      </aside>

      {/* Main */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-border px-4 py-2.5 md:hidden">
          <button onClick={() => setSidebarOpen(true)} aria-label="Open menu" className="text-lg">
            ☰
          </button>
          <span className="truncate text-sm font-medium">{activeChat?.title ?? `${orgName} Assistant`}</span>
          <button onClick={startNewChat} className="ml-auto text-sm text-accent">
            New
          </button>
        </header>

        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto"
          onScroll={(e) => {
            const el = e.currentTarget;
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          }}
        >
          <div className="mx-auto w-full max-w-3xl px-4 py-8">
            {empty ? (
              <EmptyState
                name={user.name.split(" ")[0]}
                skills={skills}
                onPick={(text) => {
                  setInput(text);
                  inputRef.current?.focus();
                }}
              />
            ) : (
              <div className="space-y-8">
                {turns.map((turn, i) => (
                  <TurnBlock
                    key={turn.id}
                    prompt={turn.prompt}
                    view={turn.status === "done" ? turn.view : undefined}
                    turn={turn}
                    onRetry={i === turns.length - 1 && turn.status !== "done" && !streaming ? () => send(turn.prompt, turn.id) : undefined}
                  />
                ))}
                {showLive && live && (
                  <TurnBlock
                    prompt={live.prompt}
                    view={{ text: live.text, thinking: live.thinking, activities: live.activities, sources: live.sources }}
                    streaming
                  />
                )}
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-border bg-bg px-4 pt-3 pb-4">
          <form
            className="mx-auto flex w-full max-w-3xl items-end gap-2 rounded-2xl border border-border bg-panel p-2 shadow-sm focus-within:border-accent"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 240)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(input);
                }
              }}
              rows={1}
              placeholder="Ask anything, or paste something to work on…"
              className="max-h-60 min-h-[2.5rem] flex-1 resize-none bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-muted"
              aria-label="Message"
            />
            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-xl border border-border px-4 py-2 text-sm font-medium hover:bg-subtle"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-accent-fg disabled:opacity-40"
              >
                Send
              </button>
            )}
          </form>
          <p className="mx-auto mt-2 max-w-3xl text-center text-xs text-muted">
            AI can make mistakes. Check the sources before anything goes to a client.
          </p>
        </div>
      </main>
    </div>
  );
}

// ---------- pieces ----------

function EmptyState({ name, skills, onPick }: { name: string; skills: SkillInfo[]; onPick: (text: string) => void }) {
  return (
    <div className="pt-[8vh]">
      <h1 className="text-2xl font-semibold">Hi {name}, what are you working on?</h1>
      <p className="mt-1 text-muted">I search the web for current facts and cite my sources.</p>
      <div className="mt-6 grid gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => onPick(s)}
            className="rounded-xl border border-border bg-panel p-3 text-left text-sm hover:border-accent"
          >
            {s}
          </button>
        ))}
      </div>
      {skills.length > 0 && (
        <div className="mt-8">
          <p className="text-sm font-medium">Team skills</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {skills.map((s) => (
              <button
                key={s.name}
                title={s.description}
                onClick={() => onPick(`Use the ${s.name} skill: `)}
                className="rounded-full border border-border bg-panel px-3 py-1 font-mono text-xs hover:border-accent"
              >
                {s.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const ACTIVITY_ICON: Record<Activity["kind"], string> = { search: "⌕", fetch: "↗", skill: "✦" };
const ACTIVITY_VERB: Record<Activity["kind"], string> = { search: "Searched", fetch: "Read", skill: "Used skill" };

function TurnBlock({
  prompt,
  view,
  turn,
  streaming,
  onRetry,
}: {
  prompt: string;
  view?: TurnView;
  turn?: Turn;
  streaming?: boolean;
  onRetry?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const text = view?.text ?? turn?.partial ?? "";
  const lastActivity = view?.activities.at(-1);
  const sources = view ? citedSources(view.text, view.sources) : [];

  return (
    <section>
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-subtle px-4 py-2.5 text-[15px] whitespace-pre-wrap">
          {prompt}
        </div>
      </div>

      <div className="mt-4">
        {view && view.activities.length > 0 && <ActivityList activities={view.activities} />}

        {view?.thinking && (
          <details className="mb-3 text-sm">
            <summary className="cursor-pointer text-muted select-none">Reasoning</summary>
            <div className="mt-2 border-l-2 border-border pl-3 whitespace-pre-wrap text-muted">{view.thinking}</div>
          </details>
        )}

        {text && (
          <div className={turn && turn.status !== "done" ? "opacity-70" : undefined}>
            <Markdown text={linkCitations(text, view?.sources ?? [])} />
          </div>
        )}

        {streaming && (
          <p className="mt-2 flex items-center gap-2 text-sm text-muted">
            <span className="inline-block size-2 animate-pulse rounded-full bg-accent" />
            {lastActivity && !text ? `${ACTIVITY_VERB[lastActivity.kind]}: ${lastActivity.label}` : text ? "Writing…" : "Thinking…"}
          </p>
        )}

        {!streaming && sources.length > 0 && (
          <div className="mt-4 rounded-xl border border-border bg-panel p-3">
            <p className="mb-1.5 text-xs font-medium text-muted">Sources</p>
            <ol className="space-y-1 text-sm">
              {sources.map((s) => (
                <li key={s.n} className="flex gap-2">
                  <span className="w-6 shrink-0 text-right text-muted">{s.n}.</span>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate hover:underline">
                    {s.title} <span className="text-muted">· {hostname(s.url)}</span>
                  </a>
                </li>
              ))}
            </ol>
          </div>
        )}

        {turn?.notice && <Banner tone="warn">{turn.notice}</Banner>}
        {turn?.status === "stopped" && <Banner tone="muted">Stopped.</Banner>}
        {turn?.status === "error" && <Banner tone="danger">{turn.error}</Banner>}

        {!streaming && (
          <div className="mt-2 flex gap-3 text-xs text-muted">
            {turn?.status === "done" && view?.text && (
              <button
                className="hover:text-fg"
                onClick={async () => {
                  await navigator.clipboard.writeText(stripCitations(view.text));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            )}
            {onRetry && (
              <button className="hover:text-fg" onClick={onRetry}>
                Retry
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function ActivityList({ activities }: { activities: Activity[] }) {
  const shown = activities.slice(0, 3);
  const rest = activities.slice(3);
  const item = (a: Activity, i: number) => (
    <li key={i} className="flex min-w-0 items-center gap-2">
      <span className="w-4 shrink-0 text-center text-accent" aria-hidden="true">
        {ACTIVITY_ICON[a.kind]}
      </span>
      <span className="shrink-0">{ACTIVITY_VERB[a.kind]}</span>
      <span className="min-w-0 truncate text-fg/80">{a.label}</span>
    </li>
  );
  return (
    <div className="mb-3 text-xs text-muted">
      <ul className="space-y-1">{shown.map(item)}</ul>
      {rest.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer pl-6 select-none">{rest.length} more steps</summary>
          <ul className="mt-1 space-y-1">{rest.map((a, i) => item(a, i + 3))}</ul>
        </details>
      )}
    </div>
  );
}

function Banner({ tone, children }: { tone: "warn" | "danger" | "muted"; children: ReactNode }) {
  const styles = {
    warn: "bg-warn-bg text-warn-fg",
    danger: "border border-danger/30 text-danger",
    muted: "text-muted",
  }[tone];
  return <div className={`mt-3 rounded-lg px-3 py-2 text-sm ${styles}`}>{children}</div>;
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
