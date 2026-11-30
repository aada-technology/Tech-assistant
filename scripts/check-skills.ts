// Validates every skill in skills/. Runs in CI so a broken skill can't be merged.
// Usage: npm run check-skills

import path from "node:path";
import { loadSkills } from "../src/lib/skills.ts";

const dir = process.env.SKILLS_DIR || path.join(process.cwd(), "skills");
const { skills, errors, warnings } = loadSkills(dir);

for (const skill of skills) {
  const extra = skill.files.length ? ` (+${skill.files.length} file${skill.files.length > 1 ? "s" : ""})` : "";
  console.log(`ok    ${skill.name}${extra}`);
}
for (const warning of warnings) console.warn(`warn  ${warning}`);
for (const error of errors) console.error(`error ${error}`);

console.log(`\n${skills.length} skill(s) valid, ${warnings.length} warning(s), ${errors.length} error(s).`);
process.exit(errors.length ? 1 : 0);
