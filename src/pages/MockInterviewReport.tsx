import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { SpeakerContributions } from '../components/interview/SpeakerContributions';
import InterviewItemFeedbackControls from '../components/interview/InterviewItemFeedbackControls';
import { getInterviewFormat, INTERVIEW_FORMATS } from '../lib/mockInterviewFormats';
import { getCompanySimulationLabel } from '../lib/companyInterviewSimulations';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Link2,
  MessageCircle,
  MessagesSquare,
  Quote,
  Trash2,
} from 'lucide-react';
import {
  mockInterviewApi,
  type StoredInterviewReport,
  type StoredInterviewSession,
  type StoredQuestionEvaluation,
  type StoredInterviewMessage,
  type InterviewSpeaker,
  type InterviewItemFeedback,
} from '../lib/mockInterviewApi';
import {
  evidenceKey,
  getEvaluationEvidence,
  uniqueEvidence,
  type EvidencePassage,
  type RubricDimension,
} from '../lib/mockInterviewEvidence';
import InterviewPracticeSignalsPanel from '../components/interview/InterviewPracticeSignalsPanel';
import { InterviewSkeleton } from '../components/interview/InterviewProgress';
import { animate, useReducedMotion } from 'motion/react';

type ReportSection = 'overview' | 'questions' | 'transcript' | 'feedback';
type RubricScores = StoredQuestionEvaluation['evaluation']['scores'];
type QuestionReviewItem = {
  key: string;
  questionIndex: number;
  questionText: string;
  phase: string;
  evaluation: StoredQuestionEvaluation | null;
  order: number;
};

function normalizeTranscriptText(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

function isOverallEvaluation(evaluation: StoredQuestionEvaluation): boolean {
  return !evaluation.evaluation.scoreEvidence
    && normalizeTranscriptText(evaluation.questionText) === 'live interview overall';
}

const SIGNAL_LABEL: Record<Exclude<StoredInterviewReport['overall']['hire_signal'], null>, string> = {
  strong_hire: 'Strong',
  hire: 'On track',
  lean_hire: 'Developing',
  lean_no_hire: 'Developing',
  no_hire: 'Keep practicing',
};

const SCORE_DIMENSIONS: Array<{ key: keyof RubricScores; label: string }> = [
  { key: 'relevance', label: 'Relevance' },
  { key: 'structure', label: 'Structure' },
  { key: 'specificity', label: 'Specificity' },
  { key: 'clarity', label: 'Clarity' },
];

const SCORE_COLORS = ['bg-indigo-500', 'bg-sky-500', 'bg-emerald-500', 'bg-amber-500'];

const REPORT_SECTIONS: Array<{ key: ReportSection; label: string; icon: typeof BarChart3 }> = [
  { key: 'overview', label: 'Overview', icon: BarChart3 },
  { key: 'questions', label: 'Question review', icon: ClipboardList },
  { key: 'transcript', label: 'Transcript', icon: MessagesSquare },
  { key: 'feedback', label: 'Feedback', icon: MessageCircle },
];

function averageRubricScores(evaluations: StoredQuestionEvaluation[]): RubricScores | null {
  if (evaluations.length === 0) return null;
  const average = (key: keyof RubricScores) => {
    const values = evaluations.map((evaluation) => evaluation.evaluation.scores[key])
      .filter((value): value is number => typeof value === 'number');
    return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1)) : null;
  };
  return {
    relevance: average('relevance'),
    structure: average('structure'),
    specificity: average('specificity'),
    clarity: average('clarity'),
  };
}

function questionScore(scores: RubricScores): number | null {
  const values = SCORE_DIMENSIONS.map((dimension) => scores[dimension.key])
    .filter((value): value is number => typeof value === 'number');
  return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1)) : null;
}

type OpenEvidence = (label: string, passages: EvidencePassage[]) => void;

