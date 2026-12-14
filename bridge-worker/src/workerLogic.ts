import { ParsedPaymentWebhook } from './types';

const BOOKING_CODE_RE = /^[A-Z0-9_-]{3,32}$/;
const DRIVE_FILE_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/;

/**
 * Constant-time string comparison to avoid timing leaks on API keys, PINs, and webhook secrets.
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diff === 0 && bufA.length > 0;
}

export function normalizeBookingCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase();
}

export function isValidBookingCode(code: string): boolean {
  return BOOKING_CODE_RE.test(code);
}

export function isValidDriveFileId(fileId: string): boolean {
  return DRIVE_FILE_ID_RE.test(fileId);
}

export function formatBookingFolderName(bookingCode: string, customerName: string): string {
  const cleanCode = normalizeBookingCode(bookingCode);
  const cleanName = (customerName || 'Khach_Hang')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  return `${cleanCode} - ${cleanName || 'Khach Hang'}`;
}

export function sanitizeDownloadFilename(rawName: string | null | undefined, fallback = 'nostaldern-photo.jpg'): string {
  const candidate = (rawName || '').trim();
  const stripped = candidate
    .replace(/[/\\:*?"<>|\r\n\t]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 140);
  return stripped || fallback;
}

export function buildRawFilename(filename: string): string {
  const clean = filename.trim();
  if (!clean) return 'IMG_RAW.CR2';
  const base = clean.replace(/\.[^.]+$/, '').toUpperCase();
  return `${base}.CR2`;
}

/**
 * Verifies SePay / PayOS / generic webhook authentication header against WEBHOOK_SECRET.
 * Accepts:
 * - Authorization: Apikey <secret>   (SePay standard)
 * - Authorization: Bearer <secret>
 * - X-Webhook-Secret: <secret>       (PayOS / custom proxy)
 * - X-Api-Key: <secret>
 */
export function verifyWebhookSecretHeader(
  headers: Headers | Record<string, string | undefined>,
  expectedSecret: string,
): boolean {
  if (!expectedSecret) return false;
  const getHeader = (name: string): string => {
    if (headers instanceof Headers) {
      return headers.get(name) ?? '';
    }
    const foundKey = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
    return foundKey ? (headers[foundKey] ?? '') : '';
  };

  const directSecret = getHeader('x-webhook-secret') || getHeader('x-api-key');
  if (directSecret && timingSafeEqualStr(directSecret.trim(), expectedSecret.trim())) {
    return true;
  }

  const authHeader = getHeader('authorization').trim();
  if (authHeader) {
    const token = authHeader.replace(/^(Apikey|Bearer)\s+/i, '').trim();
    if (token && timingSafeEqualStr(token, expectedSecret.trim())) {
      return true;
    }
  }

  return false;
}

/**
 * Verifies PayOS HMAC-SHA256 signature over sorted `data` key=value pairs when PAYOS_CHECKSUM_KEY is configured.
 */
