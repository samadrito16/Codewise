import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { aiConcurrencyLimiter, aiMinuteLimiter } from '../middleware/rateLimiter.js';
import { extractResumeTextWithContact } from '../services/ai/interviewResume.js';
import { maskSecretsAndPii } from '../services/ai/gates.js';
import { defaultModelRouter, type ModelRouter } from '../services/ai/providers/router.js';
import { getAiRepository, type AiRepository } from '../services/ai/repository.js';
import { analyzeInterviewCamera, CameraSnapshots, type InterviewCameraFeedback } from '../services/ai/mockInterview/analyzeCamera.js';
import { analyzeResumeWithGemini } from '../services/ai/mockInterview/analyzeResume.js';
import { analyzeRealInterviewDebriefWithGemini } from '../services/ai/mockInterview/analyzeRealInterviewDebrief.js';
import { buildReport } from '../services/ai/mockInterview/buildReport.js';
import { evaluateAnswerWithGemini } from '../services/ai/mockInterview/evaluateAnswer.js';
import { runNextTurnWithGemini } from '../services/ai/mockInterview/nextTurn.js';
import { parseResumeWithGemini } from '../services/ai/mockInterview/parseResume.js';
import { recommendPanelSize, recommendSetup } from '../services/ai/mockInterview/recommendSetup.js';
import { planInterviewWithGemini } from '../services/ai/mockInterview/planInterview.js';
import { tailorResumeWithGemini } from '../services/ai/mockInterview/tailorResume.js';
import { extractResumeContactBlock, maskResumeContactDetails } from '../services/ai/mockInterview/resumeContact.js';
import type { LlmCallMetrics } from '../services/ai/mockInterview/schemas.js';
import { LiveTranscriptTurnSchema } from '../services/ai/mockInterview/schemas.js';
import { inspectLinkedinProfile } from '../services/ai/mockInterview/profileInspector.js';
import {
  getInterviewProjectEvidence,
  inspectInterviewProject,
  summarizeInterviewProjectEvidence,
} from '../services/ai/mockInterview/projectInspector.js';
import { buildLiveMockInterviewSystemPrompt } from '../services/ai/mockInterview/prompts.js';
import { generateLiveMockInterviewGuide, matchGuideQuestion } from '../services/ai/mockInterview/liveGuide.js';
import { redactSuggestion, roleFamily, suggestionFields } from '../services/ai/mockInterview/questionBank.js';
import { interviewerPersonaSchema } from '../services/ai/mockInterview/personas.js';
import { InterviewPracticeSignalSchema } from '../services/ai/mockInterview/practiceSignals.js';
import {
  CompanySimulationSchema,
  getInterviewRubric,
  getInterviewSpeakers,
  InterviewFormatSchema,
} from '../services/ai/mockInterview/formats.js';
import { storePreparedInterviewPrompt } from '../services/ai/interviewResume.js';
import { db } from '../db/database.js';
import { analyzeCodingRoundDebrief } from '../services/ai/mockInterview/analyzeCodingRoundDebrief.js';
import {
  defaultMockInterviewStore,
  type MockInterviewStore,
  type StoredQuestionEvaluation,
} from '../services/ai/mockInterview/store.js';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const RESUME_DAILY_LIMIT = parseInt(process.env.MOCK_RESUME_DAILY_LIMIT || '10', 10);
const INTERVIEW_DAILY_LIMIT = parseInt(process.env.MOCK_INTERVIEW_DAILY_LIMIT || '5', 10);
const DEBRIEF_DAILY_LIMIT = parseInt(process.env.MOCK_DEBRIEF_DAILY_LIMIT || '10', 10);
const TEST_ACCOUNT_DAILY_LIMIT = 500;

function getEffectiveDailyLimit(user: { role?: string; plan?: string; email?: string } | undefined, baseLimit: number): number {
  if (!user) return baseLimit;
  const isPrivilegedOrTest =
    user.plan === 'premium'
    || user.role === 'admin'
    || /(?:^|[@._-])test/i.test(user.email || '');
  return isPrivilegedOrTest ? Math.max(baseLimit, TEST_ACCOUNT_DAILY_LIMIT) : baseLimit;
}

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0 },
}).single('resume');

const updateResumeTextSchema = z.object({
  rawText: z.string().trim().min(50, 'Resume text must be at least 50 characters.').max(30_000),
});

const analyzeResumeSchema = z.object({
  resumeId: z.string().uuid(),
});

const tailorResumeSchema = z.object({
  resumeId: z.string().uuid(),
  jobDescription: z.string().trim().min(30, 'Add the job description to tailor this resume.').max(8000),
});

const realInterviewDebriefSchema = z.object({
  role: z.string().trim().max(100).optional(),
  company: z.string().trim().max(120).optional(),
  interviewDate: z.string().trim().max(20).optional(),
  round: z.string().trim().max(100).optional(),
  questions: z.array(z.string().trim().min(5).max(1200)).min(1).max(30),
});

const startInterviewSchema = z.object({
  resumeId: z.string().uuid().optional(),
  role: z.string().trim().min(2).max(100),
  level: z.enum(['intern', 'junior', 'mid', 'senior', 'staff']),
  interviewType: z.enum(['behavioral', 'technical', 'system_design', 'mixed', 'hr']),
  lengthPreset: z.enum(['focused', 'standard', 'full_loop']).default('standard'),
  jobDescription: z.string().trim().max(8000).optional(),
});

const answerSchema = z.object({
  answer: z.string().trim().max(4000).optional(),
  skip: z.boolean().optional(),
}).refine((v) => v.skip === true || (typeof v.answer === 'string' && v.answer.length > 0), {
  message: 'Provide an answer or choose skip.',
});

const feedbackSchema = z.object({
  realism: z.number().int().min(1).max(5),
  usefulness: z.number().int().min(1).max(5),
  confusingPart: z.string().trim().max(1000).default(''),
  wouldUseAgain: z.enum(['yes', 'maybe', 'no']),
  wantedNext: z.string().trim().max(1000).default(''),
});

