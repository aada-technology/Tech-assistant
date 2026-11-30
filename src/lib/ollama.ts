// Minimal client for Ollama's native chat API (https://docs.ollama.com/api/chat), streaming.
// Ollama runs the open-source model on your own hardware: no API key, nothing leaves the server.

import { Agent, fetch } from "undici";
import { config, type Think } from "./config";

export type ToolCall = { function: { name: string; arguments: Record<string, unknown> | string; index?: number } };

export type OllamaMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; thinking?: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_name: string; content: string };

export type ToolDefinition = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ChatChunk = {
  message?: { role: string; content?: string; thinking?: string; tool_calls?: ToolCall[] };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
};

export class OllamaError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

// A model on CPU can take minutes to load and read a long prompt before the first token.
const agent = new Agent({ headersTimeout: 10 * 60_000, bodyTimeout: 5 * 60_000 });

// Set when the model rejects `think`, so later requests leave it out.
let thinkUnsupported = false;

export type ChatRequest = { messages: OllamaMessage[]; tools?: ToolDefinition[]; signal: AbortSignal };

/** Stream one chat completion. Yields Ollama's chunks; the last has `done: true`. */
export async function* chat({ messages, tools, signal }: ChatRequest): AsyncGenerator<ChatChunk> {
  const think: Think | undefined = thinkUnsupported ? undefined : config.think;
  const body = {
    model: config.model,
    messages,
    ...(tools?.length && { tools }),
    ...(think !== undefined && { think }),
    stream: true,
    options: { num_ctx: config.contextLength, num_predict: config.maxOutputTokens },
  };

  let res;
  try {
    res = await fetch(`${config.ollamaUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
      dispatcher: agent,
    });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new OllamaError(`Couldn't reach the model server at ${config.ollamaUrl}.`);
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    let message = detail;
    try {
      message = (JSON.parse(detail) as { error?: string }).error ?? detail;
    } catch {
      // not JSON
    }
    if (think !== undefined && /does not support thinking|think value/i.test(message)) {
      thinkUnsupported = true;
      yield* chat({ messages, tools, signal });
      return;
    }
    throw new OllamaError(message || `HTTP ${res.status}`, res.status);
  }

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
      if (!line) continue;
      const chunk = JSON.parse(line) as ChatChunk;
      if (chunk.error) throw new OllamaError(chunk.error);
      yield chunk;
    }
  }
  if (buffer.trim()) {
    const chunk = JSON.parse(buffer) as ChatChunk;
    if (chunk.error) throw new OllamaError(chunk.error);
    yield chunk;
  }
}

/** Arguments arrive as an object from Ollama, but some models send a JSON string. */
export function parseArguments(args: ToolCall["function"]["arguments"]): unknown {
  if (typeof args !== "string") return args ?? {};
  try {
    return JSON.parse(args);
  } catch {
    return null;
  }
}
