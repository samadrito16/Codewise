import { z } from 'zod';
import { AppError } from '../../../middleware/errorHandler.js';
import type { ModelRouter } from '../providers/router.js';
import type { AiMessage, GenerateResult } from '../providers/types.js';
import type { ModelTier } from '../types.js';

const safeStr = (fallback = '') =>
  z.preprocess((v) => (v === null || v === undefined ? fallback : String(v)), z.string());

const stringList = z.preprocess((val) => {
  if (Array.isArray(val)) return val.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (typeof val === 'string') return val.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  return [];
}, z.array(z.string()));

const bulletList = z.preprocess((val) => {
  if (Array.isArray(val)) return val.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (typeof val === 'string') {
    return val.split(/\n+/).map((s) => s.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
  }
  return [];
}, z.array(z.string()));

export const ParsedResumeSchema = z.object({
  name: safeStr('Candidate'),
  summary: z.preprocess((v) => (v === undefined || v === '' ? null : v === null ? null : String(v)), z.string().nullable()).default(null),
  experience: z.array(z.object({
    company: safeStr(''),
    title: safeStr(''),
    dates: safeStr(''),
    bullets: bulletList.default([]),
  })).default([]),
  projects: z.array(z.object({
    name: safeStr(''),
    tech: stringList.default([]),
    bullets: bulletList.default([]),
  })).default([]),
  skills: stringList.default([]),
});

export type ParsedResume = z.infer<typeof ParsedResumeSchema>;

export const TailoredResumeSchema = ParsedResumeSchema.omit({ name: true });
export type TailoredResume = z.infer<typeof TailoredResumeSchema>;

export const InterviewDebriefAnalysisSchema = z.object({
  focusAreas: stringList.pipe(z.array(z.string()).min(1).max(12)),
  prepGuidance: z.string().trim().min(10).max(5000),
});
export type InterviewDebriefAnalysis = z.infer<typeof InterviewDebriefAnalysisSchema>;

export const ResumeAnalysisSchema = z.object({
  ats_score: z.coerce.number().min(0).max(100),
  section_feedback: z.array(z.object({
    section: safeStr('General'),
    issues: bulletList.default([]),
    suggestions: bulletList.default([]),
  })).default([]),
  bullet_rewrites: z.array(z.object({
    original: safeStr(''),
    improved: safeStr(''),
    why: safeStr(''),
  })).default([]),
  missing_sections: stringList.default([]),
  jd_match: z.object({
    score: z.coerce.number().min(0).max(100),
    matched_keywords: stringList.default([]),
    missing_keywords: stringList.default([]),
  }).nullable().default(null),
  top_priorities: bulletList.pipe(z.array(z.string()).min(1).max(5)),
});

export type ResumeAnalysis = z.infer<typeof ResumeAnalysisSchema>;

export const InterviewPhaseSchema = z.enum([
  'warmup',
  'resume_deep_dive',
  'technical_depth',
  'behavioral_ownership',
  'candidate_qa',
]);

export type InterviewPhase = z.infer<typeof InterviewPhaseSchema>;

export const PlannedQuestionSchema = z.object({
  id: z.number().int().min(1),
  text: z.string().min(5),
  phase: InterviewPhaseSchema,
  category: z.enum(['resume_based', 'role_based', 'behavioral', 'system_design', 'candidate_qa']),
  what_good_looks_like: z.string().min(3),
  max_followups: z.number().int().min(0).max(3).default(2),
});

export type PlannedQuestion = z.infer<typeof PlannedQuestionSchema>;

export const InterviewPlanSchema = z.object({
  opening_greeting: z.string().min(5),
  questions: z.array(PlannedQuestionSchema).min(4).max(32),
});

export type InterviewPlan = z.infer<typeof InterviewPlanSchema>;

export const TurnDecisionSchema = z.object({
  action: z.enum(['follow_up', 'next_question', 'end_interview']),
  message: z.string().min(3),
  reason: z.string().default(''),
});

export type TurnDecision = z.infer<typeof TurnDecisionSchema>;

export const AnswerEvaluationSchema = z.object({
  scores: z.object({
    relevance: z.number().int().min(1).max(10).nullable(),
    structure: z.number().int().min(1).max(10).nullable(),
    specificity: z.number().int().min(1).max(10).nullable(),
    clarity: z.number().int().min(1).max(10).nullable(),
  }),
  strengths: z.array(z.string()).max(4).default([]),
  gaps: z.array(z.string()).default([]),
  evidence_quotes: z.array(z.string()).max(12).default([]),
  improved_answer: z.string().min(10).nullable(),
});

export interface TranscriptEvidence {
  messageId: string;
  start: number;
  end: number;
  kind: 'quote' | 'answer';
}

export type AnswerEvaluation = z.infer<typeof AnswerEvaluationSchema> & {
  practiceSkills?: { correctness: number | null; depth: number | null };
  interviewerNote?: string;
  scoreEvidence?: Record<keyof z.infer<typeof AnswerEvaluationSchema>['scores'], TranscriptEvidence[]>;
};

export const FinalReportSchema = z.object({
  overall_score: z.number().min(0).max(10).nullable(),
  hire_signal: z.enum(['strong_hire', 'hire', 'lean_hire', 'lean_no_hire', 'no_hire']).nullable(),
  coaching_verified: z.literal(true).optional(),
  evidence_status: z.enum(['ready', 'insufficient_evidence']).optional(),
  summary: z.string().min(10),
  top_strengths: z.array(z.string()).max(4),
  top_improvements: z.array(z.string()).max(4),
  practice_next: z.string().min(5),
});

export type FinalReport = z.infer<typeof FinalReportSchema>;

export const GitHubProfileSummarySchema = z.object({
  username: z.string().min(1),
  bio: z.string().nullable(),
  company: z.string().nullable(),
  publicRepos: z.number().int().min(0),
  repos: z.array(z.object({
    name: z.string(),
    description: z.string().nullable(),
    language: z.string().nullable(),
    stars: z.number().int().min(0),
    topics: z.array(z.string()),
    readmeExcerpt: z.string(),
  })),
  status: z.enum(['ok', 'unavailable']),
  warning: z.string().optional(),
});

export type GitHubProfileSummary = z.infer<typeof GitHubProfileSummarySchema>;

export const LinkedInProfileSummarySchema = z.object({
  status: z.enum(['ok', 'blocked']),
  url: z.string(),
  summary: z.string().nullable(),
  message: z.string(),
});

export type LinkedInProfileSummary = z.infer<typeof LinkedInProfileSummarySchema>;

export const LiveTranscriptTurnSchema = z.object({
  role: z.enum(['interviewer', 'candidate']),
  content: z.string().trim().min(1).max(4000),
  timestamp: z.number().optional(),
});

export type LiveTranscriptTurn = z.infer<typeof LiveTranscriptTurnSchema>;

export interface LlmCallMetrics {
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  provider: GenerateResult['provider'];
  model: string;
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('Response was not valid JSON');
  }
}

