import { randomUUID } from 'node:crypto';
import { readStore, writeStore } from '../../../db/jsonStoreFile.js';
import { reportStorageFailure } from '../../../observability.js';
import { AppError } from '../../../middleware/errorHandler.js';
import path from 'node:path';
import type { InterviewCameraFeedback } from './analyzeCamera.js';
import { buildReport, performanceTier } from './buildReport.js';
import type { CompanySimulation, InterviewFormat, InterviewSpeaker } from './formats.js';
import type { InterviewLengthPreset, InterviewLevel, InterviewType } from './prompts.js';
import type { InterviewerPersonaId } from './personas.js';
import type { InterviewPracticeSignal } from './practiceSignals.js';
import type { InterviewProjectEvidenceSummary } from './projectInspector.js';
import { sanitizeParsedResume } from './sanitizeResume.js';
import { extractResumeContactBlock } from './resumeContact.js';
import type { PrivateGuideQuestion } from './liveGuide.js';
import { curatedQuestions, questionKey, redactSuggestion, safeQuestionText, type BankQuestion, type QuestionDraft } from './questionBank.js';
import {
  ParsedResumeSchema,
  type AnswerEvaluation,
  type FinalReport,
  type InterviewPhase,
  type InterviewPlan,
  type ParsedResume,
  type ResumeAnalysis,
  type InterviewDebriefAnalysis,
} from './schemas.js';

