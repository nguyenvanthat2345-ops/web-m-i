import { SeasonThemeTokens, TimeSlotId } from '../types/studio';
import { PhotoTonePreset } from './bookingNotes';
import { formatVnd } from './studioLogic';

export interface ShootPlanTip {
  sourceLabel: string;
  bestTime: string;
  outfitTip: string;
  isPreset: boolean;
}

export interface ShootPlanData {
  brandName: string;
  seasonName: string;
  packageName: string;
  retouchQuota: number;
  dateLabel: string;
  slotLabel: string;
  locationLabel: string;
  tip: ShootPlanTip;
  tone: PhotoTonePreset | null;
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;
  splitCount: number;
  appliedPromoCode: string | null;
  discountAmount: number;
  zaloPhone: string;
  tiktokHandle: string;
  region: string;
  theme: SeasonThemeTokens;
}

/**
 * Resolves light-hour and outfit guidance cleanly:
 * - Uses the exact An Giang preset tips when customer picked one of the 5 presets.
 * - Falls back to explicitly labeled general tips per time slot when customer typed a custom location.
 */
export function resolveShootPlanTip(
  presetTip: { area?: string; bestTime: string; outfitTip: string } | null,
  slotId: TimeSlotId | '',
): ShootPlanTip {
  if (presetTip) {
    return {
      sourceLabel: presetTip.area
        ? `Gợi ý điểm chụp · ${presetTip.area}`
        : 'Gợi ý preset An Giang',
      bestTime: presetTip.bestTime,
      outfitTip: presetTip.outfitTip,
      isPreset: true,
    };
  }

  if (slotId === 'morning') {
    return {
      sourceLabel: 'Gợi ý chung theo ca chụp',
      bestTime: '07:30 – 09:30 (nắng sớm trong, da lên màu dịu)',
      outfitTip: 'Sơ mi, váy sáng màu, đồng phục hoặc áo dài tinh khôi',
      isPreset: false,
    };
  }

  if (slotId === 'afternoon') {
    return {
      sourceLabel: 'Gợi ý chung theo ca chụp',
      bestTime: '15:30 – 17:15 (nắng xiên mềm / hoàng hôn vàng)',
      outfitTip: 'Áo dài, váy kem/be, sơ mi hoặc outfit dạo phố vintage',
      isPreset: false,
    };
  }

  if (slotId === 'evening') {
    return {
      sourceLabel: 'Gợi ý chung theo ca chụp',
      bestTime: '18:00 – 20:00 (đèn phố & bokeh cafe ấm)',
      outfitTip: 'Blazer, áo khoác denim, tone đen – trắng hoặc màu nổi',
      isPreset: false,
    };
  }

  return {
    sourceLabel: 'Gợi ý chung theo ca chụp',
    bestTime: '08:00 – 10:00 hoặc 15:30 – 17:15 (ánh sáng dịu nhất)',
    outfitTip: 'Ưu tiên 2–3 tone màu hài hòa để tổng thể khung hình sạch và sáng',
    isPreset: false,
  };
}

/**
 * Display-only split-bill calculation using the already authoritative `totalAmount`.
 */
export function calculateSplitPerPerson(totalAmount: number, splitCount: number): number {
  const safeTotal = Math.max(0, Math.round(totalAmount));
  const safeCount = Math.max(1, Math.min(60, Math.round(splitCount || 1)));
  if (safeCount === 1) return safeTotal;
  return Math.round(safeTotal / safeCount / 1000) * 1000;
}