const itemFeedbackSchema = z.object({
  targetId: z.string().trim().min(1).max(220),
  vote: z.enum(['up', 'down']).nullable().optional(),
  unrealistic: z.boolean().optional(),
}).strict().refine(value => value.vote !== undefined || value.unrealistic !== undefined, {
  message: 'Add a rating or an unrealistic flag.',
});

const profileInspectSchema = z.object({
  githubUrl: z.string().trim().max(500).optional(),
  githubRepoUrl: z.string().trim().max(500).optional(),
  projectUrl: z.string().trim().max(500).optional(),
  linkedinUrl: z.string().trim().max(500).optional(),
});

const livePrepareSchema = z.object({
  campusStage: z.enum(['fundamentals', 'project', 'hr']).optional(),
  resumeId: z.string().uuid().optional(),
  role: z.string().trim().min(2).max(100),
  level: z.enum(['intern', 'junior', 'mid', 'senior', 'staff']),
  interviewType: z.enum(['behavioral', 'technical', 'system_design', 'mixed', 'hr']),
  format: InterviewFormatSchema.optional(),
  companySimulation: CompanySimulationSchema.optional(),
  personaId: interviewerPersonaSchema.default('standard'),
  practiceSignalsEnabled: z.boolean().default(false),
  panelSize: z.union([z.literal(2), z.literal(3)]).optional(),
  jobDescription: z.string().trim().max(8000).optional(),
  githubUrl: z.string().trim().max(500).optional(),
  githubRepoUrl: z.string().trim().max(500).optional(),
  projectUrl: z.string().trim().max(500).optional(),
  projectContextId: z.string().uuid().optional(),
  linkedinUrl: z.string().trim().max(500).optional(),
  linkedinText: z.string().trim().max(12000).optional(),
  linkedinSummary: z.unknown().optional(),
}).superRefine((body, context) => {
  const format = body.format ?? (body.interviewType === 'hr' ? 'hr' : 'one_on_one');
  if (body.campusStage && (format !== 'panel' || body.companySimulation !== 'campus_placement')) {
    context.addIssue({ code: 'custom', path: ['campusStage'], message: 'Campus rounds require the campus placement panel.' });
  }
  if ((format === 'panel' || format === 'group_discussion') && body.personaId !== 'standard') {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['personaId'],
      message: 'Interviewer archetypes are not available for panel or group discussion formats.',
    });
  }
});

const liveCompleteSchema = z.object({
  transcript: z.array(LiveTranscriptTurnSchema).min(1).max(300),
  cameraSnapshots: CameraSnapshots.optional(),
  practiceSignals: z.array(InterviewPracticeSignalSchema).max(3).optional(),
});

const codingRoundDebriefRequestSchema = z.object({
  transcript: z.array(z.object({
    role: z.enum(['candidate', 'interviewer']), text: z.string().trim().min(1).max(2000),
    timestamp: z.number().finite(),
  }).strict()).min(1).max(300),
  activity: z.array(z.object({
    problemId: z.string().min(1).max(120),
    kind: z.enum(['code_snapshot', 'run_outcome']),
    timestamp: z.number().finite(),
    language: z.string().max(40).optional(),
    code: z.string().max(3500).optional(),
    passed: z.boolean().optional(),
    passedCount: z.number().int().min(0).max(500).optional(),
    totalCount: z.number().int().min(0).max(500).optional(),
    runtimeMs: z.number().int().min(0).max(600_000).optional(),
  }).strict()).max(8).default([]),
}).strict().superRefine((body, context) => {
  body.activity.forEach((item, index) => {
    if (item.kind === 'code_snapshot' && item.code === undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['activity', index, 'code'], message: 'Code snapshot is required.' });
    }
    if (item.kind === 'run_outcome' && (item.passed === undefined || item.passedCount === undefined || item.totalCount === undefined)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['activity', index], message: 'Aggregate run outcome is incomplete.' });
    }
  });
});

const codingRoundDebriefLimiter = rateLimit({
  windowMs: 60_000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({
    error: { code: 'CODING_DEBRIEF_RATE_LIMITED', message: 'Too many coding-round debrief requests. Try again in a minute.' },
  }),
});

async function assertAiAvailable(repo: AiRepository, router: ModelRouter, requireTextProvider = true): Promise<string> {
  if (requireTextProvider && !router.hasAnyConfiguredProvider()) {
    throw new AppError('AI provider (GEMINI_API_KEY) is not configured on the server.', 503, 'AI_UNAVAILABLE');
  }
  const flags = await repo.getRuntimeFlags();
  if (!flags.globalEnabled) {
    throw new AppError('AI features are temporarily disabled.', 503, 'AI_DISABLED');
  }
  const todaySpend = await repo.getTodaySpendMicroUsd();
  if (todaySpend >= flags.dailySpendCapMicroUsd) {
    throw new AppError('Daily AI budget cap reached. Please try again tomorrow.', 503, 'AI_BUDGET_REACHED');
  }
  const policy = await repo.upsertPolicyVersion('mock-interview-v1', 'mock-interview-v1');
  return policy.version;
}

