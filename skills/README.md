# Skills

A skill is a written playbook the assistant follows for a recurring task, such as drafting a client
email, writing a research brief or summarising a meeting. Skills are how the team teaches the assistant
"how we do things here" without changing any code.

Each skill is a folder with a `SKILL.md` file, in the open
[Agent Skills](https://agentskills.io/specification) format:

```
skills/
  client-email/
    SKILL.md
  proposal-review/
    SKILL.md
    references/strong-proposal.md   # optional reference files
```

## How the assistant uses them

At the start of every conversation the assistant gets the **name and description** of every skill.
When a request matches a description, it loads that skill's full instructions and follows them, and
it reads any reference files the skill points to. Only the skills it needs are loaded, so the library
can grow without slowing anything down.

## Adding a skill

**On GitHub (no setup needed):** open the repo → `skills` → **Add file → Create new file**, and name
it `your-skill-name/SKILL.md`. Paste in the template from [`_template/SKILL.md`](_template/SKILL.md),
fill it in, and choose **Create a new branch and start a pull request**.

**From a terminal:**

```bash
npm run new-skill -- proposal-review "Review a draft proposal before it goes to a client."
# edit skills/proposal-review/SKILL.md
npm run check-skills
```

Then open a pull request. CI checks the skill's format; once it's merged, the next deploy makes it
live. If the server mounts this folder as a volume (see `docker-compose.yml`), changes apply on the
next message with no redeploy.

## Importing ready-made skills

Because the format is the open standard, skills from other sources work here too. Anthropic publishes
a library at [github.com/anthropics/skills](https://github.com/anthropics/skills). `internal-comms`
in this folder came from there (status updates, newsletters, FAQs). To import another one:

1. Check its license. Many are Apache-2.0; copy its `LICENSE.txt` along with it and add an entry to
   [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
2. Copy the skill folder into `skills/` and run `npm run check-skills`.
3. Read it through. This assistant can read a skill's instructions and text files and can search
   the web, but it **can't run code** and has no access to Slack, email or Drive. Skills built
   around `scripts/` (such as the document-generation ones) won't work fully. The checker warns
   about these.

## Rules the checker enforces

These come from the Agent Skills specification:

- The folder name is 1–64 lowercase letters, numbers and single hyphens, not starting or ending
  with a hyphen: `proposal-review`.
- The frontmatter `name` matches the folder name exactly.
- There's a `description` of up to 1,024 characters.
- There are instructions below the frontmatter.
- An optional `compatibility` field is at most 500 characters.
- Folders starting with `_` (like `_template`) are ignored.

It also warns, without failing, when `SKILL.md` is over 500 lines (move the detail into
`references/`) or when the skill includes `scripts/`.

## Writing a skill that works

- **The description is the trigger.** The assistant decides whether to load a skill from its
  description alone. Say what it does and when to use it, in the words people actually type:
  "Use when someone asks to review, check or tighten a proposal before it goes to a client."
- **Write steps, not essays.** Numbered steps, a clear output format and a short quality checklist
  work better than long prose.
- **Show what good looks like.** Put an example in `references/` and tell the assistant when to read
  it: "Before drafting, read `references/strong-proposal.md` with read_skill_file."
- **Keep facts out of skills when they change often.** The assistant searches the web for current
  facts. Skills are for process, standards and house style.
- **One skill, one job.** If a skill keeps saying "if X do this, if Y do that", split it in two.
- **Never put secrets, passwords or client-confidential data in a skill.** Everything here is
  visible to everyone with repo access and is sent to the model.
