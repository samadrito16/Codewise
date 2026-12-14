import { apiFetch, apiRequest } from './api';
import { readEventStream } from './eventStream';
import type { CompanySimulation } from './companyInterviewSimulations';
import type { InterviewerPersonaId, InterviewPracticeSignal } from '../types/interview';

export type InterviewLengthPreset = 'focused' | 'standard' | 'full_loop';
export type InterviewLevel = 'intern' | 'junior' | 'mid' | 'senior' | 'staff';
export type InterviewType = 'behavioral' | 'technical' | 'system_design' | 'mixed' | 'hr';
export interface InterviewReportProgress {
  percent: number;
  activity: string;
}

type LiveInterviewTranscript = Array<{ role: 'interviewer' | 'candidate'; content: string; timestamp?: number }>;
export interface InterviewSetupSettings {
  role: string;
  level: InterviewLevel;
  interviewType: InterviewType;
  format: InterviewFormat;
  companySimulation: CompanySimulation;
  voice: string;
}

export interface InterviewSetupRecommendation {
  resumeId: string | null;
  settings: InterviewSetupSettings;
}
export type InterviewPhase =
  | 'warmup'
  | 'resume_deep_dive'
  | 'technical_depth'
  | 'behavioral_ownership'
  | 'candidate_qa';

export interface ParsedResume {
  name: string;
  summary: string | null;
  experience: Array<{ company: string; title: string; dates: string; bullets: string[] }>;
  projects: Array<{ name: string; tech: string[]; bullets: string[] }>;
  skills: string[];
  /** Legacy saved records may still contain these; new parsing omits them. */
  education?: Array<{ institution: string; degree: string; years: string; grade: string }>;
  certifications?: string[];
}

export type TailoredResume = Omit<ParsedResume, 'name'>;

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

export interface ResumeAnalysis {
  ats_score: number;
  section_feedback: Array<{ section: string; issues: string[]; suggestions: string[] }>;
  bullet_rewrites: Array<{ original: string; improved: string; why: string }>;
  missing_sections: string[];
  jd_match: { score: number; matched_keywords: string[]; missing_keywords: string[] } | null;
  top_priorities: string[];
}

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

export interface PlannedQuestion {
  id: number;
  text: string;
  phase: InterviewPhase;
  category: 'resume_based' | 'role_based' | 'behavioral' | 'system_design' | 'candidate_qa';
  what_good_looks_like: string;
  max_followups: number;
}

export type InterviewFormat = 'one_on_one' | 'panel' | 'stress' | 'group_discussion' | 'hr';
export type CampusStage = 'fundamentals' | 'project' | 'hr';
export type PracticeSkill = 'correctness' | 'depth' | 'specificity' | 'clarity' | 'structure';
export interface InterviewSpeaker { name: string; role: string }

