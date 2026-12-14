import { ChatMessage, ChatThread } from '../types/studio';

export const CUSTOMER_QUICK_TOPICS: string[] = [
  'Mình muốn hỏi lịch chụp trống tuần này',
  'Tư vấn giúp mình gói chụp học sinh phù hợp',
  'Mình muốn hỏi tiến độ trả ảnh / mã Gallery',
  'Mình muốn đặt chụp nhóm / kỷ yếu lớp',
];

export const ADMIN_QUICK_REPLIES: string[] = [
  'Chào bạn! Nostaldern đã nhận tin nhắn của bạn, mình hỗ trợ ngay nhé.',
  'Khung giờ bạn hỏi hiện bên mình còn trống lịch — bạn cho mình ngày & địa điểm chụp dự kiến nhé.',
  'Ảnh gốc đã được đẩy lên Gallery Drive 5 TB rồi nhé, bạn dùng Mã đơn + PIN để vào chọn ảnh retouch nha.',
  'Bạn có thể kết bạn Zalo 0942035977 nếu cần gửi ảnh tham khảo concept hoặc trao đổi nhanh ngoài trời nhé.',
];

export function isValidChatThreadId(id: string): boolean {
  return /^chat_[a-f0-9]{16,36}$/.test(id);
}

/**
 * Generates an unguessable 128-bit hex thread identifier (`chat_<32-hex>`).
 */
export function generateChatThreadId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `chat_${hex}`;
}

export function generateChatMessageId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `msg_${ts}_${rand}`;
}

export function sanitizeChatText(input: string, maxLen = 1500): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function validateChatStartForm(params: {
  customerName: string;
  customerPhone: string;
  bookingCode?: string;
}): {
  ok: boolean;
  error?: string;
  customerName: string;
  customerPhone: string;
  bookingCode: string;
} {
  const customerName = sanitizeChatText(params.customerName, 80);
  const customerPhone = sanitizeChatText(params.customerPhone, 24);
  const bookingCode = sanitizeChatText(params.bookingCode || '', 32).toUpperCase();

  if (customerName.length < 2) {
    return {
      ok: false,
      error: 'Vui lòng nhập tên của bạn (ít nhất 2 ký tự).',
      customerName,
      customerPhone,
      bookingCode,
    };
  }
  const digitsOnly = customerPhone.replace(/\D/g, '');
  if (digitsOnly.length < 8 || customerPhone.length > 24) {
    return {
      ok: false,
      error: 'Vui lòng nhập số điện thoại / Zalo hợp lệ (ít nhất 8 chữ số).',
      customerName,
      customerPhone,
      bookingCode,
    };
  }

  return { ok: true, customerName, customerPhone, bookingCode };
}

/**
 * Idempotently merges message arrays by ID and sorts chronologically.
 */
export function mergeChatMessagesIdempotent(
  existing: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] {
  const map = new Map<string, ChatMessage>();
  for (const m of existing) {
    if (m?.id) map.set(m.id, m);
  }
  for (const m of incoming) {
    if (m?.id) map.set(m.id, m);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.createdAtIso.localeCompare(b.createdAtIso) || a.id.localeCompare(b.id),
  );
}

export function sortChatThreads(threads: ChatThread[]): ChatThread[] {
  return [...threads].sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === 'open' ? -1 : 1;
    }
    return b.lastMessageAtIso.localeCompare(a.lastMessageAtIso);
  });
}

export function countTotalUnreadForAdmin(threads: ChatThread[]): number {
  return threads.reduce(
    (sum, t) => sum + (t.status === 'open' && t.unreadByAdmin > 0 ? t.unreadByAdmin : 0),
    0,
  );
}

export function formatChatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} · ${dd}/${mo}`;
}
