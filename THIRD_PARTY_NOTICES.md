# Third-party notices

## skills/internal-comms

Copied unchanged from [anthropics/skills](https://github.com/anthropics/skills/tree/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/internal-comms)
(commit `e4bb5d960d87`).

Copyright 2026 Anthropic, PBC. Licensed under the Apache License, Version 2.0. The full license
text is in [skills/internal-comms/LICENSE.txt](skills/internal-comms/LICENSE.txt). If you edit these
files, add a note saying they were changed, as section 4(b) of the license requires.

## searxng/settings.yml

Adapted from [searxng/settings.yml](https://github.com/ItzCrazyKns/Vane/blob/348feca3e378/searxng/settings.yml)
in Vane, formerly Perplexica, by GitHub user [ItzCrazyKns](https://github.com/ItzCrazyKns)
(commit `348feca3e378`). Copyright (c) 2026 ItzCrazyKns. MIT License.

## Services run alongside the app

docker-compose.yml runs these unmodified, from their official images. They are separate programs
under their own licenses:

| Service | License |
|---|---|
| [Ollama](https://github.com/ollama/ollama) (`ollama/ollama`) | MIT |
| [SearXNG](https://github.com/searxng/searxng) (`searxng/searxng`) | AGPL-3.0 |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-4B) model weights (default model) | Apache-2.0 |

## Dependencies

npm packages keep their own licenses, listed in `package-lock.json` and each package's folder in
`node_modules`. The main ones:

| Package | License |
|---|---|
| [@mozilla/readability](https://github.com/mozilla/readability) | Apache-2.0 |
| [linkedom](https://github.com/WebReflection/linkedom) | ISC |
| [undici](https://github.com/nodejs/undici) | MIT |
| [next](https://github.com/vercel/next.js) | MIT |
| [next-auth](https://github.com/nextauthjs/next-auth) | ISC |
| [react](https://github.com/facebook/react), [react-markdown](https://github.com/remarkjs/react-markdown), [remark-gfm](https://github.com/remarkjs/remark-gfm) | MIT |
| [gray-matter](https://github.com/jonschlinkert/gray-matter), [zod](https://github.com/colinhacks/zod), [tailwindcss](https://github.com/tailwindlabs/tailwindcss) | MIT |
