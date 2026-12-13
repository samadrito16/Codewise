import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { CONSTITUTION_VERSION, MODE_CREDIT_COSTS } from '../ai/constitution.js';
import { requireAuth } from '../middleware/auth.js';
import { aiAutocompleteLimiter, aiConcurrencyLimiter, aiMinuteLimiter } from '../middleware/rateLimiter.js';
import { autocompleteRequestSchema, executeAutocompleteRequest } from '../services/ai/autocomplete.js';
import { executeTopicSuggestRequest, topicSuggestRequestSchema } from '../services/ai/topicSuggest.js';
import { getCatalogUser } from './catalogRoutes.js';
import { executeAiRequest, getCreditLimitForFacts } from '../services/ai/pipeline.js';
import { AI_CHAT_MODELS, defaultModelRouter } from '../services/ai/providers/router.js';
import { currentBillingPeriodStart, getAiRepository } from '../services/ai/repository.js';
import { loadServerFacts } from '../services/ai/serverFacts.js';
import { makeCanaryToken, maskSecretsAndPii, runOutputGate } from '../services/ai/gates.js';
import { getStudioChallenge, masteryPatternTerms } from '../services/ai/catalogLoader.js';
import { checkSolutionLeak } from '../services/ai/verifier.js';
import { studioFileSchema } from '../services/ai/studioEdits.js';
import { db } from '../db/database.js';
import { AI_MODES, type AiMode, type HintLevel } from '../services/ai/types.js';
import { config } from '../config.js';
import { AppError } from '../middleware/errorHandler.js';
import { createLiveTicket, liveAvailability, liveRequestSchema } from '../services/ai/liveAccess.js';
import { listLiveVoices, liveVoiceQuery } from '../services/ai/liveVoices.js';
import { dictationBody, transcribeDictation } from '../services/ai/dictation.js';
import { editorAgentRequestSchema, executeEditorAgent } from '../services/ai/editorAgent.js';
import { buildAdaptiveBrainProfile } from '../services/ai/adaptiveBrain.js';
import { MAX_RESUME_BYTES, storeInterviewResume } from '../services/ai/interviewResume.js';

const router = Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

const VALID_MODES = new Set<AiMode>(AI_MODES);
const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESUME_BYTES, files: 1, fields: 0 },
}).single('resume');

router.post('/dictation', aiMinuteLimiter, aiConcurrencyLimiter(), async (req, res, next) => {
  const started = Date.now();
  const disconnect = new AbortController();
  res.once('close', () => { if (!res.writableEnded) disconnect.abort(); });
  try {
    const userId = req.user?.id;
    if (!userId) throw new AppError('Sign in to use voice input.', 401, 'AUTH_REQUIRED');
    const assertUnlocked = () => {
      if (db.hasActiveAiProctorSession(userId, Date.now())) {
        throw new AppError('Voice input is unavailable during a proctored activity.', 403, 'INTEGRITY_LOCK');
      }
    };
    assertUnlocked();
    const { pcm } = dictationBody.parse(req.body);
    const repo = getAiRepository();
    const [flags, spend] = await Promise.all([repo.getRuntimeFlags(), repo.getTodaySpendMicroUsd()]);
    if (!config.ai.enabled || !config.ai.geminiApiKey || !flags.globalEnabled
      || flags.disabledModes.concept || spend >= flags.dailySpendCapMicroUsd) {
      throw new AppError('Voice transcription is temporarily unavailable.', 503, 'DICTATION_UNAVAILABLE');
    }
    const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(12000)]);
    assertUnlocked();
    const { transcript, ...usage } = await transcribeDictation(pcm, signal).catch(error => {
      if (error instanceof AppError) throw error;
      throw new AppError('Voice transcription failed. Please try again.', 503, 'DICTATION_UNAVAILABLE');
    });
    await repo.recordUsage({
      ...usage, userId, feature: 'concept', provider: 'gemini', tier: 'small', cachedInputTokens: 0,
      cacheStatus: 'miss', verified: null, escalated: false, ruleIds: [],
      policyVersion: CONSTITUTION_VERSION, latencyMs: Date.now() - started,
    });
    assertUnlocked();
    if (!disconnect.signal.aborted) res.json({ transcript });
  } catch (error) {
    if (!disconnect.signal.aborted) next(error);
  }
});