export function buildShootPlanShareText(data: ShootPlanData): string {
  const safeSplit = Math.max(1, Math.min(60, Math.round(data.splitCount || 1)));
  const perPerson = calculateSplitPerPerson(data.totalAmount, safeSplit);
  const lines = [
    `KẾ HOẠCH BUỔI CHỤP ${data.brandName.toUpperCase()}`,
    `- Gói chụp: ${data.packageName} (${data.retouchQuota} ảnh retouch + full ảnh gốc lọc lỗi)`,
    `- Lịch dự kiến: ${data.dateLabel} · ${data.slotLabel}`,
    `- Địa điểm: ${data.locationLabel}`,
    `- ${data.tip.sourceLabel}: Giờ đẹp ${data.tip.bestTime} · Outfit: ${data.tip.outfitTip}`,
    data.tone ? `- Tone màu & mood: ${data.tone.label} (${data.tone.shortDesc})` : '',
    data.appliedPromoCode
      ? `- Mã ưu đãi: ${data.appliedPromoCode}${
          data.discountAmount > 0 ? ` (-${formatVnd(data.discountAmount)})` : ''
        }`
      : '',
    `- Tổng chi phí: ${formatVnd(data.totalAmount)} · Cọc giữ lịch: ${formatVnd(data.depositAmount)} (còn lại ${formatVnd(data.remainingAmount)})`,
    safeSplit > 1
      ? `- Chia đầu người (${safeSplit} bạn): ~${formatVnd(perPerson)} / bạn`
      : `- Chi phí trọn buổi (1 bạn): ${formatVnd(data.totalAmount)}`,
    `- Studio: Zalo ${data.zaloPhone} · TikTok ${data.tiktokHandle}`,
  ];
  return lines.filter(Boolean).join('\n');
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function truncateWithEllipsis(
  ctx: CanvasRenderingContext2D,
  raw: string,
  maxWidth: number,
): string {
  const chars = Array.from(raw);
  while (chars.length > 1 && ctx.measureText(`${chars.join('').trimEnd()}…`).width > maxWidth) {
    chars.pop();
  }
  return `${chars.join('').trimEnd()}…`;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      lines.push(truncateWithEllipsis(ctx, word, maxWidth));
      if (lines.length >= maxLines) return lines;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        lines[maxLines - 1] = truncateWithEllipsis(ctx, lines[maxLines - 1], maxWidth);
        return lines;
      }
      current = word;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(
      ctx.measureText(current).width > maxWidth
        ? truncateWithEllipsis(ctx, current, maxWidth)
        : current,
    );
  }
  return lines;
}

const VI_SANS_FONT = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const EDITORIAL_SERIF_FONT = '"Playfair Display", Georgia, "Times New Roman", serif';
const MONO_NUM_FONT = '"Space Mono", "Plus Jakarta Sans", ui-monospace, monospace';

