import { useEffect, useRef, useState } from 'react';
import { sanitizeImageSrc } from '../utils/mediaHelper';
import { decryptNsEncPreview, isNsEncEnvelope } from '../utils/proofCrypto';

interface WatermarkedProofCanvasProps {
  src: string;
  alt: string;
  bookingCode: string;
  driveFileId?: string;
  previewCryptoKey?: string;
  maxDimension?: number;
  blurred?: boolean;
  className?: string;
  onError?: () => void;
}

function extractDriveFileIdFromUrl(url: string): string {
  const match = url.match(/\/api\/drive\/file\/([^/?#]+)/i);
  return match ? decodeURIComponent(match[1]) : '';
}

/**
 * Fetches AES-256-GCM encrypted unpaid gallery proofs ("NSENC1" binary over the wire),
 * decrypts them strictly inside ephemeral RAM via Web Crypto, zeros the decrypted buffer
 * immediately after decoding, and bakes tiled diagonal watermarks straight into <canvas> pixels.
 */
export function WatermarkedProofCanvas({
  src,
  alt,
  bookingCode,
  driveFileId,
  previewCryptoKey,
  maxDimension = 760,
  blurred = false,
  className = '',
  onError,
}: WatermarkedProofCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const [fallbackMode, setFallbackMode] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const safeSrc = sanitizeImageSrc(src);

  useEffect(() => {
    if (!safeSrc) {
      onErrorRef.current?.();
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setFallbackMode(false);
    setLoaded(false);

    const drawWatermarked = (img: HTMLImageElement | ImageBitmap, width: number, height: number) => {
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;

      const scale = Math.min(1, maxDimension / Math.max(width, height, 1));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      canvas.width = targetW;
      canvas.height = targetH;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setFallbackMode(true);
        return;
      }

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      // Subtle protective tint + tiled diagonal watermark baked into pixels
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.10)';
      ctx.fillRect(0, 0, targetW, targetH);

      const fontSize = Math.max(12, Math.round(Math.min(targetW, targetH) * 0.042));
      ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const primaryLabel = `NOSTALDERN · PREVIEW`;
      const secondaryLabel = `${bookingCode.toUpperCase()} · CHƯA MỞ KHÓA`;

      ctx.translate(targetW / 2, targetH / 2);
      ctx.rotate((-24 * Math.PI) / 180);

      const diag = Math.hypot(targetW, targetH);
      const stepX = Math.max(220, fontSize * 14);
      const stepY = Math.max(96, fontSize * 5.2);

      let rowIdx = 0;
      for (let y = -diag * 0.65; y <= diag * 0.65; y += stepY) {
        const offsetX = rowIdx % 2 === 0 ? 0 : stepX * 0.5;
        for (let x = -diag * 0.65; x <= diag * 0.65; x += stepX) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
          ctx.fillText(primaryLabel, x + offsetX + 1, y + 1);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
          ctx.fillText(primaryLabel, x + offsetX, y);

          ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
          ctx.fillText(secondaryLabel, x + offsetX + 1, y + fontSize * 1.35 + 1);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.44)';
          ctx.fillText(secondaryLabel, x + offsetX, y + fontSize * 1.35);
        }
        rowIdx += 1;
      }
      ctx.restore();
      setLoaded(true);
    };

    const loadViaFetch = async () => {
      try {
        const res = await fetch(safeSrc, {
          mode: 'cors',
          credentials: 'omit',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rawBytes = new Uint8Array(await res.arrayBuffer());
        if (cancelled) return;

        const isEncrypted =
          res.headers.get('X-NS-Media-Cipher') === 'AES-256-GCM' || isNsEncEnvelope(rawBytes);

        let imageBytes: Uint8Array;
        let shouldWipe = false;
        if (isEncrypted) {
          if (!previewCryptoKey) {
            throw new Error('Thiếu khóa giải mã phiên xem trước.');
          }
          const resolvedFileId = (driveFileId || extractDriveFileIdFromUrl(safeSrc)).trim();
          imageBytes = await decryptNsEncPreview(
            rawBytes,
            previewCryptoKey,
            bookingCode,
            resolvedFileId,
          );
          shouldWipe = true;
          if (cancelled) {
            imageBytes.fill(0);
            return;
          }
        } else {
          imageBytes = rawBytes;
        }

        const blob = new Blob([imageBytes.buffer as ArrayBuffer], { type: 'image/jpeg' });
        try {
          if (typeof createImageBitmap === 'function') {
            const bitmap = await createImageBitmap(blob);
            if (shouldWipe) imageBytes.fill(0);
            if (cancelled) {
              bitmap.close();
              return;
            }
            drawWatermarked(bitmap, bitmap.width, bitmap.height);
            bitmap.close();
            return;
          }

          const objectUrl = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => {
            try {
              drawWatermarked(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
            } finally {
              URL.revokeObjectURL(objectUrl);
              if (shouldWipe) imageBytes.fill(0);
            }
          };
          img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            if (shouldWipe) imageBytes.fill(0);
            if (!cancelled) onErrorRef.current?.();
          };
          img.src = objectUrl;
        } catch (decodeErr) {
          if (shouldWipe) imageBytes.fill(0);
          throw decodeErr;
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        // Fallback ONLY for legacy unencrypted external URLs; encrypted Worker streams never fall back to raw <img>
        if (previewCryptoKey && safeSrc.includes('/api/drive/file/')) {
          onErrorRef.current?.();
        } else {
          setFallbackMode(true);
        }
      }
    };

    void loadViaFetch();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [safeSrc, bookingCode, driveFileId, previewCryptoKey, maxDimension]);

  if (fallbackMode) {
    return (
      <img
        src={safeSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        loading="lazy"
        draggable={false}
        onError={() => onErrorRef.current?.()}
        className={`${className} ${blurred ? 'scale-105 blur-xl' : ''}`}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={alt}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className={`${className} ${blurred ? 'scale-105 blur-xl' : ''} ${
        loaded ? 'opacity-100' : 'opacity-0'
      } transition-opacity duration-200`}
    />
  );
}