export const AI_AUTOCOMPLETE_TIMEOUT_MS = 5_000;

router.post('/complete', aiAutocompleteLimiter, async (req, res, next) => {
  const disconnect = new AbortController();
  const timeout = AbortSignal.timeout(AI_AUTOCOMPLETE_TIMEOUT_MS);
  res.once('close', () => {
    if (!res.writableEnded) disconnect.abort();
  });
  try {
    const body = autocompleteRequestSchema.parse(req.body);
    const result = await executeAutocompleteRequest({
      ...body,
      user: req.user,
      catalogUserId: getCatalogUser(req, res),
      signal: AbortSignal.any([disconnect.signal, timeout]),
    });
    if (disconnect.signal.aborted) return;
    if (timeout.aborted) throw new AppError('AI autocomplete timed out.', 503, 'AUTOCOMPLETE_UNAVAILABLE');
    res.json(result);
  } catch (error) {
    if (disconnect.signal.aborted) return;
    if (timeout.aborted && !(error instanceof AppError && error.code === 'INTEGRITY_LOCK')) {
      next(new AppError('AI autocomplete timed out.', 503, 'AUTOCOMPLETE_UNAVAILABLE'));
    } else {
      next(error);
    }
  }
});

router.post('/suggest', aiAutocompleteLimiter, async (req, res, next) => {
  const disconnect = new AbortController();
  const timeout = AbortSignal.timeout(3_500);
  res.once('close', () => {
    if (!res.writableEnded) disconnect.abort();
  });
  try {
    const body = topicSuggestRequestSchema.parse(req.body);
    const result = await executeTopicSuggestRequest({
      ...body,
      user: req.user,
      catalogUserId: getCatalogUser(req, res),
      signal: AbortSignal.any([disconnect.signal, timeout]),
    });
    if (disconnect.signal.aborted) return;
    res.json(result);
  } catch (error) {
    if (disconnect.signal.aborted) return;
    if (timeout.aborted) {
      res.json({ onTopic: true, suggestions: [], cached: false });
      return;
    }
    next(error);
  }
});

const aiRequestSchema = z.object({
  prompt: z.string().min(1, 'Prompt cannot be empty').max(4096, 'Prompt exceeds 4KB limit'),
  problemId: z.string().max(120).optional(),
  contestId: z.string().max(120).optional(),
  roundId: z.string().max(120).optional(),
  gradeReceipt: z.string().max(2048).optional(),
  completionReceipt: z.string().max(2048).optional(),
  requestedHintLevel: z.number().int().min(0).max(4).optional(),
  confirmAssistedReveal: z.boolean().optional(),
  studioTask: z.enum(['clue', 'hint', 'drill', 'benchmark', 'patch']).optional(),
  drillLine: z.number().int().positive().max(500).optional(),
  files: z.array(studioFileSchema).max(12).optional(),
  code: z.string().max(24576, 'Code context exceeds 24KB limit').optional(),
  language: z.string().max(40).optional(),
  logs: z.string().max(8192, 'Logs exceed 8KB limit').optional(),
  failureSignature: z.string().max(512).optional(),
  repoSlices: z.string().max(24576).optional(),
  model: z.enum(AI_CHAT_MODELS).optional(),
  deeperReasoning: z.boolean().optional(),
  reasoningEffort: z.enum(['minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4096),
      }),
    )
    .max(8)
    .optional(),
});

