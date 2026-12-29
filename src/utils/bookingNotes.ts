import { sanitizeReferralCode } from './referral';

export const MAX_BOOKING_NOTES_CODEPOINTS = 500;

export type PhotoToneId =
  | 'kodak_warm'
  | 'japanese_airy'
  | 'school_sunlight'
  | 'night_bokeh'
  | 'leica_mono';

export interface PhotoTonePreset {
  id: PhotoToneId;
  label: string;
  shortDesc: string;
  bestFor: string;
  swatches: [string, string, string, string];
}

export const PHOTO_TONE_PRESETS: PhotoTonePreset[] = [
  {
    id: 'kodak_warm',
    label: 'Film Kodak ấm',
    shortDesc: 'Ánh vàng hổ phách, hạt grain film mịn và bóng đổ ấm áp.',
    bestFor: 'Áo dài, quán cafe gỗ, hoàng hôn',
    swatches: ['#D9822B', '#F2C97D', '#5E3A24', '#F5EAD6'],
  },
  {
    id: 'japanese_airy',
    label: 'Nhật trong trẻo',
    shortDesc: 'Sáng nhẹ, xanh cyan dịu mắt và giữ màu da hồng hào tự nhiên.',
    bestFor: 'Công viên, bờ hồ, váy sáng màu',
    swatches: ['#88B8C8', '#E6F2F5', '#D6B89C', '#4D6B73'],
  },
  {
    id: 'school_sunlight',
    label: 'Học đường dịu nắng',
    shortDesc: 'Nắng chiều xiên trong veo, nổi áo trắng và giữ nét thanh xuân.',
    bestFor: 'Đồng phục, sân trường, kỷ yếu',
    swatches: ['#F4C95D', '#FFF8E7', '#7A9E7E', '#3A4F41'],
  },
  {
    id: 'night_bokeh',
    label: 'Bokeh Đêm',
    shortDesc: 'Đèn phố vàng ấm tương phản nền tối sâu, nổi chủ thể ban đêm.',
    bestFor: 'Phố đi bộ, cafe đèn đêm, Reels',
    swatches: ['#F5A623', '#1E2A3A', '#D94E4E', '#3B6E8C'],
  },
  {
    id: 'leica_mono',
    label: 'Trắng Đen Leica',
    shortDesc: 'Tương phản trung thực, giàu sắc độ xám và cảm xúc tối giản.',
    bestFor: 'Chân dung cận mặt, street style',
    swatches: ['#111111', '#4A4A4A', '#9E9E9E', '#EFEFEF'],
  },
];

/**
 * Counts Unicode code points (matching Firestore string.size() and Array.from on the server),
 * avoiding UTF-16 surrogate pair miscounting for emojis and extended symbols.
 */
export function countUnicodeCodePoints(str: string): number {
  if (!str) return 0;
  return Array.from(str).length;
}

/**
 * Slices a string by Unicode code points (never splitting UTF-16 surrogate pairs),
 * matching Firestore `string.size()` when defending against over-limit writes.
 */
export function sliceUnicodeCodePoints(
  str: string,
  maxCodePoints = MAX_BOOKING_NOTES_CODEPOINTS,
): string {
  if (!str || maxCodePoints <= 0) return '';
  const chars = Array.from(str);
  if (chars.length <= maxCodePoints) return str;
  return chars.slice(0, maxCodePoints).join('');
}

export interface ComposeBookingNotesInput {
  userNotes: string;
  toneLabel?: string | null;
  referralCode?: string | null;
  maxCodePoints?: number;
}

export interface ComposedBookingNotes {
  text: string;
  totalCodePoints: number;
  remainingCodePoints: number;
  overflow: number;
  isValid: boolean;
}

/**
 * Composes customer notes with optional Tone and Referral metadata tags WITHOUT
 * ever silently truncating or deleting user text. Callers must check `isValid`
 * and block submission with a clear message when `overflow > 0`.
 */
export function composeBookingNotes(input: ComposeBookingNotesInput): ComposedBookingNotes {
  const limit =
    typeof input.maxCodePoints === 'number' && input.maxCodePoints > 0
      ? Math.floor(input.maxCodePoints)
      : MAX_BOOKING_NOTES_CODEPOINTS;

  const trimmedNotes = (input.userNotes || '').trim();
  const trimmedTone = (input.toneLabel || '').trim();
  const cleanedRef = sanitizeReferralCode(input.referralCode);

  const parts: string[] = [];
  if (trimmedNotes) parts.push(trimmedNotes);
  if (trimmedTone) parts.push(`[Tone màu: ${trimmedTone}]`);
  if (cleanedRef) parts.push(`[Mã giới thiệu bạn bè: ${cleanedRef}]`);

  const text = parts.join(' · ');
  const totalCodePoints = countUnicodeCodePoints(text);
  const overflow = Math.max(0, totalCodePoints - limit);
  const remainingCodePoints = Math.max(0, limit - totalCodePoints);

  return {
    text,
    totalCodePoints,
    remainingCodePoints,
    overflow,
    isValid: totalCodePoints <= limit,
  };
}

export function formatBookingNotesOverflowError(
  overflow: number,
  limit = MAX_BOOKING_NOTES_CODEPOINTS,
): string {
  return `Ghi chú đang vượt quá ${limit} ký tự (dư ${overflow} ký tự). Vui lòng rút gọn ghi chú trước khi gửi đơn.`;
}
