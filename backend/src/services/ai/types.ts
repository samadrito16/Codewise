import type { UserPlan } from '../../types/index.js';

export type AiProviderName = 'gemini' | 'groq';
export type ModelTier = 'small' | 'mid' | 'frontier';
export type HintLevel = 0 | 1 | 2 | 3 | 4;
export type AiLocale = 'en' | 'bn' | 'hi';

export const AI_MODES = ['learn', 'fix', 'find_bug', 'repo_fix', 'mastery',
  'editor', 'debrief', 'concept', 'live_coach', 'autocomplete',
  'counterexample', 'adaptive_coach'] as const;
export type AiMode = typeof AI_MODES[number];

export interface AiDryRunRow {
  step: string;
  state: string;
  note?: string;
}

export interface AiCounterexampleInsight {
  input: string;
  expected: string;
  actual: string;
  reason: string;
  verified: boolean;
  dryRunRows?: AiDryRunRow[];
}

export interface AiTraceMarker {
  stepIndex?: number;
  line: number;
  label: string;
  detail?: string;
}

export interface AiComplexityComparison {
  userBigO: string;
  targetBigO: string;
  summary: string;
}

export interface AiStructuredInsights {
  counterexample?: AiCounterexampleInsight;
  traceMarkers?: AiTraceMarker[];
  complexityComparison?: AiComplexityComparison;
  recommendedProblemIds?: string[];
}

export type CacheStatus = 'miss' | 'exact_hit' | 'semantic_hit' | 'pregenerated' | 'canned_refusal';

export interface ServerFacts {
  userId: string;
  catalogUserId: string;
  userPlan: UserPlan;
  isAuthenticated: boolean;
  isAdmin: boolean;
  mode: AiMode;
  problemId?: string;
  problemOwner?: 'practice' | 'daily' | 'interview' | 'contest' | 'mastery' | 'review';
  contestId?: string;
  roundId?: string;
  integrityLock: boolean;
  integrityReason?: string;
  allowedHintLevel: HintLevel;
  requestedHintLevel?: HintLevel;
  effectiveHintLevel: HintLevel;
  isAssisted: boolean;
  masteryDiagnosed?: boolean;
  locale: AiLocale;
  language?: string;
  policyVersion: string;
  submissionCount: number;
  failedSubmissionCount: number;
  hasSolved: boolean;
  minutesOnProblem: number;
}

export interface AiPolicyVersionRecord {
  version: string;
  contentSha256: string;
  createdAt: string;
}

export interface AiUsageRecord {
  id: string;
  userId: string;
  sessionId?: string;
  feature: AiMode | 'safety_event';
  provider: AiProviderName | 'none';
  model: string;
  tier: ModelTier | 'none';
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costMicroUsd: number;
  cacheStatus: CacheStatus;
  verified: boolean | null;
  escalated: boolean;
  ruleIds: string[];
  policyVersion: string;
  latencyMs: number;
  createdAt: string;
}

export interface AiQuotaRecord {
  userId: string;
  periodStart: string; // YYYY-MM-01
  creditsLimit: number;
  creditsUsed: number;
}

export interface CreditReservationResult {
  allowed: boolean;
  limit: number;
  used: number;
  remaining: number;
  periodStart: string;
}

export interface AiCacheEntry {
  key: string;
  response: Record<string, unknown>;
  policyVersion: string;
  hits: number;
  expiresAt: string;
}

export interface ProblemHintRecord {
  problemId: string;
  level: 0 | 1 | 2 | 3;
  locale: AiLocale;
  body: string;
  reviewedBy: string | null;
  updatedAt: string;
}

export interface ConceptCacheEntry {
  id: string;
  question: string;
  embedding: number[];
  answer: string;
  locale: AiLocale;
  policyVersion: string;
  expiresAt: string;
  similarity?: number;
}

export interface AiFeedbackRecord {
  id: string;
  userId: string;
  usageId?: string;
  feature: string;
  problemId?: string;
  rating: 'up' | 'down' | 'flag';
  reason?: string;
  status: 'open' | 'reviewed' | 'converted_to_test' | 'dismissed';
  createdAt: string;
}

export interface AiRuntimeFlags {
  globalEnabled: boolean;
  disabledModes: Partial<Record<AiMode, boolean>>;
  dailySpendCapMicroUsd: number;
  canaryPercent: number;
}

export interface AiTelemetrySummary {
  totalRequests: number;
  totalCostMicroUsd: number;
  todayCostMicroUsd: number;
  cacheHits: Record<CacheStatus, number>;
  escalationCount: number;
  cachedInputTokens: number;
  byFeature: Record<string, { requests: number; costMicroUsd: number }>;
}

export type AiReport = Omit<AiFeedbackRecord, 'userId' | 'rating'> & {
  rating: 'down' | 'flag';
  usage?: Pick<AiUsageRecord, 'sessionId' | 'provider' | 'model' | 'cacheStatus' | 'ruleIds' | 'policyVersion' | 'createdAt'>;
};