async function logUsage(
  repo: AiRepository,
  userId: string,
  sessionId: string | null,
  policyVersion: string,
  metrics: LlmCallMetrics | null,
  feature: 'debrief' | 'live_coach' = 'debrief',
): Promise<void> {
  if (!metrics || (metrics.inputTokens === 0 && metrics.outputTokens === 0)) return;
  await repo.recordUsage({
    userId,
    sessionId: sessionId ?? undefined,
    feature,
    provider: metrics.provider,
    model: metrics.model,
    tier: metrics.provider === 'gemini' ? 'mid' : 'frontier',
    inputTokens: metrics.inputTokens,
    cachedInputTokens: 0,
    outputTokens: metrics.outputTokens,
    reasoningTokens: 0,
    costMicroUsd: metrics.costMicroUsd,
    cacheStatus: 'miss',
    verified: true,
    escalated: false,
    ruleIds: [],
    policyVersion,
    latencyMs: 0,
  });
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  let failed = false;
  async function worker() {
    while (!failed && cursor < items.length) {
      const idx = cursor++;
      try {
        results[idx] = await fn(items[idx], idx);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  const failure = workers.find(worker => worker.status === 'rejected');
  if (failure?.status === 'rejected') throw failure.reason;
  return results;
}

export function createMockInterviewRouter(deps?: {
  store?: MockInterviewStore;
  router?: ModelRouter;
  aiRepo?: AiRepository;
  analyzeCamera?: typeof analyzeInterviewCamera;
}): Router {
  const store = deps?.store ?? defaultMockInterviewStore;
  const router = deps?.router ?? defaultModelRouter;
  const getRepo = () => deps?.aiRepo ?? getAiRepository();
  const analyzeCamera = deps?.analyzeCamera ?? analyzeInterviewCamera;

  const runDebriefAnalysis = async (userId: string, debriefId: string) => {
    const debrief = await store.getDebrief(userId, debriefId);
    if (!debrief) throw new AppError('Interview debrief not found.', 404, 'DEBRIEF_NOT_FOUND');
    if (debrief.analysisStatus === 'ready') return debrief;

    const repo = getRepo();
    const policyVersion = await assertAiAvailable(repo, router);
    const quota = await store.reserveDailyLimit(
      userId,
      'interview_debrief',
      DEBRIEF_DAILY_LIMIT,
    );
    if (!quota.allowed) {
      throw new AppError(`Daily interview debrief limit (${quota.limit}/day) reached.`, 429, 'DEBRIEF_DAILY_LIMIT');
    }
    const { analysis, metrics } = await analyzeRealInterviewDebriefWithGemini({
      role: debrief.role ?? undefined,
      round: debrief.round ?? undefined,
      questions: debrief.questions,
    }, router);
    await logUsage(repo, userId, null, policyVersion, metrics);
    const updated = await store.updateDebriefAnalysis(userId, debriefId, analysis);
    if (!updated) throw new AppError('Interview debrief not found.', 404, 'DEBRIEF_NOT_FOUND');
    return updated;
  };

  const r = Router();
  const completingSessions = new Set<string>();
  r.use(requireAuth);

  r.get('/question-suggestions', async (req, res, next) => {
    try {
      res.json({ suggestions: await store.listQuestionSuggestions(req.user!.id) });
    } catch (error) { next(error); }
  });

  const sourceQuestionIndex = z.coerce.number().int().min(0).max(29);
  r.get('/debriefs/:id/questions/:index/suggestion', async (req, res, next) => {
    try {
      const draft = await store.previewQuestionSuggestion(req.user!.id, req.params.id, sourceQuestionIndex.parse(req.params.index));
      if (!draft) throw new AppError('Saved question not found.', 404, 'QUESTION_NOT_FOUND');
      res.json(draft);
    } catch (error) { next(error); }
  });

  r.post('/debriefs/:id/questions/:index/suggestion', async (req, res, next) => {
    try {
      const result = await store.submitQuestionSuggestion(req.user!.id, req.params.id,
        sourceQuestionIndex.parse(req.params.index), suggestionFields.parse(req.body));
      if (result === 'missing') throw new AppError('Saved question not found.', 404, 'QUESTION_NOT_FOUND');
      if (result === 'duplicate') throw new AppError('This question is already awaiting review.', 409, 'SUGGESTION_EXISTS');
      if (result === 'invalid') throw new AppError('Edit the question to remove instructions or identifying information.', 400, 'INVALID_SUGGESTION');
      res.status(201).json({ submitted: true });
    } catch (error) { next(error); }
  });

  r.delete('/question-suggestions/:id', async (req, res, next) => {
    try {
      if (!await store.removeQuestionSuggestion(req.params.id, req.user!.id)) {
        throw new AppError('Pending suggestion not found.', 404, 'SUGGESTION_NOT_FOUND');
      }
      res.json({ deleted: true });
    } catch (error) { next(error); }
  });

  // This endpoint returns feedback only. Transcript and activity are request-scoped and are never written to storage.
  r.post('/coding-rounds/:roundId/debrief', codingRoundDebriefLimiter, async (req, res, next) => {
    try {
      const body = codingRoundDebriefRequestSchema.parse(req.body);
      const assignment = db.getInterviewRound(req.params.roundId);
      if (!assignment || assignment.userId !== req.user!.id) {
        throw new AppError('Coding round not found.', 404, 'CODING_ROUND_NOT_FOUND');
      }
      const problemIds = new Set(assignment.questions.map(question => question.id));
      if (body.activity.some(item => !problemIds.has(item.problemId))) {
        throw new AppError('Coding activity does not match this round.', 403, 'CODING_ROUND_SCOPE_INVALID');
      }

      const repo = getRepo();
      const policyVersion = await assertAiAvailable(repo, router);
      const flags = await repo.getRuntimeFlags();
      if (flags.disabledModes.debrief) {
        throw new AppError('AI debriefs are temporarily unavailable.', 503, 'DEBRIEF_UNAVAILABLE');
      }
      const transcript = body.transcript.map(turn => ({
        ...turn,
        text: maskSecretsAndPii(turn.text).maskedText.slice(0, 2000),
      }));
      const activity = body.activity.map(item => ({
        ...item,
        ...(item.code !== undefined && { code: maskSecretsAndPii(item.code).maskedText.slice(0, 3500) }),
      }));
      const { debrief, metrics } = await analyzeCodingRoundDebrief({ transcript, activity }, router);
      await logUsage(repo, req.user!.id, null, policyVersion, metrics);
      res.json({ reasoningDebrief: debrief });
    } catch (err) {
      next(err);
    }
  });

  // List resumes for current user
  r.get('/resumes', async (req, res, next) => {
    try {
      const resumes = await store.listResumes(req.user!.id);
      res.json({ resumes });
    } catch (err) {
      next(err);
    }
  });

  // Upload & parse resume (PDF / DOCX / TXT, max 5 MB)
  r.post('/resume/upload', aiMinuteLimiter, (req, res, next) => {
    uploadMiddleware(req, res, async (uploadErr) => {
      try {
        if (uploadErr) {
          const msg = uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Resume files must be 5 MB or smaller.'
            : 'Upload one valid PDF, DOCX, or TXT resume at a time.';
          throw new AppError(msg, uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'INVALID_RESUME_UPLOAD');
        }
        if (!req.file) {
          throw new AppError('Choose a resume file to upload.', 400, 'RESUME_REQUIRED');
        }

        const repo = getRepo();
        const policyVersion = await assertAiAvailable(repo, router);
        const quota = await store.reserveDailyLimit(
          req.user!.id,
          'resume_analysis',
          getEffectiveDailyLimit(req.user, RESUME_DAILY_LIMIT),
        );
        if (!quota.allowed) {
          throw new AppError(`Daily resume limit (${quota.limit}/day) reached.`, 429, 'RESUME_DAILY_LIMIT');
        }

        const fileSize = req.file.buffer.length;
        const originalname = req.file.originalname || 'resume.pdf';
        let rawText: string;
        let contactDetails: string;
        try {
          ({ rawText, contactDetails } = await extractResumeTextWithContact({ buffer: req.file.buffer, originalname }));
        } finally {
          req.file.buffer.fill(0);
        }

        const { parsed, metrics } = await parseResumeWithGemini(rawText, router);
        await logUsage(repo, req.user!.id, null, policyVersion, metrics);

        const record = await store.createResume({
          userId: req.user!.id,
          fileName: originalname,
          fileSize,
          rawText,
          contactDetails: extractResumeContactBlock(contactDetails, parsed.name) || contactDetails,
          parsed,
          analysis: null,
          jobDescription: null,
          costMicroUsd: metrics.costMicroUsd,
        });

        res.status(201).json({ resume: record });
      } catch (err) {
        next(err);
      }
    });
  });

  // Allow user to edit extracted raw text (e.g. odd PDF layout) and re-parse
  r.put('/resume/:id/text', aiMinuteLimiter, async (req, res, next) => {
    try {
      const { rawText } = updateResumeTextSchema.parse(req.body);
      const existing = await store.getResume(req.user!.id, req.params.id);
      if (!existing) throw new AppError('Resume not found.', 404, 'RESUME_NOT_FOUND');

      const repo = getRepo();
      const policyVersion = await assertAiAvailable(repo, router);
      const contactDetails = extractResumeContactBlock(rawText, existing.parsed.name) || existing.contactDetails || '';
      const masked = maskResumeContactDetails(rawText);
      const { parsed, metrics } = await parseResumeWithGemini(masked, router);
      await logUsage(repo, req.user!.id, null, policyVersion, metrics);

      const updated = await store.updateResumeRawText(req.user!.id, existing.id, masked, parsed, metrics.costMicroUsd, contactDetails);
      res.json({ resume: updated });
    } catch (err) {
      next(err);
    }
  });

  // Analyze resume without a target job description.
  r.post('/resume/analyze', aiMinuteLimiter, async (req, res, next) => {
    try {
      const { resumeId } = analyzeResumeSchema.parse(req.body);
      const existing = await store.getResume(req.user!.id, resumeId);
      if (!existing) throw new AppError('Resume not found.', 404, 'RESUME_NOT_FOUND');

      const repo = getRepo();
      const policyVersion = await assertAiAvailable(repo, router);
      const quota = await store.reserveDailyLimit(
        req.user!.id,
        'resume_analysis',
        getEffectiveDailyLimit(req.user, RESUME_DAILY_LIMIT),
      );
      if (!quota.allowed) {
        throw new AppError(`Daily resume analysis limit (${quota.limit}/day) reached.`, 429, 'RESUME_DAILY_LIMIT');
      }

      const maskedResumeText = maskResumeContactDetails(existing.rawText);
      const { analysis, metrics } = await analyzeResumeWithGemini(existing.parsed, maskedResumeText, undefined, router);
      await logUsage(repo, req.user!.id, null, policyVersion, metrics);

      const updated = await store.updateResumeAnalysis(
        req.user!.id,
        existing.id,
        analysis,
        null,
        metrics.costMicroUsd,
      );
      res.json({ resume: updated });
    } catch (err) {
      next(err);
    }
  });

  // Generate a per-job resume preview without changing or storing the source resume.
  r.post('/resume/tailor', aiMinuteLimiter, async (req, res, next) => {
    try {
      const { resumeId, jobDescription } = tailorResumeSchema.parse(req.body);
      const existing = await store.getResume(req.user!.id, resumeId);
      if (!existing) throw new AppError('Resume not found.', 404, 'RESUME_NOT_FOUND');

      const repo = getRepo();
      const policyVersion = await assertAiAvailable(repo, router);
      const quota = await store.reserveDailyLimit(
        req.user!.id,
        'resume_analysis',
        getEffectiveDailyLimit(req.user, RESUME_DAILY_LIMIT),
      );
      if (!quota.allowed) {
        throw new AppError(`Daily resume analysis limit (${quota.limit}/day) reached.`, 429, 'RESUME_DAILY_LIMIT');
      }

      const maskedJobDescription = maskSecretsAndPii(jobDescription).maskedText;
      const resumeContent = {
        summary: existing.parsed.summary,
        experience: existing.parsed.experience,
        projects: existing.parsed.projects,
        skills: existing.parsed.skills,
      };
      const { tailoredResume, metrics } = await tailorResumeWithGemini(resumeContent, maskedJobDescription, router);
      await logUsage(repo, req.user!.id, null, policyVersion, metrics);
      res.json({ tailoredResume });
    } catch (err) {
      next(err);
    }
  });

  r.get('/debriefs', async (req, res, next) => {
    try {
      res.json({ debriefs: await store.listDebriefs(req.user!.id) });
    } catch (err) {
      next(err);
    }
  });

  r.post('/debriefs', aiMinuteLimiter, async (req, res, next) => {
    try {
      const body = realInterviewDebriefSchema.parse(req.body);
      const debrief = await store.createDebrief({
        userId: req.user!.id,
        role: body.role || null,
        company: body.company || null,
        interviewDate: body.interviewDate || null,
        round: body.round || null,
        questions: body.questions.map((question) => question.trim()),
        focusAreas: [],
        prepGuidance: null,
        analysisStatus: 'pending',
      });

      try {
        const analyzed = await runDebriefAnalysis(req.user!.id, debrief.id);
        res.status(201).json({ debrief: analyzed, analysisPending: false });
      } catch (analysisError) {
        console.warn('Real interview debrief saved with analysis pending.', analysisError instanceof Error ? analysisError.message : 'Unknown analysis error');
        res.status(201).json({ debrief, analysisPending: true });
      }
    } catch (err) {
      next(err);
    }
  });

  r.post('/debriefs/:id/analyze', aiMinuteLimiter, async (req, res, next) => {
    try {
      const debrief = await runDebriefAnalysis(req.user!.id, req.params.id);
      res.json({ debrief, analysisPending: false });
    } catch (err) {
      next(err);
    }
  });

  r.delete('/debriefs/:id', async (req, res, next) => {
    try {
      const deleted = await store.deleteDebrief(req.user!.id, req.params.id);
      if (!deleted) throw new AppError('Interview debrief not found.', 404, 'DEBRIEF_NOT_FOUND');
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  r.delete('/resume/:id', async (req, res, next) => {
    try {
      const ok = await store.deleteResume(req.user!.id, req.params.id);
      if (!ok) throw new AppError('Resume not found.', 404, 'RESUME_NOT_FOUND');
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  // List sessions + average cost telemetry
  r.get('/sessions', async (req, res, next) => {
    try {
      const [sessions, costMetrics] = await Promise.all([
        store.listSessions(req.user!.id),
        store.getAverageCostMetrics(),
      ]);
      res.json({ sessions, costMetrics });
    } catch (err) {
      next(err);
    }
  });

  r.get('/coaching-profile', async (req, res, next) => {
    try {
      res.json({ profile: await store.getCoachingProfile(req.user!.id) });
    } catch (err) {
      next(err);
    }
  });

  r.post('/profile/inspect', aiMinuteLimiter, async (req, res, next) => {
    try {
      const body = profileInspectSchema.parse(req.body);
      const [projects, linkedin] = await Promise.all([
        inspectInterviewProject({ userId: req.user!.id, ...body }),
        body.linkedinUrl ? inspectLinkedinProfile(body.linkedinUrl).catch((error) => ({
          status: 'blocked' as const,
          url: body.linkedinUrl!,
          summary: null,
          message: error instanceof Error ? error.message : 'LinkedIn blocked automated access.',
        })) : Promise.resolve(null),
      ]);
      res.json({
        github: projects.evidence.githubProfile,
        repository: projects.evidence.repository,
        project: projects.evidence.portfolio,
        projectContextId: projects.contextId,
        linkedin,
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/live/recommend', async (req, res, next) => {
    try {
      const input = z.object({
        resumeId: z.string().uuid().optional(),
        withoutResume: z.boolean().default(false),
        roleHint: z.string().max(100).default(''),
        context: z.string().max(12000).default(''),
      }).parse(req.body);
      const resumes = input.withoutResume ? [] : await store.listResumes(req.user!.id);
      res.json(recommendSetup(resumes, input.resumeId, input.roleHint, input.context, input.withoutResume));
    } catch (err) {
      next(err);
    }
  });

  r.post('/live/prepare', aiMinuteLimiter, async (req, res, next) => {
    try {
      if (process.env.MOCK_INTERVIEW_LAUNCH_ENABLED === 'false') {
        throw new AppError('New mock interviews are temporarily paused.', 503, 'MOCK_INTERVIEWS_PAUSED');
      }
      const body = livePrepareSchema.parse(req.body);
      if (body.campusStage && body.campusStage !== 'fundamentals') {
        const prerequisites = body.campusStage === 'project'
          ? ['fundamentals'] as const
          : ['fundamentals', 'project'] as const;
        const sessions = await store.listSessions(req.user!.id);
        if (!prerequisites.every(stage => sessions.some(session =>
          session.campusStage === stage && session.status === 'completed' && session.reportSummary))) {
          throw new AppError('Complete the earlier Campus Drive Week rounds first.', 409, 'CAMPUS_ROUND_LOCKED');
        }
      }
      const repo = getRepo();
      const policyVersion = await assertAiAvailable(repo, router, false);
      const quota = await store.reserveDailyLimit(
        req.user!.id,
        'interview_start',
        getEffectiveDailyLimit(req.user, INTERVIEW_DAILY_LIMIT),
      );
      if (!quota.allowed) {
        throw new AppError(`Daily mock interview limit (${quota.limit}/day) reached.`, 429, 'INTERVIEW_DAILY_LIMIT');
      }

      let parsedResume = null;
      if (body.resumeId) {
        const resume = await store.getResume(req.user!.id, body.resumeId);
        if (!resume) throw new AppError('Selected resume not found.', 404, 'RESUME_NOT_FOUND');
        parsedResume = resume.parsed;
      }
      const maskedJd = body.jobDescription ? maskSecretsAndPii(body.jobDescription).maskedText : undefined;
      const maskedLinkedin = body.linkedinText ? maskSecretsAndPii(body.linkedinText).maskedText : undefined;
      let projectEvidence = body.projectContextId
        ? getInterviewProjectEvidence(body.projectContextId, req.user!.id, body)
        : undefined;
      if (!projectEvidence && (body.githubUrl || body.githubRepoUrl || body.projectUrl)) {
        projectEvidence = (await inspectInterviewProject({ userId: req.user!.id, ...body })).evidence;
      }
      const normalizeRole = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const targetRole = normalizeRole(body.role);
      const [debriefs, community, coachingProfile] = await Promise.all([
        store.listDebriefs(req.user!.id), store.listPublishedQuestions(), store.getCoachingProfile(req.user!.id),
      ]);
      const family = roleFamily(body.role);
      const privateQuestions = debriefs
        .filter(debrief => debrief.role && (normalizeRole(debrief.role) === targetRole ||
          (family !== 'general' && roleFamily(debrief.role) === family)))
        .flatMap(debrief => debrief.questions.map((question, index) => ({
          id: `private-${debrief.id}-${index}`,
          question: redactSuggestion(question, debrief.company, debrief.interviewDate),
        })));
      const format = body.format ?? (body.interviewType === 'hr' ? 'hr' : 'one_on_one');
      const focus = format === 'hr' ? 'hr' : body.interviewType;
      const panelSize = body.panelSize ?? recommendPanelSize(body.role, body.level);
      const speakers = getInterviewSpeakers(format, panelSize, Boolean(body.campusStage));
      const { guide: interviewGuide, metrics: guideMetrics } = await generateLiveMockInterviewGuide({
        role: body.role,
        level: body.level,
        interviewType: focus,
        format,
        companySimulation: body.companySimulation,
        personaId: body.personaId,
        parsedResume,
        projectEvidence: projectEvidence ?? null,
        jobDescription: maskedJd,
        privateQuestions,
        community,
      }, router);
      const prompt = buildLiveMockInterviewSystemPrompt({
        campusStage: body.campusStage,
        role: body.role,
        level: body.level,
        interviewType: focus,
        format,
        companySimulation: body.companySimulation,
        personaId: body.personaId,
        panelSize,
        jobDescription: maskedJd,
        parsedResume,
        projectEvidence: projectEvidence ?? null,
        linkedinSummary: body.linkedinSummary ?? null,
        linkedinText: maskedLinkedin,
        interviewGuide,
        coachingFocus: coachingProfile.weakCompetencies,
      });

      const liveContextId = storePreparedInterviewPrompt('live-context', req.user!.id, prompt, {
        format, speakers, practiceSignalsEnabled: body.practiceSignalsEnabled,
      });
      const plan = {
        opening_greeting: coachingProfile.weakCompetencies[0]
          ? `Welcome to your ${body.level} ${body.role} live interview. ${coachingProfile.weakCompetencies[0].openingLine}`
          : `Welcome to your ${body.level} ${body.role} live interview.`,
        questions: [{
          id: 1,
          text: 'Live interview opening question.',
          phase: 'warmup' as const,
          category: 'role_based' as const,
          what_good_looks_like: 'A clear, relevant spoken introduction.',
          max_followups: 3,
        }],
      };
      const created = await store.createSession({
        userId: req.user!.id,
        resumeId: body.resumeId ?? null,
        mode: 'live',
        githubUrl: projectEvidence?.githubProfile?.status === 'ok'
          ? `https://github.com/${projectEvidence.githubProfile.username}` : null,
        githubRepoUrl: projectEvidence?.repository?.url ?? null,
        projectUrl: projectEvidence?.portfolio?.url ?? null,
        githubSummary: projectEvidence?.githubProfile ? {
          ...projectEvidence.githubProfile,
          repos: projectEvidence.githubProfile.repos.map(repo => ({ ...repo, readmeExcerpt: '' })),
        } : null,
        projectEvidence: projectEvidence ? summarizeInterviewProjectEvidence(projectEvidence) : null,
        linkedinUrl: body.linkedinUrl ?? null,
        linkedinText: maskedLinkedin ?? null,
        maxQuestions: 20,
        role: body.role,
        level: body.level,
        interviewType: focus,
        personaId: body.personaId,
        practiceSignalsEnabled: body.practiceSignalsEnabled,
        format,
        companySimulation: body.companySimulation,
        campusStage: body.campusStage,
        speakers,
        lengthPreset: 'full_loop',
        jobDescription: maskedJd ?? null,
        plan,
        currentQuestionIndex: 0,
        followupsUsed: 0,
        status: 'in_progress',
        totalInputTokens: guideMetrics?.inputTokens ?? 0,
        totalOutputTokens: guideMetrics?.outputTokens ?? 0,
        totalCostMicroUsd: guideMetrics?.costMicroUsd ?? 0,
      }, {
        role: 'interviewer',
        content: 'Live interview opening.',
        questionIndex: 0,
        phase: 'warmup',
      }, interviewGuide.questions);
      if (guideMetrics) await logUsage(repo, req.user!.id, created.session.id, policyVersion, guideMetrics, 'live_coach');
      res.status(201).json({
        session: created.session,
        liveContextId,
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/:id/complete', aiMinuteLimiter, aiConcurrencyLimiter(1), async (req, res, next) => {
    const stream = req.accepts(['json', 'text/event-stream']) === 'text/event-stream';
    const sessionKey = JSON.stringify([req.user!.id, req.params.id]);
    let ownsCompletion = false;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    res.vary('Accept');

    const sendEvent = (event: string, data: object) => {
      if (!stream || res.destroyed || res.writableEnded) return;
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'private, no-store, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
        heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
        res.once('close', () => clearInterval(heartbeat));
      }
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const progress = (percent: number, activity: string) => sendEvent('progress', { percent, activity });
    const completed = (result: NonNullable<Awaited<ReturnType<typeof store.getReport>>>) => {
      if (res.destroyed) return;
      if (!stream) {
        res.json(result);
        return;
      }
      sendEvent('done', { percent: 100, activity: 'Report ready' });
      res.end();
    };

    try {
      const body = liveCompleteSchema.parse(req.body);
      if (completingSessions.has(sessionKey)) {
        throw new AppError('Your report is still being generated. Wait a moment, then try again.', 409, 'REPORT_IN_PROGRESS');
      }
      completingSessions.add(sessionKey);
      ownsCompletion = true;
      const data = await store.getSession(req.user!.id, req.params.id);
      if (!data) throw new AppError('Interview session not found.', 404, 'SESSION_NOT_FOUND');
      if (data.session.status !== 'in_progress') {
        const existingReport = await store.getReport(req.user!.id, req.params.id);
        if (existingReport) {
          completed(existingReport);
          return;
        }
        throw new AppError('This interview session has already ended.', 409, 'SESSION_ENDED');
      }

      const repo = getRepo();
      const policyVersion = await assertAiAvailable(repo, router);
      progress(12, 'Preparing your transcript');
      const resume = data.session.resumeId ? await store.getResume(req.user!.id, data.session.resumeId) : null;

      let currentQuestionIndex = -1;
      const savedTurns = body.transcript.map((turn) => {
        if (turn.role === 'interviewer') currentQuestionIndex += 1;
        const content = turn.role === 'candidate'
          ? maskSecretsAndPii(turn.content).maskedText
          : turn.content;
        return {
          id: randomUUID(),
          role: turn.role,
          content,
          questionIndex: currentQuestionIndex,
          phase: 'warmup' as const,
          capturedAtMs: turn.timestamp,
        };
      });

      const exchanges: Array<typeof savedTurns> = [];
      for (const turn of savedTurns) {
        if (turn.role === 'interviewer') {
          exchanges.push([turn]);
        } else {
          exchanges.at(-1)?.push(turn);
        }
      }

      let addedInput = 0;
      let addedOutput = 0;
      let addedCost = 0;
      const answeredExchanges = exchanges.filter((turns) => turns.length > 1);
      const guide = await store.getPrivateGuide(req.user!.id, data.session.id);
      const format = data.session.format ?? (data.session.interviewType === 'hr' ? 'hr' : 'one_on_one');
      const answerCount = answeredExchanges.length;
      let analyzed = 0;
      if (answerCount) progress(25, 'Analyzing your answers');
      const evaluated = await mapWithConcurrency(answeredExchanges, 3, async (turns) => {
        const question = turns[0];
        const agenda = matchGuideQuestion(question.content, guide);
        const { evaluation, metrics } = await evaluateAnswerWithGemini({
          role: data.session.role,
          level: data.session.level,
          questionText: question.content,
          whatGoodLooksLike: agenda
            ? [agenda.objective, ...new Set(agenda.strongSignals)].join(' ')
            : getInterviewRubric(format, data.session.companySimulation),
          turns,
          parsedResume: resume?.parsed ?? null,
        }, router);
        addedInput += metrics.inputTokens;
        addedOutput += metrics.outputTokens;
        addedCost += metrics.costMicroUsd;
        await logUsage(repo, req.user!.id, data.session.id, policyVersion, metrics);
        analyzed += 1;
        progress(25 + Math.floor(50 * analyzed / answerCount), `Analyzed ${analyzed} of ${answerCount} ${answerCount === 1 ? 'answer' : 'answers'}`);
        return {
          questionIndex: question.questionIndex,
          questionText: question.content,
          phase: agenda?.phase ?? 'warmup' as const,
          evaluation,
          matched: Boolean(agenda),
        };
      });

      progress(80, 'Assembling your feedback');
      const reportOverall = buildReport({
        format,
        companySimulation: data.session.companySimulation,
        evaluationsSummary: evaluated.map(item => item.evaluation),
      });

      let cameraFeedback: InterviewCameraFeedback | undefined;
      if (body.cameraSnapshots) {
        const snapshots = [...new Set(body.cameraSnapshots)];
        cameraFeedback = { status: 'insufficient' };
        if (snapshots.length >= 2) {
          cameraFeedback = { status: 'unavailable' };
          try {
            const flags = await repo.getRuntimeFlags();
            const spend = await repo.getTodaySpendMicroUsd();
            if (flags.globalEnabled && spend < flags.dailySpendCapMicroUsd) {
              progress(88, 'Reviewing your camera feedback');
              const { feedback, metrics } = await analyzeCamera(snapshots);
              cameraFeedback = feedback;
              addedInput += metrics.inputTokens;
              addedOutput += metrics.outputTokens;
              addedCost += metrics.costMicroUsd;
              await logUsage(repo, req.user!.id, data.session.id, policyVersion, metrics);
            }
          } catch {
            // Camera coaching is independent of the transcript and score.
          }
        }
      }

      progress(95, 'Saving your report');
      const saved = await store.saveCompletedLiveSession(
        req.user!.id,
        data.session.id,
        savedTurns,
        (guide.length ? evaluated.filter(item => item.matched) : evaluated).map(({ matched: _matched, ...item }) => item),
        reportOverall,
        addedInput,
        addedOutput,
        addedCost,
        cameraFeedback,
        data.session.practiceSignalsEnabled
          ? body.practiceSignals?.map((signal) => ({
            ...signal,
            summary: maskSecretsAndPii(signal.summary).maskedText.slice(0, 600),
            evidence: signal.evidence.map((item) => ({
              ...item,
              excerpt: maskSecretsAndPii(item.excerpt).maskedText.slice(0, 280),
            })),
          }))
          : undefined,
      );
      if (!saved) throw new AppError('Interview session not found.', 404, 'SESSION_NOT_FOUND');
      completed(saved);
    } catch (err) {
      if (!res.destroyed) {
        if (stream && res.headersSent) {
          sendEvent('error', { message: err instanceof AppError ? err.message : 'Could not generate the interview report. Please try again.' });
          res.end();
        } else {
          next(err);
        }
      }
    } finally {
      clearInterval(heartbeat);
      if (ownsCompletion) completingSessions.delete(sessionKey);
    }
  });

  // Start a new mock interview session
  r.post('/start', aiMinuteLimiter, async (req, res, next) => {
    next(new AppError('Text mock interviews are no longer supported. Use live/prepare.', 410, 'TEXT_INTERVIEW_REMOVED'));
  });

  // Get session state & messages (for resume on refresh/disconnect)
  r.get('/:id', async (req, res, next) => {
    try {
      const data = await store.getSession(req.user!.id, req.params.id);
      if (!data) throw new AppError('Interview session not found.', 404, 'SESSION_NOT_FOUND');
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  // Submit candidate answer (or skip) and advance turn engine
  r.post('/:id/answer', aiMinuteLimiter, async (req, res, next) => {
    next(new AppError('Text interview answers are no longer supported.', 410, 'TEXT_INTERVIEW_REMOVED'));
  });

  // Finish interview, evaluate answered questions, and build final report
  r.post('/:id/finish', aiMinuteLimiter, async (req, res, next) => {
    try {
      const existingReport = await store.getReport(req.user!.id, req.params.id);
      if (existingReport) {
        res.json(existingReport);
        return;
      }

      const data = await store.getSession(req.user!.id, req.params.id);
      if (!data) throw new AppError('Interview session not found.', 404, 'SESSION_NOT_FOUND');

      const repo = getRepo();
      const policyVersion = await assertAiAvailable(repo, router);
      const resume = data.session.resumeId ? await store.getResume(req.user!.id, data.session.resumeId) : null;

      // Group messages by questionIndex for questions that have at least one non-skipped candidate answer
      const byQuestion = new Map<number, typeof data.messages>();
      for (const msg of data.messages) {
        const list = byQuestion.get(msg.questionIndex) ?? [];
        list.push(msg);
        byQuestion.set(msg.questionIndex, list);
      }

      const answeredItems: Array<{
        questionIndex: number;
        questionText: string;
        whatGoodLooksLike: string;
        phase: typeof data.session.plan.questions[number]['phase'];
        turns: typeof data.messages;
      }> = [];

      for (const [qIdx, msgs] of [...byQuestion.entries()].sort((a, b) => a[0] - b[0])) {
        const candidateMsgs = msgs.filter((m) => m.role === 'candidate' && m.content !== '[Skipped question]');
        if (candidateMsgs.length === 0) continue;
        const planned = data.session.plan.questions[qIdx];
        if (!planned) continue;
        answeredItems.push({
          questionIndex: qIdx,
          questionText: planned.text,
          whatGoodLooksLike: planned.what_good_looks_like,
          phase: planned.phase,
          turns: msgs,
        });
      }

      let addedInput = 0;
      let addedOutput = 0;
      let addedCost = 0;

      const evaluated = await mapWithConcurrency(answeredItems, 3, async (item) => {
        const { evaluation, metrics } = await evaluateAnswerWithGemini(
          {
            role: data.session.role,
            level: data.session.level,
            questionText: item.questionText,
            whatGoodLooksLike: item.whatGoodLooksLike,
            turns: item.turns,
            parsedResume: resume?.parsed ?? null,
          },
          router,
        );
        addedInput += metrics.inputTokens;
        addedOutput += metrics.outputTokens;
        addedCost += metrics.costMicroUsd;
        await logUsage(repo, req.user!.id, data.session.id, policyVersion, metrics);
        return {
          questionIndex: item.questionIndex,
          questionText: item.questionText,
          phase: item.phase,
          evaluation,
        } satisfies Omit<StoredQuestionEvaluation, 'id' | 'sessionId'>;
      });

      const report = buildReport({
        format: data.session.format,
        companySimulation: data.session.companySimulation,
        evaluationsSummary: evaluated.map(item => item.evaluation),
      });

      const saved = await store.saveCompletedEvaluationAndReport(
        req.user!.id,
        data.session.id,
        evaluated,
        report,
        addedInput,
        addedOutput,
        addedCost,
      );

      res.json({
        ...saved,
        messages: data.messages,
      });
    } catch (err) {
      next(err);
    }
  });

  // Fetch report
  r.get('/report/:id', async (req, res, next) => {
    try {
      const report = await store.getReport(req.user!.id, req.params.id);
      if (!report) throw new AppError('Report not found.', 404, 'REPORT_NOT_FOUND');
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  // Submit 5-question beta feedback
  r.post('/report/:id/feedback', async (req, res, next) => {
    try {
      const body = feedbackSchema.parse(req.body);
      const updated = await store.saveReportFeedback(req.user!.id, req.params.id, body);
      if (!updated) throw new AppError('Report not found.', 404, 'REPORT_NOT_FOUND');
      res.json({ report: updated });
    } catch (err) {
      next(err);
    }
  });

  r.post('/report/:id/item-feedback', async (req, res, next) => {
    try {
      const body = itemFeedbackSchema.parse(req.body);
      const updated = await store.saveReportItemFeedback(req.user!.id, req.params.id, body.targetId, {
        ...(body.vote !== undefined ? { vote: body.vote } : {}),
        ...(body.unrealistic !== undefined ? { unrealistic: body.unrealistic } : {}),
      });
      if (updated === 'invalid_target') throw new AppError('That feedback item is not part of this report.', 400, 'INVALID_FEEDBACK_TARGET');
      if (!updated) throw new AppError('Report not found.', 404, 'REPORT_NOT_FOUND');
      res.json({ report: updated });
    } catch (err) {
      next(err);
    }
  });

  // Delete session & report ("delete my data")
  r.delete('/:id', async (req, res, next) => {
    try {
      const ok = await store.deleteSession(req.user!.id, req.params.id);
      if (!ok) throw new AppError('Interview session not found.', 404, 'SESSION_NOT_FOUND');
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  });

  return r;
}

export default createMockInterviewRouter();
