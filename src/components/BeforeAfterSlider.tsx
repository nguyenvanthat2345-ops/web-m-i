import { MoveHorizontal } from 'lucide-react';
import { KeyboardEvent, PointerEvent, useCallback, useRef, useState } from 'react';

export interface BeforeAfterSliderProps {
  rawUrl: string;
  retouchUrl: string;
  title?: string;
  subtitle?: string;
  exif?: string;
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/**
 * Accessible RAW <-> Nostaldern Retouch comparison slider.
 * Supports mouse drag, touch drag (via Pointer Events), tap-to-seek,
 * and keyboard arrows (Left/Right/Home/End/PageUp/PageDown).
 */
export function BeforeAfterSlider({
  rawUrl,
  retouchUrl,
  title,
  subtitle,
  exif,
}: BeforeAfterSliderProps) {
  const [position, setPosition] = useState<number>(50);
  const [isDragging, setIsDragging] = useState(false);
  const [hasError, setHasError] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const updateFromClientX = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(clampPercent(pct));
  }, []);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if synthetic event or WebView does not support pointer capture
    }
    setIsDragging(true);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    setIsDragging(false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 1 : 5;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPosition((prev) => clampPercent(prev - step));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPosition((prev) => clampPercent(prev + step));
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      setPosition((prev) => clampPercent(prev - 15));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      setPosition((prev) => clampPercent(prev + 15));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setPosition(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setPosition(100);
    }
  };

  if (hasError || !rawUrl || !retouchUrl) {
    return null;
  }

  const roundedPosition = Math.round(position);

  return (
    <div className="mt-12 border-t border-hairline pt-10">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="max-w-2xl">
          <p className="font-mono-num text-xs text-season">RAW ↔ Retouch Comparison</p>
          <h3 className="mt-1.5 font-editorial text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {title?.trim() || 'So sánh trực tiếp RAW gốc & Hậu kỳ Nostaldern'}
          </h3>
          {subtitle?.trim() && (
            <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              {subtitle.trim()}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {exif?.trim() && (
            <span className="font-mono-num rounded-lg border border-hairline bg-surface px-2.5 py-1 text-[11px] text-ink-secondary">
              {exif.trim()}
            </span>
          )}
          <span className="font-mono-num text-[11px] text-ink-muted">
            Kéo thanh trượt hoặc nhấn ← / →
          </span>
        </div>
      </div>

      {/* Interactive Comparison Frame */}
      <div className="ui-card mt-5 overflow-hidden border border-hairline bg-surface p-2 sm:p-3">
        <div
          ref={stageRef}
          data-protected-media="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="relative aspect-[16/10] w-full cursor-ew-resize overflow-hidden rounded-xl bg-subtle select-none touch-none sm:aspect-[16/9]"
        >
          {/* Base layer: Nostaldern Retouch (visible on right side) */}
          <img
            src={retouchUrl}
            alt="Ảnh sau khi hậu kỳ màu Nostaldern Retouch"
            loading="lazy"
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setHasError(true)}
            className="pointer-events-none h-full w-full object-cover"
          />

          {/* Top clipped layer: Original RAW (visible on left side up to `position%`) */}
          <img
            src={rawUrl}
            alt="Ảnh RAW gốc chưa chỉnh màu"
            loading="lazy"
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setHasError(true)}
            style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          />

          {/* Corner Labels */}
          <span className="pointer-events-none absolute top-3 left-3 z-10 rounded-md border border-white/20 bg-black/70 px-2.5 py-1 font-mono-num text-[11px] font-bold tracking-wider text-white backdrop-blur-xs">
            RAW GỐC
          </span>
          <span className="pointer-events-none absolute top-3 right-3 z-10 rounded-md bg-season px-2.5 py-1 font-mono-num text-[11px] font-bold tracking-wider text-[var(--accent-on)] shadow-xs">
            NOSTALDERN RETOUCH
          </span>

          {/* Vertical Divider Line + Accessible Slider Handle */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Thanh kéo so sánh ảnh RAW gốc và Nostaldern Retouch"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={roundedPosition}
            aria-valuetext={`Hiển thị ${roundedPosition}% ảnh RAW gốc và ${100 - roundedPosition}% ảnh Nostaldern Retouch`}
            onKeyDown={handleKeyDown}
            style={{ left: `${position}%` }}
            className="group absolute inset-y-0 z-20 -translate-x-1/2 focus:outline-none"
          >
            <div className="mx-auto h-full w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.6)]" />
            <div
              className={`absolute top-1/2 left-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-season text-[var(--accent-on)] shadow-lg transition-transform group-focus-visible:ring-2 group-focus-visible:ring-white group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-black ${
                isDragging ? 'scale-110' : 'hover:scale-105'
              }`}
            >
              <MoveHorizontal className="h-4 w-4" />
            </div>
          </div>
        </div>

        {/* Quiet Bottom Strip with Quick Compare Buttons */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-ink-muted">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPosition(100)}
              className="rounded-md border border-hairline bg-canvas px-2 py-0.5 font-mono-num text-[11px] font-medium text-ink-secondary transition-colors hover:border-season hover:text-ink"
            >
              Xem RAW
            </button>
            <button
              type="button"
              onClick={() => setPosition(50)}
              className="rounded-md border border-hairline bg-canvas px-2 py-0.5 font-mono-num text-[11px] font-medium text-ink-secondary transition-colors hover:border-season hover:text-ink"
            >
              50 / 50
            </button>
            <button
              type="button"
              onClick={() => setPosition(0)}
              className="rounded-md border border-hairline bg-canvas px-2 py-0.5 font-mono-num text-[11px] font-medium text-ink-secondary transition-colors hover:border-season hover:text-ink"
            >
              Xem Retouch
            </button>
          </div>
          <span className="font-mono-num text-ink-muted">
            RAW {roundedPosition}% · RETOUCH {100 - roundedPosition}%
          </span>
        </div>
      </div>
    </div>
  );
}
