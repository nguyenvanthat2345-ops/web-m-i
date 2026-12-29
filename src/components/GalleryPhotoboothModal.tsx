import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Lock, Sparkles, X } from 'lucide-react';
import { resolvePhotoDownloadUrl, resolvePhotoPreviewUrl } from '../services/bridgeApi';
import { GalleryPhoto } from '../types/studio';

interface GalleryPhotoboothModalProps {
  open: boolean;
  onClose: () => void;
  photos: GalleryPhoto[];
  bookingCode: string;
  balancePaid: boolean;
}

type StripThemeKey = 'cream' | 'darkroom' | 'sage';

const STRIP_THEMES: Record<
  StripThemeKey,
  { label: string; bg: string; text: string; accent: string; frameBorder: string }
> = {
  cream: {
    label: 'Kem Cổ Điển',
    bg: '#FAF6F0',
    text: '#1E1C1A',
    accent: '#B86E4B',
    frameBorder: '#E5DDD0',
  },
  darkroom: {
    label: 'Darkroom Film',
    bg: '#181615',
    text: '#F5EFE6',
    accent: '#D49A79',
    frameBorder: '#2D2926',
  },
  sage: {
    label: 'Xanh Rêu An Giang',
    bg: '#ECF1ED',
    text: '#1D2C23',
    accent: '#4A6B5D',
    frameBorder: '#D2DDD5',
  },
};

