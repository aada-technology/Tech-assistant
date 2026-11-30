# Aada Tech Assistant

A self-hosted AI assistant for Aada's internal team. It searches the web for current facts and cites
its sources, and it follows team-written **skills** (playbooks for recurring tasks). Only invited
team members can sign in, with their GitHub accounts.

It is built entirely from open-source parts and needs **no AI API keys**: the model runs on your own
server, and web search goes through your own search engine. There is no per-question bill; the cost
is the server it runs on.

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

## What you need

- A Linux server (or VM) with Docker. **A GPU makes a big difference**:

  | Model (`ASSISTANT_MODEL`) | Download | Runs well on | Notes |
  |---|---|---|---|
  | `qwen3.5:4b` | ~3.5 GB | 8 GB RAM, CPU only | Cheapest; noticeably weaker answers |
  | `qwen3.5:9b` (default) | ~7 GB | NVIDIA GPU with 8–12 GB, or 16 GB RAM on CPU | Good balance |
  | `qwen3.5:27b` | ~18 GB | NVIDIA GPU with 24 GB (e.g. L4, A10G, RTX 4090) | Best answers |

  On CPU only, a researched answer can take several minutes. Any Ollama model with tool support
  works ([list](https://ollama.com/search?c=tools)); change one setting and restart.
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
load balancer) and set `AUTH_URL` to the public `https://` address. For an NVIDIA GPU, install the
NVIDIA Container Toolkit and uncomment the `deploy:` block in [docker-compose.yml](docker-compose.yml).

Production notes:

- **Long-lived responses.** Answers stream for several minutes during research. Set proxy and
  load-balancer idle timeouts to at least 600 seconds and turn off response buffering.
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
cp .env.example .env.local   # set ASSISTANT_MODEL=qwen3.5:4b for a laptop
npm run dev                  # http://localhost:3000
```

## Everyday changes

| I want to… | Do this |
|---|---|
| Teach the assistant a new task | Add a skill: [skills/README.md](skills/README.md) |
| Change its tone or ground rules | Edit [`prompts/system.md`](prompts/system.md) |
| Better answers | Use a bigger model (`ASSISTANT_MODEL=qwen3.5:27b`) on a bigger GPU, or set `ASSISTANT_THINK=true` |
| Faster answers | Set `ASSISTANT_THINK=false`, or use a smaller model |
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

## Built on (open-source references)

| Project | What this repo takes from it |
|---|---|
| [Ollama](https://github.com/ollama/ollama) | Runs the model on your server, with tool calling and streaming (MIT). The agent loop follows its [tool-calling guide](https://docs.ollama.com/capabilities/tool-calling). |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-9B) | The default model: open weights under Apache-2.0, with tool use and reasoning. |
| [SearXNG](https://github.com/searxng/searxng) | Private metasearch engine, run unmodified as its own container (AGPL-3.0; that license covers SearXNG, not this app). |
| [Perplexica](https://github.com/ItzCrazyKns/Perplexica) | An open-source answer engine built on SearXNG and local models. [`searxng/settings.yml`](searxng/settings.yml) starts from its configuration, and the numbered-citation approach follows its answer prompts (MIT). |
| [mozilla/readability](https://github.com/mozilla/readability) | Pulls the article text out of web pages, as Firefox Reader View does (Apache-2.0). Runs on [linkedom](https://github.com/WebReflection/linkedom) (ISC). |
| [anthropics/skills](https://github.com/anthropics/skills) | The `skills/internal-comms` skill, copied unchanged under Apache-2.0 (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)), and the folder-per-skill layout. Browse it for more skills to import. |
| [Agent Skills specification](https://agentskills.io/specification) | The `SKILL.md` format. `npm run check-skills` enforces its rules, so skills stay portable. |
| [vercel/next.js `with-docker` example](https://github.com/vercel/next.js/tree/canary/examples/with-docker) | The pattern behind the Dockerfile: standalone output, a slim Node LTS image and a non-root user (MIT). |
| [nextauthjs/next-auth](https://github.com/nextauthjs/next-auth) | GitHub sign-in and the encrypted session cookie (ISC). |

## Known limits and next steps

- **Answer quality depends on the model and hardware.** Open models on modest hardware are less
  accurate than the largest commercial ones, and can occasionally misuse a tool or skip a search.
  The system prompt and citations help; a bigger model helps most. Spot-check important answers.
- **Search depends on public engines.** SearXNG queries engines like Google, Bing and DuckDuckGo
  from your server's address. Heavy use can get rate-limited; if results dry up, enable more
  engines in `searxng/settings.yml`.
- **Pages it can't read:** PDFs, and sites that need JavaScript or a login.
- Chats are stored per browser, so they don't follow a person to another device. Server-side history
  (with an audit trail) is the natural next step, along with thumbs up/down feedback to show which
  skills need work.
- To require review of skill changes, add a `CODEOWNERS` rule for `skills/`.