router.post('/mastery/:problemId/diagnosis', aiMinuteLimiter, async (req, res, next) => {
  try {
    const studio = getStudioChallenge(req.params.problemId);
    if (studio?.owner !== 'mastery') {
      res.status(404).json({ error: { message: 'Mastery problem not found.' } });
      return;
    }
    const { pattern } = z.object({ pattern: z.string().min(1).max(80) }).parse(req.body);
    const catalogUserId = getCatalogUser(req, res);
    const diagnosed = pattern === studio.entry.pattern;
    if (diagnosed) await db.recordAiMasteryDiagnosis(catalogUserId, studio.entry.id);
    res.json({ diagnosed });
  } catch (error) {
    next(error);
  }
});

const feedbackSchema = z.object({
  usageId: z.string().max(120).optional(),
  feature: z.string().refine(feature => VALID_MODES.has(feature as AiMode)),
  problemId: z.string().max(120).optional(),
  rating: z.enum(['up', 'down', 'flag']),
  reason: z.string().max(1000).optional(),
});

// GET /api/ai/status
router.get('/status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const repo = getAiRepository();
    const catalogUserId = getCatalogUser(req, res);
    const facts = await loadServerFacts({
      user: req.user,
      catalogUserId,
      mode: 'concept',
    });
    const creditLimit = getCreditLimitForFacts(facts);
    const periodStart = currentBillingPeriodStart();
    const quota = await repo.getQuota(facts.userId, periodStart, creditLimit);
    const flags = await repo.getRuntimeFlags();
    const spend = await repo.getTodaySpendMicroUsd();

    res.json({
      constitutionVersion: CONSTITUTION_VERSION,
      globalEnabled: config.ai.enabled && flags.globalEnabled,
      liveAvailable: config.ai.enabled && flags.globalEnabled && defaultModelRouter.hasAnyConfiguredProvider()
        && spend < flags.dailySpendCapMicroUsd,
      liveCoach: liveAvailability(flags, spend),
      disabledModes: flags.disabledModes,
      plan: facts.userPlan,
      isAuthenticated: facts.isAuthenticated,
      isProctoredSession: facts.integrityLock,
      credits: {
        limit: quota.creditsLimit,
        used: quota.creditsUsed,
        remaining: Math.max(0, quota.creditsLimit - quota.creditsUsed),
        periodStart: quota.periodStart,
      },
      creditCosts: MODE_CREDIT_COSTS,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/ai/brain/profile (Adaptive Skill Brain telemetry & readiness diagnostics)
router.get('/brain/profile', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const repo = getAiRepository();
    const catalogUserId = getCatalogUser(req, res);
    const facts = await loadServerFacts({
      user: req.user,
      catalogUserId,
      mode: 'adaptive_coach',
    });
    if (facts.integrityLock) {
      res.status(403).json({
        error: {
          code: 'INTEGRITY_LOCK',
          message: facts.integrityReason || 'Adaptive Skill Brain is paused during proctored sessions.',
        },
        ruleIds: ['N2'],
      });
      return;
    }
    const profile = await buildAdaptiveBrainProfile({
      userId: facts.userId,
      userPlan: facts.userPlan,
      database: db,
      repo,
    });
    res.json(profile);
  } catch (err) {
    next(err);
  }
});

router.get('/live/voices', async (req, res, next) => {
  try {
    if (!req.user) throw new AppError('Sign in to browse Live Coach voices.', 401, 'SESSION_EXPIRED');
    res.json(await listLiveVoices(liveVoiceQuery.parse(req.query)));
  } catch (error) {
    next(error);
  }
});

router.post('/live/session', aiMinuteLimiter, async (req, res, next) => {
  try {
    res.status(201).json(await createLiveTicket(req.user, liveRequestSchema.parse(req.body), req.sessionRecord?.id));
  } catch (error) {
    next(error);
  }
});

router.post('/interview/resume', requireAuth, aiMinuteLimiter, (req, res, next) => {
  resumeUpload(req, res, error => {
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'Resume files must be 2 MB or smaller.'
        : 'Upload one resume file at a time.';
      next(new AppError(message, error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'INVALID_RESUME_UPLOAD'));
      return;
    }
    if (error) {
      next(error);
      return;
    }
    next();
  });
}, async (req, res, next) => {
  try {
    if (!req.user || !req.file) throw new AppError('Choose a resume file to continue.', 400, 'RESUME_REQUIRED');
    const resumeId = await storeInterviewResume(req.file, req.user.id);
    res.status(201).json({ resumeId });
  } catch (error) {
    next(error);
  }
});

