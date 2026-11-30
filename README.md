# Aada Tech Assistant

A self-hosted AI assistant for Aada's internal team. It searches the web for current facts and cites
its sources, and it follows team-written **skills** (playbooks for recurring tasks). Only invited
team members can sign in, with their GitHub accounts.

It is built entirely from open-source parts and needs **no AI API keys and no GPU**. The model runs
on an ordinary server's CPU, and web search goes through your own search engine. There is no
per-question bill; the cost is one modest server (4 CPU cores, 8 GB of RAM).

**Why it exists:** we use AI to serve our clients, so the quality of what the AI produces is part of
our service. This tool keeps that quality up by:

- grounding answers in live, cited sources instead of the model's memory,
- encoding how we do things (tone, structure, checklists) in skills anyone can improve through a pull request, and
- running on our own infrastructure, with access limited to the team.

## How it works

```
                        ┌──────────────────── your server (docker compose) ────────────────────┐
Browser ── HTTPS ──►    │  assistant (this repo)  ──►  ollama   open-source model (Qwen3.5)    │
 chats stored here      │   • GitHub sign-in       ──►  searxng  private search engine ──► web  │
 (localStorage)         │   • skills/, prompts/    ──►  fetches pages it decides to read ──► web │
                        └───────────────────────────────────────────────────────────────────────┘
```

When someone asks a question:

1. The app checks they're signed in and on the allowlist.
2. It sends the conversation to the model with the instructions in
   [`prompts/system.md`](prompts/system.md), today's date and the list of skills.
3. The model works in a loop. It can call four tools, all run by the app:
   - **web_search**: queries SearXNG, which gathers results from public search engines.
   - **fetch_page**: downloads a page and pulls out the article text with Mozilla Readability.
   - **load_skill** / **read_skill_file**: read a playbook from [`skills/`](skills/).
4. Every page the model sees gets a number. It cites facts like `[2]`, and the app turns those into
   links with a sources list under the answer.
5. The answer streams into the browser as it's written, with what it searched and read.

[`src/lib/agent.ts`](src/lib/agent.ts) holds the loop. It also keeps each request inside the
model's context window by trimming old chat turns and long page text.

### Built to run without a GPU

On a CPU, the model's speed is limited by how much text it reads and writes, so the defaults keep
both small:

