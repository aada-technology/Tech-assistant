# Related work: who else has built this

Several people have published open-source projects that do what this assistant does: answer
questions from live web search, with citations, on your own server, with no AI API keys. This page
lists them, the GitHub accounts behind them, how they cope with servers that have no GPU, and what
this repo took from each.

Checked on 30 November 2026 from each project's GitHub page and README. Star counts change.

## Closest matches

| Project | Who (GitHub account) | License | Status | How it handles weak hardware |
|---|---|---|---|---|
| [Vane](https://github.com/ItzCrazyKns/Vane), formerly Perplexica | Kushagra Srivastava ([ItzCrazyKns](https://github.com/ItzCrazyKns)) | MIT | Active, ~38k stars | Three modes. **Speed** runs at most 2 research rounds and answers from search snippets only. **Balanced** allows 6 rounds, also from snippets. **Quality** allows 25 rounds and reads full pages. SearXNG and Ollama. |
| [LLocalSearch](https://github.com/nilsherzig/LLocalSearch) | Nils Herzig ([nilsherzig](https://github.com/nilsherzig)) | Apache-2.0 | Archived (read-only), ~5.9k stars | Fully local agent with a tool loop, built for "low end" hardware (its demo used a €300 GPU). |
| [Local Deep Research](https://github.com/LearningCircuit/local-deep-research) | [LearningCircuit](https://github.com/LearningCircuit) | MIT | Active, ~9.7k stars | Ollama and SearXNG. Its standard Docker Compose setup is CPU-only, with a separate file that adds a GPU. Built for long research reports rather than quick answers. |
| [Perplexideez](https://github.com/brunostjohn/perplexideez) | Bruno St John ([brunostjohn](https://github.com/brunostjohn)) | AGPL-3.0 | Inactive since Nov 2024 | Multi-user, Ollama and SearXNG. Uses a small model (`gemma2:2b` by default) for its Speed mode and a bigger one for Balanced. |
| [Farfalle](https://github.com/rashadphz/farfalle) | Rashad ([rashadphz](https://github.com/rashadphz)) | Apache-2.0 | Inactive since Sep 2024 | Local models through Ollama, search through SearXNG. |
| [Morphic](https://github.com/miurla/morphic) | Yoshiki Miura ([miurla](https://github.com/miurla)) | Apache-2.0 | Active, ~9.4k stars | Supports Ollama and SearXNG, but is built around cloud models, and its stack adds PostgreSQL and Redis. Heavier to run. |

Further from what we need:

- [Scira](https://github.com/zaidmukaddam/scira) by Zaid Mukaddam ([zaidmukaddam](https://github.com/zaidmukaddam)), AGPL-3.0: a polished AI search engine, but its setup needs API keys for hosted models.
- [GPT Researcher](https://github.com/assafelovic/gpt-researcher) by Assaf Elovic ([assafelovic](https://github.com/assafelovic)), Apache-2.0: a deep-research agent. Its default setup uses OpenAI and Tavily keys.
- [Open WebUI](https://github.com/open-webui/open-webui) ([open-webui](https://github.com/open-webui), led by Tim Baek, [tjbck](https://github.com/tjbck)): a general chat app for Ollama with web search. A good off-the-shelf choice if the team ever only needs plain chat.
- [Khoj](https://github.com/khoj-ai/khoj) ([khoj-ai](https://github.com/khoj-ai)) and [Onyx](https://github.com/onyx-dot-app/onyx) ([onyx-dot-app](https://github.com/onyx-dot-app)): self-hostable assistants that answer from the web and from company documents, and can use local models. Bigger platforms with more to run.

## What this repo takes from them

- **Vane** (ItzCrazyKns): [`searxng/settings.yml`](../searxng/settings.yml) is adapted from Vane's
  (MIT; see [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)). The numbered `[1]` citations follow
  its approach. The CPU defaults follow its Speed and Balanced modes: a few research rounds, answers
  from search snippets, and full pages read only when the snippets aren't enough.
- **Perplexideez** (brunostjohn): its notes match what we found with SearXNG. The rate limiter has to
  be off and JSON output on, as in our settings. It also showed that a small model is fine for quick
  answers, which is why a small model is now the default here.
- **LLocalSearch** (nilsherzig): showed that a small local model can drive a search-and-read tool loop
  on modest hardware. It's archived now, which is a reminder that one-person projects can stop. That
  is one reason to depend only on the large, active projects below.
- **Local Deep Research** (LearningCircuit): makes CPU-only the default setup. Here the GPU setting is
  gone entirely.

No code was copied from these projects other than the SearXNG settings file.

## Why we built our own instead of running one of these

- **Team skills.** None of them has playbooks kept in the repo and improved through pull requests.
  For a team whose AI output goes to clients, those are the main way to keep quality consistent.
- **Access control.** Sign-in is limited to an allowlist of GitHub accounts, so only the team can use it.
- **Small enough to read.** The app is a few thousand lines that one person can review. Its defaults
  are set for a server with no GPU, rather than for a GPU with settings turned down.

If the team ever wants plain chat with web search and nothing more, Open WebUI or Vane are good
off-the-shelf choices.

## The engines underneath

These are the large, actively maintained projects the assistant depends on:

| Project | GitHub account | Role |
|---|---|---|
| [Ollama](https://github.com/ollama/ollama) | [ollama](https://github.com/ollama) (co-founder Jeffrey Morgan, [jmorganca](https://github.com/jmorganca)) | Runs the model and downloads models by name. |
| [llama.cpp / ggml](https://github.com/ggml-org/llama.cpp) | [ggml-org](https://github.com/ggml-org) (started by Georgi Gerganov, [ggerganov](https://github.com/ggerganov)) | The library Ollama builds on. It's what makes running models on a CPU practical. |
| [SearXNG](https://github.com/searxng/searxng) | [searxng](https://github.com/searxng) | Private metasearch engine. |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-4B) | [QwenLM](https://github.com/QwenLM) (Alibaba's Qwen team) | The default model, open weights under Apache-2.0. |
| [Readability](https://github.com/mozilla/readability) | [mozilla](https://github.com/mozilla) | Pulls the article text out of web pages. |

[LocalAI](https://github.com/mudler/LocalAI), by Ettore Di Giacinto ([mudler](https://github.com/mudler)),
is a CPU-first alternative to Ollama ("No GPU needed"). It's worth knowing about if Ollama ever stops
suiting us.
