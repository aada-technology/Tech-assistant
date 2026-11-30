import { z } from "zod";
import { auth } from "@/auth";
import { hashUser, runTurn } from "@/lib/agent";
import { config } from "@/lib/config";
import { OllamaError } from "@/lib/ollama";
import { buildSystemPrompt } from "@/lib/prompt";
import { loadSkills } from "@/lib/skills";
import type { StreamEvent } from "@/lib/transcript";

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_PROMPT_CHARS = 50_000;

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(200_000) }))
    .min(1)
    .max(1000),
});

const badRequest = (error: string) => Response.json({ error }, { status: 400 });

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.login) return Response.json({ error: "Unauthorized" }, { status: 401 });

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return Response.json({ error: "This conversation is too long to continue. Start a new chat." }, { status: 413 });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Malformed request.");
  const history = parsed.data.messages;

  const latest = history.at(-1)!;
  if (history[0].role !== "user") return badRequest("A conversation must start with a user message.");
  if (latest.role !== "user" || !latest.content.trim()) return badRequest("The last message must be your question.");
  if (latest.content.length > MAX_PROMPT_CHARS) {
    return badRequest(`Messages are limited to ${MAX_PROMPT_CHARS.toLocaleString()} characters.`);
  }

  const { skills, errors } = loadSkills(config.skillsDir);
  if (errors.length) console.warn(JSON.stringify({ event: "skill_errors", errors }));

  const systemPrompt = buildSystemPrompt(skills, {
    name: session.user.name || session.user.login,
    login: session.user.login,
  });
  const userId = hashUser(session.user.login);

  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());
  const encoder = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: StreamEvent) => {
        if (abort.signal.aborted) return;
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      try {
        await runTurn({ history, systemPrompt, skills, userId, signal: abort.signal, emit });
      } catch (err) {
        if (!abort.signal.aborted) {
          console.error(JSON.stringify({ event: "chat_error", user: userId, error: String(err) }));
          emit({ type: "error", message: friendlyError(err) });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // already closed by a disconnect
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no", // stop nginx-style proxies from holding back the stream
    },
  });
}

function friendlyError(err: unknown): string {
  if (err instanceof OllamaError) {
    if (err.status === undefined && /couldn't reach/i.test(err.message)) {
      return "The assistant's model server isn't responding. Ask an admin to check that Ollama is running (OLLAMA_URL).";
    }
    if (/not found|pull/i.test(err.message)) {
      return `The model "${config.model}" isn't downloaded on the server yet. An admin needs to run: ollama pull ${config.model}`;
    }
    if (/does not support tools/i.test(err.message)) {
      return `The model "${config.model}" can't use tools, so it can't search the web. Choose a model with tool support (ASSISTANT_MODEL).`;
    }
    if (/memory|out of memory|insufficient/i.test(err.message)) {
      return "The model server ran out of memory. An admin can choose a smaller model or lower ASSISTANT_CONTEXT_LENGTH.";
    }
    return `The model server returned an error: ${err.message}`;
  }
  return err instanceof Error ? err.message : "Something went wrong.";
}