function ScoreEvidenceButton({ label, passages, onOpen, children, className = '' }: {
  label: string;
  passages: EvidencePassage[];
  onOpen: OpenEvidence;
  children: React.ReactNode;
  className?: string;
}) {
  if (!passages.length) return <span className={className} title="Transcript evidence unavailable">{children}</span>;
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-end gap-1 rounded-md text-primary underline decoration-dotted underline-offset-4 hover:text-[var(--ca-accent-solid)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${className}`}
      aria-label={`View transcript evidence for ${label}`}
      onClick={() => onOpen(label, passages)}
    >
      {children}
      <Link2 size={14} aria-hidden="true" className="shrink-0" />
    </button>
  );
}

function RubricBars({ scores, evidenceFor, onOpen }: {
  scores: RubricScores;
  evidenceFor: (key: RubricDimension) => EvidencePassage[];
  onOpen: OpenEvidence;
}) {
  return (
    <div role="group" aria-label="Rubric score chart out of 10" className="space-y-4">
      {SCORE_DIMENSIONS.map((dimension, index) => {
        const rawScore = scores[dimension.key];
        const score = typeof rawScore === 'number' ? Math.max(0, Math.min(10, rawScore)) : null;
        return (
          <div key={dimension.key} className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-3">
            <span className="text-sm font-medium text-secondary">{dimension.label}</span>
            <div
              className="h-3 overflow-hidden rounded-full bg-[var(--ca-surface-muted)]"
            >
              {score !== null && <div role="progressbar" aria-label={dimension.label} aria-valuemin={0} aria-valuemax={10}
                aria-valuenow={score} className={`h-full rounded-full ${SCORE_COLORS[index]}`} style={{ width: `${score * 10}%` }} />}
            </div>
            {score !== null ? (
              <ScoreEvidenceButton
                label={`${dimension.label} score, ${score.toFixed(1)} out of 10`}
                passages={evidenceFor(dimension.key)}
                onOpen={onOpen}
                className="text-right text-sm font-semibold tabular-nums text-primary"
              >
                <span>{score.toFixed(1)}<span className="font-normal text-muted">/10</span></span>
              </ScoreEvidenceButton>
            ) : <span className="text-right text-xs text-muted">Insufficient evidence</span>}
          </div>
        );
      })}
    </div>
  );
}

function ScoreRing({ score }: { score: number }) {
  const reduceMotion = useReducedMotion();
  const [displayScore, setDisplayScore] = useState(0);
  useEffect(() => {
    if (reduceMotion) return;
    const animation = animate(0, score, { duration: 0.65, onUpdate: setDisplayScore });
    return () => animation.stop();
  }, [score, reduceMotion]);
  const radius = 43;
  const circumference = 2 * Math.PI * radius;
  const normalizedScore = Math.max(0, Math.min(10, score));
  const progress = (normalizedScore / 10) * circumference;

  return (
    <span role="img" aria-label={`Overall interview score ${normalizedScore.toFixed(1)} out of 10`} className="relative block h-36 w-36 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--ca-border)" strokeWidth="9" />
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke="var(--ca-accent-solid)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${progress} ${circumference}`}
        />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-4xl font-semibold tabular-nums text-primary">{(reduceMotion ? normalizedScore : displayScore).toFixed(1)}</span>
        <span className="text-sm text-muted">out of 10</span>
      </span>
    </span>
  );
}

