import React from 'react';
import { Mic, MicOff, RotateCcw, Volume2 } from 'lucide-react';
import type { LiveInterviewCaption } from '../../hooks/useLiveInterview';
import type { InterviewerPersonaId } from '../../types/interview';
import { getInterviewerPersonaLabel } from '../../lib/interview/personas';
import InterviewerOrb, { resolveInterviewerOrbMode } from './InterviewerOrb';
import SmoothTranscriptText from './SmoothTranscriptText';

interface CodingInterviewerPanelProps {
  phase: 'idle' | 'connecting' | 'ready' | 'finishing';
  personaId: InterviewerPersonaId;
  captions: LiveInterviewCaption[];
  muted: boolean;
  candidateSpeaking: boolean;
  interviewerSpeaking: boolean;
  creditsRemaining?: number;
  ratePerMinute: number;
  error: string;
  onToggleMute: () => void;
  onRetry: () => void;
}

export default function CodingInterviewerPanel({
  phase, personaId, captions, muted, candidateSpeaking, interviewerSpeaking, creditsRemaining,
  ratePerMinute, error, onToggleMute, onRetry,
}: CodingInterviewerPanelProps) {
  const status = phase === 'ready'
    ? interviewerSpeaking ? 'Interviewer speaking' : candidateSpeaking ? 'Listening' : 'Connected'
    : phase === 'connecting' ? 'Connecting' : phase === 'finishing' ? 'Finishing' : 'Stopped';
  const orbMode = resolveInterviewerOrbMode({
    phase,
    interviewerSpeaking,
    candidateSpeaking: candidateSpeaking && !muted,
  });
  const recentCaptions = captions.slice(-6);

  return (
    <section className="shrink-0 border-b px-4 py-2.5" style={{ borderColor: 'var(--ca-border)', backgroundColor: 'var(--ca-surface)' }} aria-label="AI coding interviewer">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <InterviewerOrb mode={orbMode} size={20} />
          <strong className="text-primary">AI interviewer: {status}</strong>
          <span className="text-muted">· {getInterviewerPersonaLabel(personaId)}</span>
          <span className="text-muted">Voice only · {ratePerMinute} credit/min</span>
          {creditsRemaining !== undefined && <span className="text-muted">{creditsRemaining} credits left</span>}
        </div>
        <div className="flex items-center gap-2">
          {phase === 'ready' && (
            <button type="button" className="btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs" onClick={onToggleMute}>
              {muted ? <MicOff size={13} /> : <Mic size={13} />}
              {muted ? 'Unmute' : 'Mute'}
            </button>
          )}
          {(phase === 'idle' || error) && (
            <button type="button" className="btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs" onClick={onRetry}>
              <RotateCcw size={13} /> Retry interviewer
            </button>
          )}
        </div>
      </div>
      {error && <p className="mt-1 text-xs text-amber-500">{error} The coding timer and editor continue.</p>}
      <div className="mt-1 flex items-center gap-1 text-[11px] text-muted">
        <Volume2 size={12} aria-hidden="true" />
        <span>Explain your own approach; the interviewer observes and asks questions without hints or code actions.</span>
      </div>
      <div className="mt-2 max-h-28 space-y-1 overflow-y-auto" aria-live="polite" aria-label="Live captions">
        {recentCaptions.map(caption => (
          <p key={caption.id} className="text-xs text-secondary">
            <span className="mr-1.5 font-medium text-muted">{caption.role === 'user' ? 'You' : 'Interviewer'}:</span>
            <SmoothTranscriptText text={caption.text} finished={caption.finished} role={caption.role} />
          </p>
        ))}
        {!recentCaptions.length && phase === 'ready' && <p className="text-xs text-muted">Live captions will appear here.</p>}
      </div>
    </section>
  );
}
