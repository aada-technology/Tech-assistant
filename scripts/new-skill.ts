// Scaffolds a new skill from skills/_template.
// Usage: npm run new-skill -- proposal-review "Review a draft proposal before it goes to a client."

import fs from "node:fs";
import path from "node:path";
import { NAME_PATTERN } from "../src/lib/skills.ts";

const [name, ...descriptionParts] = process.argv.slice(2);
const description = descriptionParts.join(" ").trim();

if (!name || !NAME_PATTERN.test(name)) {
  console.error('Usage: npm run new-skill -- <name> "<description>"');
  console.error("The name must be lowercase letters, numbers and single hyphens (max 64), e.g. proposal-review.");
  process.exit(1);
}

const skillsDir = process.env.SKILLS_DIR || path.join(process.cwd(), "skills");
const target = path.join(skillsDir, name);
if (fs.existsSync(target)) {
  console.error(`skills/${name} already exists.`);
  process.exit(1);
}

const template = fs.readFileSync(path.join(skillsDir, "_template", "SKILL.md"), "utf8");
const content = template
  .replace(/^name: .*$/m, `name: ${name}`)
  .replace(/^description: .*$/m, `description: ${description || "TODO: what this skill does and when to use it."}`)
  .replace(/\nFolders starting with[\s\S]*?instead of editing it\.\n/, "\n");

fs.mkdirSync(target, { recursive: true });
fs.writeFileSync(path.join(target, "SKILL.md"), content);
console.log(`Created skills/${name}/SKILL.md. Fill in the steps, then run: npm run check-skills`);
