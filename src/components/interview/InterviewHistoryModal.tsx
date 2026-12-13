import React, { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { InterviewScorecard } from '../../types/interview';
import InterviewPracticeSignalsPanel from './InterviewPracticeSignalsPanel';

interface InterviewHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  history: InterviewScorecard[];
}

export default function InterviewHistoryModal({
  isOpen,
  onClose,
  history,
}: InterviewHistoryModalProps) {
  const reduceMotion = useReducedMotion();
  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const totalRounds = history.length;
  const passedRounds = history.filter(
    (h) => h.verdict === 'STRONG HIRE' || h.verdict === 'HIRE'
  ).length;
  const passRate = totalRounds > 0 ? Math.round((passedRounds / totalRounds) * 100) : 0;
  const performanceLabel: Record<string, string> = {
    'STRONG HIRE': 'Strong',
    HIRE: 'On track',
    'LEAN HIRE': 'Developing',
    'NO HIRE': 'Keep practicing',
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="interview-history-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Interview Attempt History"
        >
          {/* Background click overlay */}
          <div
            className="absolute inset-0"
            onClick={onClose}
            aria-hidden="true"
          />

          {/* Centered Modal Card */}
          <motion.div
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
            transition={{ duration: reduceMotion ? 0.16 : 0.2, ease: [0.32, 0.72, 0, 1] }}
            className="apple-glass-sheet relative z-10 w-full max-w-4xl max-h-[85vh] rounded-2xl border flex flex-col overflow-hidden"
            style={{ borderColor: 'var(--ca-border)' }}
          >
        {/* Modal Header */}
        <div
          className="flex items-center justify-between p-5 sm:p-6 border-b shrink-0"
          style={{ borderColor: 'var(--ca-border)' }}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--ca-surface-muted)] text-muted border border-[var(--ca-border)]">
              <Trophy size={18} strokeWidth={1.5} />
            </div>
            <div>
              <h2 className="text-lg font-medium text-primary">Interview Attempt History</h2>
              <p className="text-xs text-muted tabular-nums">
                {totalRounds} saved practice session{totalRounds === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-muted hover:text-primary hover:bg-white/10 transition-colors"
            aria-label="Close dialog"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Telemetry Summary Strip inside modal */}
        {totalRounds > 0 && (
          <div
            className="grid grid-cols-2 gap-3 p-4 sm:px-6 bg-black/20 border-b text-xs font-mono shrink-0 tabular-nums"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--ca-surface-muted)] text-muted">
                <Trophy size={14} strokeWidth={1.5} />
              </div>
              <div>
                <span className="text-xs font-sans text-muted block">Completed</span>
                <span className="font-medium text-primary">{totalRounds}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--ca-surface-muted)] text-muted">
                <TrendingUp size={14} strokeWidth={1.5} />
              </div>
              <div>
                <span className="text-xs font-sans text-muted block">On track rate</span>
                <span className="font-medium text-emerald-500">{passRate}%</span>
              </div>
            </div>
          </div>
        )}

        {/* Modal Body: Scrollable Table or Empty State */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {totalRounds === 0 ? (
            <div className="py-12 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--ca-surface-muted)] text-muted border border-[var(--ca-border)]">
                <Trophy size={22} strokeWidth={1.5} />
              </div>
              <h3 className="text-base font-medium text-primary">No recorded sessions yet</h3>
              <p className="text-xs text-muted max-w-sm mx-auto leading-relaxed">
                Launch any mock interview format to simulate a technical round under timed conditions.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--ca-border)' }}>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr
                    className="border-b text-muted font-medium bg-black/10"
                    style={{ borderColor: 'var(--ca-border)' }}
                  >
                    <th className="p-4">Round</th>
                    <th className="p-4">Practice tier</th>
                    <th className="p-4">Score</th>
                    <th className="p-4">Pacing</th>
                    <th className="p-4">Focus activity</th>
                    <th className="p-4">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y tabular-nums" style={{ borderColor: 'var(--ca-border)' }}>
                  {history.map((item) => (
                    <tr key={item.roundId} className="hover:bg-white/5 transition-colors">
                      <td className="p-4 font-medium text-primary max-w-[200px]">
                        <div className="truncate">{item.title}</div>
                        {(item.reasoningDebrief || item.reasoningTranscript?.length) ? (
                          <details className="mt-2 max-w-[340px] whitespace-normal">
                            <summary className="cursor-pointer text-[11px] font-medium text-[var(--ca-accent-solid)]">Reasoning &amp; communication</summary>
                            {item.reasoningDebrief && <p className="mt-2 text-xs font-normal text-secondary">{item.reasoningDebrief.summary}</p>}
                            {item.reasoningDebrief?.strengths.length ? (
                              <p className="mt-2 text-[11px] font-normal text-muted">Strengths: {item.reasoningDebrief.strengths.join(' · ')}</p>
                            ) : null}
                            {item.reasoningDebrief?.nextSteps.length ? (
                              <p className="mt-1 text-[11px] font-normal text-muted">Practice next: {item.reasoningDebrief.nextSteps.join(' · ')}</p>
                            ) : null}
                            {item.reasoningDebrief?.evidence?.length ? (
                              <ol className="mt-2 space-y-2 font-normal">
                                {item.reasoningDebrief.evidence.map((evidence, index) => (
                                  <li key={index} className="rounded-lg bg-[var(--ca-surface-muted)] p-2">
                                    <span className="text-[10px] text-muted">{evidence.relatesTo === 'strength' ? 'Strength' : 'Practice next'} · {new Date(evidence.timestamp).toLocaleTimeString()}</span>
                                    <p className="mt-1 whitespace-pre-wrap text-[11px] text-secondary">“{evidence.quote}”</p>
                                  </li>
                                ))}
                              </ol>
                            ) : null}
                            {item.reasoningTranscript?.length ? (
                              <ol className="mt-3 max-h-48 space-y-2 overflow-y-auto border-t pt-2 font-normal" style={{ borderColor: 'var(--ca-border)' }}>
                                {item.reasoningTranscript.map((turn, index) => (
                                  <li key={`${turn.timestamp}-${index}`}>
                                    <span className="text-[10px] text-muted">{new Date(turn.timestamp).toLocaleTimeString()} · {turn.role === 'candidate' ? 'You' : 'Interviewer'}</span>
                                    <p className="whitespace-pre-wrap text-[11px] text-secondary">{turn.text}</p>
                                  </li>
                                ))}
                              </ol>
                            ) : null}
                          </details>
                        ) : null}
                        {item.practiceSignalsEnabled !== undefined ? (
                          <details className="mt-2 max-w-[340px] whitespace-normal">
                            <summary className="cursor-pointer text-[11px] font-medium text-[var(--ca-accent-solid)]">Speech timing practice signals</summary>
                            <div className="mt-2">
                              <InterviewPracticeSignalsPanel enabled={item.practiceSignalsEnabled} signals={item.practiceSignals} />
                            </div>
                          </details>
                        ) : null}
                      </td>
                      <td className="p-4">
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-medium inline-block ${
                            item.verdict === 'STRONG HIRE'
                              ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                              : item.verdict === 'HIRE'
                              ? 'bg-sky-500/10 text-sky-500 border border-sky-500/20'
                              : item.verdict === 'LEAN HIRE'
                              ? 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                              : 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                          }`}
                        >
                          {performanceLabel[item.verdict]}
                        </span>
                      </td>
                      <td className="p-4 font-medium text-primary">{item.overallScore} / 100</td>
                      <td className="p-4 text-muted">{item.timeAllocation.pacingRating}</td>
                      <td className="p-4 text-muted">
                        {item.autoSubmitReason ? (
                          <span className="text-rose-400 font-medium flex items-center gap-1">
                            <AlertTriangle size={12} strokeWidth={1.5} className="shrink-0" />
                            <span className="truncate max-w-[160px]" title={item.autoSubmitReason}>
                              {item.autoSubmitReason}
                            </span>
                          </span>
                        ) : null}
                        <div className="text-xs text-secondary">{item.integrity.tabSwitches} tab switches · {item.integrity.fullscreenExits} fullscreen exits</div>
                        <details className="mt-1 text-[10px]">
                          <summary className="cursor-pointer text-muted">Not scored</summary>
                          <div className="mt-1 text-muted">Focus activity is recorded separately and does not affect the score or practice tier.</div>
                          {item.integrity.events?.map((event, index) => (
                            <div key={`${event.type}-${event.timestamp}-${index}`} className="mt-1 text-muted">
                              {event.type === 'tab_switch' ? 'Tab switch' : 'Fullscreen exit'} · {new Date(event.timestamp).toLocaleTimeString()}
                            </div>
                          ))}
                        </details>
                      </td>
                      <td className="p-4 text-muted font-mono whitespace-nowrap">
                        {new Date(item.completedAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          className="flex items-center justify-between p-4 sm:px-6 border-t bg-black/10 shrink-0 text-xs text-muted"
          style={{ borderColor: 'var(--ca-border)' }}
        >
          <span>Each round reports technical performance separately from focus activity.</span>
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary rounded-lg px-4 py-2 font-medium text-primary"
          >
            Close
          </button>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