function drawFilmSprocketStrip(
  ctx: CanvasRenderingContext2D,
  y: number,
  width: number,
  height: number,
  stripFill: string,
  holeFill: string,
  labelFill: string,
  leftText: string,
  rightText: string,
): void {
  ctx.fillStyle = stripFill;
  ctx.fillRect(0, y, width, height);

  // Film edge markings
  ctx.fillStyle = labelFill;
  ctx.font = `600 15px ${MONO_NUM_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(leftText, 44, y + height / 2);

  ctx.textAlign = 'right';
  ctx.fillText(rightText, width - 44, y + height / 2);

  // Subtle center perforations
  const holeW = 24;
  const holeH = 14;
  const gap = 22;
  const count = 9;
  const totalW = count * holeW + (count - 1) * gap;
  const startX = Math.round((width - totalW) / 2);
  const holeY = Math.round(y + (height - holeH) / 2);

  ctx.fillStyle = holeFill;
  for (let i = 0; i < count; i += 1) {
    drawRoundedRect(ctx, startX + i * (holeW + gap), holeY, holeW, holeH, 3);
    ctx.fill();
  }
}

/**
 * Pure Canvas 2D Analog Contact Sheet renderer (1080×1350, zero html2canvas, zero CORS taint).
 * Uses the active seasonal theme tokens and Vietnamese-safe typography stacks.
 */
export async function renderShootPlanCanvas(
  canvas: HTMLCanvasElement,
  data: ShootPlanData,
): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly with system fallback fonts if font loading fails
    }
  }

  const W = 1080;
  const H = 1350;
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { theme } = data;
  const safeSplit = Math.max(1, Math.min(60, Math.round(data.splitCount || 1)));
  const perPerson = calculateSplitPerPerson(data.totalAmount, safeSplit);
  const hairline = 'rgba(17, 17, 17, 0.14)';

  // 1. Editorial paper background
  ctx.fillStyle = theme.bgCanvas;
  ctx.fillRect(0, 0, W, H);

  // 2. Top & bottom 35mm analog film strips
  drawFilmSprocketStrip(
    ctx,
    0,
    W,
    52,
    theme.inkPrimary,
    theme.bgCanvas,
    'rgba(255,255,255,0.78)',
    `${data.brandName.toUpperCase()} · 400`,
    'SHEET 01 · 36A',
  );
  drawFilmSprocketStrip(
    ctx,
    H - 52,
    W,
    52,
    theme.inkPrimary,
    theme.bgCanvas,
    'rgba(255,255,255,0.78)',
    `ZALO ${data.zaloPhone}`,
    `${data.tiktokHandle.toUpperCase()} · AN GIANG`,
  );

  // 3. Main Contact Sheet Frame
  const padX = 56;
  const cardX = padX;
  const cardY = 74;
  const cardW = W - padX * 2;
  const cardH = H - 148;

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fillStyle = theme.bgSurface;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = hairline;
  ctx.stroke();

  // Editorial corner viewfinder ticks
  const tickLen = 18;
  ctx.strokeStyle = theme.accentSeason;
  ctx.lineWidth = 3;
  const corners: Array<[number, number, number, number]> = [
    [cardX + 20, cardY + 20, 1, 1],
    [cardX + cardW - 20, cardY + 20, -1, 1],
    [cardX + 20, cardY + cardH - 20, 1, -1],
    [cardX + cardW - 20, cardY + cardH - 20, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * tickLen);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * tickLen, cy);
    ctx.stroke();
  }

  const innerX = cardX + 52;
  const innerW = cardW - 104;
  let y = cardY + 52;

  // 4. Sheet Header
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = theme.accentSeason;
  ctx.font = `700 18px ${MONO_NUM_FONT}`;
  ctx.fillText(
    `${data.brandName.toUpperCase()} · ${data.seasonName.toUpperCase()}`,
    innerX,
    y,
  );

  // Retouch Quota Pill on top right
  const quotaText = `${data.retouchQuota} ẢNH RETOUCH`;
  ctx.font = `700 17px ${VI_SANS_FONT}`;
  const quotaW = Math.ceil(ctx.measureText(quotaText).width) + 34;
  const quotaX = innerX + innerW - quotaW;
  drawRoundedRect(ctx, quotaX, y - 24, quotaW, 36, 18);
  ctx.fillStyle = theme.accentSoft;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = theme.accentSeason;
  ctx.stroke();
  ctx.fillStyle = theme.accentSeason;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(quotaText, quotaX + quotaW / 2, y - 6);

  // Main Editorial Title
  y += 52;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = theme.inkPrimary;
  ctx.font = `700 44px ${EDITORIAL_SERIF_FONT}`;
  ctx.fillText('Kế hoạch buổi chụp', innerX, y);

  y += 26;
  ctx.fillStyle = theme.inkMuted;
  ctx.font = `500 18px ${VI_SANS_FONT}`;
  ctx.fillText(
    'Bản tóm tắt lịch chụp, ánh sáng & chia chi phí gửi nhóm bạn',
    innerX,
    y,
  );

  // Divider under header
  y += 20;
  ctx.strokeStyle = theme.accentSeason;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(innerX, y);
  ctx.lineTo(innerX + innerW, y);
  ctx.stroke();

  // Helper to draw clean numbered rows
  const drawRowLabel = (code: string, label: string, rowY: number) => {
    ctx.fillStyle = theme.accentSeason;
    ctx.font = `700 16px ${MONO_NUM_FONT}`;
    ctx.fillText(code, innerX, rowY);

    ctx.fillStyle = theme.inkMuted;
    ctx.font = `700 16px ${VI_SANS_FONT}`;
    ctx.fillText(label, innerX + 46, rowY);
  };

  const drawHairline = (lineY: number) => {
    ctx.strokeStyle = hairline;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(innerX, lineY);
    ctx.lineTo(innerX + innerW, lineY);
    ctx.stroke();
  };

  // ROW 01: PACKAGE
  y += 32;
  drawRowLabel('01', 'GÓI CHỤP ĐÃ CHỌN', y);
  y += 34;
  ctx.fillStyle = theme.inkPrimary;
  ctx.font = `700 30px ${VI_SANS_FONT}`;
  const pkgLines = wrapTextLines(ctx, data.packageName, innerW, 2);
  for (const line of pkgLines) {
    ctx.fillText(line, innerX, y);
    y += 34;
  }
  ctx.fillStyle = theme.inkSecondary;
  ctx.font = `500 18px ${VI_SANS_FONT}`;
  ctx.fillText(
    `Bao gồm full ảnh gốc lọc lỗi & ${data.retouchQuota} tấm retouch thủ công từ RAW`,
    innerX,
    y,
  );

  y += 20;
  drawHairline(y);

  // ROW 02: DATE & TIME SLOT
  y += 30;
  drawRowLabel('02', 'NGÀY & CA CHỤP DỰ KIẾN', y);
  y += 32;
  ctx.fillStyle = theme.inkPrimary;
  ctx.font = `700 25px ${VI_SANS_FONT}`;
  ctx.fillText(`${data.dateLabel}  ·  ${data.slotLabel}`, innerX, y);

  y += 20;
  drawHairline(y);

  // ROW 03: LOCATION
  y += 30;
  drawRowLabel('03', 'ĐỊA ĐIỂM CHỤP', y);
  y += 32;
  ctx.fillStyle = theme.inkPrimary;
  ctx.font = `600 23px ${VI_SANS_FONT}`;
  const locLines = wrapTextLines(ctx, data.locationLabel, innerW, 2);
  for (const line of locLines) {
    ctx.fillText(line, innerX, y);
    y += 30;
  }

  y += 10;
  drawHairline(y);

  // ROW 04: LIGHT & OUTFIT TIP
  y += 30;
  drawRowLabel('04', 'ÁNH SÁNG ĐẸP & GỢI Ý OUTFIT', y);

  // Source tag pill right-aligned (Preset vs Gợi ý chung theo ca chụp)
  ctx.font = `600 15px ${VI_SANS_FONT}`;
  const tipBadgeW = Math.ceil(ctx.measureText(data.tip.sourceLabel).width) + 26;
  const tipBadgeX = innerX + innerW - tipBadgeW;
  drawRoundedRect(ctx, tipBadgeX, y - 20, tipBadgeW, 30, 15);
  ctx.fillStyle = data.tip.isPreset ? theme.accentSoft : theme.bgSubtle;
  ctx.fill();
  ctx.fillStyle = data.tip.isPreset ? theme.accentSeason : theme.inkSecondary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(data.tip.sourceLabel, tipBadgeX + tipBadgeW / 2, y - 5);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  y += 30;
  ctx.fillStyle = theme.inkPrimary;
  ctx.font = `600 20px ${VI_SANS_FONT}`;
  const timeLines = wrapTextLines(ctx, `Giờ ánh sáng đẹp: ${data.tip.bestTime}`, innerW, 2);
  for (const line of timeLines) {
    ctx.fillText(line, innerX, y);
    y += 27;
  }
  ctx.fillStyle = theme.inkSecondary;
  ctx.font = `500 19px ${VI_SANS_FONT}`;
  const outfitLines = wrapTextLines(ctx, `Trang phục gợi ý: ${data.tip.outfitTip}`, innerW, 2);
  for (const line of outfitLines) {
    ctx.fillText(line, innerX, y);
    y += 26;
  }

  y += 10;
  drawHairline(y);

  // ROW 05: COLOR TONE
  y += 30;
  drawRowLabel('05', 'TONE MÀU & MOOD ẢNH', y);
  y += 32;
  if (data.tone) {
    // Draw 4 color swatches
    const swatchSize = 24;
    const swatchGap = 9;
    for (let i = 0; i < data.tone.swatches.length; i += 1) {
      const sx = innerX + i * (swatchSize + swatchGap);
      drawRoundedRect(ctx, sx, y - 19, swatchSize, swatchSize, 6);
      ctx.fillStyle = data.tone.swatches[i];
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(17,17,17,0.18)';
      ctx.stroke();
    }
    const toneTextX = innerX + 4 * (swatchSize + swatchGap) + 12;
    ctx.fillStyle = theme.inkPrimary;
    ctx.font = `700 23px ${VI_SANS_FONT}`;
    ctx.fillText(data.tone.label, toneTextX, y);

    y += 28;
    ctx.fillStyle = theme.inkSecondary;
    ctx.font = `500 18px ${VI_SANS_FONT}`;
    const descLines = wrapTextLines(ctx, data.tone.shortDesc, innerW, 2);
    for (const line of descLines) {
      ctx.fillText(line, innerX, y);
      y += 25;
    }
  } else {
    ctx.fillStyle = theme.inkSecondary;
    ctx.font = `500 19px ${VI_SANS_FONT}`;
    ctx.fillText('Tự do · Thợ chụp cân màu phù hợp ánh sáng thực tế tại buổi chụp', innerX, y);
    y += 26;
  }

  // 5. Bottom Pricing & Split-Bill Summary Box (anchored cleanly at bottom of sheet)
  const priceBoxH = 216;
  const priceBoxY = cardY + cardH - priceBoxH - 40;

  drawRoundedRect(ctx, innerX, priceBoxY, innerW, priceBoxH, 18);
  ctx.fillStyle = theme.bgSubtle;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = hairline;
  ctx.stroke();

  const pLeftX = innerX + 28;
  const pRightX = innerX + innerW - 28;

  // Top half: Total & Deposit
  ctx.textAlign = 'left';
  ctx.fillStyle = theme.inkMuted;
  ctx.font = `700 15px ${VI_SANS_FONT}`;
  ctx.fillText('TỔNG CHI PHÍ DỰ KIẾN', pLeftX, priceBoxY + 34);

  ctx.fillStyle = theme.inkPrimary;
  ctx.font = `700 40px ${VI_SANS_FONT}`;
  ctx.fillText(formatVnd(data.totalAmount), pLeftX, priceBoxY + 80);

  if (data.appliedPromoCode) {
    ctx.fillStyle = theme.accentSeason;
    ctx.font = `600 16px ${VI_SANS_FONT}`;
    const promoLine =
      data.discountAmount > 0
        ? `Mã ưu đãi ${data.appliedPromoCode} (-${formatVnd(data.discountAmount)})`
        : `Đã áp dụng mã ưu đãi ${data.appliedPromoCode}`;
    ctx.fillText(promoLine, pLeftX, priceBoxY + 108);
  } else {
    ctx.fillStyle = theme.inkMuted;
    ctx.font = `500 16px ${VI_SANS_FONT}`;
    ctx.fillText('Giá minh bạch · Không phụ phí ẩn', pLeftX, priceBoxY + 108);
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = theme.inkMuted;
  ctx.font = `700 15px ${VI_SANS_FONT}`;
  ctx.fillText('CỌC GIỮ LỊCH NGAY', pRightX, priceBoxY + 34);

  ctx.fillStyle = theme.accentSeason;
  ctx.font = `700 36px ${VI_SANS_FONT}`;
  ctx.fillText(formatVnd(data.depositAmount), pRightX, priceBoxY + 78);

  ctx.fillStyle = theme.inkSecondary;
  ctx.font = `500 16px ${VI_SANS_FONT}`;
  ctx.fillText(`Còn lại khi nhận ảnh: ${formatVnd(data.remainingAmount)}`, pRightX, priceBoxY + 108);

  // Bottom Highlight Strip: Split-Bill per person
  const splitBarY = priceBoxY + 132;
  const splitBarH = 64;
  drawRoundedRect(ctx, innerX + 18, splitBarY, innerW - 36, splitBarH, 14);
  ctx.fillStyle = theme.accentSeason;
  ctx.fill();

  ctx.fillStyle = theme.accentOn;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `700 19px ${VI_SANS_FONT}`;
  const splitLabel =
    safeSplit > 1
      ? `CHIA ĐẦU NGƯỜI (${safeSplit} BẠN)`
      : 'CHI PHÍ CHỤP CÁ NHÂN (1 BẠN)';
  ctx.fillText(splitLabel, innerX + 42, splitBarY + splitBarH / 2);

  ctx.textAlign = 'right';
  ctx.font = `700 27px ${VI_SANS_FONT}`;
  const splitAmountText =
    safeSplit > 1 ? `~${formatVnd(perPerson)} / bạn` : `${formatVnd(data.totalAmount)} / buổi`;
  ctx.fillText(splitAmountText, innerX + innerW - 42, splitBarY + splitBarH / 2);

  // Subtle footer region caption inside frame
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = theme.inkMuted;
  ctx.font = `500 15px ${VI_SANS_FONT}`;
  ctx.fillText(data.region, W / 2, cardY + cardH - 13);
}

export async function exportShootPlanPng(
  data: ShootPlanData,
  shouldCommit: () => boolean = () => true,
): Promise<{ ok: boolean; filename: string; dataUrl?: string; cancelled?: boolean }> {
  const safeSlug = data.packageName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const filename = `ke-hoach-chup-nostaldern-${safeSlug || 'plan'}.png`;
  if (!shouldCommit()) return { ok: false, filename, cancelled: true };

  const canvas = document.createElement('canvas');
  await renderShootPlanCanvas(canvas, data);
  if (!shouldCommit()) return { ok: false, filename, cancelled: true };

  let dataUrl = '';
  try {
    dataUrl = canvas.toDataURL('image/png');
  } catch {
    return { ok: false, filename };
  }

  try {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!shouldCommit()) return { ok: false, filename, cancelled: true };
    const link = document.createElement('a');
    if (blob) {
      const objectUrl = URL.createObjectURL(blob);
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    } else {
      link.href = dataUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
    return { ok: true, filename, dataUrl };
  } catch {
    return { ok: false, filename, dataUrl };
  }
}