export interface StoredResumeRecord {
  id: string;
  userId: string;
  fileName: string;
  fileSize: number;
  rawText: string;
  contactDetails?: string;
  parsed: ParsedResume;
  analysis: ResumeAnalysis | null;
  jobDescription: string | null;
  costMicroUsd: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredInterviewSession {
  id: string;
  userId: string;
  resumeId: string | null;
  mode?: 'text' | 'live';
  githubUrl?: string | null;
  githubRepoUrl?: string | null;
  projectUrl?: string | null;
  githubSummary?: unknown | null;
  projectEvidence?: InterviewProjectEvidenceSummary | null;
  linkedinUrl?: string | null;
  linkedinText?: string | null;
  maxQuestions?: number;
  role: string;
  level: InterviewLevel;
  interviewType: InterviewType;
  personaId?: InterviewerPersonaId;
  practiceSignalsEnabled?: boolean;
  campusStage?: 'fundamentals' | 'project' | 'hr';
  format?: InterviewFormat;
  companySimulation?: CompanySimulation;
  speakers?: InterviewSpeaker[];
  lengthPreset: InterviewLengthPreset;
  jobDescription: string | null;
  plan: InterviewPlan;
  currentQuestionIndex: number;
  followupsUsed: number;
  status: 'in_progress' | 'completed' | 'abandoned';
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostMicroUsd: number;
  startedAt: string;
  endedAt: string | null;
}

export interface StoredInterviewMessage {
  id: string;
  sessionId: string;
  role: 'interviewer' | 'candidate';
  content: string;
  questionIndex: number;
  phase: InterviewPhase;
  createdAt: string;
  capturedAtMs?: number;
}

export interface StoredQuestionEvaluation {
  id: string;
  sessionId: string;
  questionIndex: number;
  questionText: string;
  phase: InterviewPhase;
  evaluation: AnswerEvaluation;
}

export interface StoredBetaFeedback {
  realism: number;
  usefulness: number;
  confusingPart: string;
  wouldUseAgain: 'yes' | 'maybe' | 'no';
  wantedNext: string;
  submittedAt: string;
}

export interface StoredInterviewItemFeedback {
  targetId: string;
  vote: 'up' | 'down' | null;
  unrealistic: boolean;
  updatedAt: string;
}

export interface StoredInterviewReport {
  id: string;
  sessionId: string;
  userId: string;
  overall: FinalReport;
  scoreScale?: 10;
  cameraFeedback?: InterviewCameraFeedback;
  practiceSignals?: InterviewPracticeSignal[];
  totalCostMicroUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  questionCount: number;
  userFeedback: StoredBetaFeedback | null;
  itemFeedback?: StoredInterviewItemFeedback[];
  createdAt: string;
}

export type InterviewCompetencyKey = keyof AnswerEvaluation['scores'];

export interface StoredWeakInterviewCompetency {
  key: InterviewCompetencyKey;
  label: string;
  averageScore: number;
  ratedAnswers: number;
  interviews: number;
  practiceTip: string;
  openingLine: string;
}

export interface StoredInterviewCoachingProfile {
  weakCompetencies: StoredWeakInterviewCompetency[];
  completedInterviewCount: number;
  basedOnInterviewCount: number;
  updatedAt: string | null;
}

export interface StoredRealInterviewDebrief {
  id: string;
  userId: string;
  role: string | null;
  company: string | null;
  interviewDate: string | null;
  round: string | null;
  questions: string[];
  focusAreas: string[];
  prepGuidance: string | null;
  analysisStatus: 'pending' | 'ready';
  createdAt: string;
  updatedAt: string;
}

interface MockInterviewStoreSchema {
  resumes: StoredResumeRecord[];
  sessions: StoredInterviewSession[];
  messages: StoredInterviewMessage[];
  evaluations: StoredQuestionEvaluation[];
  reports: StoredInterviewReport[];
  debriefs: StoredRealInterviewDebrief[];
  questionSuggestions: QuestionSuggestion[];
  publishedQuestions: PublishedQuestion[];
  privateGuides: Record<string, PrivateGuideQuestion[]>;
  dailyUsage: Record<string, number>;
  coachingProfiles: Record<string, StoredInterviewCoachingProfile>;
}

type QuestionSuggestion = QuestionDraft & {
  id: string;
  userId: string;
  debriefId: string;
  questionIndex: number;
  createdAt: string;
};
type PublishedQuestion = BankQuestion & { archived: boolean };

const EMPTY_STORE = (): MockInterviewStoreSchema => ({
  resumes: [],
  sessions: [],
  messages: [],
  evaluations: [],
  reports: [],
  debriefs: [],
  questionSuggestions: [],
  publishedQuestions: [],
  privateGuides: {},
  dailyUsage: {},
  coachingProfiles: {},
});

const COACHING_COMPETENCIES: Record<InterviewCompetencyKey, Omit<StoredWeakInterviewCompetency, 'averageScore' | 'ratedAnswers' | 'interviews'>> = {
  relevance: {
    key: 'relevance',
    label: 'Direct relevance',
    practiceTip: 'Lead with a direct answer, then connect each detail back to the question.',
    openingLine: "Last time, your answers did not always address the question directly. Let's focus on that.",
  },
  structure: {
    key: 'structure',
    label: 'Answer structure',
    practiceTip: 'Organize each example as context, your action, and the result.',
    openingLine: "Last time, your answers needed clearer structure. Let's focus on that.",
  },
  specificity: {
    key: 'specificity',
    label: 'Specific examples',
    practiceTip: 'Use one concrete example: name your action, a decision you made, and the result.',
    openingLine: "Last time, your answers lacked specifics. Let's focus on that.",
  },
  clarity: {
    key: 'clarity',
    label: 'Clear, concise delivery',
    practiceTip: 'Use shorter sentences, define technical terms, and state the key point first.',
    openingLine: "Last time, your answers could be clearer and more concise. Let's focus on that.",
  },
};

function toTenPointReport(report: StoredInterviewReport): StoredInterviewReport {
  const overall = report.overall;
  const score = typeof overall.overall_score === 'number'
    ? report.scoreScale === 10 ? overall.overall_score : Number((overall.overall_score * 2).toFixed(1))
    : null;
  const fallback = buildReport({ evaluationsSummary: [] });
  return {
    ...report,
    scoreScale: 10,
    overall: {
      ...overall,
      ...(!overall.coaching_verified && {
        summary: 'Evidence-checked coaching is unavailable for this report.',
        top_strengths: [],
        top_improvements: [],
        practice_next: fallback.practice_next,
      }),
      overall_score: score,
      hire_signal: performanceTier(score),
    },
  };
}

function toTenPointEvaluation(evaluation: StoredQuestionEvaluation): StoredQuestionEvaluation {
  const scores = evaluation.evaluation.scores;
  return {
    ...evaluation,
    evaluation: {
      ...evaluation.evaluation,
      scores: {
        relevance: typeof scores.relevance === 'number' ? scores.relevance * 2 : null,
        structure: typeof scores.structure === 'number' ? scores.structure * 2 : null,
        specificity: typeof scores.specificity === 'number' ? scores.specificity * 2 : null,
        clarity: typeof scores.clarity === 'number' ? scores.clarity * 2 : null,
      },
    },
  };
}

function defaultStorePath(): string {
  if (process.env.MOCK_INTERVIEW_STORE_PATH) {
    return path.resolve(process.env.MOCK_INTERVIEW_STORE_PATH);
  }
  return process.cwd().endsWith('backend')
    ? path.resolve(process.cwd(), 'data', 'mock_interviews.json')
    : path.resolve(process.cwd(), 'backend', 'data', 'mock_interviews.json');
}

export class MockInterviewStore {
  private readonly filePath: string;
  private store: MockInterviewStoreSchema = EMPTY_STORE();
  private loaded = false;
  private storageFailed = false;
  private lockQueue: Promise<void> = Promise.resolve();

  constructor(customPath?: string) {
    this.filePath = customPath || defaultStorePath();
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.lockQueue;
    let release!: () => void;
    this.lockQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      await this.ensureLoaded();
      return await fn();
    } finally {
      release();
    }
  }

  private sanitizeStoredParsed(parsed: unknown): ParsedResume {
    return sanitizeParsedResume(ParsedResumeSchema.parse(parsed ?? {}));
  }

  public async init(): Promise<void> {
    await this.withLock(async () => undefined);
  }

