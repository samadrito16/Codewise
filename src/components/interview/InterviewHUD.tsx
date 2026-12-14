import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  CheckCircle2,
  Clock,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
} from 'lucide-react';
import { ActiveInterviewRound } from '../../types/interview';

interface InterviewHUDProps {
  round: ActiveInterviewRound;
  onSwitchProblem: (index: 0 | 1) => void;
  onSubmitInterview: () => void;
  isBriefCollapsed?: boolean;
  onToggleBriefCollapse?: () => void;
}

export default function InterviewHUD({
  round,
  onSwitchProblem,
  onSubmitInterview,
  isBriefCollapsed,
  onToggleBriefCollapse,
}: InterviewHUDProps) {
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const reduceMotion = useReducedMotion();

  const remaining = round.remainingSeconds;
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  const formattedTime = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  const isLowTime = remaining <= 600; // <= 10 mins
  const isCriticalTime = remaining <= 180; // <= 3 mins

  const p1Solved = round.problem1State.isSolved;
  const p2Solved = round.problem2State.isSolved;

  return (
    <>
      <header
        className="sticky top-0 z-40 w-full border-b transition-colors select-none"
        style={{
          backgroundColor: 'var(--ca-surface)',
          borderColor: isCriticalTime
            ? 'rgba(239, 68, 68, 0.4)'
            : isLowTime
            ? 'rgba(245, 158, 11, 0.4)'
            : 'var(--ca-border)',
        }}
      >
        <div className="flex h-14 w-full items-center justify-between px-4 sm:px-6">
          {/* Left: Clean Problem Switcher Tabs (No difficulty badges) */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {/* Problem 1 Tab */}
            <button
              type="button"
              onClick={() => onSwitchProblem(0)}
              className={`apple-press flex items-center gap-2 rounded-lg px-4 py-1.5 text-xs font-medium transition-colors border ${
                round.currentProblemIndex === 0
                  ? ''
                  : 'text-muted hover:bg-[var(--ca-surface-muted)] border-transparent'
              }`}
              style={
                round.currentProblemIndex === 0
                  ? {
                      backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 14%, transparent)',
                      color: 'var(--ca-accent-solid)',
                      borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 30%, transparent)',
                    }
                  : undefined
              }
            >
              {p1Solved ? (
                <CheckCircle2 size={14} strokeWidth={1.5} className="text-emerald-500 shrink-0" />
              ) : (
                <span
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md text-xs border tabular-nums"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 10%, transparent)',
                    color: 'var(--ca-accent-solid)',
                    borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 24%, transparent)',
                  }}
                >
                  1
                </span>
              )}
              <span className="truncate max-w-[150px] sm:max-w-[240px]">
                Problem 1: {round.problem1.title}
              </span>
            </button>

            {/* Problem 2 Tab */}
            <button
              type="button"
              onClick={() => onSwitchProblem(1)}
              className={`apple-press flex items-center gap-2 rounded-lg px-4 py-1.5 text-xs font-medium transition-colors border ${
                round.currentProblemIndex === 1
                  ? ''
                  : 'text-muted hover:bg-[var(--ca-surface-muted)] border-transparent'
              }`}
              style={
                round.currentProblemIndex === 1
                  ? {
                      backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 14%, transparent)',
                      color: 'var(--ca-accent-solid)',
                      borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 30%, transparent)',
                    }
                  : undefined
              }
            >
              {p2Solved ? (
                <CheckCircle2 size={14} strokeWidth={1.5} className="text-emerald-500 shrink-0" />
              ) : (
                <span
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md text-xs border tabular-nums"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 10%, transparent)',
                    color: 'var(--ca-accent-solid)',
                    borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 24%, transparent)',
                  }}
                >
                  2
                </span>
              )}
              <span className="truncate max-w-[150px] sm:max-w-[240px]">
                Problem 2: {round.problem2.title}
              </span>
            </button>

            {/* Toggle Problem Statement Collapse / Full-Screen Coding */}
            {onToggleBriefCollapse && (
              <button
                type="button"
                onClick={onToggleBriefCollapse}
                className={`apple-press flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ml-1 border ${
                  isBriefCollapsed
                    ? ''
                    : 'text-muted hover:bg-[var(--ca-surface-muted)] border-transparent'
                }`}
                style={
                  isBriefCollapsed
                    ? {
                        backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 14%, transparent)',
                        color: 'var(--ca-accent-solid)',
                        borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 30%, transparent)',
                      }
                    : undefined
                }
                title={isBriefCollapsed ? 'Show problem statement' : 'Collapse problem statement for full-width code editor'}
              >
                {isBriefCollapsed ? (
                  <>
                    <PanelLeftOpen size={14} strokeWidth={1.5} />
                    <span className="hidden lg:inline">Show Problem</span>
                  </>
                ) : (
                  <>
                    <PanelLeftClose size={14} strokeWidth={1.5} />
                    <span className="hidden lg:inline">Collapse Problem</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Center: Empty/Minimalist */}
          <div className="hidden md:flex items-center text-xs text-muted font-medium">
            <span className="text-xs text-muted font-medium">
              {round.title}
            </span>
          </div>

          {/* Right: Timer moved here + Finish Button (Focus option removed) */}
          <div className="flex items-center gap-3 shrink-0">
            {/* Top-Right Countdown Timer */}
            <div
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 font-mono text-xs sm:text-sm font-medium transition-colors tabular-nums ${
                isCriticalTime
                  ? 'bg-rose-500/15 text-rose-500 border border-rose-500/40'
                  : isLowTime
                  ? 'bg-amber-500/15 text-amber-500 border border-amber-500/30'
                  : 'bg-white/5 text-primary border border-white/10'
              }`}
              title="Time remaining in this mock interview"
            >
              <Clock size={14} strokeWidth={1.5} />
              <span>{formattedTime}</span>
            </div>

            {/* Finish & Grade Action */}
            <button
              type="button"
              onClick={() => setShowConfirmModal(true)}
              className="btn-primary flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium"
            >
              <Send size={14} strokeWidth={1.5} />
              <span className="hidden sm:inline">Finish &amp; Grade</span>
              <span className="sm:hidden">Finish</span>
            </button>
          </div>
        </div>
      </header>

      {/* Confirmation Modal */}
      <AnimatePresence>
        {showConfirmModal && (
          <motion.div
            key="interview-confirm-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
          >
            <motion.div
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
              transition={{ duration: reduceMotion ? 0.16 : 0.2, ease: [0.32, 0.72, 0, 1] }}
              className="apple-glass-sheet w-full max-w-md rounded-2xl p-6 border space-y-5"
              style={{ borderColor: 'var(--ca-border)' }}
            >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--ca-surface-muted)] text-muted border border-[var(--ca-border)]">
                <Send size={16} strokeWidth={1.5} />
              </div>
              <div>
                <h3 className="text-base font-medium text-primary">Submit Mock Interview?</h3>
                <p className="text-xs text-muted">You will exit full screen and be graded on correctness, pacing, and Big-O efficiency.</p>
              </div>
            </div>

            {/* Solved Summary Card */}
            <div
              className="rounded-xl p-4 space-y-2 border text-xs tabular-nums"
              style={{ backgroundColor: 'var(--ca-bg)', borderColor: 'var(--ca-border)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-muted">Problem 1: {round.problem1.title}</span>
                <span className={p1Solved ? 'font-medium text-emerald-500' : 'text-amber-500 font-medium'}>
                  {p1Solved ? 'Solved' : 'Unsolved'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Problem 2: {round.problem2.title}</span>
                <span className={p2Solved ? 'font-medium text-emerald-500' : 'text-amber-500 font-medium'}>
                  {p2Solved ? 'Solved' : 'Unsolved'}
                </span>
              </div>
              <div
                className="border-t pt-2 flex items-center justify-between text-muted"
                style={{ borderColor: 'var(--ca-border)' }}
              >
                <span>Time remaining:</span>
                <span className="font-mono font-medium text-primary">{formattedTime}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="rounded-lg px-4 py-2 text-xs font-medium text-muted hover:text-primary transition-colors"
              >
                Keep Coding
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowConfirmModal(false);
                  onSubmitInterview();
                }}
                className="btn-primary rounded-lg px-4 py-2 text-xs font-medium"
              >
                Confirm &amp; Grade
              </button>
            </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
