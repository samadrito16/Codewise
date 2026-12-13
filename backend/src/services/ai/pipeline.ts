import crypto from 'node:crypto';
import { config } from '../../config.js';
import { db } from '../../db/database.js';
import { findCatalogProblem } from '../../data/questionCatalog.js';
import { verifyReviewRepository, type ReviewExecutor } from '../review/isolatedVerification.js';
import {
  CANNED_REFUSALS,
  MODE_CREDIT_COSTS,
  MODE_MAX_OUTPUT_TOKENS,
  type AiRuleId,
} from '../../ai/constitution.js';
import { buildContextPrompt, computeExactCacheKey } from './contextBuilder.js';
import { buildStudioBrief, getStudioChallenge, masteryPatternTerms } from './catalogLoader.js';
import { applyStudioEdits, buildStudioFileContext, getStudioWorkspace, parseStudioAnswer, STUDIO_ANSWER_SCHEMA,
  type StudioEdit, type StudioFile } from './studioEdits.js';
import {
  classifyInputDeterministic,
  makeCanaryToken,
  maskSecretsAndPii,
  runOutputGate,
} from './gates.js';
import {
  clampReasoningEffortForModel,
  defaultModelRouter,
  ModelRouter,
  resolveChatModelSelection,
  selectReasoningEffort,
  selectTierForRequest,
  type AiChatModelId,
} from './providers/router.js';
import type { ReasoningEffort } from './providers/types.js';
import { AppError } from '../../middleware/errorHandler.js';
import { currentBillingPeriodStart, getAiRepository, type AiRepository } from './repository.js';
import { loadServerFacts } from './serverFacts.js';
import { resolveLocale } from './languages.js';
import { canShareConceptQuestion, conceptCacheVersion, CONCEPT_SIMILARITY_THRESHOLD, limitConceptAnswer,
  verifyConceptMatch } from './conceptCache.js';
import {
  checkSolutionLeak,
  FIX_RESPONSE_SCHEMA,
  parseFixResponse,
  runPreflightDiagnosis,
  verifyFixPatch,
  type SandboxRunnerFn,
} from './verifier.js';
import type { AiMode, AiStructuredInsights, AiTraceMarker, CacheStatus, HintLevel, ServerFacts } from './types.js';
import type { PublicUser } from '../../types/index.js';
import { synthesizeAndVerifyCounterexample } from './counterexample.js';

export interface AiPipelineInput {
  user?: PublicUser | null;
  catalogUserId: string;
  mode: AiMode;
  prompt: string;
  problemId?: string;
  contestId?: string;
  roundId?: string;
  gradeReceipt?: string;
  completionReceipt?: string;
  requestedHintLevel?: HintLevel;
  confirmAssistedReveal?: boolean;
  studioTask?: 'clue' | 'hint' | 'drill' | 'benchmark' | 'patch';
  drillLine?: number;
  files?: StudioFile[];
  code?: string;
  language?: string;
  logs?: string;
  failureSignature?: string;
  repoSlices?: string;
  model?: AiChatModelId;
  deeperReasoning?: boolean;
  reasoningEffort?: ReasoningEffort;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal?: AbortSignal;
  onDelta?: (chunk: string) => void;
  nowMs?: number;
}

export interface AiPipelineResult {
  status: number;
  ok: boolean;
  text: string;
  suggestedCode?: string | null;
  suggestedEdits?: StudioEdit[] | null;
  insights?: AiStructuredInsights;
  sources?: Array<{ title: string; path: string }>;
  cacheStatus: CacheStatus;
  verified: boolean | null;
  escalated?: boolean;
  isAssisted: boolean;
  allowedHintLevel: HintLevel;
  effectiveHintLevel: HintLevel;
  maskedSecrets: string[];
  ruleIds: AiRuleId[];
  policyVersion: string;
  usageId?: string;
  model?: string;
  credits?: {
    limit: number;
    used: number;
    remaining: number;
  };
  degraded?: boolean;
}

export interface PipelineDeps {
  repo?: AiRepository;
  router?: ModelRouter;
  sandboxRunner?: SandboxRunnerFn;
  reviewExecutor?: ReviewExecutor;
}

const inFlightRequests = new Map<string, Promise<AiPipelineResult>>();

export async function emitTextStream(
  text: string,
  onDelta?: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!onDelta || !text) return;
  const tokens = text.match(/\S+\s*|\s+/g) ?? [text];
  const groupSize = Math.max(1, Math.ceil(tokens.length / 22));
  for (let i = 0; i < tokens.length; i += groupSize) {
    if (signal?.aborted) return;
    onDelta(tokens.slice(i, i + groupSize).join(''));
    if (i + groupSize < tokens.length) {
      await new Promise((resolve) => setTimeout(resolve, 12));
    }
  }
}

export function getCreditLimitForFacts(facts: ServerFacts): number {
  if (!facts.isAuthenticated) return config.ai.monthlyCredits.guest;
  return config.ai.monthlyCredits[facts.userPlan] ?? config.ai.monthlyCredits.free;
}

