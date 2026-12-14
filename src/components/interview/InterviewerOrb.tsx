import { useEffect, useState } from 'react';
import { ThinkingOrb, type OrbSize, type OrbState, type OrbTheme } from 'thinking-orbs';

export type InterviewerOrbMode = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking';

interface OrbConfig {
  orbState: OrbState;
  color: string;
  speed: number;
  label: string;
}

const ORB_MODE_CONFIG: Record<InterviewerOrbMode, OrbConfig> = {
  connecting: {
    orbState: 'connecting',
    color: '#f59e0b',
    speed: 1.15,
    label: 'Connecting to live interviewer',
  },
  listening: {
    orbState: 'listening',
    color: '#10b981',
    speed: 1.05,
    label: 'Interviewer is listening',
  },
  thinking: {
    orbState: 'working',
    color: '#f59e0b',
    speed: 1.1,
    label: 'Interviewer is thinking',
  },
  speaking: {
    orbState: 'composing',
    color: '#6366f1',
    speed: 1.2,
    label: 'Interviewer is speaking',
  },
  idle: {
    orbState: 'breathing',
    color: '#94a3b8',
    speed: 0.85,
    label: 'Interviewer idle',
  },
};

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

export function resolveInterviewerOrbMode({
  phase,
  thinking,
  interviewerSpeaking,
  candidateSpeaking,
}: {
  phase: 'idle' | 'connecting' | 'ready' | 'finishing';
  thinking?: boolean;
  interviewerSpeaking?: boolean;
  candidateSpeaking?: boolean;
}): InterviewerOrbMode {
  if (phase === 'connecting' || phase === 'finishing') return 'connecting';
  if (phase !== 'ready') return 'idle';
  if (interviewerSpeaking) return 'speaking';
  if (thinking) return 'thinking';
  if (candidateSpeaking) return 'listening';
  return 'listening';
}

export interface InterviewerOrbProps {
  mode: InterviewerOrbMode;
  size?: OrbSize;
  theme?: OrbTheme;
  className?: string;
}

/**
 * State-mapped ThinkingOrb indicator for live AI interviewer surfaces.
 */
export default function InterviewerOrb({
  mode,
  size = 20,
  theme = 'auto',
  className,
}: InterviewerOrbProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const config = ORB_MODE_CONFIG[mode];

  return (
    <span
      className={className ? `inline-flex shrink-0 items-center justify-center ${className}` : 'inline-flex shrink-0 items-center justify-center'}
      data-orb-mode={mode}
    >
      <ThinkingOrb
        state={config.orbState}
        size={size}
        theme={theme}
        color={config.color}
        speed={config.speed}
        paused={prefersReducedMotion}
        aria-label={config.label}
      />
    </span>
  );
}
