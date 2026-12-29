import { RetouchAdjustments } from '../types/ai';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function clampChannel(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clampRange(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(min, Math.min(max, v));
}

export function sanitizeAdjustments(raw: Partial<RetouchAdjustments>): RetouchAdjustments {
  return {
    exposure: clampRange(Number(raw.exposure ?? 0), -40, 40),
    contrast: clampRange(Number(raw.contrast ?? 0), -40, 40),
    highlights: clampRange(Number(raw.highlights ?? 0), -50, 50),
    shadows: clampRange(Number(raw.shadows ?? 0), -50, 50),
    warmth: clampRange(Number(raw.warmth ?? 0), -40, 40),
    tint: clampRange(Number(raw.tint ?? 0), -30, 30),
    saturation: clampRange(Number(raw.saturation ?? 0), -40, 40),
    vibrance: clampRange(Number(raw.vibrance ?? 0), -40, 40),
    fade: clampRange(Number(raw.fade ?? 0), 0, 35),
    vignette: clampRange(Number(raw.vignette ?? 0), 0, 50),
    skinSmooth: clampRange(Number(raw.skinSmooth ?? 0), 0, 40),
  };
}

/**
 * Pure RGBA buffer processor shared by Canvas rendering and unit tests.
 * Clamps channels at tone-stage boundaries so shadow pixels never invert into neon artifacts.
 */
export function applyRetouchToImageData(
  data: Uint8ClampedArray,
  outW: number,
  outH: number,
  adjustments: RetouchAdjustments,
  softData: Uint8ClampedArray | null = null,
): void {
  const safe = sanitizeAdjustments(adjustments);

  const expMul = Math.pow(2, safe.exposure / 32);
  const contrastFactor = 1 + safe.contrast / 55;
  const highlightAmt = safe.highlights / 100;
  const shadowAmt = safe.shadows / 100;
  const warmthR = safe.warmth * 0.9;
  const warmthB = -safe.warmth * 0.9;
  const tintG = -safe.tint * 0.7;
  const tintRB = safe.tint * 0.35;
  const satFactor = 1 + safe.saturation / 60;
  const vibFactor = safe.vibrance / 65;
  const fadeFloor = safe.fade * 1.15;
  const vignetteStrength = safe.vignette / 100;
  const skinAlpha = (safe.skinSmooth / 40) * 0.42;

  const cx = outW * 0.5;
  const cy = outH * 0.5;
  const maxDistSq = cx * cx + cy * cy || 1;

  for (let y = 0; y < outH; y += 1) {
    const dy = y - cy;
    const dySq = dy * dy;
    const rowOffset = y * outW;
    for (let x = 0; x < outW; x += 1) {
      const i = (rowOffset + x) * 4;
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      // 1. Selective skin smoothing (natural warm skin tones only, preserves eyes/hair/text)
      if (softData && skinAlpha > 0) {
        const isWarmSkin =
          r > 75 &&
          g > 45 &&
          b > 25 &&
          r > g &&
          r > b &&
          r - Math.min(g, b) > 12 &&
          r - g < 105;
        if (isWarmSkin) {
          r = r * (1 - skinAlpha) + softData[i] * skinAlpha;
          g = g * (1 - skinAlpha) + softData[i + 1] * skinAlpha;
          b = b * (1 - skinAlpha) + softData[i + 2] * skinAlpha;
        }
      }

      // 2. Exposure & White Balance (Warmth / Tint) — clamp to [0, 255] before luminance math
      r = clampChannel(r * expMul + warmthR + tintRB);
      g = clampChannel(g * expMul + tintG);
      b = clampChannel(b * expMul + warmthB + tintRB);

      // 3. Shadows & Highlights tone recovery
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (shadowAmt !== 0) {
        const shadowWeight = Math.pow(Math.max(0, 1 - lum), 1.8);
        const lift = shadowAmt * 72 * shadowWeight;
        r += lift;
        g += lift;
        b += lift;
      }
      if (highlightAmt !== 0) {
        const hiWeight = Math.pow(Math.max(0, lum), 2.1);
        const shift = highlightAmt * 68 * hiWeight;
        r += shift;
        g += shift;
        b += shift;
      }

      // 4. Contrast around midpoint
      if (safe.contrast !== 0) {
        r = (r - 128) * contrastFactor + 128;
        g = (g - 128) * contrastFactor + 128;
        b = (b - 128) * contrastFactor + 128;
      }

      // Clamp channels to [0, 255] before Saturation & Vibrance to prevent negative-channel sign flips
      r = clampChannel(r);
      g = clampChannel(g);
      b = clampChannel(b);

      // 5. Saturation & Vibrance (vibrance boosts muted tones without oversaturating skin)
      if (safe.saturation !== 0 || safe.vibrance !== 0) {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const currentSat = maxC > 0 ? clampRange((maxC - minC) / maxC, 0, 1) : 0;
        const dynamicMul = Math.max(0, satFactor + vibFactor * (1 - currentSat));
        r = clampChannel(gray + (r - gray) * dynamicMul);
        g = clampChannel(gray + (g - gray) * dynamicMul);
        b = clampChannel(gray + (b - gray) * dynamicMul);
      }

      // 6. Soft film fade (lifts deep blacks cleanly)
      if (fadeFloor > 0) {
        const scale = (255 - fadeFloor) / 255;
        r = fadeFloor + r * scale;
        g = fadeFloor + g * scale;
        b = fadeFloor + b * scale;
      }

      // 7. Radial Vignette
      if (vignetteStrength > 0) {
        const dx = x - cx;
        const distNorm = (dx * dx + dySq) / maxDistSq;
        const vig = 1 - vignetteStrength * 0.65 * Math.pow(distNorm, 1.4);
        r *= vig;
        g *= vig;
        b *= vig;
      }

      data[i] = clampByte(r);
      data[i + 1] = clampByte(g);
      data[i + 2] = clampByte(b);
    }
  }
}

/**
 * Pixel-accurate color grading and portrait retouch processor rendered onto HTML5 Canvas.
 * Preserves authentic facial geometry while applying tone curves, white balance, vibrance,
 * film fade, radial vignette, and gentle selective skin softening.
 */
export function renderRetouchedImageToCanvas(
  sourceImg: HTMLImageElement,
  targetCanvas: HTMLCanvasElement,
  adjustments: RetouchAdjustments,
  maxDimension?: number,
): void {
  const safe = sanitizeAdjustments(adjustments);
  const srcW = sourceImg.naturalWidth || sourceImg.width;
  const srcH = sourceImg.naturalHeight || sourceImg.height;
  if (!srcW || !srcH) return;

  let outW = srcW;
  let outH = srcH;
  if (maxDimension && Math.max(srcW, srcH) > maxDimension) {
    const scale = maxDimension / Math.max(srcW, srcH);
    outW = Math.max(1, Math.round(srcW * scale));
    outH = Math.max(1, Math.round(srcH * scale));
  }

  targetCanvas.width = outW;
  targetCanvas.height = outH;
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  ctx.drawImage(sourceImg, 0, 0, outW, outH);

  // Subtle skin-softening pre-pass using blurred offscreen layer blended only on warm skin-tone pixels
  let softData: Uint8ClampedArray | null = null;
  if (safe.skinSmooth > 0) {
    const blurCanvas = document.createElement('canvas');
    blurCanvas.width = outW;
    blurCanvas.height = outH;
    const bCtx = blurCanvas.getContext('2d', { willReadFrequently: true });
    if (bCtx) {
      const blurPx = Math.max(1, Math.round((safe.skinSmooth / 40) * Math.max(2, Math.min(outW, outH) / 180)));
      bCtx.filter = `blur(${blurPx}px)`;
      bCtx.drawImage(sourceImg, 0, 0, outW, outH);
      softData = bCtx.getImageData(0, 0, outW, outH).data;
    }
  }

  const imageData = ctx.getImageData(0, 0, outW, outH);
  applyRetouchToImageData(imageData.data, outW, outH, safe, softData);
  ctx.putImageData(imageData, 0, 0);
}

/**
 * Downscales an uploaded photo for fast AI Vision analysis while preserving color accuracy.
 */
export async function preparePhotoForAiAnalysis(
  file: File,
  maxSide = 1024,
): Promise<{ base64: string; mimeType: 'image/jpeg'; previewDataUrl: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');
    ctx.drawImage(img, 0, 0, w, h);

    const previewDataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const base64 = previewDataUrl.split(',')[1] || '';
    return { base64, mimeType: 'image/jpeg', previewDataUrl };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const RETOUCH_PRESETS: {
  id: string;
  label: string;
  prompt: string;
}[] = [
  {
    id: 'japan-film',
    label: 'Film Nhật trong trẻo',
    prompt:
      'Chỉnh màu phong cách film Nhật trong trẻo, sáng da tự nhiên, nâng nhẹ vùng tối, giữ màu xanh dịu mắt và hơi mờ film tinh tế.',
  },
  {
    id: 'night-cafe',
    label: 'Cứu ảnh đêm / Cafe',
    prompt:
      'Cứu sáng ảnh chụp đêm hoặc quán cafe bị tối, giữ ánh đèn bokeh vàng ấm, giảm chói vùng sáng và giữ da mặt mịn tự nhiên.',
  },
  {
    id: 'yearbook-fresh',
    label: 'Kỷ yếu thanh xuân',
    prompt:
      'Tone kỷ yếu học sinh tươi sáng, rạng rỡ, màu trời và đồng phục sạch sẽ, tăng độ trong trẻo và cân bằng da đều màu.',
  },
  {
    id: 'editorial-warm',
    label: 'Nắng chiều ấm áp',
    prompt:
      'Tone hoàng hôn nắng chiều ấm áp kiểu tạp chí minimalism, tương phản vừa phải, viền tối nhẹ làm nổi bật chủ thể.',
  },
  {
    id: 'clean-portrait',
    label: 'Chân dung da tự nhiên',
    prompt:
      'Chỉnh chân dung tự nhiên chuẩn Nostaldern: cân bằng trắng chuẩn, làm mịn da nhẹ giữ độ nét tự nhiên, màu sắc trung thực không gắt.',
  },
];