export async function callGeminiJsonWithRetry<T>(
  router: ModelRouter,
  params: {
    tier: ModelTier;
    systemStaticPrefix: string;
    dynamicMessages: AiMessage[];
    maxOutputTokens: number;
    temperature: number;
    schema: z.ZodType<T, z.ZodTypeDef, unknown>;
    jsonSchema?: Record<string, unknown>;
    label: string;
  },
): Promise<{ data: T; metrics: LlmCallMetrics }> {
  let totalInput = 0;
  let totalOutput = 0;
  let totalCost = 0;
  let lastProvider: GenerateResult['provider'] = 'gemini';
  let lastModel = '';
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    const messages: AiMessage[] = attempt === 0
      ? params.dynamicMessages
      : [
          ...params.dynamicMessages,
          {
            role: 'user',
            content: `Your previous response failed JSON schema validation (${lastError instanceof Error ? lastError.message : 'invalid schema'}). Return ONLY a valid JSON object matching the exact schema, with arrays for list fields and no markdown fences.`,
          },
        ];

    const res = await router.generateWithFailover({
      tier: params.tier,
      systemStaticPrefix: params.systemStaticPrefix,
      dynamicMessages: messages,
      maxOutputTokens: params.maxOutputTokens,
      temperature: params.temperature,
      jsonSchema: params.jsonSchema,
    });

    totalInput += res.inputTokens;
    totalOutput += res.outputTokens;
    totalCost += res.costMicroUsd;
    lastProvider = res.provider;
    lastModel = res.model;

    try {
      const parsed = extractJsonObject(res.text);
      const validated = params.schema.parse(parsed);
      return {
        data: validated,
        metrics: {
          inputTokens: totalInput,
          outputTokens: totalOutput,
          costMicroUsd: totalCost,
          provider: lastProvider,
          model: lastModel,
        },
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw new AppError(
    `AI ${params.label} returned an unexpected format. Please try again. (${lastError instanceof Error ? lastError.message : String(lastError)})`,
    502,
    'AI_INVALID_JSON',
  );
}