// GET /api/ai/hints/:problemId ($0 pre-generated ladder gated by ServerFacts)
router.get('/hints/:problemId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const studio = getStudioChallenge(req.params.problemId);
    const problemId = studio?.entry.id ?? req.params.problemId;
    const contestId = typeof req.query.contestId === 'string' ? req.query.contestId : undefined;
    const roundId = typeof req.query.roundId === 'string' ? req.query.roundId : undefined;

    const catalogUserId = getCatalogUser(req, res);
    const facts = await loadServerFacts({
      user: req.user,
      catalogUserId,
      mode: studio?.owner === 'mastery' ? 'mastery' : studio?.owner === 'review' ? 'find_bug' : 'learn',
      problemId,
      contestId,
      roundId,
    });

    if (facts.integrityLock) {
      res.status(403).json({
        error: {
          code: 'INTEGRITY_LOCK',
          message: facts.integrityReason || 'Hints are disabled during proctored sessions.',
        },
        ruleIds: ['N2'],
      });
      return;
    }

    const repo = getAiRepository();
    if ((await repo.getRuntimeFlags()).disabledModes[facts.mode]) {
      res.status(503).json({ error: { code: 'AI_MODE_PAUSED', message: 'This hint mode is temporarily paused.' } });
      return;
    }
    const all = await repo.listPregeneratedHints(problemId, facts.locale);
    const options = {
      canaries: [makeCanaryToken(problemId)],
      masteryAvoidKeywords: studio?.owner === 'mastery' ? masteryPatternTerms(studio.entry) : undefined,
      reviewPlantedBugs: studio?.owner === 'review' ? studio.entry.plantedBugs : undefined,
    };
    const unlocked = [];
    for (const hint of all) {
      if (!hint.reviewedBy || hint.level > facts.allowedHintLevel) continue;
      const hintFacts = { ...facts, effectiveHintLevel: hint.level };
      const gate = runOutputGate(hint.body, hintFacts, options);
      if (!gate.ok || (await checkSolutionLeak(gate.sanitizedText, hintFacts)).leaked) continue;
      unlocked.push({ level: hint.level, body: gate.sanitizedText });
    }

    res.json({
      problemId,
      allowedHintLevel: facts.allowedHintLevel,
      isAssisted: facts.isAssisted,
      masteryDiagnosed: facts.masteryDiagnosed,
      minutesOnProblem: facts.minutesOnProblem,
      submissionCount: facts.submissionCount,
      failedSubmissionCount: facts.failedSubmissionCount,
      hints: unlocked,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/ai/feedback
router.post('/feedback', aiMinuteLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = feedbackSchema.parse(req.body);
    const catalogUserId = getCatalogUser(req, res);
    const userId = req.user?.id || catalogUserId;
    const repo = getAiRepository();
    if (body.usageId && !(await repo.usageBelongsTo(body.usageId, userId, body.feature))) {
      res.status(404).json({ error: { message: 'Coaching response not found.' } });
      return;
    }
    const saved = await repo.createFeedback({
      userId,
      usageId: body.usageId,
      feature: body.feature,
      problemId: body.problemId,
      rating: body.rating,
      reason: body.reason ? maskSecretsAndPii(body.reason).maskedText : undefined,
    });
    res.status(201).json(saved);
  } catch (err) {
    next(err);
  }
});

router.post('/editor/agent', aiMinuteLimiter, aiConcurrencyLimiter(2), async (req, res, next) => {
  const disconnect = new AbortController();
  res.once('close', () => { if (!res.writableEnded) disconnect.abort(); });
  const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(65_000)]);
  const send = (event: string, data: unknown) => {
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'private, no-store, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  try {
    const body = editorAgentRequestSchema.parse(req.body);
    const result = await executeEditorAgent(body, {
      user: req.user, catalogUserId: getCatalogUser(req, res), signal,
      onDelta: delta => send('delta', { delta }), onAction: action => send('action', action),
    });
    signal.throwIfAborted();
    send('done', result);
    res.end();
  } catch (error) {
    if (disconnect.signal.aborted) return;
    const reply = error instanceof AppError ? error : new AppError('The editor assistant is temporarily unavailable.', 503, 'AI_UNAVAILABLE');
    if (res.headersSent) {
      send('error', { message: reply.message });
      res.end();
    } else {
      next(error instanceof z.ZodError ? error : reply);
    }
  }
});

