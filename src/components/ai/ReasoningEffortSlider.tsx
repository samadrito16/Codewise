import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Lock } from 'lucide-react';
import type { ReasoningEffort } from '../../services/aiService';

export interface ReasoningLevelOption {
  value: ReasoningEffort;
  label: string;
  description: string;
}

export const GEMINI_REASONING_LEVELS: readonly ReasoningLevelOption[] = [
  {
    value: 'minimal',
    label: 'Minimal',
    description: 'Fastest responses with minimal internal thinking.',
  },
  {
    value: 'low',
    label: 'Low',
    description: 'Light reasoning for quick questions and syntax checks.',
  },
  {
    value: 'medium',
    label: 'Medium',
    description: 'Balanced reasoning depth for everyday coding problems.',
  },
  {
    value: 'high',
    label: 'High',
    description: 'Deep reasoning for complex algorithms and edge cases.',
  },
  {
    value: 'xhigh',
    label: 'XHigh',
    description: 'Maximum Gemini thinking depth for the toughest problems.',
  },
] as const;

export const LIVE_COACH_REASONING_LEVELS: readonly ReasoningEffort[] = [
  'minimal', 'low', 'medium', 'high',
];

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface FloatingSpark {
  u: number;
  yFrac: number;
  speed: number;
  size: number;
  phase: number;
}

function createSparks(count: number): FloatingSpark[] {
  return Array.from({ length: count }, (_, i) => ({
    u: ((i * 0.61803398875) % 1),
    yFrac: 0.14 + ((i * 0.381966) % 0.72),
    speed: 0.09 + ((i * 0.271828) % 0.14),
    size: 1.5 + ((i * 0.14159) % 1.4),
    phase: i * 1.37,
  }));
}

function parseRgbFromElement(element: HTMLElement | null, fallback: RgbColor): RgbColor {
  if (!element || typeof window === 'undefined') return fallback;
  const computed = window.getComputedStyle(element).color;
  const rgbMatch = computed.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgbMatch) {
    return {
      r: Math.round(Number(rgbMatch[1])),
      g: Math.round(Number(rgbMatch[2])),
      b: Math.round(Number(rgbMatch[3])),
    };
  }
  try {
    const sample = document.createElement('canvas');
    sample.width = 1;
    sample.height = 1;
    const sampleCtx = sample.getContext('2d');
    if (sampleCtx) {
      sampleCtx.fillStyle = computed;
      sampleCtx.fillRect(0, 0, 1, 1);
      const data = sampleCtx.getImageData(0, 0, 1, 1).data;
      return { r: data[0], g: data[1], b: data[2] };
    }
  } catch {
    // Fall back when canvas color sampling is unavailable (e.g. JSDOM).
  }
  return fallback;
}

