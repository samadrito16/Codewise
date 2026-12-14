import { useEffect, useRef } from 'react';
import { AlertCircle, FileText, RotateCcw } from 'lucide-react';
import type { InterviewReportProgress } from '../../lib/mockInterviewApi';

interface Props {
  progress: InterviewReportProgress;
  error?: string;
  onRetry: () => void;
}

export default function InterviewReportGeneration({ progress, error, onRetry }: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  const failed = Boolean(error);

  useEffect(() => {
    title.current?.focus();
  }, [failed]);

  return (
    <section
      aria-labelledby="interview-report-generation-title"
      className="mx-auto grid min-h-[calc(100dvh-9rem)] w-full max-w-2xl place-items-center px-4 py-10 sm:px-8"
    >
      <div className="w-full max-w-md rounded-3xl border border-[var(--ca-border)] bg-[var(--ca-surface)] px-5 py-8 text-center shadow-sm sm:px-9 sm:py-10">
        <div className="mx-auto mb-5 grid size-12 place-items-center rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] text-primary" aria-hidden="true">
          {failed ? <AlertCircle size={23} /> : <FileText size={23} />}
        </div>
        <h1
          ref={title}
          tabIndex={-1}
          id="interview-report-generation-title"
          className="text-xl font-semibold tracking-tight text-primary focus:outline-none sm:text-2xl"
        >
          {failed ? 'Report generation paused' : 'Generating your report'}
        </h1>
        {failed ? (
          <>
            <p role="alert" className="mt-3 break-words text-sm leading-relaxed text-secondary">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--ca-accent-solid)] px-4 py-2 text-sm font-semibold text-[var(--ca-accent-text)]"
            >
              <RotateCcw size={16} aria-hidden="true" /> Retry report
            </button>
          </>
        ) : (
          <div className="mt-7">
            <div
              role="progressbar"
              aria-label="Report progress"
              aria-valuenow={progress.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2.5 overflow-hidden rounded-full bg-[var(--ca-surface-muted)]"
            >
              <div
                className="h-full rounded-full bg-[var(--ca-accent-solid)] motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-out"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
            <div className="mt-3 flex items-start justify-between gap-3 text-sm text-secondary">
              <p role="status" aria-atomic="true" className="min-w-0 break-words text-left">{progress.activity}</p>
              <span aria-hidden="true" className="shrink-0 tabular-nums">{progress.percent}%</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