function formatTurnTime(capturedAt: number | undefined, firstCapture: number | undefined): string | null {
  if (capturedAt === undefined || firstCapture === undefined || capturedAt < firstCapture) return null;
  const seconds = Math.floor((capturedAt - firstCapture) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function TranscriptTurn({ message, label, passage, evidenceRef, time, speakers }: {
  message: StoredInterviewMessage;
  label: string;
  passage?: EvidencePassage;
  evidenceRef: React.Ref<HTMLElement>;
  time: string | null;
  speakers?: InterviewSpeaker[];
}) {
  return (
    <article className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-4 py-3">
      <div className="mb-1.5 flex justify-between gap-2 text-xs font-medium text-muted">
        <span>{label}</span>
        {time && <span title="Time since the first captured turn">{time}</span>}
      </div>
      {speakers?.length && !passage ? (
        <div className="text-sm leading-relaxed text-secondary"><SpeakerContributions text={message.content} speakers={speakers} /></div>
      ) : <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-secondary">
        {passage ? (
          <>
            {message.content.slice(0, passage.start)}
            <mark
              ref={evidenceRef}
              tabIndex={-1}
              className="scroll-m-4 rounded bg-amber-200 text-amber-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {message.content.slice(passage.start, passage.end)}
            </mark>
            {message.content.slice(passage.end)}
          </>
        ) : message.content}
      </p>}
    </article>
  );
}

export default function MockInterviewReport() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const [session, setSession] = useState<StoredInterviewSession | null>(null);
  const [evaluations, setEvaluations] = useState<StoredQuestionEvaluation[]>([]);
  const [report, setReport] = useState<StoredInterviewReport | null>(null);
  const [messages, setMessages] = useState<StoredInterviewMessage[]>([]);
  const [itemFeedback, setItemFeedback] = useState<Record<string, InterviewItemFeedback>>({});
  const [savingItemFeedback, setSavingItemFeedback] = useState<Record<string, boolean>>({});
  const [activeSection, setActiveSection] = useState<ReportSection>('overview');
  const [activeQuestionKey, setActiveQuestionKey] = useState<string | null>(null);
  const [evidenceView, setEvidenceView] = useState<{
    label: string;
    passages: EvidencePassage[];
    selected: EvidencePassage;
  } | null>(null);
  const highlightedPassage = useRef<HTMLElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [realism, setRealism] = useState(4);
  const [usefulness, setUsefulness] = useState(4);
  const [confusingPart, setConfusingPart] = useState('');
  const [wouldUseAgain, setWouldUseAgain] = useState<'yes' | 'maybe' | 'no'>('yes');
  const [wantedNext, setWantedNext] = useState('');
  const [savingFeedback, setSavingFeedback] = useState(false);

  useEffect(() => {
    if (activeSection !== 'transcript' || !evidenceView) return;
    highlightedPassage.current?.focus({ preventScroll: true });
    highlightedPassage.current?.scrollIntoView?.({ block: 'center' });
  }, [activeSection, evidenceView]);

  useEffect(() => {
    if (!sessionId) return;
    setEvidenceView(null);
    let active = true;
    mockInterviewApi
      .getReport(sessionId)
      .then((data) => {
        if (!active) return;
        setSession(data.session);
        setEvaluations(data.evaluations);
        setReport(data.report);
        setItemFeedback(Object.fromEntries((data.report.itemFeedback ?? []).map(item => [item.targetId, item])));
        setMessages(data.messages);
        const firstQuestionEvaluation = data.evaluations.find((evaluation) => !isOverallEvaluation(evaluation));
        const firstInterviewerMessage = data.messages.find((message) => message.role === 'interviewer');
        const firstQuestion = firstQuestionEvaluation
          ? `evaluation-${firstQuestionEvaluation.id}`
          : firstInterviewerMessage
            ? `message-${firstInterviewerMessage.id}`
            : null;
        setActiveQuestionKey(firstQuestion);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load report.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId]);

  const handleFeedbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionId) return;
    setSavingFeedback(true);
    setError('');
    try {
      const res = await mockInterviewApi.submitFeedback(sessionId, {
        realism,
        usefulness,
        confusingPart,
        wouldUseAgain,
        wantedNext,
      });
      setReport(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit feedback.');
    } finally {
      setSavingFeedback(false);
    }
  };

  const handleItemFeedbackChange = async (
    targetId: string,
    patch: { vote?: 'up' | 'down' | null; unrealistic?: boolean },
  ) => {
    if (!sessionId || savingItemFeedback[targetId]) return;
    const previous = itemFeedback[targetId];
    const optimistic: InterviewItemFeedback = {
      targetId,
      vote: patch.vote !== undefined ? patch.vote : previous?.vote ?? null,
      unrealistic: patch.unrealistic !== undefined ? patch.unrealistic : previous?.unrealistic ?? false,
      updatedAt: new Date().toISOString(),
    };
    setItemFeedback(current => ({ ...current, [targetId]: optimistic }));
    setSavingItemFeedback(current => ({ ...current, [targetId]: true }));
    setError('');
    try {
      const result = await mockInterviewApi.saveItemFeedback(sessionId, targetId, patch);
      const saved = result.report.itemFeedback?.find(item => item.targetId === targetId);
      if (saved) setItemFeedback(current => ({ ...current, [targetId]: saved }));
      setReport(result.report);
    } catch (err) {
      setItemFeedback(current => {
        const next = { ...current };
        if (previous) next[targetId] = previous;
        else delete next[targetId];
        return next;
      });
      setError(err instanceof Error ? err.message : 'Could not save this feedback.');
    } finally {
      setSavingItemFeedback(current => {
        const next = { ...current };
        delete next[targetId];
        return next;
      });
    }
  };

  const handleDelete = async () => {
    if (!sessionId) return;
    await mockInterviewApi.deleteSession(sessionId);
    navigate('/mock-interview');
  };

  if (loading) {
    return <InterviewSkeleton label="Loading interview report" />;
  }

  if (!report || !session) {
    return (
      <div className="w-full px-0 py-16 text-center space-y-4">
        <p className="text-base text-rose-400">{error || 'Report not found.'}</p>
        <button
          type="button"
          onClick={() => navigate('/mock-interview')}
          className="rounded-xl border border-[var(--ca-border)] px-4 py-2.5 text-sm font-medium text-primary"
        >
          Back to Mock Interview Hub
        </button>
      </div>
    );
  }

  const format = getInterviewFormat(session);
  const exchangeLabel = format === 'group_discussion' ? 'Discussion turn' : 'Question';
  const hostLabel = format === 'group_discussion' ? 'AI group' : format === 'panel' ? 'AI panel' : 'Interviewer';
  const profileScores = averageRubricScores(evaluations);
  const perQuestionEvaluations = evaluations.filter((evaluation) => !isOverallEvaluation(evaluation));
  const hasOverallOnlyEvaluation = evaluations.some(isOverallEvaluation) && perQuestionEvaluations.length === 0;
  const hasUnreliableLegacyTranscript = session.mode === 'live'
    && messages.length >= 5
    && messages.every((message) => message.questionIndex === 0)
    && messages.filter((message) => message.role === 'interviewer').length >= messages.length * 0.9;
  const interviewerMessages = hasUnreliableLegacyTranscript
    ? []
    : messages.filter((message) => message.role === 'interviewer');
  const usedInterviewerMessageIds = new Set<string>();
  const evaluatedQuestionItems: QuestionReviewItem[] = perQuestionEvaluations.map((evaluation) => {
    const matchingMessage = interviewerMessages.find((message) =>
      !usedInterviewerMessageIds.has(message.id) && message.questionIndex === evaluation.questionIndex,
    ) ?? interviewerMessages.find((message) =>
      !usedInterviewerMessageIds.has(message.id)
      && message.content.trim().replace(/\s+/g, ' ').toLowerCase() === evaluation.questionText.trim().replace(/\s+/g, ' ').toLowerCase(),
    );
    if (matchingMessage) usedInterviewerMessageIds.add(matchingMessage.id);
    return {
      key: `evaluation-${evaluation.id}`,
      questionIndex: evaluation.questionIndex,
      questionText: evaluation.questionText,
      phase: evaluation.phase,
      evaluation,
      order: matchingMessage ? interviewerMessages.indexOf(matchingMessage) : Number.MAX_SAFE_INTEGER + evaluation.questionIndex,
    };
  });
  const unansweredQuestionItems: QuestionReviewItem[] = (hasOverallOnlyEvaluation || hasUnreliableLegacyTranscript ? [] : interviewerMessages)
    .filter((message) => !usedInterviewerMessageIds.has(message.id))
    .map((message, index) => ({
      key: `message-${message.id}`,
      questionIndex: message.questionIndex,
      questionText: message.content,
      phase: 'interview',
      evaluation: null,
      order: interviewerMessages.indexOf(message) + index / 1000,
    }));
  const questionReviewItems = [...evaluatedQuestionItems, ...unansweredQuestionItems]
    .sort((a, b) => a.order - b.order || a.questionIndex - b.questionIndex);
  const activeQuestion = questionReviewItems.find((item) => item.key === activeQuestionKey) ?? questionReviewItems[0] ?? null;
  const activeQuestionPosition = activeQuestion ? questionReviewItems.indexOf(activeQuestion) : -1;
  const activeEvaluation = activeQuestion?.evaluation ?? null;
  const activeEvaluationScore = activeEvaluation ? questionScore(activeEvaluation.evaluation.scores) : null;
  const activeQuestionTargetId = activeQuestion
    ? activeQuestion.evaluation
      ? `question:evaluation:${activeQuestion.evaluation.id}`
      : activeQuestion.key.startsWith('message-')
        ? `question:message:${activeQuestion.key.slice('message-'.length)}`
        : null
    : null;
  const activeEvaluationPosition = activeQuestionPosition;
  const unclassifiedTranscript = hasOverallOnlyEvaluation || hasUnreliableLegacyTranscript;
  const evidenceFor = (evaluation: StoredQuestionEvaluation, dimension?: RubricDimension) => {
    const position = questionReviewItems.findIndex((item) => item.evaluation?.id === evaluation.id);
    const label = position < 0 ? 'Overall feedback' : `${exchangeLabel} ${position + 1}`;
    return getEvaluationEvidence(evaluation, messages, label, dimension, unclassifiedTranscript);
  };
  const verifiedAnswerEvidenceQuotes = (evaluation: StoredQuestionEvaluation) => {
    const candidateEvidence = evidenceFor(evaluation).filter((passage) => passage.kind === 'quote' && passage.message.role === 'candidate');
    return evaluation.evaluation.evidence_quotes.filter((quote) => candidateEvidence.some((passage) =>
      passage.message.content.slice(passage.start, passage.end) === quote,
    ));
  };
  const activeAnswerEvidenceQuotes = activeEvaluation ? verifiedAnswerEvidenceQuotes(activeEvaluation) : [];
  const activeCandidateAnswer = activeQuestion
    ? messages.filter((message) => message.role === 'candidate'
      && message.questionIndex === activeQuestion.questionIndex
      && message.content !== '[Skipped question]').map((message) => message.content).join('\n\n')
    : '';
  const activeBestLine = activeEvaluation ? SCORE_DIMENSIONS
    .filter((dimension) => typeof activeEvaluation.evaluation.scores[dimension.key] === 'number')
    .sort((left, right) => (activeEvaluation.evaluation.scores[right.key] ?? 0) - (activeEvaluation.evaluation.scores[left.key] ?? 0))
    .map((dimension) => ({
      dimension: dimension.label,
      score: Number(activeEvaluation.evaluation.scores[dimension.key] ?? 0),
      passage: evidenceFor(activeEvaluation, dimension.key).find((item) => item.kind === 'quote' || item.kind === 'answer'),
    }))
    .find((item) => item.passage) ?? null : null;
  const aggregateEvidence = (dimension?: RubricDimension) =>
    uniqueEvidence(evaluations.flatMap((evaluation) => evidenceFor(evaluation, dimension)));
  const openEvidence: OpenEvidence = (label, passages) => {
    const selected = passages.find((passage) => passage.kind === 'quote') ?? passages[0];
    if (!selected) return;
    setEvidenceView({ label, passages, selected });
    setActiveSection('transcript');
  };
  const firstCapture = messages.find((message) => message.capturedAtMs !== undefined)?.capturedAtMs;
  const transcriptTurn = (message: StoredInterviewMessage, label: string) => (
    <TranscriptTurn
      key={message.id}
      message={message}
      label={label}
      passage={evidenceView?.selected.messageId === message.id ? evidenceView.selected : undefined}
      evidenceRef={highlightedPassage}
      time={formatTurnTime(message.capturedAtMs, firstCapture)}
      speakers={message.role === 'interviewer' && !unclassifiedTranscript ? session.speakers : undefined}
    />
  );
  const feedbackControls = (targetId: string, label: string) => (
    <InterviewItemFeedbackControls
      label={label}
      feedback={itemFeedback[targetId]}
      disabled={Boolean(savingItemFeedback[targetId])}
      onChange={patch => void handleItemFeedbackChange(targetId, patch)}
    />
  );

  return (
    <div className="w-full space-y-5 px-0 pb-10 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate('/mock-interview')}
          className="inline-flex items-center gap-2 text-sm font-medium text-secondary hover:text-primary"
        >
          <ArrowLeft size={16} />
          <span>Back to Mock Interviews</span>
        </button>
        <button
          type="button"
          onClick={() => void handleDelete()}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--ca-border)] px-4 py-2 text-sm font-medium text-rose-400 hover:bg-rose-500/10"
        >
          <Trash2 size={16} />
          <span>Delete My Data</span>
        </button>
      </div>

      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-primary lg:text-4xl">{session.role} Interview Report</h1>
        <p className="mt-1 text-sm text-muted">
          {getCompanySimulationLabel(session.companySimulation) && <>{getCompanySimulationLabel(session.companySimulation)} · </>}
          {INTERVIEW_FORMATS[format].label}
        </p>
      </header>

      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-400">
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div role="tablist" aria-label="Interview report sections" className="flex gap-1 overflow-x-auto border-b border-[var(--ca-border)]">
        {REPORT_SECTIONS.map(({ key, label, icon: Icon }) => {
          const selected = activeSection === key;
          return (
            <button
              key={key}
              id={`report-tab-${key}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="report-active-panel"
              onClick={() => {
                setEvidenceView(null);
                setActiveSection(key);
              }}
              className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
                selected
                  ? 'border-[var(--ca-accent-solid)] text-primary'
                  : 'border-transparent text-muted hover:text-primary'
              }`}
            >
              <Icon size={17} />
              {key === 'questions' && format === 'group_discussion' ? 'Discussion review' : label}
              {key === 'questions' && <span className="rounded-full bg-[var(--ca-surface-muted)] px-2 py-0.5 text-xs tabular-nums">{questionReviewItems.length}</span>}
              {key === 'transcript' && <span className="rounded-full bg-[var(--ca-surface-muted)] px-2 py-0.5 text-xs tabular-nums">{messages.length}</span>}
            </button>
          );
        })}
      </div>

      <section
        id="report-active-panel"
        role="tabpanel"
        aria-labelledby={`report-tab-${activeSection}`}
        className="min-h-[26rem]"
      >
        {activeSection === 'overview' && (
          <div className="space-y-5">
            <section aria-label="Three takeaways" className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-5 lg:p-6">
              <h2 className="mb-3 text-sm font-semibold text-primary">Three takeaways</h2>
              <div className="grid gap-3 md:grid-cols-3">
                {[
                  { label: 'Keep doing', text: report.overall.top_strengths[0] ?? 'No standout strength was verified from this report yet.' },
                  { label: 'Focus on', text: report.overall.top_improvements[0] ?? 'No specific improvement was verified from this report yet.' },
                  { label: 'Practise next', text: report.overall.practice_next },
                ].map((item, index) => (
                  <div key={item.label} className="rounded-xl bg-[var(--ca-surface-muted)] p-4">
                    <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">0{index + 1} · {item.label}</span>
                    <p className="text-sm leading-relaxed text-secondary">{item.text}</p>
                  </div>
                ))}
              </div>
            </section>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(18rem,0.8fr)_minmax(0,1.5fr)]">
              <section className="flex flex-wrap items-center justify-center gap-5 rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 sm:justify-start lg:p-8">
                {report.overall.overall_score !== null ? (
                  <ScoreEvidenceButton
                    label={`overall score, ${report.overall.overall_score.toFixed(1)} out of 10`}
                    passages={aggregateEvidence()}
                    onOpen={openEvidence}
                  >
                    <ScoreRing score={report.overall.overall_score} />
                  </ScoreEvidenceButton>
                ) : <div className="flex h-36 w-36 shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--ca-border)] text-center text-sm font-medium text-muted">Insufficient evidence</div>}
                <div className="max-w-sm space-y-2 text-center sm:text-left">
                  <div className="text-sm font-medium uppercase tracking-wide text-muted">Practice performance</div>
                  <h2 className="text-xl font-semibold text-primary">{report.overall.hire_signal ? SIGNAL_LABEL[report.overall.hire_signal] : 'Insufficient evidence'}</h2>
                  {report.overall.overall_score === null ? (
                    <p className="text-sm leading-relaxed text-secondary">At least three of the four dimensions need verified transcript evidence to calculate an overall score.</p>
                  ) : (
                    <p className="text-sm leading-relaxed text-secondary">Based on {evaluations.length} evaluated {evaluations.length === 1 ? 'answer' : 'answers'}.</p>
                  )}
                </div>
              </section>

              <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 lg:p-8">
                <h2 className="mb-6 text-lg font-semibold text-primary">Rubric profile</h2>
                {profileScores ? (
                  <RubricBars scores={profileScores} evidenceFor={aggregateEvidence} onOpen={openEvidence} />
                ) : (
                  <p className="text-sm text-muted">No rubric scores are available for this report.</p>
                )}
              </section>
            </div>

            {report.cameraFeedback && (
              <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 lg:p-8">
                <h2 className="mb-2 text-lg font-semibold text-primary">Camera feedback</h2>
                {report.cameraFeedback.status === 'available' ? (
                  <>
                    <p className="mb-4 text-sm text-muted">Practice tips from sampled snapshots.</p>
                    <div className="grid gap-4 md:grid-cols-2">
                      {[
                        { label: 'Eye contact', detail: report.cameraFeedback.eyeContact },
                        { label: 'Posture', detail: report.cameraFeedback.posture },
                      ].map(({ label, detail }) => (
                        <div key={label} className="rounded-xl bg-[var(--ca-surface-muted)] p-4">
                          <h3 className="mb-2 text-sm font-semibold text-primary">{label}</h3>
                          <p className="text-sm leading-relaxed text-secondary">{detail?.observation ?? 'The snapshots did not show enough detail.'}</p>
                          {detail && <p className="mt-2 text-sm leading-relaxed text-secondary">{detail.tip}</p>}
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-sm leading-relaxed text-secondary">
                    {report.cameraFeedback.status === 'insufficient'
                      ? 'There were too few clear snapshots for camera feedback.'
                      : 'Camera feedback was unavailable for this interview.'}
                  </p>
                )}
              </section>
            )}

            <InterviewPracticeSignalsPanel
              enabled={session.practiceSignalsEnabled}
              signals={report.practiceSignals}
            />

            <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 lg:p-8">
              <h2 className="mb-2 text-lg font-semibold text-primary">Summary</h2>
              <p className="text-base leading-relaxed text-secondary">{report.overall.summary}</p>
              {feedbackControls('feedback:overall:summary', 'overall summary')}
            </section>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 lg:p-8">
                <h2 className="mb-4 text-lg font-semibold text-primary">Strengths</h2>
                {report.overall.top_strengths.length === 0 && <p className="text-sm text-secondary">No verified strengths to show.</p>}
                <ul className="space-y-3 text-sm text-secondary">
                  {report.overall.top_strengths.map((strength, index) => (
                    <li key={index} className="flex items-start gap-2.5">
                      <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-400" />
                      <div className="min-w-0"><span>{strength}</span>{feedbackControls(`feedback:overall:strength:${index}`, `strength ${index + 1}`)}</div>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 lg:p-8">
                <h2 className="mb-4 text-lg font-semibold text-primary">Focus areas</h2>
                {report.overall.top_improvements.length === 0 && <p className="text-sm text-secondary">No verified focus areas to show.</p>}
                <ul className="space-y-3 text-sm text-secondary">
                  {report.overall.top_improvements.map((improvement, index) => (
                    <li key={index} className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/10 text-xs font-semibold text-amber-400">{index + 1}</span>
                      <div className="min-w-0"><span>{improvement}</span>{feedbackControls(`feedback:overall:improvement:${index}`, `focus area ${index + 1}`)}</div>
                    </li>
                  ))}
                </ul>
              </section>
            </div>

            <section className="rounded-2xl border border-[var(--ca-accent-solid)]/20 bg-[var(--ca-accent-solid)]/5 p-5 lg:p-6">
              <h2 className="mb-1 text-sm font-semibold text-primary">Practice next</h2>
              <p className="text-sm leading-relaxed text-secondary">{report.overall.practice_next}</p>
              {feedbackControls('feedback:overall:practice_next', 'next practice suggestion')}
            </section>
          </div>
        )}

        {activeSection === 'questions' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {hasOverallOnlyEvaluation ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm leading-relaxed text-secondary lg:col-span-12">
                This older report contains overall interview feedback, but its saved transcript does not have reliable question and speaker boundaries. It cannot support accurate per-question feedback.
              </div>
            ) : hasUnreliableLegacyTranscript ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm leading-relaxed text-secondary lg:col-span-12">
                This older transcript did not preserve reliable question indexes and speaker labels. Only the saved question evaluations can be shown accurately; other turns are not counted as unanswered questions.
              </div>
            ) : null}
            {!hasOverallOnlyEvaluation && <nav aria-label="Interview questions" className="space-y-2 lg:col-span-4">
              {questionReviewItems.length === 0 ? (
                <div className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 text-sm text-muted">No evaluated answers are available.</div>
              ) : questionReviewItems.map((item, index) => {
                const isActive = activeQuestion?.key === item.key;
                const score = item.evaluation ? questionScore(item.evaluation.evaluation.scores) : null;
                return (
                  <div
                    key={item.key}
                    className={`relative rounded-xl border bg-[var(--ca-surface)] ${isActive ? 'border-[var(--ca-accent-solid)]' : 'border-[var(--ca-border)] hover:border-[var(--ca-border-strong)]'}`}
                  >
                    <button
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveQuestionKey(item.key)}
                      className="w-full rounded-xl p-4 text-left"
                    >
                      <span className="mb-2 block pr-20 text-xs font-medium uppercase tracking-wide text-muted">{exchangeLabel} {index + 1}</span>
                      <span className="line-clamp-2 text-sm font-medium leading-relaxed text-primary">{item.questionText}</span>
                    </button>
                    <div className="absolute right-4 top-4 leading-none">
                      {score !== null && item.evaluation ? (
                        <ScoreEvidenceButton
                          label={`question ${index + 1} score, ${score.toFixed(1)} out of 10`}
                          passages={evidenceFor(item.evaluation)}
                          onOpen={openEvidence}
                          className="text-sm font-semibold tabular-nums text-primary"
                        >
                          <span>{score.toFixed(1)}<span className="font-normal text-muted">/10</span></span>
                        </ScoreEvidenceButton>
                      ) : <span className="text-xs font-medium text-muted">{item.evaluation ? 'Insufficient evidence' : 'No answer'}</span>}
                    </div>
                  </div>
                );
              })}
            </nav>}

            {!hasOverallOnlyEvaluation && activeEvaluation && (
              <article className="space-y-4 lg:col-span-8">
                <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 lg:p-8">
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="mb-2 text-sm font-medium text-muted">{exchangeLabel} {activeEvaluationPosition + 1} · {activeEvaluation.phase}</div>
                      <h2 className="text-xl font-semibold leading-snug text-primary">{activeEvaluation.questionText}</h2>
                    </div>
                    {activeEvaluationScore !== null ? (
                      <ScoreEvidenceButton
                        label={`selected question score, ${activeEvaluationScore.toFixed(1)} out of 10`}
                        passages={evidenceFor(activeEvaluation)}
                        onOpen={openEvidence}
                        className="rounded-xl bg-[var(--ca-surface-muted)] px-4 py-2 text-lg font-semibold tabular-nums text-primary"
                      >
                        <span>{activeEvaluationScore.toFixed(1)}<span className="text-sm font-normal text-muted">/10</span></span>
                      </ScoreEvidenceButton>
                    ) : <span className="rounded-xl bg-[var(--ca-surface-muted)] px-4 py-2 text-sm font-medium text-muted">Insufficient evidence</span>}
                  </div>
                  {activeQuestionTargetId && feedbackControls(activeQuestionTargetId, `${exchangeLabel.toLowerCase()} ${activeEvaluationPosition + 1}`)}
                  <RubricBars
                    scores={activeEvaluation.evaluation.scores}
                    evidenceFor={(dimension) => evidenceFor(activeEvaluation, dimension)}
                    onOpen={openEvidence}
                  />
                </section>

                {activeBestLine && activeEvaluation ? (
                  <section aria-label="Best line of your answer" className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-5">
                    <h3 className="mb-2 text-sm font-semibold text-emerald-300">Best line of your answer</h3>
                    <blockquote className="border-l-2 border-emerald-400/70 pl-4 text-sm italic leading-relaxed text-primary">“{activeBestLine.passage!.message.content.slice(activeBestLine.passage!.start, activeBestLine.passage!.end)}”</blockquote>
                    <p className="mt-2 text-xs text-muted">This was your strongest supported signal: {activeBestLine.dimension}, {activeBestLine.score}/10.</p>
                  </section>
                ) : null}

                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6">
                    <h3 className="mb-3 text-base font-semibold text-emerald-400">Strengths</h3>
                    <ul className="list-disc space-y-2 pl-5 text-sm text-secondary">
                      {activeEvaluation.evaluation.strengths.map((strength, index) => (
                        <li key={index}>
                          <span>{strength}</span>
                          {feedbackControls(`feedback:evaluation:${activeEvaluation.id}:strength:${index}`, `answer strength ${index + 1}`)}
                        </li>
                      ))}
                    </ul>
                  </section>
                  <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6">
                    <h3 className="mb-3 text-base font-semibold text-amber-400">Gaps</h3>
                    {activeEvaluation.evaluation.gaps.length > 0 ? (
                      <ul className="list-disc space-y-2 pl-5 text-sm text-secondary">
                        {activeEvaluation.evaluation.gaps.map((gap, index) => (
                          <li key={index}>
                            <span>{gap}</span>
                            {feedbackControls(`feedback:evaluation:${activeEvaluation.id}:gap:${index}`, `answer improvement ${index + 1}`)}
                          </li>
                        ))}
                      </ul>
                    ) : <p className="text-sm text-secondary">No specific gaps were recorded.</p>}
                  </section>
                </div>

                {activeCandidateAnswer && (
                  <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6">
                    <h3 className="mb-3 text-base font-semibold text-primary">Your answer</h3>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-secondary">{activeCandidateAnswer}</p>
                  </section>
                )}
                {activeEvaluation.evaluation.improved_answer && (
                  <details className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-6">
                    <summary className="mb-3 cursor-pointer text-base font-semibold text-primary">View stronger sample answer</summary>
                    <p className="text-sm leading-relaxed text-secondary">{activeEvaluation.evaluation.improved_answer}</p>
                    {feedbackControls(`feedback:evaluation:${activeEvaluation.id}:improved_answer`, 'stronger sample answer')}
                  </details>
                )}

                {report.overall.coaching_verified && activeEvaluation.evaluation.interviewerNote && (
                  <details className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-5">
                    <summary className="cursor-pointer text-sm font-semibold text-primary">Reveal interviewer’s note</summary>
                    <p className="mt-2 text-xs text-muted">Private practice note from your answer review</p>
                    <p className="mt-2 text-sm text-secondary">{activeEvaluation.evaluation.interviewerNote}</p>
                  </details>
                )}

                {activeAnswerEvidenceQuotes.length > 0 && (
                  <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6">
                    <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-primary"><Quote size={17} />Answer evidence</h3>
                    <div className="space-y-3">
                      {activeAnswerEvidenceQuotes.map((quote, index) => (
                        <blockquote key={index} className="border-l-2 border-[var(--ca-accent-solid)] pl-4 text-sm italic leading-relaxed text-secondary">“{quote}”</blockquote>
                      ))}
                    </div>
                  </section>
                )}

              </article>
            )}
            {!hasOverallOnlyEvaluation && activeQuestion && !activeEvaluation && (
              <article className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 lg:col-span-8 lg:p-8">
                <div className="mb-2 text-sm font-medium text-muted">{exchangeLabel} {activeQuestionPosition + 1}</div>
                <h2 className="text-xl font-semibold leading-snug text-primary">{activeQuestion.questionText}</h2>
                {activeQuestionTargetId && feedbackControls(activeQuestionTargetId, `${exchangeLabel.toLowerCase()} ${activeQuestionPosition + 1}`)}
                <p className="mt-4 text-sm leading-relaxed text-secondary">No separate answer was captured for this question, so answer feedback is not available.</p>
              </article>
            )}
          </div>
        )}

        {activeSection === 'transcript' && (
          <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-5 lg:p-8">
            <h2 className="mb-5 text-lg font-semibold text-primary">Interview transcript</h2>
            {evidenceView && (
              <section aria-label="Score evidence" className="mb-5 rounded-xl border border-[var(--ca-border)] p-4">
                <h3 className="mb-2 text-sm font-semibold text-primary">Evidence for {evidenceView.label}</h3>
                <ul className="flex max-h-36 flex-wrap gap-2 overflow-y-auto">
                  {evidenceView.passages.map((passage) => {
                    const key = evidenceKey(passage);
                    const time = formatTurnTime(passage.message.capturedAtMs, firstCapture);
                    const selected = key === evidenceKey(evidenceView.selected);
                    const excerpt = passage.message.content.slice(passage.start, passage.end);
                    return (
                      <li key={key} className="min-w-0 max-w-full">
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setEvidenceView({ ...evidenceView, selected: passage })}
                          className={`flex max-w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs text-primary ${selected ? 'border-[var(--ca-accent-solid)]' : 'border-[var(--ca-border)]'}`}
                        >
                          <span className="shrink-0 font-semibold">{passage.label}{time && ` · ${time}`}</span>
                          <span className="min-w-0 truncate text-secondary">
                            {passage.kind === 'answer' ? 'Answer context · ' : ''}
                            {excerpt}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {messages.length === 0 ? (
              <p className="text-sm text-muted">No transcript is available for this interview.</p>
            ) : (
              unclassifiedTranscript ? (
                <div className="space-y-5">
                  <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm leading-relaxed text-secondary">
                    Speaker boundaries were not saved reliably for this older interview. Saved turns are shown without assigning them to the interviewer or candidate. Candidate answer excerpts below come from the report’s evidence quotes.
                  </p>
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <section aria-labelledby="unclassified-transcript-heading">
                      <h3 id="unclassified-transcript-heading" className="mb-3 text-sm font-semibold text-muted">Saved turns · speaker unknown</h3>
                      <div className="max-h-[68vh] space-y-3 overflow-y-auto pr-2">
                        {messages.map((message, index) => transcriptTurn(message, `Turn ${index + 1}`))}
                      </div>
                    </section>
                    <section aria-labelledby="answer-evidence-heading">
                      <h3 id="answer-evidence-heading" className="mb-3 text-sm font-semibold text-primary">Candidate answer evidence</h3>
                      <div className="max-h-[68vh] space-y-3 overflow-y-auto pr-2">
                        {evaluations.flatMap((evaluation) => evaluation.evaluation.evidence_quotes)
                          .filter((quote, index, quotes) => quotes.indexOf(quote) === index)
                          .map((quote, index) => (
                            <blockquote key={`${index}-${quote}`} className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-4 py-3 text-sm leading-relaxed text-secondary">{quote}</blockquote>
                          ))}
                      </div>
                    </section>
                  </div>
                </div>
              ) : (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section aria-labelledby="interviewer-transcript-heading">
                  <h3 id="interviewer-transcript-heading" className="mb-3 text-sm font-semibold text-[var(--ca-accent-solid)]">{hostLabel}</h3>
                  <div className="max-h-[68vh] space-y-3 overflow-y-auto pr-2">
                    {messages.filter((message) => message.role === 'interviewer').map((message, index) =>
                      transcriptTurn(message, `Turn ${index + 1}`))}
                  </div>
                </section>
                <section aria-labelledby="candidate-transcript-heading">
                  <h3 id="candidate-transcript-heading" className="mb-3 text-sm font-semibold text-primary">Your responses</h3>
                  <div className="max-h-[68vh] space-y-3 overflow-y-auto pr-2">
                    {messages.filter((message) => message.role === 'candidate').map((message, index) =>
                      transcriptTurn(message, `Response ${index + 1}`))}
                  </div>
                </section>
              </div>
              )
            )}
          </section>
        )}

        {activeSection === 'feedback' && (
          <section className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 lg:p-8">
            <h2 className="mb-2 text-lg font-semibold text-primary">Share feedback</h2>
            {report.userFeedback ? (
              <p className="text-sm text-emerald-400">Thanks, your feedback has been saved.</p>
            ) : (
              <form onSubmit={handleFeedbackSubmit} className="space-y-5 text-sm">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  <label className="block space-y-2">
                    <span className="font-medium text-secondary">How realistic did the interview feel? (1–5)</span>
                    <select value={realism} onChange={(e) => setRealism(Number(e.target.value))} className="w-full rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-3 text-base text-primary">
                      {[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className="block space-y-2">
                    <span className="font-medium text-secondary">How useful was the feedback? (1–5)</span>
                    <select value={usefulness} onChange={(e) => setUsefulness(Number(e.target.value))} className="w-full rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-3 text-base text-primary">
                      {[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className="block space-y-2">
                    <span className="font-medium text-secondary">Would you use this before a real interview?</span>
                    <select value={wouldUseAgain} onChange={(e) => setWouldUseAgain(e.target.value as 'yes' | 'maybe' | 'no')} className="w-full rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-3 text-base text-primary">
                      <option value="yes">Yes</option>
                      <option value="maybe">Maybe</option>
                      <option value="no">No</option>
                    </select>
                  </label>
                </div>
                <label className="block space-y-2">
                  <span className="font-medium text-secondary">What was confusing or frustrating?</span>
                  <input type="text" value={confusingPart} onChange={(e) => setConfusingPart(e.target.value)} className="w-full rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-3 text-base text-primary" />
                </label>
                <label className="block space-y-2">
                  <span className="font-medium text-secondary">What feature would you like next?</span>
                  <input type="text" value={wantedNext} onChange={(e) => setWantedNext(e.target.value)} className="w-full rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-3 text-base text-primary" />
                </label>
                <button
                  type="submit"
                  disabled={savingFeedback}
                  className="rounded-xl px-5 py-3 text-sm font-medium text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--ca-accent-solid)' }}
                >
                  {savingFeedback ? 'Submitting...' : 'Submit Feedback'}
                </button>
              </form>
            )}
          </section>
        )}
      </section>
    </div>
  );
}
