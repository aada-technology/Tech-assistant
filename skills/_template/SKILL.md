---
name: my-skill-name
description: One or two sentences saying what this skill does and when to use it. The assistant reads only this line to decide whether to load the skill, so name the situations it covers.
---

# Skill title

Folders starting with "_" are ignored, so this template is never offered to the assistant.
Copy it with `npm run new-skill -- <name> "<description>"` instead of editing it.

## When to use

- The requests this skill is for, in the words the team would use.
- When not to use it, if there's a close neighbour.

## Steps

1. What to do first (for example: ask for anything missing before starting).
2. What to research or check, and where.
3. How to put the result together.

## Output

Describe the format: sections, length, tone, and an example if it helps.

## Quality checklist

- [ ] Facts that could be out of date were checked against current sources.
- [ ] Anything the team must confirm is marked [PLACEHOLDER].
- [ ] It reads well to someone outside the team.

## Reference files

Put longer guidance, templates or examples in a `references/` folder next to this file (for example
`references/good-answer.md`) and tell the assistant when to read them:
"Before drafting, read `references/good-answer.md` with read_skill_file."