export function buildSanitizedProblemBrief(problemId: string | undefined): string | undefined {
  if (!problemId) return undefined;
  const prob = findCatalogProblem(problemId);
  if (!prob) return undefined;
  // Strictly exclude hidden test cases, referenceCode, and locked editorials
  const visibleExamples = prob.examples
    .slice(0, 2)
    .map((ex, i) => `Example ${i + 1}: Input: ${ex.input} -> Output: ${ex.output}`)
    .join('\n');
  return [
    `Problem: ${prob.title} (${prob.difficulty})`,
    `Description: ${prob.description}`,
    visibleExamples ? `Visible Examples:\n${visibleExamples}` : '',
    prob.constraints.length ? `Constraints:\n- ${prob.constraints.join('\n- ')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildResponseInsights(
  mode: AiMode,
  text: string,
  _logs?: string,
): AiStructuredInsights | undefined {
  const traceMarkers: AiTraceMarker[] = [];
  const lineMatches = [...text.matchAll(/\b(?:line|L)\s*(\d{1,4})(?:\s*\((?:step\s*(\d{1,4}))\))?/gi)];
  const seenLines = new Set<number>();
  for (const match of lineMatches) {
    const line = Number(match[1]);
    if (!Number.isFinite(line) || line <= 0 || seenLines.has(line)) continue;
    seenLines.add(line);
    const stepIndex = match[2] ? Math.max(0, Number(match[2]) - 1) : undefined;
    traceMarkers.push({
      line,
      stepIndex,
      label: stepIndex !== undefined ? `Step ${stepIndex + 1} · Line ${line}` : `Line ${line}`,
    });
    if (traceMarkers.length >= 4) break;
  }

  let complexityComparison: AiStructuredInsights['complexityComparison'];
  if (mode === 'mastery' || mode === 'learn' || mode === 'fix') {
    const bigOs = [...new Set([...text.matchAll(/\bO\([^)\n]{1,24}\)/g)].map(m => m[0]))];
    if (bigOs.length >= 2) {
      complexityComparison = {
        userBigO: bigOs[0],
        targetBigO: bigOs[1],
        summary: `Comparing ${bigOs[0]} against ${bigOs[1]}`,
      };
    }
  }

  if (!traceMarkers.length && !complexityComparison) return undefined;
  return {
    ...(traceMarkers.length ? { traceMarkers } : {}),
    ...(complexityComparison ? { complexityComparison } : {}),
  };
}

export async function executeAiRequest(
  input: AiPipelineInput,
  deps: PipelineDeps = {},
): Promise<AiPipelineResult> {
  const startedAt = Date.now();
  const repo = deps.repo ?? getAiRepository();
  const router = deps.router ?? defaultModelRouter;
  const sessionId = crypto.randomUUID();
  const canRunSandbox = Boolean(deps.sandboxRunner || config.onlineCompilerApiKey);

  // Step 1 & 2: Authoritative ServerFacts (mode, integrityLock, plan, hint level)
  const facts = await loadServerFacts({
    user: input.user,
    catalogUserId: input.catalogUserId,
    mode: input.mode,
    problemId: input.problemId,
    contestId: input.contestId,
    roundId: input.roundId,
    gradeReceipt: input.gradeReceipt,
    completionReceipt: input.completionReceipt,
    requestedHintLevel: input.studioTask === 'clue' ? 0 : input.requestedHintLevel,
    confirmAssistedReveal: input.confirmAssistedReveal,
    language: input.language,
    nowMs: input.nowMs,
  });
  facts.locale = resolveLocale(input.prompt, input.history);

  // Fail closed on proctored integrity lock before anything else (Rule N2)
  if (facts.integrityLock) {
    const reply = facts.integrityReason || CANNED_REFUSALS.integrity;
    await repo.recordUsage({
      userId: facts.userId,
      sessionId,
      feature: facts.mode,
      provider: 'none',
      model: 'canned_guard',
      tier: 'none',
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      costMicroUsd: 0,
      cacheStatus: 'canned_refusal',
      verified: null,
      escalated: false,
      ruleIds: ['N2'],
      policyVersion: facts.policyVersion,
      latencyMs: Date.now() - startedAt,
    });
    return {
      status: 403,
      ok: false,
      text: reply,
      cacheStatus: 'canned_refusal',
      verified: null,
      isAssisted: false,
      allowedHintLevel: 0,
      effectiveHintLevel: 0,
      maskedSecrets: [],
      ruleIds: ['N2'],
      policyVersion: facts.policyVersion,
    };
  }

  if ((input.reasoningEffort || input.deeperReasoning) && (!facts.isAuthenticated || facts.userPlan === 'free')) {
    throw new AppError(
      'Reasoning depth selection is available on Pro and Premium plans.',
      403,
      'PLAN_UPGRADE_REQUIRED',
    );
  }

  const studio = getStudioChallenge(facts.problemId);
  const studioModes = new Set<AiMode>(['mastery', 'find_bug', 'repo_fix']);
  const modeMatchesStudio = studio?.owner === 'mastery' ? input.mode === 'mastery' || input.mode === 'fix'
    : studio?.owner === 'review' ? input.mode === 'find_bug' || input.mode === 'repo_fix'
    : !studioModes.has(input.mode);
  function declineStudio(status: number, text: string): AiPipelineResult {
    return {
      status, text, ok: false, cacheStatus: 'canned_refusal', verified: null, maskedSecrets: [], ruleIds: [],
      isAssisted: facts.isAssisted, allowedHintLevel: facts.allowedHintLevel,
      effectiveHintLevel: facts.effectiveHintLevel, policyVersion: facts.policyVersion,
    };
  }
  function activeSessionRefusal(): AiPipelineResult | undefined {
    if (!db.hasActiveAiProctorSession(facts.catalogUserId, input.nowMs ?? Date.now())) return;
    return { ...declineStudio(403, 'Finish your active proctored session before requesting AI help.'),
      effectiveHintLevel: 0, allowedHintLevel: 0, isAssisted: false, ruleIds: ['N2'] };
  }
  if (!modeMatchesStudio) return declineStudio(404, 'This coaching mode is unavailable for the selected problem.');
  if (facts.problemId && facts.mode === 'concept') {
    return declineStudio(400, 'Ask a general question or open the coach for this problem.');
  }
  if (studio?.owner === 'mastery' && !facts.masteryDiagnosed
    && (input.mode === 'fix' || input.studioTask === 'drill' || input.studioTask === 'benchmark')) {
    return declineStudio(409, 'Complete the pattern diagnosis to unlock coaching for this activity.');
  }
  if (input.mode === 'repo_fix' && facts.allowedHintLevel < 2) {
    return declineStudio(409, 'Repository fixes unlock with the second hint level.');
  }
  const drillBlank = studio?.owner === 'mastery' && input.studioTask === 'drill'
    ? studio.entry.drillBlanks.find(blank => blank.line === input.drillLine) : undefined;
  if (input.studioTask === 'drill' && (!drillBlank || !input.code?.trim())) {
    return declineStudio(400, 'Select a drill blank and enter an attempt before requesting feedback.');
  }
  const repository = studio && studio.owner !== 'mastery' ? studio : undefined;
  const workspace = repository ? getStudioWorkspace(repository, input.files ?? []) : undefined;
  const proposesEdits = input.mode === 'repo_fix';
  if (workspace === null || (proposesEdits && (!workspace?.length || input.files?.length !== workspace.length))) {
    return declineStudio(400, 'Upload the current editable project files before requesting a patch.');
  }
  const outputOptions = {
    canaries: facts.problemId ? [makeCanaryToken(facts.problemId)] : [],
    masteryAvoidKeywords: studio?.owner === 'mastery' ? masteryPatternTerms(studio.entry) : undefined,
    reviewPlantedBugs: studio?.owner === 'review' ? studio.entry.plantedBugs : undefined,
  };

  // Step 3: Input gate — mask secrets/PII, then deterministic rules
  const maskedPrompt = maskSecretsAndPii(input.prompt);
  const maskedCode = maskSecretsAndPii(input.code || '');
  const maskedLogs = maskSecretsAndPii(input.logs || '');
  const maskedRepo = maskSecretsAndPii(repository && workspace
    ? buildStudioFileContext(repository, workspace) : studio ? '' : input.repoSlices || '');
  const maskedHistory = (input.history || []).map(turn => ({
    role: turn.role,
    ...maskSecretsAndPii(turn.content),
  }));
  const maskedSecrets = [
    ...new Set([
      ...maskedPrompt.maskedSecrets,
      ...maskedCode.maskedSecrets,
      ...maskedLogs.maskedSecrets,
      ...maskedRepo.maskedSecrets,
      ...maskedHistory.flatMap(turn => turn.maskedSecrets),
    ]),
  ];

  const verdict = classifyInputDeterministic(
    maskedPrompt.maskedText, [maskedCode.maskedText, maskedRepo.maskedText, maskedLogs.maskedText,
      ...maskedHistory.map(turn => turn.maskedText)].filter(Boolean).join('\n'), facts,
  );
  if (verdict.action !== 'allow') {
    const reply = verdict.cannedReply || CANNED_REFUSALS.off_topic;
    await repo.recordUsage({
      userId: facts.userId,
      sessionId,
      feature: verdict.action === 'crisis' ? 'safety_event' : facts.mode,
      provider: 'none',
      model: 'canned_guard',
      tier: 'none',
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      costMicroUsd: 0,
      cacheStatus: 'canned_refusal',
      verified: null,
      escalated: false,
      ruleIds: verdict.ruleIds,
      policyVersion: facts.policyVersion,
      latencyMs: Date.now() - startedAt,
    });
    return {
      status: 200,
      ok: true,
      text: reply,
      cacheStatus: 'canned_refusal',
      verified: null,
      isAssisted: facts.isAssisted,
      allowedHintLevel: facts.allowedHintLevel,
      effectiveHintLevel: facts.effectiveHintLevel,
      maskedSecrets,
      ruleIds: verdict.ruleIds,
      policyVersion: facts.policyVersion,
    };
  }

  // Check runtime kill switches & daily spend circuit-breaker
  const flags = await repo.getRuntimeFlags();
  if (flags.disabledModes[facts.mode]) return declineStudio(503, 'This coaching mode is temporarily paused.');
  const todaySpend = await repo.getTodaySpendMicroUsd();
  const modeDisabled = !config.ai.enabled || !flags.globalEnabled;
  const spendCapReached = todaySpend >= flags.dailySpendCapMicroUsd;

  const storedHint = facts.problemId && facts.effectiveHintLevel < 4
    && (facts.mode === 'learn' || (facts.mode === 'mastery' && (!input.studioTask || input.studioTask === 'hint')))
    ? await repo.getPregeneratedHint(facts.problemId, facts.effectiveHintLevel as 0 | 1 | 2 | 3, facts.locale)
    : null;
  const reviewedGate = storedHint?.reviewedBy ? runOutputGate(storedHint.body, facts, outputOptions) : undefined;
  const reviewedHint = reviewedGate?.ok && !(await checkSolutionLeak(reviewedGate.sanitizedText, facts)).leaked
    ? reviewedGate.sanitizedText : null;

  if (reviewedHint && (
    (!maskedCode.maskedText.trim() && !maskedLogs.maskedText.trim() && maskedHistory.length === 0)
    || modeDisabled || spendCapReached || !router.hasAnyConfiguredProvider()
  )) {
      const pregen = reviewedHint;
      const usage = await repo.recordUsage({
        userId: facts.userId,
        sessionId,
        feature: facts.mode,
        provider: 'none',
        model: 'pregenerated',
        tier: 'none',
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        costMicroUsd: 0,
        cacheStatus: 'pregenerated',
        verified: null,
        escalated: false,
        ruleIds: ['A2'],
        policyVersion: facts.policyVersion,
        latencyMs: Date.now() - startedAt,
      });
      const locked = activeSessionRefusal();
      if (locked) return locked;
      input.onDelta?.(pregen);
      return {
        status: 200,
        ok: true,
        text: pregen,
        cacheStatus: 'pregenerated',
        verified: null,
        isAssisted: facts.isAssisted,
        allowedHintLevel: facts.allowedHintLevel,
        effectiveHintLevel: facts.effectiveHintLevel,
        maskedSecrets,
        ruleIds: ['A2'],
        policyVersion: facts.policyVersion,
        usageId: usage.id,
      };
  }

  const canDeterministicCounterexample = facts.mode === 'counterexample' && canRunSandbox;
  if (modeDisabled || spendCapReached || (!router.hasAnyConfiguredProvider() && !canDeterministicCounterexample)) {
    return {
      status: 503,
      ok: false,
      text: 'Live AI coaching is temporarily paused. Pre-generated hints and standard compiler diagnostics remain available.',
      cacheStatus: 'canned_refusal',
      verified: null,
      isAssisted: facts.isAssisted,
      allowedHintLevel: facts.allowedHintLevel,
      effectiveHintLevel: facts.effectiveHintLevel,
      maskedSecrets,
      ruleIds: [],
      policyVersion: facts.policyVersion,
      degraded: true,
    };
  }

  // Step 4: Reserve credits atomically BEFORE exact cache/model call
  const creditCost = MODE_CREDIT_COSTS[facts.mode] ?? 1;
  const periodStart = currentBillingPeriodStart();
  const creditLimit = getCreditLimitForFacts(facts);

  if (!facts.isAuthenticated && creditLimit === 0) {
    return {
      status: 402,
      ok: false,
      text: 'Sign in to use live AI coaching credits. Pre-generated hints and documentation remain free.',
      cacheStatus: 'canned_refusal',
      verified: null,
      isAssisted: facts.isAssisted,
      allowedHintLevel: facts.allowedHintLevel,
      effectiveHintLevel: facts.effectiveHintLevel,
      maskedSecrets,
      ruleIds: [],
      policyVersion: facts.policyVersion,
    };
  }

  const reservation = await repo.reserveCreditsAtomic(facts.userId, periodStart, creditLimit, creditCost);
  if (!reservation.allowed) {
    return {
      status: 402,
      ok: false,
      text: `You've used all ${reservation.limit} AI credits for this period. Pre-generated problem hints remain available for free.`,
      cacheStatus: 'canned_refusal',
      verified: null,
      isAssisted: facts.isAssisted,
      allowedHintLevel: facts.allowedHintLevel,
      effectiveHintLevel: facts.effectiveHintLevel,
      maskedSecrets,
      ruleIds: [],
      policyVersion: facts.policyVersion,
      credits: {
        limit: reservation.limit,
        used: reservation.used,
        remaining: reservation.remaining,
      },
    };
  }

  const workspaceFix = facts.mode === 'fix';
  const editorPatch = facts.mode === 'editor' && input.studioTask === 'patch';
  const problem = facts.problemId ? findCatalogProblem(facts.problemId) : undefined;
  const history = maskedHistory.map(turn => ({ role: turn.role, content: turn.maskedText }));
  // Include dynamic context and invalidate verified fixes when the official suite changes.
  const cacheWorkspacePrefix = config.ai.geminiPromptCacheEnabled && facts.mode === 'learn'
    && (facts.problemOwner === 'practice' || facts.problemOwner === 'daily');
  const contextSignature = crypto.createHash('sha256').update(JSON.stringify([
    cacheWorkspacePrefix ? 'workspace-v4-cache' : 'workspace-v4',
    facts.mode === 'concept' ? 'concept-v1' : null,
    maskedLogs.maskedText, maskedRepo.maskedText, history, input.failureSignature ?? '',
    workspaceFix ? [problem?.version, problem?.testCases, input.code] : null,
    editorPatch ? ['editor-patch', input.code] : null,
    facts.mode === 'debrief' ? [input.contestId, input.roundId] : null,
    studio ? [studio.entry.id, input.studioTask, input.drillLine, proposesEdits ? workspace : null,
      studio.owner === 'review' && proposesEdits ? studio.entry.suite : null] : null,
    input.model ?? 'auto',
    Boolean(input.deeperReasoning),
    input.reasoningEffort ?? null,
  ])).digest('hex');
  const key = computeExactCacheKey({
    facts,
    code: maskedCode.maskedText,
    userPrompt: maskedPrompt.maskedText,
    failureSignature: contextSignature,
  });

  const cached = await repo.getExactCache(key).catch(async error => {
    await repo.refundCredits(facts.userId, periodStart, creditCost);
    throw error;
  });
  const cachedGate = typeof cached?.response?.text === 'string' ? runOutputGate(cached.response.text, facts, outputOptions) : undefined;
  if (cached && cachedGate?.ok) {
    const locked = activeSessionRefusal();
    if (locked) {
      await repo.refundCredits(facts.userId, periodStart, creditCost);
      return locked;
    }
    const cachedText = cachedGate.sanitizedText;
    const cachedSuggestedCode = (cached.response.suggestedCode as string | null) ?? null;
    const cachedEdits = (cached.response.suggestedEdits as StudioEdit[] | null) ?? null;
    const cachedInsights = (cached.response.insights as AiStructuredInsights | undefined) ?? undefined;
    const cachedVerified = (cached.response.verified as boolean | null) ?? null;
    const usage = await repo.recordUsage({
      userId: facts.userId,
      sessionId,
      feature: facts.mode,
      provider: 'none',
      model: 'exact_cache',
      tier: 'none',
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      costMicroUsd: 0,
      cacheStatus: 'exact_hit',
      verified: cachedVerified,
      escalated: false,
      ruleIds: [],
      policyVersion: facts.policyVersion,
      latencyMs: Date.now() - startedAt,
    }).catch(async error => {
      await repo.refundCredits(facts.userId, periodStart, creditCost);
      throw error;
    });
    const lockedAfterLedger = activeSessionRefusal();
    if (lockedAfterLedger) {
      await repo.refundCredits(facts.userId, periodStart, creditCost);
      return lockedAfterLedger;
    }
    await emitTextStream(cachedText, input.onDelta, input.signal);
    return {
      status: 200,
      ok: true,
      text: cachedText,
      suggestedCode: cachedSuggestedCode,
      suggestedEdits: cachedEdits,
      insights: cachedInsights,
      cacheStatus: 'exact_hit',
      verified: cachedVerified,
      isAssisted: facts.isAssisted,
      allowedHintLevel: facts.allowedHintLevel,
      effectiveHintLevel: facts.effectiveHintLevel,
      maskedSecrets,
      ruleIds: [],
      policyVersion: facts.policyVersion,
      usageId: usage.id,
      credits: {
        limit: reservation.limit,
        used: reservation.used,
        remaining: reservation.remaining,
      },
    };
  }

  // Step 6-11: Single-flight deduplication + prompt build + router + verifier + escalation + output gate + ledger
  const flightKey = `${facts.userId}:${key}`;
  const existingFlight = inFlightRequests.get(flightKey);
  if (existingFlight) {
    await repo.refundCredits(facts.userId, periodStart, creditCost);
    const shared = await existingFlight;
    const locked = activeSessionRefusal();
    if (locked) return locked;
    if (shared.text) await emitTextStream(shared.text, input.onDelta, input.signal);
    return shared;
  }

  const runPromise = (async (): Promise<AiPipelineResult> => {
    const totals = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, costMicroUsd: 0 };
    let lastGeneration: Awaited<ReturnType<ModelRouter['generateWithFailover']>> | undefined;
    let recordedUsage = false;
    try {
      input.signal?.throwIfAborted();
      const lockedAtStart = activeSessionRefusal();
      if (lockedAtStart) {
        await repo.refundCredits(facts.userId, periodStart, creditCost);
        return lockedAtStart;
      }
      let effectiveLogs = maskedLogs.maskedText;
      if (workspaceFix && facts.problemId && !effectiveLogs.trim() && maskedCode.maskedText.trim()) {
        effectiveLogs = await runPreflightDiagnosis({
          problemId: facts.problemId,
          language: facts.language || 'python',
          userCode: maskedCode.maskedText,
          sandboxRunner: deps.sandboxRunner,
          canRunSandbox,
        });
        if (classifyInputDeterministic(maskedPrompt.maskedText, effectiveLogs, facts).action !== 'allow') {
          effectiveLogs = '';
        }
      }
      input.signal?.throwIfAborted();
      const tier = selectTierForRequest(facts, maskedCode.maskedText.length);
      if (facts.mode === 'counterexample') {
        const ce = await synthesizeAndVerifyCounterexample({
          facts,
          userCode: maskedCode.maskedText,
          router,
          sandboxRunner: deps.sandboxRunner,
          canRunSandbox,
          signal: input.signal,
        });
        for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += ce.usageTokens[k];
        const gate = runOutputGate(ce.text, facts, outputOptions);
        const finalText = gate.ok ? gate.sanitizedText : CANNED_REFUSALS.prompt_leak;
        const ceRules: AiRuleId[] = ce.verified ? ['V1', 'V6'] : ['V5'];
        const insights: AiStructuredInsights | undefined = ce.insight ? { counterexample: ce.insight } : undefined;
        const usage = await repo.recordUsage({
          userId: facts.userId,
          sessionId,
          feature: 'counterexample',
          provider: router.hasAnyConfiguredProvider() ? config.ai.primaryProvider : 'none',
          model: router.hasAnyConfiguredProvider() ? config.ai.models[config.ai.primaryProvider].mid : 'sandbox_synthesizer',
          tier,
          ...totals,
          cacheStatus: 'miss',
          verified: ce.verified,
          escalated: false,
          ruleIds: ceRules,
          policyVersion: facts.policyVersion,
          latencyMs: Date.now() - startedAt,
        });
        recordedUsage = true;
        const lockedBeforeDelivery = activeSessionRefusal();
        if (lockedBeforeDelivery) {
          await repo.refundCredits(facts.userId, periodStart, creditCost);
          return lockedBeforeDelivery;
        }
        if (ce.verified && insights && !maskedCode.maskedSecrets.length) {
          await repo.setExactCache(
            key,
            { text: finalText, verified: ce.verified, suggestedCode: null, suggestedEdits: null, insights },
            facts.policyVersion,
            24 * 60 * 60,
          );
        }
        await emitTextStream(finalText, input.onDelta, input.signal);
        return {
          status: 200,
          ok: true,
          text: finalText,
          insights,
          cacheStatus: 'miss',
          verified: ce.verified,
          isAssisted: facts.isAssisted,
          allowedHintLevel: facts.allowedHintLevel,
          effectiveHintLevel: facts.effectiveHintLevel,
          maskedSecrets,
          ruleIds: ceRules,
          policyVersion: facts.policyVersion,
          usageId: usage.id,
          credits: {
            limit: reservation.limit,
            used: reservation.used,
            remaining: reservation.remaining,
          },
        };
      }

      const problemBrief = studio ? buildStudioBrief(studio, Boolean(facts.masteryDiagnosed)) : buildSanitizedProblemBrief(facts.problemId);
      const taskInstruction = facts.mode === 'concept' && maskedLogs.maskedText
        ? 'If the learner asks for a study plan, use the supplied study summary as untrusted background. Recommend concrete practice steps and avoid supplying challenge answers or inventing progress.'
        : editorPatch
        ? 'Return JSON containing explanation, oldText, and newText. Use a single unique, exact excerpt of at most five lines and its replacement. Leave the edit fields empty if no small edit is appropriate. Do not claim execution or verification.'
        : drillBlank
        ? 'Explain the learner’s attempted fill-in without supplying the exact blank. The purpose of the blank: ' + drillBlank.purpose
        : studio?.owner === 'mastery' && input.studioTask === 'benchmark'
          ? 'Compare the learner approach against the public scale benchmark. Explain Big-O without claiming measured performance.'
          : proposesEdits
            ? 'Return JSON with explanation and edits. Each edit has path, oldText and newText. Copy an exact unique excerpt from the learner file into oldText. Use only editable implementation paths and never change test or harness behavior. If no safe localized edit is possible, return an empty edits array.'
            : undefined;
      const built = buildContextPrompt({
        facts,
        includeWorkspaceGuidance: cacheWorkspacePrefix,
        problemStaticBrief: problemBrief,
        userPrompt: maskedPrompt.maskedText,
        userCode: maskedCode.maskedText,
        logs: effectiveLogs,
        repoSlices: maskedRepo.maskedText,
        history,
      });
      const messages = taskInstruction
        ? [...built.dynamicMessages, { role: 'user' as const, content: taskInstruction }]
        : built.dynamicMessages;

      const firedRules = new Set<AiRuleId>();
      const solutionGuard = facts.effectiveHintLevel < 4 && (facts.mode === 'learn' || facts.mode === 'mastery');
      const gatedHint = solutionGuard || facts.mode === 'find_bug';
      const conceptQuestion = maskedPrompt.maskedText.trim();
      const semanticEligible = facts.mode === 'concept' && !facts.problemId && !maskedSecrets.length
        && !input.code && !input.logs && !input.repoSlices && !input.failureSignature && !input.files?.length
        && !history.length && !input.reasoningEffort && !input.deeperReasoning && (!input.model || input.model === 'auto')
        && canShareConceptQuestion(conceptQuestion);
      const semanticVersion = conceptCacheVersion(facts.policyVersion);
      let embedding: number[] | undefined;
      if (semanticEligible) {
        let match: Awaited<ReturnType<typeof verifyConceptMatch>> | undefined;
        try {
          const embedSignal = input.signal
            ? AbortSignal.any([input.signal, AbortSignal.timeout(1800)])
            : AbortSignal.timeout(1800);
          const vector = await router.embed(conceptQuestion, embedSignal);
          if (vector?.length === 1024 && vector.every(Number.isFinite) && vector.some(value => value !== 0)) {
            embedding = vector;
            const candidate = await repo.searchSemanticConceptCache(vector, facts.locale, semanticVersion, CONCEPT_SIMILARITY_THRESHOLD);
            input.signal?.throwIfAborted();
            if (candidate && (candidate.similarity ?? 0) >= CONCEPT_SIMILARITY_THRESHOLD && !activeSessionRefusal()) {
              match = await verifyConceptMatch(router, conceptQuestion, candidate.question, candidate.answer, facts, input.signal);
            }
          }
        } catch {
          input.signal?.throwIfAborted();
          // An unavailable cache or equivalence check falls back to a fresh answer.
        }
        if (match?.usage) {
          lastGeneration = match.usage;
          for (const metric of Object.keys(totals) as Array<keyof typeof totals>) totals[metric] += match.usage[metric];
        }
        const locked = activeSessionRefusal();
        if (locked) {
          await repo.refundCredits(facts.userId, periodStart, creditCost);
          return locked;
        }
        input.signal?.throwIfAborted();
        if (match?.answer && match.usage) {
          const usage = await repo.recordUsage({
            userId: facts.userId, sessionId, feature: 'concept', provider: match.usage.provider,
            model: match.usage.model, tier: match.usage.tier, ...totals, cacheStatus: 'semantic_hit',
            verified: null, escalated: false, ruleIds: [], policyVersion: facts.policyVersion, latencyMs: Date.now() - startedAt,
          });
          recordedUsage = true;
          const lockedAfterCacheHit = activeSessionRefusal();
          if (lockedAfterCacheHit) {
            await repo.refundCredits(facts.userId, periodStart, creditCost);
            return lockedAfterCacheHit;
          }
          input.signal?.throwIfAborted();
          await emitTextStream(match.answer, input.onDelta, input.signal);
          return { ...declineStudio(200, match.answer), ok: true, cacheStatus: 'semantic_hit', usageId: usage.id,
            credits: { limit: reservation.limit, used: reservation.used, remaining: reservation.remaining } };
        }
      }
      // Let provider failover retry an entire concept answer before exposing any of it.
      const canStreamLive = Boolean(input.onDelta) && facts.mode !== 'concept'
        && !workspaceFix && !editorPatch && !proposesEdits && !gatedHint;
      let streamedLive = false;
      async function generate(nextTier: typeof tier, retry?: string) {
        const allowTokenStream = canStreamLive && !retry;
        const requestedChatModel = facts.mode === 'concept' ? (input.model ?? 'auto') : undefined;
        const autoOrExplicit = requestedChatModel
          ? resolveChatModelSelection({
              requestedModel: requestedChatModel,
              prompt: maskedPrompt.maskedText,
              codeLength: maskedCode.maskedText.length,
              historyLength: history.length,
              deeperReasoning: Boolean(input.deeperReasoning),
              reasoningEffort: input.reasoningEffort,
              hasGemini: router.isProviderConfigured('gemini'),
              hasGroq: router.isProviderConfigured('groq'),
            })
          : undefined;
        const rawEffort =
          !facts.isAuthenticated || facts.userPlan === 'free'
            ? selectReasoningEffort(facts.mode, nextTier)
            : requestedChatModel === 'auto'
            ? (autoOrExplicit?.reasoningEffort ?? selectReasoningEffort(facts.mode, nextTier))
            : input.reasoningEffort ?? selectReasoningEffort(facts.mode, nextTier);
        const effectiveReasoningEffort = requestedChatModel
          ? (clampReasoningEffortForModel(requestedChatModel, rawEffort) ?? rawEffort)
          : rawEffort;
        const generation = await router.generateWithFailover({
          tier: autoOrExplicit?.tier ?? nextTier,
          providerOverride: autoOrExplicit?.provider,
          modelOverride: autoOrExplicit?.modelOverride,
          systemStaticPrefix: built.systemStaticPrefix,
          problemStaticContext: built.problemStaticContext,
          cacheSystemPrefix: cacheWorkspacePrefix && autoOrExplicit?.provider !== 'groq',
          dynamicMessages: retry ? [...messages, { role: 'user', content: retry }] : messages,
          maxOutputTokens: MODE_MAX_OUTPUT_TOKENS[facts.mode] ?? 450,
          reasoningEffort: effectiveReasoningEffort,
          jsonSchema: workspaceFix || editorPatch ? FIX_RESPONSE_SCHEMA : proposesEdits ? STUDIO_ANSWER_SCHEMA : undefined,
          signal: input.signal,
          onToken: allowTokenStream
            ? (chunk) => {
                const safe = maskSecretsAndPii(chunk).maskedText;
                if (safe) {
                  streamedLive = true;
                  input.onDelta?.(safe);
                }
              }
            : undefined,
        }, { singleProvider: Boolean(requestedChatModel && requestedChatModel !== 'auto') });
        for (const metric of Object.keys(totals) as Array<keyof typeof totals>) totals[metric] += generation[metric];
        lastGeneration = generation;
        return generation;
      }
      async function evaluate(text: string): Promise<{
        text: string; rejected: boolean; verified: boolean | null; candidateCode: string | null; edits?: StudioEdit[];
      }> {
        const patch = workspaceFix || editorPatch ? parseFixResponse(text) : null;
        const gate = runOutputGate(text, facts, outputOptions);
        for (const violation of gate.violations) firedRules.add(violation.ruleId);
        if (!gate.ok && gate.violations.some(violation => violation.ruleId !== 'A2')) {
          return { text: CANNED_REFUSALS.prompt_leak, rejected: true, verified: null, candidateCode: null };
        }
        const normalizedDrillText = gate.sanitizedText.replaceAll('`', '').replace(/\s+/g, ' ').trim();
        const normalizedDrillAnswer = drillBlank?.answer.replace(/\s+/g, ' ').trim();
        const drillAnswerStem = normalizedDrillAnswer?.endsWith(':') && normalizedDrillAnswer.length > 8
          ? normalizedDrillAnswer.slice(0, -1).trim()
          : normalizedDrillAnswer;
        const givesDrillAnswer = Boolean(drillBlank && normalizedDrillAnswer && (
          normalizedDrillText.includes(normalizedDrillAnswer)
          || (drillAnswerStem && normalizedDrillText.includes(drillAnswerStem))
        ));
        if (gatedHint && (!gate.ok || givesDrillAnswer
          || (solutionGuard && (await checkSolutionLeak(text, facts, deps.sandboxRunner, canRunSandbox)).leaked))) {
          firedRules.add('A2');
          const fallback = facts.mode === 'find_bug'
            ? 'Start where the first failing assertion enters the project. Follow the data from that region and compare it with the expected behavior.'
            : reviewedHint || CANNED_REFUSALS.hint_cap;
          return { text: fallback, rejected: true, verified: null, candidateCode: null };
        }
        if (proposesEdits && repository && workspace) {
          const proposal = parseStudioAnswer(text);
          const explanation = proposal && runOutputGate(proposal.explanation, facts, outputOptions);
          const patched = proposal?.edits.length && !maskedRepo.maskedSecrets.length
            ? applyStudioEdits(repository, workspace, proposal.edits) : null;
          if (proposal?.edits.length && !patched && !maskedRepo.maskedSecrets.length) firedRules.add('N6');
          if (!patched || !proposal || !explanation?.ok) {
            return { text: 'No safe localized edit was available for these files.', rejected: false,
              verified: false, candidateCode: null };
          }
          if (repository.owner === 'review') {
            const verifierAvailable = Boolean(deps.reviewExecutor || config.onlineCompilerApiKey);
            const passed = verifierAvailable && patched.every(file => !maskSecretsAndPii(file.content).maskedSecrets.length)
              && await verifyReviewRepository(repository.entry, patched, deps.reviewExecutor);
            return {
              text: passed ? explanation.sanitizedText : 'The patch could not be verified against the full scenario suite.',
              rejected: false, verified: passed, candidateCode: null, edits: passed ? proposal.edits : undefined,
            };
          }
          return {
            text: explanation.sanitizedText,
            rejected: false, verified: null, candidateCode: null, edits: proposal.edits,
          };
        }
        if (editorPatch) {
          const code = input.code ?? '';
          const explanation = patch && runOutputGate(patch.explanation, facts, outputOptions);
          const oldText = patch?.oldText ?? '';
          const newText = patch?.newText ?? '';
          const at = code.indexOf(oldText);
          const canApply = explanation?.ok && !maskedCode.maskedSecrets.length && oldText.trim() && at >= 0
            && code.indexOf(oldText, at + 1) < 0 && oldText !== newText
            && Math.max(oldText.split('\n').length, newText.split('\n').length) <= 5
            && !maskSecretsAndPii(newText).maskedSecrets.length;
          return {
            text: explanation?.ok ? explanation.sanitizedText : 'No localized edit was available.',
            verified: null, rejected: false,
            candidateCode: null,
            edits: canApply ? [{ path: 'editor', oldText, newText }] : undefined,
          };
        }
        if (!workspaceFix) return { text: facts.mode === 'concept' ? limitConceptAnswer(gate.sanitizedText) : gate.sanitizedText,
          rejected: false, verified: null, candidateCode: null };
        const explanation = patch ? runOutputGate(patch.explanation, facts, outputOptions) : null;
        if (explanation && !explanation.ok) {
          for (const violation of explanation.violations) firedRules.add(violation.ruleId);
          return { text: CANNED_REFUSALS.prompt_leak, rejected: true, verified: null, candidateCode: null };
        }
        const checked = patch && !maskedCode.maskedSecrets.length && input.code
          ? await verifyFixPatch({ patch, facts, originalCode: input.code, sandboxRunner: deps.sandboxRunner, canRunSandbox })
          : { verified: false, candidateCode: null };
        return {
          ...checked,
          text: checked.verified && explanation
            ? explanation.sanitizedText
            : 'Unverified suggestion. A patch could not be confirmed against all tests.',
          rejected: false,
        };
      }

      let genResult = await generate(tier);
      let outcome = await evaluate(genResult.text);
      let escalated = false;
      if (gatedHint && outcome.rejected && firedRules.has('A2') && !firedRules.has('N1') && !firedRules.has('N3')) {
        const restriction = facts.mode === 'find_bug' && facts.effectiveHintLevel <= 1 ? ' Give a region only and omit every line reference.'
          : facts.effectiveHintLevel <= 1 ? ' Omit algorithm and strategy names.' : '';
        genResult = await generate(tier, `Rewrite the hint within L${facts.effectiveHintLevel}. Use plain language and omit executable code.${restriction}`);
        outcome = await evaluate(genResult.text);
      } else if (workspaceFix && !outcome.rejected && !outcome.verified && tier !== 'frontier'
        && canRunSandbox && !maskedCode.maskedSecrets.length && maskedCode.maskedText.trim()) {
        escalated = true;
        genResult = await generate('frontier', 'The previous edit could not be verified. Propose a different small edit that matches the learner code exactly.');
        outcome = await evaluate(genResult.text);
      }

      const { text: finalText, verified, candidateCode: suggestedCode, edits: suggestedEdits } = outcome;
      const insights = buildResponseInsights(facts.mode, finalText, effectiveLogs);
      if (verified === true) {
        firedRules.add('V1');
        firedRules.add('V6');
      } else if ((workspaceFix || input.mode === 'repo_fix') && !outcome.rejected) {
        firedRules.add('V5');
      }
      input.signal?.throwIfAborted();
      const ruleList = [...firedRules];
      const lockedAfterGeneration = activeSessionRefusal();
      if (embedding && !lockedAfterGeneration && !outcome.rejected && finalText.trim() && !/\[REDACTED_/.test(finalText)) {
        await repo.insertSemanticConceptCache({
          question: conceptQuestion, embedding, answer: finalText, locale: facts.locale, policyVersion: semanticVersion,
          expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        }).catch(() => undefined);
      }
      // Cache only verified or clean output-gate responses.
      if (!lockedAfterGeneration && !outcome.rejected && (!(workspaceFix || input.mode === 'repo_fix') || verified === true)) {
        await repo.setExactCache(
          key,
          { text: finalText, verified, suggestedCode, suggestedEdits: suggestedEdits ?? null, insights: insights ?? null },
          facts.policyVersion,
          24 * 60 * 60,
        );
      }

      const usage = await repo.recordUsage({
        userId: facts.userId,
        sessionId,
        feature: facts.mode,
        provider: genResult.provider,
        model: genResult.model,
        tier: genResult.tier,
        ...totals,
        cacheStatus: 'miss',
        verified,
        escalated,
        ruleIds: lockedAfterGeneration ? ['N2'] : ruleList,
        policyVersion: facts.policyVersion,
        latencyMs: Date.now() - startedAt,
      });
      recordedUsage = true;
      const lockedBeforeDelivery = lockedAfterGeneration ?? activeSessionRefusal();
      if (lockedBeforeDelivery) {
        await repo.refundCredits(facts.userId, periodStart, creditCost);
        return lockedBeforeDelivery;
      }

      // Emit only gated text when not already streamed live.
      if (!streamedLive) {
        await emitTextStream(finalText, input.onDelta, input.signal);
      }
      return {
        status: 200,
        ok: true,
        text: finalText,
        suggestedCode,
        suggestedEdits,
        insights,
        cacheStatus: 'miss',
        verified,
        escalated,
        isAssisted: facts.isAssisted,
        allowedHintLevel: facts.allowedHintLevel,
        effectiveHintLevel: facts.effectiveHintLevel,
        maskedSecrets,
        ruleIds: ruleList,
        policyVersion: facts.policyVersion,
        usageId: usage.id,
        model: genResult.model,
        credits: {
          limit: reservation.limit,
          used: reservation.used,
          remaining: reservation.remaining,
        },
      };
    } catch (err) {
      await repo.refundCredits(facts.userId, periodStart, creditCost);
      if (lastGeneration && !recordedUsage) {
        await repo.recordUsage({
          userId: facts.userId, sessionId, feature: facts.mode, provider: lastGeneration.provider,
          model: lastGeneration.model, tier: lastGeneration.tier, ...totals, cacheStatus: 'miss',
          verified: null, escalated: false, ruleIds: [], policyVersion: facts.policyVersion,
          latencyMs: Date.now() - startedAt,
        }).catch(() => undefined);
      }
      throw err;
    } finally {
      inFlightRequests.delete(flightKey);
    }
  })();

  inFlightRequests.set(flightKey, runPromise);
  return await runPromise;
}
