// Skill library: every folder in skills/ that holds a SKILL.md is a skill.
// The format follows the open Agent Skills specification (https://agentskills.io/specification),
// so skills written for other Agent Skills tools can be dropped in.
//
// Kept free of "@/..." imports so scripts/check-skills.ts can run it directly with Node.

import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";

export type Skill = {
  /** Folder name, also the name the model passes to load_skill. */
  name: string;
  /** One or two sentences: what the skill does and when to use it. Shown to the model. */
  description: string;
  /** The playbook: SKILL.md without its frontmatter. */
  body: string;
  /** Absolute path of the skill folder. */
  dir: string;
  /** Other files in the folder (templates, examples), relative to it. */
  files: string[];
};

export type SkillLibrary = { skills: Skill[]; errors: string[]; warnings: string[] };

/** 1-64 chars of a-z, 0-9 and "-", no leading, trailing or doubled hyphen (Agent Skills spec). */
export const NAME_PATTERN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const MAX_DESCRIPTION = 1024;
const MAX_COMPATIBILITY = 500;
const RECOMMENDED_MAX_LINES = 500;
const MAX_SKILL_FILE_BYTES = 256 * 1024;
const MAX_LISTED_FILES = 50;

/**
 * Read every skill from disk. Called on each chat request, so a skills folder mounted
 * into the container picks up changes without a restart.
 */
export function loadSkills(skillsDir: string): SkillLibrary {
  const skills: Skill[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  } catch {
    return { skills, errors: [`Skills folder not found: ${skillsDir}`], warnings };
  }

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    // Folders starting with "_" or "." are templates or drafts, not live skills.
    if (!entry.isDirectory() || entry.name.startsWith("_") || entry.name.startsWith(".")) {
      continue;
    }
    const dir = path.join(skillsDir, entry.name);
    const skillFile = path.join(dir, "SKILL.md");
    if (!fs.existsSync(skillFile)) {
      errors.push(`${entry.name}: missing SKILL.md`);
      continue;
    }

    let parsed: matter.GrayMatterFile<string>;
    try {
      parsed = matter(fs.readFileSync(skillFile, "utf8"));
    } catch (err) {
      errors.push(`${entry.name}: could not parse frontmatter (${(err as Error).message})`);
      continue;
    }

    const name = String(parsed.data.name ?? "").trim();
    const description = String(parsed.data.description ?? "")
      .replace(/\s+/g, " ")
      .trim();
    const body = parsed.content.trim();

    const compatibility = parsed.data.compatibility;

    const problems: string[] = [];
    if (!NAME_PATTERN.test(entry.name)) {
      problems.push(
        "folder name must be 1-64 lowercase letters, numbers and single hyphens, not starting or ending with a hyphen",
      );
    }
    if (name !== entry.name) problems.push(`frontmatter name "${name}" must match folder name`);
    if (!description) problems.push("frontmatter description is required");
    if (description.length > MAX_DESCRIPTION) {
      problems.push(`description is over ${MAX_DESCRIPTION} characters`);
    }
    if (!body) problems.push("SKILL.md has no instructions after the frontmatter");
    if (compatibility !== undefined && (typeof compatibility !== "string" || compatibility.length > MAX_COMPATIBILITY)) {
      problems.push(`compatibility must be text of at most ${MAX_COMPATIBILITY} characters`);
    }
    if (problems.length) {
      errors.push(`${entry.name}: ${problems.join("; ")}`);
      continue;
    }

    const files = listFiles(dir);
    if (body.split("\n").length > RECOMMENDED_MAX_LINES) {
      warnings.push(`${entry.name}: SKILL.md is over ${RECOMMENDED_MAX_LINES} lines; move detail into reference files`);
    }
    if (files.some((f) => f.startsWith("scripts/"))) {
      warnings.push(`${entry.name}: has scripts/, but this assistant can't run code; only its instructions and text files are used`);
    }

    skills.push({ name, description, body, dir, files });
  }

  return { skills, errors, warnings };
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (out.length >= MAX_LISTED_FILES || entry.name.startsWith(".")) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = path.relative(dir, full).split(path.sep).join("/");
        if (rel !== "SKILL.md") out.push(rel);
      }
    }
  };
  walk(dir);
  return out.sort();
}

/** Text the load_skill tool returns to the model. */
export function renderSkill(skill: Skill): string {
  const files = skill.files.length
    ? `\n\nFiles in this skill (read with read_skill_file):\n${skill.files.map((f) => `- ${f}`).join("\n")}`
    : "";
  return `<skill name="${skill.name}">\n${skill.body}${files}\n</skill>`;
}

/**
 * Read a file that belongs to a skill. The path comes from the model, so it is confined
 * to the skill's own folder (no "..", absolute paths or symlinks out).
 */
export function readSkillFile(skill: Skill, relativePath: string): string {
  const root = fs.realpathSync(skill.dir);
  const target = path.resolve(root, relativePath);
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path is outside the skill folder.");
  }
  const real = fs.realpathSync(target);
  const realRel = path.relative(root, real);
  if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
    throw new Error("Path is outside the skill folder.");
  }
  const stat = fs.statSync(real);
  if (!stat.isFile()) throw new Error("Not a file.");
  if (stat.size > MAX_SKILL_FILE_BYTES) throw new Error("File is too large to read.");
  return fs.readFileSync(real, "utf8");
}
