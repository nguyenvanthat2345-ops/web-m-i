import QRCode from 'qrcode';
import { BRAND_LOGO_URL } from '../data/catalog';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export interface QrPosterOptions {
  url: string;
  title: string;
  subtitle: string;
  footerLine?: string;
  bgColor?: string;
  accentColor?: string;
  size?: number;
}

/**
 * Renders a crisp high-resolution QR code (Error Correction Level H)
 * with the circular Nostaldern NL logo centered inside and an editorial poster frame.
 */
export async function renderBrandedQrCanvas(
  canvas: HTMLCanvasElement,
  options: QrPosterOptions,
): Promise<void> {
  const size = options.size ?? 1000;
  const bgColor = options.bgColor ?? '#F5F4F0';
  const accentColor = options.accentColor ?? '#111111';

  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Editorial cream canvas
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, size, size);

  // Outer subtle border
  const pad = Math.round(size * 0.045);
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = Math.max(2, Math.round(size * 0.004));
  ctx.strokeRect(pad, pad, size - pad * 2, size - pad * 2);

  // Header brand title
  ctx.fillStyle = '#111111';
  ctx.textAlign = 'center';
  ctx.font = `700 ${Math.round(size * 0.046)}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillText('NOSTALDERN', size / 2, Math.round(size * 0.115));

  ctx.fillStyle = accentColor;
  ctx.font = `600 ${Math.round(size * 0.022)}px "Space Mono", monospace`;
  ctx.fillText(options.title.toUpperCase(), size / 2, Math.round(size * 0.155));

  // Generate QR onto offscreen canvas with Error Correction Level H
  const qrBoxSize = Math.round(size * 0.56);
  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, options.url, {
    width: qrBoxSize,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#111111',
      light: '#FFFFFF',
    },
  });

  const qrX = Math.round((size - qrBoxSize) / 2);
  const qrY = Math.round(size * 0.195);

  // White matte pad behind QR
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(qrX - 10, qrY - 10, qrBoxSize + 20, qrBoxSize + 20);
  ctx.strokeStyle = 'rgba(17,17,17,0.18)';
  ctx.lineWidth = 2;
  ctx.strokeRect(qrX - 10, qrY - 10, qrBoxSize + 20, qrBoxSize + 20);

  ctx.drawImage(qrCanvas, qrX, qrY, qrBoxSize, qrBoxSize);

  // Embed circular NL logo right in the middle of QR (21% width -> safe under Level H 30% error recovery)
  const logoImg = await loadImage(BRAND_LOGO_URL);
  const badgeRadius = Math.round(qrBoxSize * 0.115);
  const cx = size / 2;
  const cy = qrY + qrBoxSize / 2;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, badgeRadius + 6, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = Math.max(2, Math.round(size * 0.004));
  ctx.strokeStyle = '#111111';
  ctx.stroke();

  if (logoImg) {
    ctx.beginPath();
    ctx.arc(cx, cy, badgeRadius, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(logoImg, cx - badgeRadius, cy - badgeRadius, badgeRadius * 2, badgeRadius * 2);
  } else {
    ctx.fillStyle = '#111111';
    ctx.font = `700 ${Math.round(badgeRadius * 0.85)}px "Space Mono", monospace`;
    ctx.textBaseline = 'middle';
    ctx.fillText('NL', cx, cy);
  }
  ctx.restore();

  // Footer info
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#111111';
  ctx.font = `700 ${Math.round(size * 0.026)}px "Space Mono", monospace`;
  ctx.fillText(options.subtitle, size / 2, Math.round(size * 0.835));

  ctx.fillStyle = '#55544E';
  ctx.font = `400 ${Math.round(size * 0.02)}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(
    options.footerLine || 'Zalo 0942035977 · TikTok @nostaldern · An Giang',
    size / 2,
    Math.round(size * 0.885),
  );
}
