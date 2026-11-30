import fs from "node:fs";
import { config } from "./config";
import type { Skill } from "./skills";

export type Viewer = { name: string; login: string };

/**
 * The system prompt for one request: the team's instructions from prompts/system.md, the skills
 * list and limits, then today's date and who is asking. Read on every request, so edits to the
 * file or the skills folder apply to the next message.
 *
 * The parts that are the same for everyone come first. Ollama reuses its work on a prompt's
 * unchanged beginning, which saves the most time on a CPU.
 */
export function buildSystemPrompt(skills: Skill[], viewer: Viewer, now = new Date()): string {
  const instructions = fs.readFileSync(config.systemPromptFile, "utf8").replaceAll("{{ORG_NAME}}", config.orgName).trim();

  const date = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: config.timeZone,
  }).format(now);

  const skillLines = skills.length
    ? skills.map((s) => `- ${s.name}: ${s.description}`).join("\n")
    : "- (No skills are installed yet.)";

  return [
    instructions,
    "",
    "## Context",
    "",
    "Skills available (load one with load_skill before using it):",
    skillLines,
    "",
    `For each answer you can search up to ${config.maxSearches} times and read up to ${config.maxPageReads} pages, so choose carefully.`,
    `Today's date is ${date} (${config.timeZone}). Your own knowledge stops at your training date, so search for anything recent.`,
    `You are helping ${viewer.name} (GitHub @${viewer.login}), a member of the ${config.orgName} team.`,
  ].join("\n");
}