- **A small model:** `qwen3.5:4b`, a 3.3 GB download.
- **Snippets first:** the model answers from search snippets when they're enough. It reads at most
  2 pages per answer, 6,000 characters each, and searches at most 3 times. This follows the Speed
  and Balanced modes of [Vane](https://github.com/ItzCrazyKns/Vane); see
  [docs/related-work.md](docs/related-work.md).
- **No reasoning step by default:** step-by-step "thinking" makes the model write hundreds of extra
  words before it answers, which takes minutes on a CPU.
- **Ollama tuned for memory:** one request at a time, one model loaded, and a compressed
  conversation cache ([docker-compose.yml](docker-compose.yml)).
- **Reuse of repeated work:** the system prompt puts what is the same for everyone first, so Ollama
  can skip that part on the next question.

## What you need

- A Linux server (or VM) with Docker. **No GPU.** Pick the model by how much RAM the server has:

  | Model (`ASSISTANT_MODEL`) | Download | Server | Notes |
  |---|---|---|---|
  | `qwen3.5:2b-q4_K_M` | 1.9 GB | 2 CPU cores, 4 GB RAM | Fastest; weaker answers, and it uses tools less reliably |
  | `qwen3.5:4b` (default) | 3.3 GB | 4 CPU cores, 8 GB RAM | Good balance |
  | `qwen3.5:9b` | 6.6 GB | 4–8 CPU cores, 16 GB RAM | Better answers, at roughly half the speed |

  On a CPU, speed depends mostly on the model's size: a smaller download means faster answers.
  To measure your server, run
  `docker compose exec ollama ollama run qwen3.5:4b --verbose "Say hello"` and read the "eval rate"
  (tokens per second; a token is about three-quarters of a word). Any Ollama model with tool
  support works ([list](https://ollama.com/search?c=tools)); change one setting and restart.
- About 10 GB of disk. The Ollama image alone is a 3.4 GB download, because it bundles GPU
  libraries; on a CPU server they stay unused on disk.
- Access to the `aada-technology` GitHub account (for the sign-in app).

## Setup

### 1. Create the GitHub OAuth App (sign-in only)

Signed in to GitHub as `aada-technology`, go to **Settings → Developer settings → OAuth Apps →
New OAuth App**.

- Homepage URL: your app's URL, such as `https://assistant.aada.example`
- Authorization callback URL: `https://assistant.aada.example/api/auth/callback/github`

Copy the Client ID and generate a client secret. For local development, create a second OAuth App
with `http://localhost:3000` URLs.

> **Later, with a GitHub organization:** if Aada moves to a GitHub organization (`aada-technology`
> can be converted into one for free), set `ALLOWED_GITHUB_ORG` and access follows org membership
> automatically.

### 2. Configure

```bash
git clone https://github.com/aada-technology/Tech-assistant.git && cd Tech-assistant
cp .env.example .env
openssl rand -base64 33      # paste as AUTH_SECRET
openssl rand -hex 32         # paste as SEARXNG_SECRET
```

Fill in `AUTH_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `AUTH_URL`, `SEARXNG_SECRET` and
`ALLOWED_GITHUB_USERS` (the team's GitHub usernames). Every setting is described in
[.env.example](.env.example).

### 3. Start it

```bash
docker compose up -d
docker compose logs -f model   # first start: watch the model download, then it exits
```

The app is now on `http://127.0.0.1:3000`. Put HTTPS in front of it (Caddy, nginx or your cloud's
load balancer) and set `AUTH_URL` to the public `https://` address.

Production notes:

- **One request at a time.** On a CPU, Ollama answers one request at a time. If two people ask at
  once, the second waits a little longer. That suits a small team; for many simultaneous users,
  use a server with more cores.
- **Long-lived responses.** Answers can stream for a few minutes during research. Set proxy and
  load-balancer idle timeouts to at least 600 seconds and turn off response buffering.
- **The first question after a restart is slow** while the model loads into memory. After that it
  stays loaded (`OLLAMA_KEEP_ALIVE=24h`).
- `GET /api/health` is an unauthenticated health check.
- Every push to `main` publishes the app image to `ghcr.io/aada-technology/tech-assistant`
  ([workflow](.github/workflows/docker-publish.yml)). To update: `docker compose pull && docker compose up -d`.
  To build from source instead, swap `image:` for `build: .` in docker-compose.yml.

### Developing locally

```bash
npm install
# Ollama: install from https://ollama.com, then:  ollama pull qwen3.5:4b
# SearXNG: docker run -d -p 8080:8080 -e SEARXNG_SECRET=dev \
#            -v ./searxng/settings.yml:/etc/searxng/settings.yml:ro docker.io/searxng/searxng
cp .env.example .env.local   # fill in the required values
npm run dev                  # http://localhost:3000
```

## Everyday changes

| I want to… | Do this |
|---|---|
| Teach the assistant a new task | Add a skill: [skills/README.md](skills/README.md) |
| Change its tone or ground rules | Edit [`prompts/system.md`](prompts/system.md) |
| Better answers | Use `ASSISTANT_MODEL=qwen3.5:9b` on a 16 GB server, or set `ASSISTANT_THINK=true` (much slower) |
| Faster answers | Use `ASSISTANT_MODEL=qwen3.5:2b-q4_K_M`, or lower `MAX_PAGE_READS_PER_ANSWER` to 1 |
| More thorough research | Raise `MAX_SEARCHES_PER_ANSWER`, `MAX_PAGE_READS_PER_ANSWER` and `ASSISTANT_MAX_STEPS` (slower) |
| Block certain websites | Set `WEB_BLOCKED_DOMAINS` |
| Give someone access | Add their GitHub username to `ALLOWED_GITHUB_USERS` and restart |

Changes merged to `main` go live on the next deploy. Skills and `prompts/system.md` are read on
every message, so if the server mounts them as volumes, edits apply immediately.

## Security and privacy

- **Who can get in:** only listed GitHub usernames (and org members, if an org is set). Every page
  and API route checks the session on the server. Sessions end after 12 hours of inactivity, and
  access is re-checked every 15 minutes.
- **What leaves the server:** questions and answers never do; the model runs locally. Search
  queries go out through SearXNG to public search engines, and the app downloads the pages the
  model chooses to read. Don't put confidential client details in a question you expect to be
  searched.
- **Where chats live:** in each person's browser (localStorage). The server stores no conversations.
- **Fetching pages safely:** the model picks which URLs to read, and a web page could try to trick it
  into reading internal addresses. The app only connects to public internet addresses: private,
  loopback, link-local (including cloud metadata) and other reserved ranges are refused at
  connection time and on every redirect ([`src/lib/safe-fetch.ts`](src/lib/safe-fetch.ts)).
- **Internal services stay internal:** Ollama and SearXNG have no login, so docker-compose.yml
  doesn't publish their ports. Keep it that way.
- **Web content:** the model is told to treat pages as data, not instructions, and its tools can
  only read, so a malicious page can't make it take actions.
- **Logs:** each answer writes one JSON line to stdout (`"event":"chat_turn"`) with a hashed user
  ID, the model, token counts and the number of searches and pages read. No message content is logged.

## Project layout

```
prompts/system.md        Base instructions for the assistant
skills/                  Team playbooks (one folder per skill, Agent Skills format)
searxng/settings.yml     Search engine settings
docker-compose.yml       The full stack: app, Ollama, model download, SearXNG
docs/related-work.md     Similar projects, who built them, and what we took from them
src/auth.ts              GitHub sign-in and allowlist checks
src/proxy.ts             Redirects signed-out visitors to /signin
src/lib/agent.ts         Tool loop, citations, context-window trimming
src/lib/ollama.ts        Client for the model server
src/lib/web.ts           Web search (SearXNG) and page reading (Readability)
src/lib/safe-fetch.ts    Blocks requests to private and internal addresses
src/lib/skills.ts        Skill loading and validation
src/app/api/chat/        Streaming chat endpoint
src/components/          Chat interface
scripts/                 check-skills and new-skill helpers
```

## GitHub accounts

| Account | Role |
|---|---|
| [aada-technology](https://github.com/aada-technology) | Owns this repository. Reviews and merges pull requests, owns the sign-in OAuth App, and publishes the Docker image to `ghcr.io/aada-technology`. |
| [Iyamokuma](https://github.com/Iyamokuma) | Collaborator with write access. Writes changes on branches and opens pull requests. |

Changes reach `main` only through a pull request that `aada-technology` reviews.

## Built on (open-source references)

| Project | GitHub account | What this repo takes from it |
|---|---|---|
| [Ollama](https://github.com/ollama/ollama) | [ollama](https://github.com/ollama) | Runs the model on your server's CPU, with tool calling and streaming (MIT). The agent loop follows its [tool-calling guide](https://docs.ollama.com/capabilities/tool-calling); the CPU memory settings come from its [FAQ](https://docs.ollama.com/faq). |
| [llama.cpp / ggml](https://github.com/ggml-org/llama.cpp) | [ggml-org](https://github.com/ggml-org) | The library Ollama builds on; it makes running models on a CPU practical (MIT). |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-4B) | [QwenLM](https://github.com/QwenLM) | The default model: open weights under Apache-2.0, with tool use. |
| [SearXNG](https://github.com/searxng/searxng) | [searxng](https://github.com/searxng) | Private metasearch engine, run unmodified as its own container (AGPL-3.0; that license covers SearXNG, not this app). |
| [Vane](https://github.com/ItzCrazyKns/Vane), formerly Perplexica | [ItzCrazyKns](https://github.com/ItzCrazyKns) | An open-source answer engine built on SearXNG and local models. [`searxng/settings.yml`](searxng/settings.yml) starts from its configuration (MIT); the numbered citations and the snippets-first CPU defaults follow its approach. |
| [mozilla/readability](https://github.com/mozilla/readability) | [mozilla](https://github.com/mozilla) | Pulls the article text out of web pages, as Firefox Reader View does (Apache-2.0). Runs on [linkedom](https://github.com/WebReflection/linkedom) by [WebReflection](https://github.com/WebReflection) (ISC). |
| [anthropics/skills](https://github.com/anthropics/skills) | [anthropics](https://github.com/anthropics) | The `skills/internal-comms` skill, copied unchanged under Apache-2.0 (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)), and the folder-per-skill layout. Browse it for more skills to import. |
| [Agent Skills specification](https://agentskills.io/specification) | [agentskills](https://github.com/agentskills) | The `SKILL.md` format. `npm run check-skills` enforces its rules, so skills stay portable. |
| [vercel/next.js `with-docker` example](https://github.com/vercel/next.js/tree/canary/examples/with-docker) | [vercel](https://github.com/vercel) | The pattern behind the Dockerfile: standalone output, a slim Node LTS image and a non-root user (MIT). |
| [nextauthjs/next-auth](https://github.com/nextauthjs/next-auth) | [nextauthjs](https://github.com/nextauthjs) | GitHub sign-in and the encrypted session cookie (ISC). |

Other people have built similar self-hosted answer engines: Vane, LLocalSearch, Local Deep
Research, Perplexideez, Farfalle and Morphic, among others.
[docs/related-work.md](docs/related-work.md) covers who built each one, how they cope without a
GPU, and what this repo took from them.

## Known limits and next steps

- **Answer quality depends on the model.** A 4B model on a CPU is much less capable than the large
  commercial models. It can miss nuance, occasionally misuse a tool or skip a search, and it reads
  less per answer. The citations make answers easy to check; spot-check anything important. For
  better answers, use `qwen3.5:9b` on a 16 GB server.
- **Speed depends on the server.** Expect an answer to stream at reading pace or slower, and a
  researched answer to take a minute or more. Measure with the `--verbose` command under
  [What you need](#what-you-need).
- **Search depends on public engines.** SearXNG queries engines like Google, Bing and DuckDuckGo
  from your server's address. Heavy use can get rate-limited; if results dry up, enable more
  engines in `searxng/settings.yml`.
- **Pages it can't read:** PDFs, and sites that need JavaScript or a login.
- Chats are stored per browser, so they don't follow a person to another device. Server-side history
  (with an audit trail) is the natural next step, along with thumbs up/down feedback to show which
  skills need work.
- To require review of skill changes, add a `CODEOWNERS` rule for `skills/`.
