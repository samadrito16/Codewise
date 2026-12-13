import { useEffect, useMemo, useRef, useState } from 'react';
import InterviewerOrb from './InterviewerOrb';

export interface SmoothTranscriptTextProps {
  text: string;
  finished: boolean;
  role: 'user' | 'assistant';
  className?: string;
}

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

/**
 * Progressively reveals live transcript tokens with a smooth voice-typing cadence
 * and an inline ThinkingOrb while the turn is still streaming.
 */
export default function SmoothTranscriptText({
  text,
  finished,
  role,
  className,
}: SmoothTranscriptTextProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const tokens = useMemo(() => (text ? text.split(/(\s+)/) : []), [text]);
  const [revealedCount, setRevealedCount] = useState(() =>
    finished || prefersReducedMotion ? tokens.length : Math.min(tokens.length, 2),
  );
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (role === 'user' || finished || prefersReducedMotion) {
      setRevealedCount(tokens.length);
      return;
    }

    if (revealedCount > tokens.length) {
      setRevealedCount(tokens.length);
      return;
    }

    if (revealedCount >= tokens.length) return;

    const remaining = tokens.length - revealedCount;
    // Adaptive cadence: smooth ~32ms per token normally, accelerating if buffered.
    const delayMs = remaining > 16 ? 14 : remaining > 8 ? 22 : 32;

    timerRef.current = window.setTimeout(() => {
      // Advance over whitespace + word together so each step reveals a visible word.
      setRevealedCount((prev) => {
        if (prev >= tokens.length) return prev;
        let next = prev + 1;
        while (next < tokens.length && /^\s+$/.test(tokens[next])) {
          next += 1;
        }
        return Math.min(tokens.length, next);
      });
    }, delayMs);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [role, finished, prefersReducedMotion, revealedCount, tokens]);

  if (role === 'user') {
    return <span className={className}>{text}{!finished && (
      <span className="ml-1 text-xs text-muted">{text ? '…' : 'Transcribing…'}</span>
    )}</span>;
  }

  const visibleTokens = finished || prefersReducedMotion ? tokens : tokens.slice(0, revealedCount);
  const isStreaming = !finished;

  return (
    <span className={className}>
      {visibleTokens.map((token, index) => {
        if (!token) return null;
        if (prefersReducedMotion || finished || /^\s+$/.test(token)) {
          return <span key={index}>{token}</span>;
        }
        return (
          <span key={`${index}-${token}`} className="ca-transcript-word">
            {token}
          </span>
        );
      })}
      {isStreaming && (
        <span className="ml-1.5 inline-flex translate-y-[2px] align-middle" aria-hidden="true">
          <InterviewerOrb
            mode="speaking"
            size={20}
          />
        </span>
      )}
    </span>
  );
}