function cellHash(col: number, row: number): number {
  let h = (col * 374761393 + row * 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const THUMB_WIDTH = 20;
const SPARK_COUNT = 18;

export function ReasoningEffortSlider({
  value,
  onChange,
  supportedLevels,
  fallbackValue,
  disabled = false,
  locked = false,
  lockedMessage = 'Upgrade to Pro or Premium to adjust reasoning depth.',
  compact = false,
  ariaLabel = 'Reasoning effort',
}: {
  value: ReasoningEffort;
  onChange: (next: ReasoningEffort) => void;
  supportedLevels?: readonly ReasoningEffort[];
  fallbackValue?: ReasoningEffort;
  disabled?: boolean;
  locked?: boolean;
  lockedMessage?: string;
  compact?: boolean;
  ariaLabel?: string;
}) {
  const sliderId = useId();
  const helpId = useId();
  const trackRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const accentProbeRef = useRef<HTMLSpanElement>(null);
  const textProbeRef = useRef<HTMLSpanElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const configuredLevels = supportedLevels?.length
    ? GEMINI_REASONING_LEVELS.filter((level) => supportedLevels.includes(level.value))
    : GEMINI_REASONING_LEVELS;
  const levels = configuredLevels.length > 1 ? configuredLevels : GEMINI_REASONING_LEVELS;
  const requestedIndex = levels.findIndex((level) => level.value === value);
  const fallbackIndex = levels.findIndex((level) => level.value === fallbackValue);
  const selectedIndex = requestedIndex >= 0
    ? requestedIndex
    : fallbackIndex >= 0 ? fallbackIndex : Math.min(2, levels.length - 1);
  const current = levels[selectedIndex] ?? GEMINI_REASONING_LEVELS[2];
  const levelCount = levels.length;
  const discreteRatio = selectedIndex / (levelCount - 1);
  const isDisabled = disabled || locked;

  const targetRatioRef = useRef(discreteRatio);
  const isDraggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const effortIndexRef = useRef(selectedIndex);
  effortIndexRef.current = selectedIndex;
  const disabledRef = useRef(isDisabled);
  disabledRef.current = isDisabled;
  const sparksRef = useRef<FloatingSpark[]>(createSparks(SPARK_COUNT));

  // Sync discrete prop updates into the spring target when not actively dragging
  useEffect(() => {
    if (!isDraggingRef.current) {
      targetRatioRef.current = discreteRatio;
    }
  }, [discreteRatio]);

  const computePointerRatio = (clientX: number): number => {
    const track = trackRef.current;
    if (!track) return discreteRatio;
    const rect = track.getBoundingClientRect();
    const usable = Math.max(1, rect.width - THUMB_WIDTH);
    return Math.max(0, Math.min(1, (clientX - rect.left - THUMB_WIDTH * 0.5) / usable));
  };

  const commitRatioLevel = (ratio: number) => {
    const idx = Math.max(
      0,
      Math.min(levels.length - 1, Math.round(ratio * (levels.length - 1))),
    );
    const level = levels[idx];
    if (level && idx !== effortIndexRef.current) {
      onChange(level.value);
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLInputElement>) => {
    if (isDisabled) return;
    event.preventDefault();
    event.currentTarget.focus();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable in synthetic test environments.
    }
    isDraggingRef.current = true;
    activePointerIdRef.current = event.pointerId;
    const ratio = computePointerRatio(event.clientX);
    targetRatioRef.current = ratio;
    commitRatioLevel(ratio);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLInputElement>) => {
    if (!isDraggingRef.current || activePointerIdRef.current !== event.pointerId || isDisabled) return;
    const ratio = computePointerRatio(event.clientX);
    targetRatioRef.current = ratio;
    commitRatioLevel(ratio);
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLInputElement>) => {
    if (!isDraggingRef.current || activePointerIdRef.current !== event.pointerId) return;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release errors.
    }
    isDraggingRef.current = false;
    activePointerIdRef.current = null;
    const finalRatio = computePointerRatio(event.clientX);
    const snappedIdx = Math.max(
      0,
      Math.min(levels.length - 1, Math.round(finalRatio * (levels.length - 1))),
    );
    targetRatioRef.current = snappedIdx / (levels.length - 1);
    const level = levels[snappedIdx];
    if (level && snappedIdx !== effortIndexRef.current) {
      onChange(level.value);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const track = trackRef.current;
    if (!canvas || !track) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const motionQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    let isDark = document.documentElement.classList.contains('dark');
    let accentRgb = parseRgbFromElement(accentProbeRef.current, { r: 139, g: 92, b: 246 });
    let textRgb = parseRgbFromElement(textProbeRef.current, { r: 237, g: 237, b: 237 });

    const refreshThemeColors = () => {
      isDark = document.documentElement.classList.contains('dark');
      accentRgb = parseRgbFromElement(
        accentProbeRef.current,
        isDark ? { r: 167, g: 139, b: 250 } : { r: 109, g: 40, b: 217 },
      );
      textRgb = parseRgbFromElement(
        textProbeRef.current,
        isDark ? { r: 237, g: 237, b: 237 } : { r: 23, g: 23, b: 23 },
      );
    };

    refreshThemeColors();

    const observer = new MutationObserver(refreshThemeColors);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-palette', 'style'],
    });

    let width = track.clientWidth || 320;
    let height = track.clientHeight || 30;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = Math.max(1, track.clientWidth || 320);
      height = Math.max(1, track.clientHeight || 30);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };
    resize();

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(resize)
      : null;
    resizeObserver?.observe(track);

    let springPos = targetRatioRef.current;
    let springVel = 0;
    let rafId = 0;
    const startTime = performance.now();
    let prevTime = startTime;

    const positionThumb = (ratio: number) => {
      const thumb = thumbRef.current;
      if (!thumb) return;
      thumb.style.left = `calc(${(ratio * 100).toFixed(4)}% - ${(ratio * THUMB_WIDTH).toFixed(3)}px)`;
    };

    const drawFrame = (now: number, staticMode: boolean) => {
      if (!ctx) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) * 0.001));
      prevTime = now;

      const target = targetRatioRef.current;
      if (staticMode) {
        springPos = target;
        springVel = 0;
      } else {
        // Fluid damped spring: snappy tracking during drag, silky settle on release/click/key
        const stiffness = isDraggingRef.current ? 780 : 340;
        const damping = isDraggingRef.current ? 46 : 30;
        const accel = (target - springPos) * stiffness - springVel * damping;
        springVel += accel * dt;
        springPos += springVel * dt;
        if (Math.abs(target - springPos) < 0.0004 && Math.abs(springVel) < 0.004) {
          springPos = target;
          springVel = 0;
        }
      }

      positionThumb(springPos);

      const t = staticMode ? 0 : (now - startTime) * 0.001;
      const isControlDisabled = disabledRef.current;
      const effortFactor = Math.max(springPos, effortIndexRef.current / (levelCount - 1) * 0.5);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const thumbLeft = springPos * Math.max(0, width - THUMB_WIDTH);
      const thumbCenter = thumbLeft + THUMB_WIDTH * 0.5;
      const activeEnd = Math.max(0, thumbLeft + 2);

      // Soft atmospheric gradient behind active particles
      if (!isControlDisabled && activeEnd > 2) {
        const grad = ctx.createLinearGradient(0, 0, activeEnd, 0);
        const maxBgAlpha = isDark ? 0.16 + effortFactor * 0.18 : 0.10 + effortFactor * 0.13;
        grad.addColorStop(0, `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0)`);
        grad.addColorStop(0.32, `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${maxBgAlpha * 0.38})`);
        grad.addColorStop(1, `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${maxBgAlpha})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, activeEnd, height);
      }

      // Lively 2D square dot-matrix particle grid
      const pitch = 4.6;
      const baseDotSize = 2.05;
      const cols = Math.floor((width - 4) / pitch);
      const rows = Math.max(3, Math.floor((height - 4) / pitch));
      const offsetX = (width - (cols - 1) * pitch) * 0.5 - baseDotSize * 0.5;
      const offsetY = (height - (rows - 1) * pitch) * 0.5 - baseDotSize * 0.5;
      const shimmerSpeed = 2.4 + effortFactor * 2.6;

      for (let row = 0; row < rows; row++) {
        const py = offsetY + row * pitch;
        const vDist = Math.abs((row + 0.5) / rows - 0.5);
        for (let col = 0; col < cols; col++) {
          const px = offsetX + col * pitch;
          const u = px / width;
          const seed = cellHash(col, row);

          if (px > activeEnd || isControlDisabled) {
            if (u > 0.06 && !isControlDisabled) {
              const subtleFade = smoothstep(0.06, 0.24, u) * (isDark ? 0.06 : 0.045);
              ctx.fillStyle = `rgba(${textRgb.r}, ${textRgb.g}, ${textRgb.b}, ${subtleFade})`;
              ctx.fillRect(px, py, baseDotSize, baseDotSize);
            } else if (isControlDisabled && px <= activeEnd) {
              const lockedAlpha = smoothstep(0.06, 0.3, u) * 0.12;
              ctx.fillStyle = `rgba(${textRgb.r}, ${textRgb.g}, ${textRgb.b}, ${lockedAlpha})`;
              ctx.fillRect(px, py, baseDotSize, baseDotSize);
            }
            continue;
          }

          const leftFade = smoothstep(0.05, 0.30, u);
          if (leftFade <= 0.01) continue;

          const fillProgress = activeEnd > 0 ? Math.min(1, px / activeEnd) : 0;
          const shimmer = 0.5 + 0.5 * Math.sin(t * shimmerSpeed + seed * Math.PI * 2 + u * 6.4);
          const wave1 = 0.5 + 0.5 * Math.sin(u * 13.0 - t * (2.6 + effortFactor * 1.9) + row * 0.65);
          const wave2 = 0.5 + 0.5 * Math.cos(u * 7.5 - t * 1.9 - row * 0.45);
          const sparkSignal = 0.5 + 0.5 * Math.sin(t * (3.4 + seed * 2.6) + seed * 41.0);

          const isSpark = seed > 0.80 && sparkSignal > 0.56 && fillProgress > 0.22;
          const baseOpacity = (0.16 + 0.62 * fillProgress * (0.45 + 0.55 * effortFactor)) * leftFade;
          const animatedOpacity = baseOpacity * (0.28 + 0.72 * shimmer) * (0.68 + 0.32 * wave1 * wave2) * (1 - vDist * 0.12);

          // Subtle breathing size animation on active matrix cells
          const dotSize = baseDotSize * (0.78 + 0.42 * shimmer + (isSpark ? 0.25 * sparkSignal : 0));
          const drawX = px - (dotSize - baseDotSize) * 0.5;
          const drawY = py - (dotSize - baseDotSize) * 0.5;

          if (isSpark) {
            const sparkBlend = (isDark ? 0.82 : 0.72) * sparkSignal;
            const sr = Math.round(accentRgb.r + (255 - accentRgb.r) * sparkBlend);
            const sg = Math.round(accentRgb.g + (255 - accentRgb.g) * sparkBlend);
            const sb = Math.round(accentRgb.b + (255 - accentRgb.b) * sparkBlend);
            const sparkAlpha = Math.min(0.98, animatedOpacity + 0.42 * fillProgress);
            ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${sparkAlpha.toFixed(3)})`;
          } else {
            ctx.fillStyle = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${Math.min(0.94, animatedOpacity).toFixed(3)})`;
          }
          ctx.fillRect(drawX, drawY, dotSize, dotSize);
        }
      }

      // Drifting ambient micro-sparks flowing rightward toward the thumb
      if (!isControlDisabled && activeEnd > 14 && !staticMode) {
        const sparks = sparksRef.current;
        const speedScale = 0.7 + effortFactor * 1.1;
        for (let i = 0; i < sparks.length; i++) {
          const spark = sparks[i];
          const progress = (spark.u + t * spark.speed * speedScale) % 1;
          const sx = progress * activeEnd;
          const fade = smoothstep(0.08, 0.35, sx / Math.max(1, width)) * (1 - smoothstep(0.90, 1, progress));
          if (fade <= 0.02) continue;
          const sy = (spark.yFrac * height) + Math.sin(t * 3.1 + spark.phase) * 2.2;
          const pulse = 0.55 + 0.45 * Math.sin(t * 4.5 + spark.phase * 2.0);
          const sr = Math.round(accentRgb.r + (255 - accentRgb.r) * (isDark ? 0.75 : 0.68));
          const sg = Math.round(accentRgb.g + (255 - accentRgb.g) * (isDark ? 0.75 : 0.68));
          const sb = Math.round(accentRgb.b + (255 - accentRgb.b) * (isDark ? 0.75 : 0.68));
          ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${(fade * pulse * 0.85).toFixed(3)})`;
          ctx.fillRect(sx - spark.size * 0.5, sy - spark.size * 0.5, spark.size, spark.size);
        }
      }

      // 5 stop indicator dots along the horizontal centerline
      const stopDotRadius = 1.75;
      const stopDotY = height * 0.5;
      for (let i = 0; i < levelCount; i++) {
        const ratio = i / (levelCount - 1);
        const dotX = THUMB_WIDTH * 0.5 + ratio * Math.max(0, width - THUMB_WIDTH);
        if (Math.abs(dotX - thumbCenter) < THUMB_WIDTH * 0.52) continue;
        ctx.beginPath();
        ctx.arc(dotX, stopDotY, stopDotRadius, 0, Math.PI * 2);
        ctx.fillStyle = isDark
          ? 'rgba(182, 182, 192, 0.52)'
          : 'rgba(82, 82, 91, 0.34)';
        ctx.fill();
      }
    };

    const reducedMotion = Boolean(motionQuery?.matches);
    if (reducedMotion) {
      drawFrame(performance.now(), true);
    } else {
      const loop = (now: number) => {
        drawFrame(now, false);
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    }

    const handleMotionChange = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (motionQuery?.matches) {
        drawFrame(performance.now(), true);
      } else {
        prevTime = performance.now();
        const loop = (now: number) => {
          drawFrame(now, false);
          rafId = window.requestAnimationFrame(loop);
        };
        rafId = window.requestAnimationFrame(loop);
      }
    };
    motionQuery?.addEventListener?.('change', handleMotionChange);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      resizeObserver?.disconnect();
      motionQuery?.removeEventListener?.('change', handleMotionChange);
    };
  }, [isDisabled, levelCount]);

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {/* Hidden CSS color probes for Canvas theme synchronization */}
      <span
        ref={accentProbeRef}
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] top-0 opacity-0"
        style={{ color: 'var(--ca-accent-link, var(--ca-accent-solid))' }}
      />
      <span
        ref={textProbeRef}
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] top-0 opacity-0"
        style={{ color: 'var(--ca-text)' }}
      />

      {/* Top row: Effort <LevelName> + optional Pro/Premium lock + ? help */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <label
            htmlFor={sliderId}
            className="text-xs font-medium text-muted select-none"
          >
            Effort
          </label>
          <span
            className="text-xs font-semibold tracking-tight transition-colors duration-200"
            style={{
              color: isDisabled
                ? 'var(--ca-text-muted)'
                : 'var(--ca-accent-link, var(--ca-accent-solid))',
              textShadow: isDisabled
                ? undefined
                : '0 0 12px color-mix(in srgb, var(--ca-accent-link, var(--ca-accent-solid)) 42%, transparent)',
            }}
          >
            {current.label}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {locked && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-1.5 py-0.5 text-[10px] font-medium text-muted">
              <Lock size={10} strokeWidth={2} aria-hidden="true" />
              <span>Pro &amp; Premium</span>
            </span>
          )}
          <button
            type="button"
            aria-label="About Gemini reasoning levels"
            aria-expanded={helpOpen}
            aria-controls={helpId}
            onClick={() => setHelpOpen((prev) => !prev)}
            className="inline-flex h-5 w-5 items-center justify-center rounded-[5px] border border-[var(--ca-border-strong)] bg-[var(--ca-surface)] text-[11px] font-medium text-muted transition-colors hover:bg-[var(--ca-surface-muted)] hover:text-primary"
          >
            ?
          </button>
        </div>
      </div>

      {helpOpen && (
        <div
          id={helpId}
          role="region"
          aria-label="Gemini reasoning depth guide"
          className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-elevated)] p-2.5 text-[11px] leading-relaxed text-secondary shadow-xs"
        >
          <p className="font-medium text-primary">Gemini Thinking Levels</p>
          <ul className="mt-1 space-y-0.5">
            {levels.map((level) => (
              <li key={level.value} className="flex items-baseline gap-1.5">
                <span
                  className="min-w-[48px] font-semibold"
                  style={{ color: level.value === value ? 'var(--ca-accent-link, var(--ca-accent-solid))' : 'var(--ca-text)' }}
                >
                  {level.label}
                </span>
                <span className="text-muted">{level.description}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Faster / Smarter labels */}
      <div className="flex items-center justify-between text-[11px] font-medium text-muted select-none">
        <span>Faster</span>
        <span>Smarter</span>
      </div>

      {/* Track + animated particles + thumb + accessible range input */}
      <div
        ref={trackRef}
        className={`ca-reasoning-track relative h-8 w-full rounded-[7px] transition-opacity ${
          isDisabled ? 'opacity-55' : ''
        }`}
      >
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full rounded-[7px]"
        />

        <input
          id={sliderId}
          type="range"
          min={0}
          max={levels.length - 1}
          step={1}
          value={selectedIndex}
          disabled={isDisabled}
          aria-label={ariaLabel}
          aria-valuetext={`${current.label} — ${current.description}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onChange={(event) => {
            if (isDisabled) return;
            const nextIndex = Number(event.target.value);
            const nextLevel = levels[nextIndex];
            if (nextLevel) onChange(nextLevel.value);
          }}
          className="peer absolute inset-0 z-20 h-full w-full cursor-pointer touch-none opacity-0 disabled:cursor-not-allowed"
        />

        {/* Crisp rectangular thumb driven frame-locked by the rAF spring */}
        <span
          ref={thumbRef}
          aria-hidden="true"
          className="ca-reasoning-thumb pointer-events-none absolute -top-[1px] z-10 h-[calc(100%+2px)] w-[20px] rounded-[6px] border peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--ca-accent-solid)] peer-focus-visible:ring-offset-1"
          style={{
            left: `calc(${discreteRatio * 100}% - ${discreteRatio * THUMB_WIDTH}px)`,
            ...(isDisabled ? { boxShadow: '0 1px 2px rgba(0,0,0,0.18)' } : {}),
          }}
        />
      </div>

      {/* Footer description */}
      <p className="text-[11px] leading-snug text-muted">
        {locked ? lockedMessage : current.description}
      </p>
    </div>
  );
}
