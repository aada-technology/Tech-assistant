// Shared by the server and the browser: the streaming protocol between them, and how an
// answer's [n] citations are turned into links to its sources.

export type ActivityKind = "search" | "fetch" | "skill";
export type Activity = { kind: ActivityKind; label: string };
/** A web page the assistant saw this turn. `n` is the number it cites it by, e.g. [3]. */
export type Source = { n: number; url: string; title: string };

/** A message in the conversation the browser sends back with each question. */
export type ChatMessage = { role: "user" | "assistant"; content: string };

/** One line of the newline-delimited JSON stream that /api/chat returns. */
export type StreamEvent =
  /** A new model request started (a turn takes several when tools run). */
  | { type: "step" }
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "activity"; activity: Activity }
  /** Every source registered so far this turn, so citations can link while the answer streams. */
  | { type: "sources"; sources: Source[] }
  | { type: "done"; view: TurnView; notice?: string }
  | { type: "error"; message: string };

export type TurnView = {
  /** The answer as the model wrote it, with citations as [n]. */
  text: string;
  thinking: string;
  activities: Activity[];
  sources: Source[];
};

// [3], [3, 5] or [3,5] that isn't already a link and isn't followed by "(".
const CITATION = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\](?!\()/g;

const numbersIn = (group: string) => group.split(",").map((s) => Number(s.trim()));

/** Turn [n] markers that match a source into markdown links: [n](url). Others are left alone. */
export function linkCitations(text: string, sources: Source[]): string {
  if (!sources.length) return text;
  const byNumber = new Map(sources.map((s) => [s.n, s]));
  return text.replace(CITATION, (match, group: string) => {
    const nums = numbersIn(group);
    if (!nums.every((n) => byNumber.has(n))) return match;
    return nums.map((n) => `[${n}](${byNumber.get(n)!.url})`).join("");
  });
}

/** The sources the answer actually cites, in citation-number order. */
export function citedSources(text: string, sources: Source[]): Source[] {
  const cited = new Set<number>();
  for (const m of text.matchAll(CITATION)) numbersIn(m[1]).forEach((n) => cited.add(n));
  return sources.filter((s) => cited.has(s.n)).sort((a, b) => a.n - b.n);
}

/** Remove citation markers, for copying an answer into an email or document. */
export function stripCitations(text: string): string {
  return text.replace(/ ?\[\d{1,3}(?:\s*,\s*\d{1,3})*\](?:\([^)\s]+\))?/g, "");
}
