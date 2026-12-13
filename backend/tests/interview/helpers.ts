import type { CallJson } from "../../src/ai/interview/llm.js";
import type { Evaluation } from "../../src/ai/interview/schemas.js";

export function makeEval(overrides: Partial<Evaluation> = {}, score = 3, quote = ""): Evaluation {
  const dim = () => ({ score, evidence_quotes: quote ? [quote] : [], reason: "test" });
  return {
    dimensions: { relevance_correctness: dim(), depth_reasoning: dim(), specificity_ownership: dim(), structure_clarity: dim() },
    answer_summary: "summary",
    strengths: [],
    gaps: [],
    interviewer_would_think: "note",
    level_fit: "borderline",
    improved_answer: "A stronger answer with [add your numbers].",
    next_drill: "Do a five-minute drill.",
    flags: [],
    ...overrides,
  };
}

/** A fake CallJson that returns scripted outputs in order and records every call. */
export function scripted(outputs: unknown[]): CallJson & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = [];
  const fn = (async (args: { schema: { parse: (x: unknown) => unknown }; system: string; user: string }) => {
    calls.push({ system: args.system, user: args.user });
    const out = outputs.shift();
    if (out === undefined) throw new Error("scripted outputs exhausted");
    return args.schema.parse(out);
  }) as unknown as CallJson & { calls: { system: string; user: string }[] };
  fn.calls = calls;
  return fn;
}

export function makeTurn(overrides: Record<string, unknown> = {}) {
  return {
    read: { answer_quality: "partial", signals_hit: [], signals_missed: [], candidate_state: "neutral", claim_to_verify: null },
    action: "follow_up",
    probe_type: "depth",
    difficulty_next: "same",
    say: "Okay. What happened when two users did that at the same moment?",
    ...overrides,
  };
}
