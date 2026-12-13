import { PersonaSchema, type Persona } from "./schemas.js";
import { readJson } from "./template.js";

export function loadPersonas(): Persona[] {
  return PersonaSchema.array().parse(readJson("data/interview/personas.json"));
}

export function getPersona(id: string): Persona {
  const p = loadPersonas().find((x) => x.id === id);
  if (!p) throw new Error(`Unknown persona: ${id}`);
  return p;
}

/** Renders the persona into the text block that goes into the interviewer prompt. */
export function renderPersona(p: Persona): string {
  return [
    "# YOUR PERSONA",
    `Style: ${p.voice_style}`,
    `Pressure level: ${p.pressure} out of 5. Pace: ${p.pace}.`,
    `Acknowledgements you may use, sparingly: ${p.acknowledgements.join(" ")}`,
    "Habits:",
    ...p.habits.map((h) => `- ${h}`),
    `How you open: ${p.opening_style}`,
    `How you close: ${p.closing_style}`,
    `Flavour lines (tone only, never reuse verbatim): ${p.sample_lines.join(" | ")}`,
    p.avoid.length ? `Never: ${p.avoid.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
