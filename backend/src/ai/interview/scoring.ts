import type { DimensionKey, Evaluation, Flag, InterviewType } from "./schemas.js";
import { DIMENSIONS } from "./schemas.js";

/** Weights per interview type. Each row sums to 1. */
export const WEIGHTS: Record<InterviewType, Record<DimensionKey, number>> = {
  behavioral: { relevance_correctness: 0.2, depth_reasoning: 0.2, specificity_ownership: 0.35, structure_clarity: 0.25 },
  project: { relevance_correctness: 0.2, depth_reasoning: 0.3, specificity_ownership: 0.3, structure_clarity: 0.2 },
  technical: { relevance_correctness: 0.4, depth_reasoning: 0.3, specificity_ownership: 0.1, structure_clarity: 0.2 },
  hr: { relevance_correctness: 0.25, depth_reasoning: 0.15, specificity_ownership: 0.25, structure_clarity: 0.35 },
  intro: { relevance_correctness: 0.25, depth_reasoning: 0.15, specificity_ownership: 0.25, structure_clarity: 0.35 },
};

export const BANDS: { min: number; label: string }[] = [
  { min: 85, label: "Interview-ready" },
  { min: 70, label: "Strong" },
  { min: 50, label: "Developing" },
  { min: 30, label: "Needs work" },
  { min: 0, label: "Not ready yet" },
];

/** Unweighted mean of the four dimension scores (1-5). */
export function meanScore(dims: Evaluation["dimensions"]): number {
  return DIMENSIONS.reduce((sum, d) => sum + dims[d].score, 0) / DIMENSIONS.length;
}

/** Caps applied for flagged answers, so a flattering model cannot lift a non-answer. */
export function flagCap(flags: Flag[]): number {
  let cap = 100;
  if (flags.includes("non_answer") || flags.includes("possible_injection")) cap = Math.min(cap, 10);
  if (flags.includes("off_topic")) cap = Math.min(cap, 30);
  if (flags.includes("too_short")) cap = Math.min(cap, 35);
  return cap;
}

/** Weighted overall score, 0-100, computed in code (never by the model). */
export function overallScore(dims: Evaluation["dimensions"], type: InterviewType, flags: Flag[] = []): number {
  const w = WEIGHTS[type];
  const weighted = DIMENSIONS.reduce((sum, d) => sum + dims[d].score * w[d], 0);
  const raw = ((weighted - 1) / 4) * 100;
  return Math.round(Math.min(raw, flagCap(flags)));
}

export function bandFor(score: number): string {
  return (BANDS.find((b) => score >= b.min) ?? BANDS[BANDS.length - 1]!).label;
}

export function sessionScore(items: { overall: number; weight?: number }[]): number {
  const total = items.reduce((s, i) => s + (i.weight ?? 1), 0);
  if (total === 0) return 0;
  return Math.round(items.reduce((s, i) => s + i.overall * (i.weight ?? 1), 0) / total);
}
