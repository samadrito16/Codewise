import { evaluateAnswer, type EvalResult } from "./evaluate.js";
import type { CallJson } from "./llm.js";
import { DIMENSIONS, type DimensionKey, type GoldenSet, type QuestionBankItem } from "./schemas.js";

export interface CaseOutcome {
  id: string;
  label: string;
  mean: number;
  scores: Record<DimensionKey, number>;
  dimensionsInRange: Record<DimensionKey, boolean>;
  meanInRange: boolean;
  flagsOk: boolean;
  pass: boolean;
  notes: string[];
  result: EvalResult;
}

export interface GoldenReport {
  passRate: number;
  dimensionHitRate: Record<DimensionKey, number>;
  /** Mean absolute distance from the midpoint of each expected range. */
  meanAbsoluteErrorToMidpoint: number;
  /** Positive = the evaluator is more generous than the expected ranges (inflation). */
  signedBias: number;
  orderingFailures: string[];
  repairRate: number;
  remainingIssueCount: number;
  passed: boolean;
  outcomes: CaseOutcome[];
}

async function mapPool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, size) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function runGolden(
  call: CallJson,
  golden: GoldenSet,
  bank: QuestionBankItem[],
  opts: { concurrency?: number } = {},
): Promise<GoldenReport> {
  const byId = new Map(bank.map((q) => [q.id, q]));

  const outcomes = await mapPool(golden.cases, opts.concurrency ?? 3, async (c): Promise<CaseOutcome> => {
    const q = byId.get(c.bank_id);
    if (!q) throw new Error(`Golden case ${c.id} references unknown bank id ${c.bank_id}`);
    const result = await evaluateAnswer(call, {
      interviewType: q.type,
      level: c.level,
      question: q.text,
      intent: q.intent,
      signalsGood: q.signals_good,
      redFlags: q.red_flags,
      candidateFacts: c.resume_facts,
      thread: c.answer,
      hintLevel: c.hint_level as 0 | 1 | 2 | 3,
    });
    const scores = Object.fromEntries(DIMENSIONS.map((d) => [d, result.evaluation.dimensions[d].score])) as Record<DimensionKey, number>;
    const dimensionsInRange = Object.fromEntries(
      DIMENSIONS.map((d) => [d, scores[d] >= c.expect.dimensions[d][0] && scores[d] <= c.expect.dimensions[d][1]]),
    ) as Record<DimensionKey, boolean>;
    const meanInRange = result.mean >= c.expect.mean[0] - 1e-9 && result.mean <= c.expect.mean[1] + 1e-9;
    const flags = new Set(result.evaluation.flags);
    const notes: string[] = [];
    if (!c.expect.flags_all.every((f) => flags.has(f))) notes.push(`missing flags: ${c.expect.flags_all.filter((f) => !flags.has(f)).join(", ")}`);
    if (c.expect.flags_any.length > 0 && !c.expect.flags_any.some((f) => flags.has(f))) notes.push(`expected at least one of: ${c.expect.flags_any.join(", ")}`);
    if (c.expect.flags_none.some((f) => flags.has(f))) notes.push(`unexpected flags: ${c.expect.flags_none.filter((f) => flags.has(f)).join(", ")}`);
    const flagsOk = notes.length === 0;
    for (const d of DIMENSIONS) if (!dimensionsInRange[d]) notes.push(`${d}: got ${scores[d]}, expected ${c.expect.dimensions[d][0]}-${c.expect.dimensions[d][1]}`);
    if (!meanInRange) notes.push(`mean ${result.mean.toFixed(2)} outside ${c.expect.mean[0]}-${c.expect.mean[1]}`);
    const pass = flagsOk && meanInRange && DIMENSIONS.every((d) => dimensionsInRange[d]);
    return { id: c.id, label: c.label, mean: result.mean, scores, dimensionsInRange, meanInRange, flagsOk, pass, notes, result };
  });

  const total = outcomes.length;
  const dimensionHitRate = Object.fromEntries(
    DIMENSIONS.map((d) => [d, outcomes.filter((o) => o.dimensionsInRange[d]).length / total]),
  ) as Record<DimensionKey, number>;

  let absSum = 0;
  let signedSum = 0;
  let n = 0;
  for (const o of outcomes) {
    const c = golden.cases.find((x) => x.id === o.id)!;
    for (const d of DIMENSIONS) {
      const mid = (c.expect.dimensions[d][0] + c.expect.dimensions[d][1]) / 2;
      absSum += Math.abs(o.scores[d] - mid);
      signedSum += o.scores[d] - mid;
      n++;
    }
  }

  const mean = new Map(outcomes.map((o) => [o.id, o.mean]));
  const orderingFailures = golden.ordering
    .filter(([hi, lo]) => !((mean.get(hi) ?? -Infinity) > (mean.get(lo) ?? Infinity)))
    .map(([hi, lo]) => `${hi} should score higher than ${lo}`);

  const passRate = outcomes.filter((o) => o.pass).length / total;
  const remainingIssueCount = outcomes.reduce((s, o) => s + o.result.quality.remainingIssues.length, 0);
  return {
    passRate,
    dimensionHitRate,
    meanAbsoluteErrorToMidpoint: absSum / n,
    signedBias: signedSum / n,
    orderingFailures,
    repairRate: outcomes.filter((o) => o.result.quality.repaired).length / total,
    remainingIssueCount,
    passed: passRate >= golden.pass_threshold && orderingFailures.length === 0 && remainingIssueCount === 0,
    outcomes,
  };
}
