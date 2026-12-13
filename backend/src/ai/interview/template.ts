import { readFileSync } from "node:fs";
import { join } from "node:path";

export const ROOT = process.cwd();

/** The placeholders each prompt file must contain. Tests fail if a prompt and this list drift apart. */
export const PROMPT_VARS = {
  interviewer: [
    "candidate_profile",
    "company_context",
    "interview_type",
    "job_description",
    "language",
    "level",
    "memory",
    "persona_block",
    "persona_name",
    "persona_title",
    "plan",
    "role",
    "state",
  ],
  planner: ["duration_minutes", "interview_type", "language", "level", "role"],
  evaluator: ["interview_type", "level", "rubric"],
  critic: ["level", "rubric"],
  report: ["level", "role"],
} as const;

export type PromptName = keyof typeof PROMPT_VARS;

const FILES: Record<PromptName, string> = {
  interviewer: "interviewer.system.md",
  planner: "planner.md",
  evaluator: "evaluator.md",
  critic: "critic.md",
  report: "report.md",
};

export function readPromptFile(name: PromptName): string {
  return readFileSync(join(ROOT, "src", "ai", "prompts", FILES[name]), "utf8");
}

export function readRubric(): string {
  return readFileSync(join(ROOT, "src", "ai", "rubrics", "rubrics.md"), "utf8");
}

export function readJson<T = unknown>(relativePath: string): T {
  return JSON.parse(readFileSync(join(ROOT, relativePath), "utf8")) as T;
}

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function findPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1] as string))].sort();
}

/** Single-pass fill: inserted values are never re-scanned, so user text containing {{x}} stays inert. */
export function fill(name: PromptName, vars: Record<string, unknown>): string {
  const missing = PROMPT_VARS[name].filter((k) => !(k in vars));
  if (missing.length) throw new Error(`Missing prompt vars for "${name}": ${missing.join(", ")}`);
  return readPromptFile(name).replace(PLACEHOLDER, (_m, key: string) => {
    const v = vars[key];
    return typeof v === "string" ? v : JSON.stringify(v ?? null, null, 2);
  });
}
