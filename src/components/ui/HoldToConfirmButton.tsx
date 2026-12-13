import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export interface HoldToConfirmButtonProps {
  onConfirm: () => void;
  holdMs?: number;
  className?: string;
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
  children: ReactNode;
}

/**
 * Prevents accidental destructive clicks by requiring a deliberate hold
 * with a left-to-right clip-path fill and crisp snap-back on early release.
 */
export default function HoldToConfirmButton({
  onConfirm,
  holdMs = 2000,
  className = '',
  title,
  ariaLabel,
  disabled = false,
  children,
}: HoldToConfirmButtonProps) {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<number | null>(null);

  const cancelHold = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHolding(false);
  }, []);

  const startHold = useCallback(() => {
    if (disabled || timerRef.current !== null) return;
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setHolding(false);
      onConfirm();
    }, holdMs);
  }, [disabled, holdMs, onConfirm]);

  useEffect(() => cancelHold, [cancelHold]);

  return (
    <button
      type="button"
      disabled={disabled}
      data-holding={holding ? 'true' : 'false'}
      onPointerDown={(e) => {
        if (e.button !== undefined && e.button !== 0) return;
        startHold();
      }}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          cancelHold();
        }
      }}
      onBlur={cancelHold}
      className={`ca-hold-confirm ${className}`}
      title={title ? `${title} (hold)` : 'Hold to confirm'}
      aria-label={ariaLabel ?? (title ? `${title} (hold to confirm)` : 'Hold to confirm')}
    >
      <span className="ca-hold-confirm-fill" aria-hidden="true" />
      <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
    </button>
  );
}