async function loadCorsImage(url: string): Promise<{ img: HTMLImageElement; objectUrl: string }> {
  // Fetch via CORS mode with no-cache so non-CORS <img> cache entries never poison canvas tainting
  const res = await fetch(url, { mode: 'cors', cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Không tải được ảnh để ghép photostrip (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không giải mã được tệp ảnh photostrip'));
      el.src = objectUrl;
    });
    return { img, objectUrl };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const boxRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (imgRatio > boxRatio) {
    sw = img.naturalHeight * boxRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / boxRatio;
    sy = (img.naturalHeight - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

export const GalleryPhotoboothModal: React.FC<GalleryPhotoboothModalProps> = ({
  open,
  onClose,
  photos,
  bookingCode,
  balancePaid,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [theme, setTheme] = useState<StripThemeKey>('cream');
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageCacheRef = useRef<Map<string, { img: HTMLImageElement; objectUrl: string }>>(
    new Map(),
  );
  const wasOpenRef = useRef(false);

  const defaultIds = useMemo(() => {
    const chosen = photos.filter((p) => p.selected).slice(0, 4).map((p) => p.id);
    if (chosen.length === 4) return chosen;
    const fill = [...chosen];
    for (const p of photos) {
      if (fill.length >= 4) break;
      if (!fill.includes(p.id)) fill.push(p.id);
    }
    return fill;
  }, [photos]);

  useEffect(() => {
    const cache = imageCacheRef.current;
    return () => {
      cache.forEach((entry) => URL.revokeObjectURL(entry.objectUrl));
      cache.clear();
    };
  }, [bookingCode]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSelectedIds(defaultIds);
      setRenderError(null);
    }
    wasOpenRef.current = open;
  }, [open, defaultIds]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !balancePaid || selectedIds.length === 0) return;
    let cancelled = false;

    const renderStrip = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      setRendering(true);
      setRenderError(null);

      const width = 760;
      const padX = 44;
      const padTop = 44;
      const gapY = 26;
      const frameW = width - padX * 2;
      const frameH = Math.round(frameW * 0.68);
      const footerH = 160;
      const height = padTop + 4 * frameH + 3 * gapY + footerH;

      canvas.width = width;
      canvas.height = height;

      const t = STRIP_THEMES[theme];
      ctx.fillStyle = t.bg;
      ctx.fillRect(0, 0, width, height);

      const pickedPhotos = selectedIds
        .map((id) => photos.find((p) => p.id === id))
        .filter((p): p is GalleryPhoto => Boolean(p));

      try {
        const loaded = await Promise.all(
          pickedPhotos.map(async (photo) => {
            const url = resolvePhotoPreviewUrl(photo) || resolvePhotoDownloadUrl(photo);
            if (!url) throw new Error(`Thiếu URL ảnh ${photo.filename}`);
            const cached = imageCacheRef.current.get(url);
            if (cached && cached.img.complete && cached.img.naturalWidth > 0) {
              return cached.img;
            }
            const loadedEntry = await loadCorsImage(url);
            if (cancelled) {
              URL.revokeObjectURL(loadedEntry.objectUrl);
              return loadedEntry.img;
            }
            const existing = imageCacheRef.current.get(url);
            if (existing) {
              URL.revokeObjectURL(loadedEntry.objectUrl);
              return existing.img;
            }
            imageCacheRef.current.set(url, loadedEntry);
            return loadedEntry.img;
          }),
        );
        if (cancelled) return;

        for (let i = 0; i < 4; i++) {
          const y = padTop + i * (frameH + gapY);
          ctx.fillStyle = t.frameBorder;
          ctx.fillRect(padX - 2, y - 2, frameW + 4, frameH + 4);
          const img = loaded[i];
          if (img) {
            drawCoverImage(ctx, img, padX, y, frameW, frameH);
          } else {
            ctx.fillStyle = t.frameBorder;
            ctx.fillRect(padX, y, frameW, frameH);
          }
        }

        const footerTop = padTop + 4 * frameH + 3 * gapY;
        ctx.fillStyle = t.accent;
        ctx.font = '600 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('NOSTALDERN STUDIO · AN GIANG', width / 2, footerTop + 56);

        ctx.fillStyle = t.text;
        ctx.font = '700 28px Georgia, serif';
        ctx.fillText('Kỷ Niệm Đời Sinh Viên', width / 2, footerTop + 96);

        ctx.globalAlpha = 0.65;
        ctx.font = '500 15px monospace';
        const todayStr = new Date().toLocaleDateString('vi-VN');
        ctx.fillText(`${bookingCode} • ${todayStr}`, width / 2, footerTop + 128);
        ctx.globalAlpha = 1;
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error
              ? err.message
              : 'Trình duyệt chặn tải ảnh để ghép photostrip. Vui lòng thử lại.',
          );
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    void renderStrip();
    return () => {
      cancelled = true;
    };
  }, [open, balancePaid, selectedIds, theme, photos, bookingCode]);

  if (!open) return null;

  const togglePhoto = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), id];
      }
      return [...prev, id];
    });
  };

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const link = document.createElement('a');
      link.download = `Nostaldern-Photobooth-${bookingCode}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch {
      setRenderError(
        'Trình duyệt chặn xuất ảnh do bảo mật nguồn ảnh (CORS). Hãy tải từng ảnh gốc trực tiếp từ Gallery.',
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="photobooth-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-3xl bg-canvas border border-hairline shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 bg-surface border-b border-hairline">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-season" />
            <div>
              <h3 id="photobooth-modal-title" className="font-editorial text-xl font-semibold text-ink">
                Ghép Photobooth 4 ô kiểu Hàn
              </h3>
              <p className="text-xs text-ink-secondary">
                Chọn 4 tấm ưng ý nhất để xuất dải ảnh dọc đăng Story Instagram / TikTok
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Photobooth"
            className="w-9 h-9 rounded-full border border-hairline flex items-center justify-center text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!balancePaid ? (
          <div className="p-8 text-center space-y-3">
            <div className="mx-auto w-12 h-12 rounded-full bg-season-soft text-season flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h4 className="font-editorial text-lg font-semibold text-ink">
              Mở khóa sau khi tất toán gói chụp
            </h4>
            <p className="text-sm text-ink-secondary max-w-md mx-auto">
              Tính năng ghép Photostrip 4 ô sử dụng ảnh sắc nét không watermark nên sẽ tự động mở ngay khi bạn hoàn tất thanh toán phần còn lại.
            </p>
          </div>
        ) : (
          <div className="p-5 overflow-y-auto grid md:grid-cols-[1fr_290px] gap-6">
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-2">
                  1. Chọn màu khung Photostrip
                </p>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(STRIP_THEMES) as StripThemeKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTheme(key)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold border transition ${
                        theme === key
                          ? 'bg-season text-[var(--accent-on)] border-season'
                          : 'bg-surface text-ink border-hairline hover:border-season'
                      }`}
                    >
                      {STRIP_THEMES[key].label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-2">
                  2. Chọn 4 ảnh theo thứ tự ({selectedIds.length}/4)
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-[340px] overflow-y-auto pr-1">
                  {photos.map((photo) => {
                    const orderIdx = selectedIds.indexOf(photo.id);
                    const picked = orderIdx >= 0;
                    const src = resolvePhotoPreviewUrl(photo);
                    return (
                      <button
                        key={photo.id}
                        type="button"
                        onClick={() => togglePhoto(photo.id)}
                        className={`relative aspect-[4/3] rounded-xl overflow-hidden border-2 transition ${
                          picked ? 'border-season' : 'border-transparent opacity-80 hover:opacity-100'
                        }`}
                      >
                        {src && (
                          <img
                            src={src}
                            alt={photo.filename}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        )}
                        {picked && (
                          <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-season text-[var(--accent-on)] text-xs font-bold flex items-center justify-center shadow">
                            {orderIdx + 1}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {renderError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 dark:bg-red-950/40 dark:border-red-900/60 dark:text-red-300">
                  {renderError}
                </div>
              )}

              <button
                type="button"
                disabled={rendering || selectedIds.length < 4 || Boolean(renderError)}
                onClick={handleDownload}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full bg-season text-[var(--accent-on)] px-6 py-3 text-sm font-semibold hover:opacity-90 transition disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                {rendering ? 'Đang ghép ảnh...' : 'Tải ảnh Photostrip (.PNG)'}
              </button>
            </div>

            <div className="flex flex-col items-center justify-start bg-surface rounded-2xl border border-hairline p-4">
              <p className="text-[11px] uppercase tracking-wider text-ink-muted mb-2">
                Xem trước bản in
              </p>
              <canvas
                ref={canvasRef}
                className="w-full max-w-[230px] rounded-lg shadow-md border border-hairline"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