export interface StoredInterviewSession {
  campusStage?: CampusStage;
  id: string;
  userId: string;
  resumeId: string | null;
  role: string;
  level: InterviewLevel;
  interviewType: InterviewType;
  personaId?: InterviewerPersonaId;
  practiceSignalsEnabled?: boolean;
  format?: InterviewFormat;
  companySimulation?: CompanySimulation;
  speakers?: InterviewSpeaker[];
  lengthPreset: InterviewLengthPreset;
  jobDescription: string | null;
  plan: { opening_greeting: string; questions: PlannedQuestion[] };
  currentQuestionIndex: number;
  followupsUsed: number;
  status: 'in_progress' | 'completed' | 'abandoned';
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostMicroUsd: number;
  startedAt: string;
  endedAt: string | null;
  mode?: 'text' | 'live';
  githubUrl?: string | null;
  githubRepoUrl?: string | null;
  projectUrl?: string | null;
  githubSummary?: unknown | null;
  projectEvidence?: unknown | null;
  linkedinUrl?: string | null;
  linkedinText?: string | null;
  messageCount?: number;
  reportSummary?: { overallScore: number | null; hireSignal: string | null; skills?: Partial<Record<PracticeSkill, number | null>> } | null;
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

export interface TranscriptEvidence {
  messageId: string;
  start: number;
  end: number;
  kind: 'quote' | 'answer';
}

export interface AnswerEvaluation {
  interviewerNote?: string;
  scores: { relevance: number | null; structure: number | null; specificity: number | null; clarity: number | null };
  strengths: string[];
  gaps: string[];
  evidence_quotes: string[];
  improved_answer: string | null;
  scoreEvidence?: Record<keyof AnswerEvaluation['scores'], TranscriptEvidence[]>;
}

export interface StoredQuestionEvaluation {
  id: string;
  sessionId: string;
  questionIndex: number;
  questionText: string;
  phase: InterviewPhase;
  evaluation: AnswerEvaluation;
}

export type InterviewCameraFeedback =
  | { status: 'available'; eyeContact: CameraObservation | null; posture: CameraObservation | null }
  | { status: 'insufficient' | 'unavailable' };

interface CameraObservation {
  observation: string;
  tip: string;
}

export interface StoredInterviewReport {
  id: string;
  sessionId: string;
  userId: string;
  overall: {
    overall_score: number | null;
    hire_signal: 'strong_hire' | 'hire' | 'lean_hire' | 'lean_no_hire' | 'no_hire' | null;
    evidence_status?: 'ready' | 'insufficient_evidence';
    coaching_verified?: true;
    summary: string;
    top_strengths: string[];
    top_improvements: string[];
    practice_next: string;
  };
  scoreScale?: 10;
  cameraFeedback?: InterviewCameraFeedback;
  practiceSignals?: InterviewPracticeSignal[];
  totalCostMicroUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  questionCount: number;
  userFeedback: {
    realism: number;
    usefulness: number;
    confusingPart: string;
    wouldUseAgain: 'yes' | 'maybe' | 'no';
    wantedNext: string;
    submittedAt: string;
  } | null;
  itemFeedback?: InterviewItemFeedback[];
  createdAt: string;
}

export interface InterviewItemFeedback {
  targetId: string;
  vote: 'up' | 'down' | null;
  unrealistic: boolean;
  updatedAt: string;
}

export interface InterviewCoachingCompetency {
  key: 'relevance' | 'structure' | 'specificity' | 'clarity';
  label: string;
  averageScore: number;
  ratedAnswers: number;
  interviews: number;
  practiceTip: string;
  openingLine: string;
}

export interface InterviewCoachingProfile {
  weakCompetencies: InterviewCoachingCompetency[];
  completedInterviewCount: number;
  basedOnInterviewCount: number;
  updatedAt: string | null;
}

export const mockInterviewApi = {
  listResumes: () => apiRequest<{ resumes: StoredResumeRecord[] }>('/mock-interview/resumes'),

  uploadResume: (file: File) => {
    const form = new FormData();
    form.append('resume', file);
    return apiRequest<{ resume: StoredResumeRecord }>('/mock-interview/resume/upload', {
      method: 'POST',
      body: form,
    });
  },

  updateResumeText: (resumeId: string, rawText: string) =>
    apiRequest<{ resume: StoredResumeRecord }>(`/mock-interview/resume/${encodeURIComponent(resumeId)}/text`, {
      method: 'PUT',
      body: JSON.stringify({ rawText }),
    }),

  analyzeResume: (resumeId: string) =>
    apiRequest<{ resume: StoredResumeRecord }>('/mock-interview/resume/analyze', {
      method: 'POST',
      body: JSON.stringify({ resumeId }),
    }),

  tailorResume: (resumeId: string, jobDescription: string) =>
    apiRequest<{ tailoredResume: TailoredResume }>('/mock-interview/resume/tailor', {
      method: 'POST',
      body: JSON.stringify({ resumeId, jobDescription }),
    }),

  deleteResume: (resumeId: string) =>
    apiRequest<{ deleted: boolean }>(`/mock-interview/resume/${encodeURIComponent(resumeId)}`, {
      method: 'DELETE',
    }),

  listSessions: () =>
    apiRequest<{
      sessions: StoredInterviewSession[];
      costMetrics: { completedInterviews: number; averageCostMicroUsd: number };
    }>('/mock-interview/sessions'),

  getCoachingProfile: () =>
    apiRequest<{ profile: InterviewCoachingProfile }>('/mock-interview/coaching-profile', { silent: true }),

  getSession: (sessionId: string) =>
    apiRequest<{ session: StoredInterviewSession; messages: StoredInterviewMessage[] }>(
      `/mock-interview/${encodeURIComponent(sessionId)}`,
    ),

  inspectProfiles: (payload: { githubUrl?: string; githubRepoUrl?: string; projectUrl?: string; linkedinUrl?: string }) =>
    apiRequest<{
      github: {
        username: string;
        bio: string | null;
        company: string | null;
        publicRepos: number;
        repos: Array<{ name: string; description: string | null; language: string | null; stars: number; topics: string[]; readmeExcerpt: string }>;
        status: 'ok' | 'unavailable';
        warning?: string;
      } | null;
      repository: {
        url: string;
        fullName: string;
        description: string | null;
        language: string | null;
        defaultBranch: string;
        candidateGithubUsername: string | null;
        authorship: 'matched_profile' | 'unverified' | 'no_matching_public_changes_found';
        authoredPullRequests: Array<{ number: number; title: string; url: string; changedFiles: Array<{ path: string }> }>;
        architectureFiles: Array<{ path: string; category: string; accountAttributed: boolean }>;
        note: string;
      } | null;
      project: {
        url: string;
        title: string | null;
        description: string | null;
        visibleText: string;
        linkedRepositories: string[];
        warning?: string;
      } | null;
      projectContextId: string;
      linkedin: { status: 'ok' | 'blocked'; url: string; summary: string | null; message: string } | null;
    }>('/mock-interview/profile/inspect', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  recommendLiveInterview: (payload: { resumeId?: string; withoutResume: boolean; roleHint: string; context: string }, signal?: AbortSignal) =>
    apiRequest<InterviewSetupRecommendation>('/mock-interview/live/recommend', {
      method: 'POST', body: JSON.stringify(payload), signal, silent: true,
    }),

  prepareLiveInterview: (payload: {
    campusStage?: CampusStage;
    resumeId?: string;
    role: string;
    level: InterviewLevel;
    interviewType: InterviewType;
    personaId?: InterviewerPersonaId;
    practiceSignalsEnabled?: boolean;
    format?: InterviewFormat;
    companySimulation?: CompanySimulation;
    panelSize?: 2 | 3;
    jobDescription?: string;
    githubUrl?: string;
    githubRepoUrl?: string;
    projectUrl?: string;
    projectContextId?: string;
    linkedinUrl?: string;
    linkedinText?: string;
    linkedinSummary?: unknown;
  }) =>
    apiRequest<{ session: StoredInterviewSession; liveContextId: string }>('/mock-interview/live/prepare', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  completeLiveInterview: (
    sessionId: string,
    transcript: LiveInterviewTranscript,
    cameraSnapshots?: string[],
    signal?: AbortSignal,
    practiceSignals?: InterviewPracticeSignal[],
  ) =>
    apiRequest<{
      session: StoredInterviewSession;
      evaluations: StoredQuestionEvaluation[];
      report: StoredInterviewReport;
      messages: StoredInterviewMessage[];
    }>(`/mock-interview/${encodeURIComponent(sessionId)}/complete`, {
      method: 'POST',
      body: JSON.stringify({ transcript, cameraSnapshots, practiceSignals }),
      signal,
    }),

  streamLiveInterviewReport: async (
    sessionId: string,
    draft: {
      transcript: LiveInterviewTranscript;
      cameraSnapshots?: string[];
      practiceSignals?: InterviewPracticeSignal[];
    },
    signal: AbortSignal,
    onProgress: (progress: InterviewReportProgress) => void,
  ) => {
    const response = await apiFetch(`/mock-interview/${encodeURIComponent(sessionId)}/complete`, {
      method: 'POST',
      headers: { Accept: 'text/event-stream' },
      body: JSON.stringify(draft),
      signal,
    });
    const streamError = 'The report connection ended early. Please try again.';
    const events = readEventStream(response, {
      invalidResponse: 'The server did not return report progress. Please try again.',
      streamError,
      readError: streamError,
    });
    let previousPercent = 0;
    for await (const { event, data } of events) {
      const progress = data as Partial<InterviewReportProgress> | null;
      const percent = progress?.percent;
      const activity = progress?.activity;
      if (typeof percent !== 'number' || !Number.isInteger(percent) || typeof activity !== 'string' || !activity) continue;
      if (event === 'done' && percent === 100) {
        onProgress({ percent, activity });
        return;
      }
      if (event === 'progress' && percent >= previousPercent && percent < 100) {
        previousPercent = percent;
        onProgress({ percent, activity });
      }
    }
    throw new Error(streamError);
  },

  getReport: (sessionId: string) =>
    apiRequest<{
      session: StoredInterviewSession;
      evaluations: StoredQuestionEvaluation[];
      report: StoredInterviewReport;
      messages: StoredInterviewMessage[];
    }>(`/mock-interview/report/${encodeURIComponent(sessionId)}`),

  submitFeedback: (
    sessionId: string,
    feedback: {
      realism: number;
      usefulness: number;
      confusingPart: string;
      wouldUseAgain: 'yes' | 'maybe' | 'no';
      wantedNext: string;
    },
  ) =>
    apiRequest<{ report: StoredInterviewReport }>(`/mock-interview/report/${encodeURIComponent(sessionId)}/feedback`, {
      method: 'POST',
      body: JSON.stringify(feedback),
    }),

  saveItemFeedback: (
    sessionId: string,
    targetId: string,
    feedback: { vote?: 'up' | 'down' | null; unrealistic?: boolean },
  ) =>
    apiRequest<{ report: StoredInterviewReport }>(`/mock-interview/report/${encodeURIComponent(sessionId)}/item-feedback`, {
      method: 'POST',
      body: JSON.stringify({ targetId, ...feedback }),
    }),

  deleteSession: (sessionId: string) =>
    apiRequest<{ deleted: boolean }>(`/mock-interview/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),

  listDebriefs: () =>
    apiRequest<{ debriefs: StoredRealInterviewDebrief[] }>('/mock-interview/debriefs'),

  createDebrief: (payload: {
    role?: string;
    company?: string;
    interviewDate?: string;
    round?: string;
    questions: string[];
  }) =>
    apiRequest<{ debrief: StoredRealInterviewDebrief; analysisPending: boolean }>('/mock-interview/debriefs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeDebrief: (debriefId: string) =>
    apiRequest<{ debrief: StoredRealInterviewDebrief; analysisPending: boolean }>(
      `/mock-interview/debriefs/${encodeURIComponent(debriefId)}/analyze`,
      { method: 'POST', body: JSON.stringify({}) },
    ),

  deleteDebrief: (debriefId: string) =>
    apiRequest<{ deleted: boolean }>(`/mock-interview/debriefs/${encodeURIComponent(debriefId)}`, {
      method: 'DELETE',
    }),
};
