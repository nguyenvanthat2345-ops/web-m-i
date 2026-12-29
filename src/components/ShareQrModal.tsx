import { Check, Copy, Download, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { SeasonalCampaign } from '../types/studio';
import { renderBrandedQrCanvas } from '../utils/qrCanvas';

interface ShareQrModalProps {
  activeCampaign: SeasonalCampaign;
  onClose: () => void;
}

export function ShareQrModal({ activeCampaign, onClose }: ShareQrModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [ready, setReady] = useState(false);

  const shareUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://nostaldern.pages.dev';

  useEffect(() => {
    if (!canvasRef.current) return;
    let cancelled = false;
    setReady(false);
    const offscreen = document.createElement('canvas');
    void renderBrandedQrCanvas(offscreen, {
      url: shareUrl,
      title: `Bảng giá · ${activeCampaign.shortName}`,
      subtitle: 'QUÉT ĐỂ XEM BẢNG GIÁ & ĐẶT LỊCH',
      bgColor: activeCampaign.theme.bgCanvas,
      accentColor: activeCampaign.theme.accentSeason,
      size: 1000,
    }).then(() => {
      if (cancelled || !canvasRef.current) return;
      canvasRef.current.width = offscreen.width;
      canvasRef.current.height = offscreen.height;
      const ctx = canvasRef.current.getContext('2d');
      ctx?.drawImage(offscreen, 0, 0);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [shareUrl, activeCampaign]);

  const handleDownload = () => {
    if (!ready || !canvasRef.current) return;
    const link = document.createElement('a');
    link.download = `Nostaldern_QR_${activeCampaign.id}.png`;
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mã QR truy cập trang web Nostaldern"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-hairline bg-surface p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono-num text-xs text-season">Chia sẻ nhanh · Level H + Logo NL</p>
            <h3 className="mt-1 text-lg font-bold text-ink">Mã QR truy cập Nostaldern</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại QR"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-hairline text-ink hover:bg-subtle"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 overflow-hidden rounded-xl border border-hairline bg-canvas p-2">
          <canvas
            ref={canvasRef}
            data-testid="share-qr-canvas"
            className="mx-auto aspect-square w-full max-w-[320px] rounded-lg"
          />
        </div>

        <p className="mt-3 truncate text-center font-mono-num text-xs text-ink-muted">{shareUrl}</p>

        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            disabled={!ready}
            onClick={handleDownload}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {ready ? 'Tải ảnh QR (.PNG 1000px)' : 'Đang tạo ảnh QR...'}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-hairline px-4 py-2.5 text-xs font-semibold text-ink hover:bg-subtle"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-700 dark:text-emerald-400" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Đã chép' : 'Sao chép link'}
          </button>
        </div>
      </div>
    </div>
  );
}
