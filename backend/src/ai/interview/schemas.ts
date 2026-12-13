import { z } from "zod";

export const InterviewType = z.enum(["intro", "behavioral", "project", "technical", "hr"]);
export type InterviewType = z.infer<typeof InterviewType>;

export const Level = z.enum(["intern", "junior", "mid", "senior"]);
export type Level = z.infer<typeof Level>;

export const DimensionKey = z.enum([
  "relevance_correctness",
  "depth_reasoning",
  "specificity_ownership",
  "structure_clarity",
]);
export type DimensionKey = z.infer<typeof DimensionKey>;
export const DIMENSIONS: readonly DimensionKey[] = DimensionKey.options;

export const Flag = z.enum([
  "non_answer",
  "possible_injection",
  "off_topic",
  "too_short",
  "too_long",
  "hint_dependent",
]);
export type Flag = z.infer<typeof Flag>;

const Score = z.number().int().min(1).max(5);

export const DimensionResult = z.object({
  score: Score,
  evidence_quotes: z.array(z.string()).max(3),
  reason: z.string().min(1),
});

export const EvaluationSchema = z.object({
  dimensions: z.object({
    relevance_correctness: DimensionResult,
    depth_reasoning: DimensionResult,
    specificity_ownership: DimensionResult,
    structure_clarity: DimensionResult,
  }),
  answer_summary: z.string(),
  strengths: z.array(z.object({ point: z.string(), quote: z.string().optional() })).max(3),
  gaps: z.array(z.object({ point: z.string(), what_was_missing: z.string() })).max(3),
  interviewer_would_think: z.string(),
  level_fit: z.enum(["below_bar", "borderline", "meets_bar", "exceeds_bar"]),
  improved_answer: z.string(),
  next_drill: z.string(),
  flags: z.array(Flag),
});
export type Evaluation = z.infer<typeof EvaluationSchema>;

export const Action = z.enum([
  "follow_up",
  "hint",
  "clarify_answer",
  "answer_candidate",
  "next_question",
  "wrap_up",
  "end_interview",
]);
export type Action = z.infer<typeof Action>;

export const AnswerQuality = z.enum(["weak", "partial", "solid", "strong", "not_applicable"]);
export type AnswerQuality = z.infer<typeof AnswerQuality>;

export const TurnSchema = z.object({
  read: z.object({
    answer_quality: AnswerQuality,
    signals_hit: z.array(z.string()),
    signals_missed: z.array(z.string()),
    candidate_state: z.enum(["confident", "nervous", "rambling", "stuck", "evasive", "neutral"]),
    claim_to_verify: z.string().nullable(),
  }),
  action: Action,
  probe_type: z.enum([
    "depth",
    "evidence",
    "ownership",
    "tradeoff",
    "failure",
    "counterfactual",
    "edge_case",
    "verify_claim",
    "simplify",
    "none",
  ]),
  difficulty_next: z.enum(["easier", "same", "harder"]),
  say: z.string().min(1),
});
export type Turn = z.infer<typeof TurnSchema>;

export const QuestionBankItem = z.object({
  id: z.string(),
  type: InterviewType,
  tags: z.array(z.string()).min(1),
  levels: z.array(Level).min(1),
  difficulty: z.number().int().min(1).max(5),
  text: z.string().min(10),
  intent: z.string().min(10),
  signals_good: z.array(z.string()).min(3),
  red_flags: z.array(z.string()).min(1),
  probes: z
    .object({
      depth: z.string().optional(),
      evidence: z.string().optional(),
      tradeoff: z.string().optional(),
      failure: z.string().optional(),
    })
    .refine((p) => Object.values(p).filter(Boolean).length >= 2, "at least two probes required"),
});
export type QuestionBankItem = z.infer<typeof QuestionBankItem>;

const Range = z
  .tuple([z.number().int().min(1).max(5), z.number().int().min(1).max(5)])
  .refine(([a, b]) => a <= b, "range min must be <= max");

export const GoldenCase = z.object({
  id: z.string(),
  label: z.string(),
  bank_id: z.string(),
  level: Level,
  resume_facts: z.array(z.string()),
  hint_level: z.number().int().min(0).max(3),
  answer: z.string().min(1),
  expect: z.object({
    dimensions: z.object({
      relevance_correctness: Range,
      depth_reasoning: Range,
      specificity_ownership: Range,
      structure_clarity: Range,
    }),
    mean: z.tuple([z.number().min(1).max(5), z.number().min(1).max(5)]),
    flags_all: z.array(Flag).default([]),
    flags_any: z.array(Flag).default([]),
    flags_none: z.array(Flag).default([]),
  }),
});
export type GoldenCase = z.infer<typeof GoldenCase>;

export const GoldenSet = z.object({
  version: z.number(),
  pass_threshold: z.number().min(0).max(1),
  ordering: z.array(z.tuple([z.string(), z.string()])),
  cases: z.array(GoldenCase).min(1),
});
export type GoldenSet = z.infer<typeof GoldenSet>;

export const PersonaSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  best_for: z.array(InterviewType).min(1),
  pressure: z.number().int().min(1).max(5),
  pace: z.enum(["slow", "medium", "fast"]),
  voice_style: z.string(),
  acknowledgements: z.array(z.string()).min(2),
  habits: z.array(z.string()).min(1),
  opening_style: z.string(),
  closing_style: z.string(),
  sample_lines: z.array(z.string()).min(2),
  avoid: z.array(z.string()),
});
export type Persona = z.infer<typeof PersonaSchema>;