// POST /api/ai/:mode (11-step constitutional pipeline; streams SSE when Accept: text/event-stream)
router.post(
  '/:mode',
  aiMinuteLimiter,
  aiConcurrencyLimiter(2),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const modeParam = req.params.mode as AiMode;
      if (!VALID_MODES.has(modeParam) || modeParam === 'live_coach' || modeParam === 'autocomplete') {
        res.status(404).json({
          error: { code: 'UNKNOWN_AI_MODE', message: `Unsupported AI mode '${req.params.mode}'.` },
        });
        return;
      }

      const body = aiRequestSchema.parse(req.body);
      const catalogUserId = getCatalogUser(req, res);
      const wantsStream =
        req.query.stream === 'true' ||
        (req.headers.accept || '').includes('text/event-stream');

      const abortController = new AbortController();
      res.once('close', () => {
        if (!res.writableEnded) abortController.abort();
      });

      function startStream() {
        if (res.headersSent) return;
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'private, no-store, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }

      const result = await executeAiRequest({
        user: req.user,
        catalogUserId,
        mode: modeParam,
        prompt: body.prompt,
        problemId: body.problemId,
        contestId: body.contestId,
        roundId: body.roundId,
        gradeReceipt: body.gradeReceipt,
        completionReceipt: body.completionReceipt,
        requestedHintLevel: body.requestedHintLevel as HintLevel | undefined,
        confirmAssistedReveal: body.confirmAssistedReveal,
        studioTask: body.studioTask,
        drillLine: body.drillLine,
        files: body.files,
        code: body.code,
        language: body.language,
        logs: body.logs,
        failureSignature: body.failureSignature,
        repoSlices: body.repoSlices,
        model: body.model,
        deeperReasoning: body.deeperReasoning,
        reasoningEffort: body.reasoningEffort,
        history: body.history,
        signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(65_000)]),
        onDelta: wantsStream
          ? (chunk) => {
              if (!res.destroyed && !res.writableEnded) {
                startStream();
                res.write(`event: delta\ndata: ${JSON.stringify({ text: chunk })}\n\n`);
              }
            }
          : undefined,
      });

      if (res.destroyed) return;
      if (wantsStream && result.status < 400) {
        if (!res.writableEnded) {
          startStream();
          res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
          res.end();
        }
        return;
      }

      res.status(result.status).json(result.status === 403
        ? { ...result, error: { code: 'INTEGRITY_LOCK', message: result.text } }
        : result);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (!res.writableEnded) res.end();
        return;
      }
      if (res.headersSent) {
        if (!res.writableEnded) {
          const message = err instanceof Error && err.message ? err.message : 'AI coaching is temporarily unavailable.';
          res.write(`event: error\ndata: ${JSON.stringify({ message })}\n\n`);
          res.end();
        }
        return;
      }
      if (err instanceof AppError || err instanceof z.ZodError) {
        next(err);
        return;
      }
      next(new AppError('AI coaching is temporarily unavailable.', 503, 'AI_UNAVAILABLE'));
    }
  },
);

export default router;