export async function verifyPayOsSignature(
  payload: Record<string, unknown>,
  checksumKey: string,
): Promise<boolean> {
  if (!checksumKey) return false;
  const signature = typeof payload.signature === 'string' ? payload.signature.trim().toLowerCase() : '';
  const data = payload.data;
  if (!signature || !data || typeof data !== 'object' || Array.isArray(data)) return false;

  const entries = Object.entries(data as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => {
      if (v === null || v === undefined) return `${k}=`;
      if (typeof v === 'object') return `${k}=${JSON.stringify(v)}`;
      return `${k}=${String(v)}`;
    });

  const message = entries.join('&');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(checksumKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  const computedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return timingSafeEqualStr(computedHex, signature);
}

/**
 * Extracts booking code (e.g., NS261201) and payment intent (deposit vs balance) from bank transfer notes.
 */
export function extractBookingFromTransferText(text: string): {
  bookingCode: string;
  kind: 'deposit' | 'balance';
} | null {
  const upper = (text || '').toUpperCase();
  if (!upper) return null;

  // Match explicit prefixes like "TT NS261201", "COC NS261201", or standalone "NS261201"
  const prefixedBalance = upper.match(/\b(?:TT|THANH\s*TOAN|FINAL)\s*[-:_ ]*\s*(NS[A-Z0-9]{4,16})\b/);
  if (prefixedBalance) {
    return { bookingCode: prefixedBalance[1], kind: 'balance' };
  }

  const prefixedDeposit = upper.match(/\b(?:COC|DAT\s*COC)\s*[-:_ ]*\s*(NS[A-Z0-9]{4,16})\b/);
  if (prefixedDeposit) {
    return { bookingCode: prefixedDeposit[1], kind: 'deposit' };
  }

  const standalone = upper.match(/\b(NS[A-Z0-9]{4,16})\b/);
  if (standalone) {
    const isBalance = /\b(?:TT|FINAL|THANH\s*TOAN)\b/.test(upper);
    return { bookingCode: standalone[1], kind: isBalance ? 'balance' : 'deposit' };
  }

  return null;
}

/**
 * Normalizes SePay and PayOS webhook JSON payloads into a unified transaction record.
 */
export function parsePaymentWebhook(payload: unknown): ParsedPaymentWebhook | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const body = payload as Record<string, unknown>;

  // 1. PayOS format: { code: "00", success: true, data: { amount, description, reference, orderCode, ... } }
  if (body.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
    const data = body.data as Record<string, unknown>;
    const amount = Number(data.amount ?? 0);
    const desc = String(data.description ?? data.content ?? '');
    const parsed = extractBookingFromTransferText(desc);
    if (!parsed || !Number.isFinite(amount) || amount <= 0) return null;
    const bankRef = String(
      data.reference ?? data.paymentLinkId ?? data.orderCode ?? `PAYOS-${Date.now()}`,
    ).slice(0, 80);
    return {
      provider: 'payos',
      bookingCode: parsed.bookingCode,
      amount: Math.round(amount),
      bankRef,
      kind: parsed.kind,
      rawContent: desc.slice(0, 300),
    };
  }

  // 2. SePay format: { transferType: "in", transferAmount: 20000, content: "COC NS261201", referenceCode: "FT..." }
  if ('transferAmount' in body || 'gateway' in body || 'accountNumber' in body) {
    const transferType = String(body.transferType ?? 'in').toLowerCase();
    if (transferType !== 'in') return null;
    const amount = Number(body.transferAmount ?? 0);
    const content = String(body.content ?? body.description ?? '');
    const parsed = extractBookingFromTransferText(content);
    if (!parsed || !Number.isFinite(amount) || amount <= 0) return null;
    const bankRef = String(body.referenceCode ?? body.code ?? body.id ?? `SEPAY-${Date.now()}`).slice(
      0,
      80,
    );
    return {
      provider: 'sepay',
      bookingCode: parsed.bookingCode,
      amount: Math.round(amount),
      bankRef,
      kind: parsed.kind,
      rawContent: content.slice(0, 300),
    };
  }

  // 3. Generic fallback: { bookingCode, amount, bankRef, kind }
  const code = normalizeBookingCode(body.bookingCode);
  const amount = Number(body.amount ?? 0);
  if (!isValidBookingCode(code) || !Number.isFinite(amount) || amount <= 0) return null;
  return {
    provider: 'generic',
    bookingCode: code,
    amount: Math.round(amount),
    bankRef: String(body.bankRef ?? `BANK-${Date.now()}`).slice(0, 80),
    kind: body.kind === 'balance' ? 'balance' : 'deposit',
    rawContent: String(body.content ?? '').slice(0, 300),
  };
}

// ---------------------------------------------------------------------------
// Firestore REST API v1 JSON Value Codec
// ---------------------------------------------------------------------------

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

export function fromFirestoreDocument(doc: {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const parts = doc.name.split('/');
    out._docId = parts[parts.length - 1];
  }
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}