  private async ensureLoaded(): Promise<void> {
    if (this.storageFailed) throw new AppError('Interview storage is temporarily unavailable.', 503, 'INTERVIEW_STORAGE_UNAVAILABLE');
    if (this.loaded) return;
    try {
      const parsed = await readStore<MockInterviewStoreSchema>(this.filePath,
        ['resumes', 'sessions', 'messages', 'evaluations', 'reports', 'debriefs', 'questionSuggestions', 'publishedQuestions'],
        ['privateGuides', 'dailyUsage', 'coachingProfiles']);
      if (!parsed) {
        await this.persist();
        this.loaded = true;
        return;
      }
      this.store = {
        resumes: Array.isArray(parsed.resumes)
          ? parsed.resumes.map((r) => ({
              ...r,
              contactDetails: typeof r.contactDetails === 'string'
                ? r.contactDetails
                : extractResumeContactBlock(r.rawText || '', typeof r.parsed?.name === 'string' ? r.parsed.name : ''),
              parsed: this.sanitizeStoredParsed(r.parsed),
            }))
          : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        evaluations: Array.isArray(parsed.evaluations) ? parsed.evaluations : [],
        reports: Array.isArray(parsed.reports) ? parsed.reports : [],
        debriefs: Array.isArray(parsed.debriefs) ? parsed.debriefs : [],
        questionSuggestions: Array.isArray(parsed.questionSuggestions) ? parsed.questionSuggestions : [],
        publishedQuestions: Array.isArray(parsed.publishedQuestions) ? parsed.publishedQuestions : [],
        privateGuides: parsed.privateGuides ?? {},
        dailyUsage: parsed.dailyUsage && typeof parsed.dailyUsage === 'object' ? parsed.dailyUsage : {},
        coachingProfiles: parsed.coachingProfiles && typeof parsed.coachingProfiles === 'object' && !Array.isArray(parsed.coachingProfiles)
          ? parsed.coachingProfiles
          : {},
      };
    } catch (error) {
      if (this.storageFailed) throw error;
      this.storageFailed = true;
      reportStorageFailure('interview', 'read');
      throw new AppError('Interview storage is temporarily unavailable.', 503, 'INTERVIEW_STORAGE_UNAVAILABLE');
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    try {
      await writeStore(this.filePath, this.store);
    } catch {
      this.storageFailed = true;
      reportStorageFailure('interview', 'write');
      throw new AppError('Interview storage is temporarily unavailable.', 503, 'INTERVIEW_STORAGE_UNAVAILABLE');
    }
  }

  private buildCoachingProfile(userId: string): StoredInterviewCoachingProfile {
    const completedSessionIds = new Set(this.store.sessions
      .filter(session => session.userId === userId && session.status === 'completed')
      .map(session => session.id));
    const reports = this.store.reports
      .filter(report => report.userId === userId && completedSessionIds.has(report.sessionId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const recentReports = reports.slice(0, 1);
    const ratedByCompetency = new Map<InterviewCompetencyKey, { sessionScores: number[]; ratedAnswers: number }>();
    for (const key of Object.keys(COACHING_COMPETENCIES) as InterviewCompetencyKey[]) {
      ratedByCompetency.set(key, { sessionScores: [], ratedAnswers: 0 });
    }

    for (const report of recentReports) {
      const evaluations = this.store.evaluations.filter(evaluation => evaluation.sessionId === report.sessionId);
      const scaleMultiplier = report.scoreScale === 10 ? 1 : 2;
      for (const key of Object.keys(COACHING_COMPETENCIES) as InterviewCompetencyKey[]) {
        const scores = evaluations
          .map(evaluation => evaluation.evaluation?.scores?.[key])
          .filter((score): score is number => typeof score === 'number' && Number.isFinite(score))
          .map(score => score * scaleMultiplier);
        if (scores.length === 0) continue;
        const aggregate = ratedByCompetency.get(key)!;
        aggregate.sessionScores.push(scores.reduce((sum, score) => sum + score, 0) / scores.length);
        aggregate.ratedAnswers += scores.length;
      }
    }

    const weakCompetencies = (Object.keys(COACHING_COMPETENCIES) as InterviewCompetencyKey[])
      .flatMap(key => {
        const aggregate = ratedByCompetency.get(key)!;
        if (aggregate.ratedAnswers === 0 || aggregate.sessionScores.length === 0) return [];
        const averageScore = Number((aggregate.sessionScores.reduce((sum, score) => sum + score, 0) / aggregate.sessionScores.length).toFixed(1));
        if (averageScore > 6.5) return [];
        return [{
          ...COACHING_COMPETENCIES[key],
          averageScore,
          ratedAnswers: aggregate.ratedAnswers,
          interviews: aggregate.sessionScores.length,
        }];
      })
      .sort((a, b) => a.averageScore - b.averageScore);

    return {
      weakCompetencies,
      completedInterviewCount: reports.length,
      basedOnInterviewCount: recentReports.length,
      updatedAt: reports[0]?.createdAt ?? null,
    };
  }

  private refreshCoachingProfile(userId: string): StoredInterviewCoachingProfile {
    const profile = this.buildCoachingProfile(userId);
    this.store.coachingProfiles[userId] = profile;
    return profile;
  }

  public async getCoachingProfile(userId: string): Promise<StoredInterviewCoachingProfile> {
    return this.withLock(async () => {
      const profile = this.buildCoachingProfile(userId);
      if (JSON.stringify(this.store.coachingProfiles[userId]) !== JSON.stringify(profile)) {
        this.store.coachingProfiles[userId] = profile;
        await this.persist();
      }
      return profile;
    });
  }

  public async reserveDailyLimit(
    userId: string,
    kind: 'resume_analysis' | 'interview_start' | 'interview_debrief',
    limit: number,
    now = new Date(),
  ): Promise<{ allowed: boolean; used: number; limit: number }> {
    return this.withLock(async () => {
      const day = now.toISOString().slice(0, 10);
      const key = `${userId}:${kind}:${day}`;
      const used = this.store.dailyUsage[key] ?? 0;
      if (used >= limit) {
        return { allowed: false, used, limit };
      }
      this.store.dailyUsage[key] = used + 1;
      await this.persist();
      return { allowed: true, used: used + 1, limit };
    });
  }

  public async createResume(input: Omit<StoredResumeRecord, 'id' | 'createdAt' | 'updatedAt'>): Promise<StoredResumeRecord> {
    return this.withLock(async () => {
      const now = new Date().toISOString();
      const record: StoredResumeRecord = {
        ...input,
        contactDetails: input.contactDetails ?? '',
        parsed: this.sanitizeStoredParsed(input.parsed),
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
      };
      this.store.resumes.unshift(record);
      await this.persist();
      return record;
    });
  }

  public async updateResumeAnalysis(
    userId: string,
    resumeId: string,
    analysis: ResumeAnalysis,
    jobDescription: string | null,
    addedCostMicroUsd: number,
  ): Promise<StoredResumeRecord | null> {
    return this.withLock(async () => {
      const record = this.store.resumes.find((r) => r.id === resumeId && r.userId === userId);
      if (!record) return null;
      record.analysis = analysis;
      record.jobDescription = jobDescription;
      record.costMicroUsd += addedCostMicroUsd;
      record.updatedAt = new Date().toISOString();
      await this.persist();
      return record;
    });
  }

  public async updateResumeRawText(
    userId: string,
    resumeId: string,
    rawText: string,
    parsed: ParsedResume,
    addedCostMicroUsd: number,
    contactDetails?: string,
  ): Promise<StoredResumeRecord | null> {
    return this.withLock(async () => {
      const record = this.store.resumes.find((r) => r.id === resumeId && r.userId === userId);
      if (!record) return null;
      record.rawText = rawText;
      if (contactDetails?.trim()) record.contactDetails = contactDetails.trim();
      record.parsed = this.sanitizeStoredParsed(parsed);
      record.analysis = null;
      record.costMicroUsd += addedCostMicroUsd;
      record.updatedAt = new Date().toISOString();
      await this.persist();
      return record;
    });
  }

  public async getResume(userId: string, resumeId: string): Promise<StoredResumeRecord | null> {
    return this.withLock(async () => {
      return this.store.resumes.find((r) => r.id === resumeId && r.userId === userId) ?? null;
    });
  }

  public async listResumes(userId: string): Promise<StoredResumeRecord[]> {
    return this.withLock(async () => {
      return this.store.resumes.filter((r) => r.userId === userId);
    });
  }

  public async deleteResume(userId: string, resumeId: string): Promise<boolean> {
    return this.withLock(async () => {
      const before = this.store.resumes.length;
      this.store.resumes = this.store.resumes.filter((r) => !(r.id === resumeId && r.userId === userId));
      if (this.store.resumes.length === before) return false;
      await this.persist();
      return true;
    });
  }

  public async createDebrief(input: Omit<StoredRealInterviewDebrief, 'id' | 'createdAt' | 'updatedAt'>): Promise<StoredRealInterviewDebrief> {
    return this.withLock(async () => {
      const now = new Date().toISOString();
      const debrief: StoredRealInterviewDebrief = { ...input, id: randomUUID(), createdAt: now, updatedAt: now };
      this.store.debriefs.unshift(debrief);
      await this.persist();
      return debrief;
    });
  }

  public async updateDebriefAnalysis(
    userId: string,
    debriefId: string,
    analysis: InterviewDebriefAnalysis,
  ): Promise<StoredRealInterviewDebrief | null> {
    return this.withLock(async () => {
      const debrief = this.store.debriefs.find((record) => record.id === debriefId && record.userId === userId);
      if (!debrief) return null;
      debrief.focusAreas = analysis.focusAreas;
      debrief.prepGuidance = analysis.prepGuidance;
      debrief.analysisStatus = 'ready';
      debrief.updatedAt = new Date().toISOString();
      await this.persist();
      return debrief;
    });
  }

  public async getDebrief(userId: string, debriefId: string): Promise<StoredRealInterviewDebrief | null> {
    return this.withLock(async () => this.store.debriefs.find((record) => record.id === debriefId && record.userId === userId) ?? null);
  }

  public async listDebriefs(userId: string): Promise<StoredRealInterviewDebrief[]> {
    return this.withLock(async () => this.store.debriefs.filter((record) => record.userId === userId));
  }

  public async deleteDebrief(userId: string, debriefId: string): Promise<boolean> {
    return this.withLock(async () => {
      const before = this.store.debriefs.length;
      this.store.debriefs = this.store.debriefs.filter((record) => !(record.id === debriefId && record.userId === userId));
      if (this.store.debriefs.length === before) return false;
      this.store.questionSuggestions = this.store.questionSuggestions.filter(item => item.debriefId !== debriefId || item.userId !== userId);
      await this.persist();
      return true;
    });
  }

  public async previewQuestionSuggestion(userId: string, debriefId: string, questionIndex: number) {
    return this.withLock(async () => {
      const debrief = this.store.debriefs.find(item => item.id === debriefId && item.userId === userId);
      const question = debrief?.questions[questionIndex];
      return question && debrief ? { question: redactSuggestion(question, debrief.company, debrief.interviewDate).slice(0, 220) } : null;
    });
  }

  public async submitQuestionSuggestion(userId: string, debriefId: string, questionIndex: number, draft: QuestionDraft) {
    return this.withLock(async () => {
      const debrief = this.store.debriefs.find(item => item.id === debriefId && item.userId === userId);
      if (!debrief?.questions[questionIndex]) return 'missing';
      const question = redactSuggestion(draft.question, debrief.company, debrief.interviewDate);
      const topic = redactSuggestion(draft.topic, debrief.company, debrief.interviewDate);
      if (question.length < 5 || !safeQuestionText(question) || topic !== draft.topic) return 'invalid';
      if (this.store.questionSuggestions.some(item => item.userId === userId && item.debriefId === debriefId && item.questionIndex === questionIndex)) return 'duplicate';
      const entry = { ...draft, question, id: randomUUID(), userId, debriefId, questionIndex, createdAt: new Date().toISOString() };
      this.store.questionSuggestions = [...this.store.questionSuggestions, entry];
      try { await this.persist(); } catch (error) {
        this.store.questionSuggestions = this.store.questionSuggestions.filter(item => item.id !== entry.id);
        throw error;
      }
      return 'submitted';
    });
  }

  public async listQuestionSuggestions(userId?: string) {
    return this.withLock(async () => this.store.questionSuggestions
      .filter(item => userId === undefined || item.userId === userId)
      .map(({ id, question, role, topic, createdAt, debriefId, questionIndex }) => ({
        id, question, role, topic, createdAt, ...(userId === undefined ? {} : { debriefId, questionIndex }),
      })));
  }

  public async removeQuestionSuggestion(id: string, userId?: string) {
    return this.withLock(async () => {
      const before = this.store.questionSuggestions;
      const remaining = before.filter(item => item.id !== id || (userId !== undefined && item.userId !== userId));
      if (remaining.length === before.length) return false;
      this.store.questionSuggestions = remaining;
      try { await this.persist(); } catch (error) {
        this.store.questionSuggestions = before;
        throw error;
      }
      return true;
    });
  }

  public async approveQuestionSuggestion(id: string, question: Omit<BankQuestion, 'source' | 'id'>) {
    return this.withLock(async () => {
      const before = this.store.questionSuggestions;
      if (!before.some(item => item.id === id)) return 'missing';
      const key = questionKey(question.question);
      if ([...curatedQuestions, ...this.store.publishedQuestions].some(entry => questionKey(entry.question) === key)) return 'duplicate';
      const entry: PublishedQuestion = { ...question, id: randomUUID(), source: 'community', archived: false };
      const published = this.store.publishedQuestions;
      this.store.publishedQuestions = [...published, entry];
      this.store.questionSuggestions = before.filter(item => item.id !== id);
      try { await this.persist(); } catch (error) {
        this.store.publishedQuestions = published;
        this.store.questionSuggestions = before;
        throw error;
      }
      return 'approved';
    });
  }

  public async listPublishedQuestions(includeArchived = false) {
    return this.withLock(async () => this.store.publishedQuestions.filter(entry => includeArchived || !entry.archived));
  }

  public async archiveQuestion(id: string) {
    return this.withLock(async () => {
      const entry = this.store.publishedQuestions.find(item => item.id === id);
      if (!entry) return false;
      if (entry.archived) return true;
      entry.archived = true;
      try { await this.persist(); } catch (error) {
        entry.archived = false;
        throw error;
      }
      return true;
    });
  }

  public async getPrivateGuide(userId: string, sessionId: string): Promise<PrivateGuideQuestion[]> {
    return this.withLock(async () => this.store.sessions.some(item => item.id === sessionId && item.userId === userId)
      ? this.store.privateGuides[sessionId] ?? [] : []);
  }

  public async createSession(
    input: Omit<StoredInterviewSession, 'id' | 'startedAt' | 'endedAt'>,
    initialMessage: Omit<StoredInterviewMessage, 'id' | 'sessionId' | 'createdAt'>,
    privateGuide?: PrivateGuideQuestion[],
  ): Promise<{ session: StoredInterviewSession; messages: StoredInterviewMessage[] }> {
    return this.withLock(async () => {
      const now = new Date().toISOString();
      const session: StoredInterviewSession = {
        ...input,
        id: randomUUID(),
        startedAt: now,
        endedAt: null,
      };
      const message: StoredInterviewMessage = {
        ...initialMessage,
        id: randomUUID(),
        sessionId: session.id,
        createdAt: now,
      };
      this.store.sessions.unshift(session);
      this.store.messages.push(message);
      if (privateGuide) this.store.privateGuides[session.id] = privateGuide;
      await this.persist();
      return { session, messages: [message] };
    });
  }

  public async getSession(userId: string, sessionId: string): Promise<{
    session: StoredInterviewSession;
    messages: StoredInterviewMessage[];
  } | null> {
    return this.withLock(async () => {
      const session = this.store.sessions.find((s) => s.id === sessionId && s.userId === userId);
      if (!session) return null;
      const messages = this.store.messages.filter((m) => m.sessionId === sessionId);
      return { session, messages };
    });
  }

  public async listSessions(userId: string): Promise<Array<StoredInterviewSession & {
    messageCount: number;
    reportSummary: { overallScore: number | null; hireSignal: FinalReport['hire_signal']; skills: Record<string, number | null> } | null;
  }>> {
    return this.withLock(async () => {
      const userSessions = this.store.sessions.filter((s) => s.userId === userId);
      return userSessions.map((s) => {
        const messageCount = this.store.messages.filter((m) => m.sessionId === s.id).length;
        const storedReport = this.store.reports.find((r) => r.sessionId === s.id && r.userId === userId);
        const report = storedReport && toTenPointReport(storedReport);
        const answers = report?.overall.coaching_verified
          ? this.store.evaluations.filter((item) => item.sessionId === s.id).map((item) => item.evaluation)
          : [];
        const average = (values: Array<number | null | undefined>) => {
          const scored = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
          return scored.length ? scored.reduce((sum, value) => sum + value, 0) / scored.length : null;
        };
        return {
          ...s,
          messageCount,
          reportSummary: report
            ? { overallScore: report.overall.overall_score, hireSignal: report.overall.hire_signal, skills: {
              correctness: average(answers.map((answer) => answer.practiceSkills?.correctness)),
              depth: average(answers.map((answer) => answer.practiceSkills?.depth)),
              specificity: average(answers.map((answer) => answer.scores.specificity)),
              clarity: average(answers.map((answer) => answer.scores.clarity)),
              structure: average(answers.map((answer) => answer.scores.structure)),
            } }
            : null,
        };
      });
    });
  }

  public async appendTurnMessages(
    userId: string,
    sessionId: string,
    candidateMessage: Omit<StoredInterviewMessage, 'id' | 'sessionId' | 'createdAt'>,
    interviewerMessage: Omit<StoredInterviewMessage, 'id' | 'sessionId' | 'createdAt'>,
    patch: {
      currentQuestionIndex: number;
      followupsUsed: number;
      status: StoredInterviewSession['status'];
      addedInputTokens: number;
      addedOutputTokens: number;
      addedCostMicroUsd: number;
    },
  ): Promise<{ session: StoredInterviewSession; messages: StoredInterviewMessage[] } | null> {
    return this.withLock(async () => {
      const session = this.store.sessions.find((s) => s.id === sessionId && s.userId === userId);
      if (!session) return null;
      const t1 = new Date().toISOString();
      const cand: StoredInterviewMessage = {
        ...candidateMessage,
        id: randomUUID(),
        sessionId,
        createdAt: t1,
      };
      const t2 = new Date(Date.now() + 1).toISOString();
      const inter: StoredInterviewMessage = {
        ...interviewerMessage,
        id: randomUUID(),
        sessionId,
        createdAt: t2,
      };
      this.store.messages.push(cand, inter);
      session.currentQuestionIndex = patch.currentQuestionIndex;
      session.followupsUsed = patch.followupsUsed;
      session.status = patch.status;
      session.totalInputTokens += patch.addedInputTokens;
      session.totalOutputTokens += patch.addedOutputTokens;
      session.totalCostMicroUsd += patch.addedCostMicroUsd;
      if (patch.status === 'completed') {
        session.endedAt = t2;
      }
      await this.persist();
      const messages = this.store.messages.filter((m) => m.sessionId === sessionId);
      return { session, messages };
    });
  }

  public async saveCompletedEvaluationAndReport(
    userId: string,
    sessionId: string,
    evaluations: Array<Omit<StoredQuestionEvaluation, 'id' | 'sessionId'>>,
    reportOverall: FinalReport,
    addedInputTokens: number,
    addedOutputTokens: number,
    addedCostMicroUsd: number,
  ): Promise<{
    session: StoredInterviewSession;
    evaluations: StoredQuestionEvaluation[];
    report: StoredInterviewReport;
  } | null> {
    return this.withLock(async () => {
      const session = this.store.sessions.find((s) => s.id === sessionId && s.userId === userId);
      if (!session) return null;
      session.status = 'completed';
      session.endedAt ??= new Date().toISOString();
      session.totalInputTokens += addedInputTokens;
      session.totalOutputTokens += addedOutputTokens;
      session.totalCostMicroUsd += addedCostMicroUsd;

      this.store.evaluations = this.store.evaluations.filter((e) => e.sessionId !== sessionId);
      const savedEvals: StoredQuestionEvaluation[] = evaluations.map((e) => ({
        ...e,
        id: randomUUID(),
        sessionId,
      }));
      this.store.evaluations.push(...savedEvals);

      this.store.reports = this.store.reports.filter((r) => r.sessionId !== sessionId);
      const report: StoredInterviewReport = {
        id: randomUUID(),
        sessionId,
        userId,
        overall: reportOverall,
        scoreScale: 10,
        totalCostMicroUsd: session.totalCostMicroUsd,
        totalInputTokens: session.totalInputTokens,
        totalOutputTokens: session.totalOutputTokens,
        questionCount: savedEvals.length,
        userFeedback: null,
        itemFeedback: [],
        createdAt: new Date().toISOString(),
      };
      this.store.reports.unshift(report);
      this.refreshCoachingProfile(userId);
      await this.persist();
      return { session, evaluations: savedEvals, report };
    });
  }

  public async saveCompletedLiveSession(
    userId: string,
    sessionId: string,
    messages: Array<Omit<StoredInterviewMessage, 'sessionId' | 'createdAt'>>,
    evaluations: Array<Omit<StoredQuestionEvaluation, 'id' | 'sessionId'>>,
    reportOverall: FinalReport,
    addedInputTokens: number,
    addedOutputTokens: number,
    addedCostMicroUsd: number,
    cameraFeedback?: StoredInterviewReport['cameraFeedback'],
    practiceSignals?: StoredInterviewReport['practiceSignals'],
  ): Promise<{
    session: StoredInterviewSession;
    evaluations: StoredQuestionEvaluation[];
    report: StoredInterviewReport;
    messages: StoredInterviewMessage[];
  } | null> {
    return this.withLock(async () => {
      const session = this.store.sessions.find((s) => s.id === sessionId && s.userId === userId);
      if (!session) return null;
      session.status = 'completed';
      session.mode = 'live';
      session.endedAt ??= new Date().toISOString();
      session.totalInputTokens += addedInputTokens;
      session.totalOutputTokens += addedOutputTokens;
      session.totalCostMicroUsd += addedCostMicroUsd;

      this.store.messages = this.store.messages.filter((m) => m.sessionId !== sessionId);
      const now = Date.now();
      const savedMessages = messages.map((message, index) => ({
        ...message,
        sessionId,
        createdAt: new Date(now + index).toISOString(),
      }));
      this.store.messages.push(...savedMessages);

      this.store.evaluations = this.store.evaluations.filter((e) => e.sessionId !== sessionId);
      const savedEvals = evaluations.map((evaluation) => ({
        ...evaluation,
        id: randomUUID(),
        sessionId,
      }));
      this.store.evaluations.push(...savedEvals);

      this.store.reports = this.store.reports.filter((r) => r.sessionId !== sessionId);
      const report: StoredInterviewReport = {
        id: randomUUID(),
        sessionId,
        userId,
        overall: reportOverall,
        scoreScale: 10,
        cameraFeedback,
        ...(practiceSignals?.length ? { practiceSignals } : {}),
        totalCostMicroUsd: session.totalCostMicroUsd,
        totalInputTokens: session.totalInputTokens,
        totalOutputTokens: session.totalOutputTokens,
        questionCount: savedEvals.length,
        userFeedback: null,
        itemFeedback: [],
        createdAt: new Date().toISOString(),
      };
      this.store.reports.unshift(report);
      this.refreshCoachingProfile(userId);
      await this.persist();
      return { session, evaluations: savedEvals, report, messages: savedMessages };
    });
  }

  public async getReport(userId: string, sessionId: string): Promise<{
    session: StoredInterviewSession;
    evaluations: StoredQuestionEvaluation[];
    report: StoredInterviewReport;
    messages: StoredInterviewMessage[];
  } | null> {
    return this.withLock(async () => {
      const session = this.store.sessions.find((s) => s.id === sessionId && s.userId === userId);
      const report = this.store.reports.find((r) => r.sessionId === sessionId && r.userId === userId);
      if (!session || !report) return null;
      const evaluations = this.store.evaluations
        .filter((e) => e.sessionId === sessionId)
        .sort((a, b) => a.questionIndex - b.questionIndex);
      const messages = this.store.messages.filter((m) => m.sessionId === sessionId);
      const isLegacyScale = report.scoreScale !== 10;
      return {
        session,
        evaluations: evaluations.map(item => {
          const scaled = isLegacyScale ? toTenPointEvaluation(item) : item;
          if (report.overall.coaching_verified) return scaled;
          return {
            ...scaled,
            evaluation: { ...scaled.evaluation, strengths: [], gaps: [], improved_answer: null },
          };
        }),
        report: toTenPointReport(report),
        messages,
      };
    });
  }

  public async saveReportFeedback(
    userId: string,
    sessionId: string,
    feedback: Omit<StoredBetaFeedback, 'submittedAt'>,
  ): Promise<StoredInterviewReport | null> {
    return this.withLock(async () => {
      const report = this.store.reports.find((r) => r.sessionId === sessionId && r.userId === userId);
      if (!report) return null;
      report.userFeedback = {
        ...feedback,
        submittedAt: new Date().toISOString(),
      };
      await this.persist();
      return toTenPointReport(report);
    });
  }

  public async saveReportItemFeedback(
    userId: string,
    sessionId: string,
    targetId: string,
    patch: { vote?: 'up' | 'down' | null; unrealistic?: boolean },
  ): Promise<StoredInterviewReport | 'invalid_target' | null> {
    return this.withLock(async () => {
      const report = this.store.reports.find((r) => r.sessionId === sessionId && r.userId === userId);
      if (!report) return null;
      const evaluations = this.store.evaluations.filter((item) => item.sessionId === sessionId);
      const messages = this.store.messages.filter((item) => item.sessionId === sessionId);
      const validTarget = targetId.startsWith('question:evaluation:')
        ? evaluations.some(item => targetId === `question:evaluation:${item.id}`)
        : targetId.startsWith('question:message:')
          ? messages.some(item => targetId === `question:message:${item.id}` && item.role === 'interviewer')
          : targetId.startsWith('feedback:evaluation:')
            ? evaluations.some(item => {
              if (targetId === `feedback:evaluation:${item.id}:improved_answer`) return true;
              const match = targetId.match(new RegExp(`^feedback:evaluation:${item.id}:(strength|gap):(\\d+)$`));
              if (!match) return false;
              const index = Number(match[2]);
              return match[1] === 'strength'
                ? index < item.evaluation.strengths.length
                : index < item.evaluation.gaps.length;
            })
            : targetId === 'feedback:overall:summary' || targetId === 'feedback:overall:practice_next'
              || [...report.overall.top_strengths.keys()].some(index => targetId === `feedback:overall:strength:${index}`)
              || [...report.overall.top_improvements.keys()].some(index => targetId === `feedback:overall:improvement:${index}`);
      if (!validTarget) return 'invalid_target';

      const entries = report.itemFeedback ?? [];
      const existing = entries.find(entry => entry.targetId === targetId);
      const next: StoredInterviewItemFeedback = {
        targetId,
        vote: patch.vote !== undefined ? patch.vote : existing?.vote ?? null,
        unrealistic: patch.unrealistic !== undefined ? patch.unrealistic : existing?.unrealistic ?? false,
        updatedAt: new Date().toISOString(),
      };
      report.itemFeedback = existing
        ? entries.map(entry => entry.targetId === targetId ? next : entry)
        : [...entries, next];
      await this.persist();
      return toTenPointReport(report);
    });
  }

  public async deleteSession(userId: string, sessionId: string): Promise<boolean> {
    return this.withLock(async () => {
      const before = this.store.sessions.length;
      this.store.sessions = this.store.sessions.filter((s) => !(s.id === sessionId && s.userId === userId));
      if (this.store.sessions.length === before) return false;
      this.store.messages = this.store.messages.filter((m) => m.sessionId !== sessionId);
      this.store.evaluations = this.store.evaluations.filter((e) => e.sessionId !== sessionId);
      this.store.reports = this.store.reports.filter((r) => r.sessionId !== sessionId);
      delete this.store.privateGuides[sessionId];
      this.refreshCoachingProfile(userId);
      await this.persist();
      return true;
    });
  }

  public async getAverageCostMetrics(): Promise<{
    completedInterviews: number;
    averageCostMicroUsd: number;
  }> {
    return this.withLock(async () => {
      const completed = this.store.reports;
      if (completed.length === 0) return { completedInterviews: 0, averageCostMicroUsd: 0 };
      const sum = completed.reduce((acc, r) => acc + r.totalCostMicroUsd, 0);
      return {
        completedInterviews: completed.length,
        averageCostMicroUsd: Math.round(sum / completed.length),
      };
    });
  }
}

export const defaultMockInterviewStore = new MockInterviewStore();
