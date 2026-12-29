import { MediaTokenMode, ParsedPaymentWebhook, VerifiedFirebaseUser } from './types';
import type { FirestoreWriteOp } from './firestoreClient';

const BOOKING_CODE_RE = /^[A-Z0-9_-]{3,32}$/;
const DRIVE_FILE_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const GOOGLE_SECURETOKEN_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

/**
 * Constant-time string comparison to avoid timing leaks on API keys, PINs, HMACs, and webhook secrets.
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

/**
 * Recursively removes prototype-pollution keys (__proto__, constructor, prototype) from untrusted JSON.
 */
export function stripDangerousKeys<T>(input: T, depth = 0): T {
  if (depth > 16 || input === null || typeof input !== 'object') {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => stripDangerousKeys(item, depth + 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    clean[key] = stripDangerousKeys(value, depth + 1);
  }
  return { ...clean } as T;
}

export const UNBOUND_OWNER_UIDS = new Set([
  '',
  'guest-web',
  'guest-local',
  'admin-upload',
  'admin-manual',
]);

export function isUnboundOwnerUid(raw: unknown): boolean {
  const uid = typeof raw === 'string' ? raw.trim() : '';
  return UNBOUND_OWNER_UIDS.has(uid);
}

export function normalizeStoredOwnerUid(raw: unknown): string {
  const uid = typeof raw === 'string' ? raw.trim().slice(0, 128) : '';
  if (!uid || uid === 'guest-local') return 'guest-web';
  return uid;
}

export function parseNonNegativeInt(
  val: unknown,
  fallback: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (val === null || val === undefined || val === '') return fallback;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(max, Math.round(num));
}

export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function getLimiterShardName(key: string, shardCount = 32): string {
  const safeShards = Math.max(1, Math.floor(shardCount));
  return `shard-${fnv1a32(key) % safeShards}`;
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

export function sanitizeDownloadFilename(
  rawName: string | null | undefined,
  fallback = 'nostaldern-photo.jpg',
): string {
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

// ---------------------------------------------------------------------------
// HMAC-SHA256 Signed Media Tokens for Google Drive Proxy
// ---------------------------------------------------------------------------

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface MediaTokenPayload {
  fileId: string;
  bookingCode: string;
  mode: MediaTokenMode;
  exp: number; // Unix seconds
}

const hmacKeyCache = new Map<string, Promise<CryptoKey>>();
const MAX_HMAC_KEY_CACHE = 8;

function getHmacSha256Key(secret: string): Promise<CryptoKey> {
  const existing = hmacKeyCache.get(secret);
  if (existing) return existing;
  if (hmacKeyCache.size >= MAX_HMAC_KEY_CACHE) {
    hmacKeyCache.clear();
  }
  const keyPromise = crypto.subtle
    .importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    .catch((err) => {
      hmacKeyCache.delete(secret);
      throw err;
    });
  hmacKeyCache.set(secret, keyPromise);
  return keyPromise;
}

export async function signMediaToken(
  secret: string,
  payload: MediaTokenPayload,
): Promise<string> {
  if (!secret || !isValidDriveFileId(payload.fileId) || !isValidBookingCode(payload.bookingCode)) {
    throw new Error('Invalid media token signing parameters');
  }
  const canonical = `v1|${payload.fileId}|${payload.bookingCode}|${payload.mode}|${Math.floor(payload.exp)}`;
  const key = await getHmacSha256Key(secret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(canonical));
  return bytesToBase64Url(new Uint8Array(sigBuf));
}

export async function verifyMediaToken(
  secret: string,
  payload: MediaTokenPayload & { sig: string },
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!secret || !payload.sig) return false;
  if (!isValidDriveFileId(payload.fileId) || !isValidBookingCode(payload.bookingCode)) {
    return false;
  }
  if (payload.mode !== 'preview' && payload.mode !== 'download') {
    return false;
  }
  if (!Number.isFinite(payload.exp) || Math.floor(payload.exp) < nowSec) {
    return false;
  }
  // Reject tokens claiming absurdly far expiry (> 48h from now) to limit blast radius
  if (Math.floor(payload.exp) > nowSec + 48 * 3600) {
    return false;
  }
  const expected = await signMediaToken(secret, {
    fileId: payload.fileId,
    bookingCode: payload.bookingCode,
    mode: payload.mode,
    exp: Math.floor(payload.exp),
  });
  return timingSafeEqualStr(payload.sig.trim(), expected);
}

export async function buildSignedMediaUrl(
  workerOrigin: string,
  fileId: string,
  bookingCode: string,
  mode: MediaTokenMode,
  secret: string,
  options?: { ttlSec?: number; filename?: string; nowSec?: number; expOverrideSec?: number; inlineDownloadMode?: boolean },
): Promise<string> {
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const ttlSec = options?.ttlSec ?? (mode === 'download' ? 3600 : 7200);
  const exp = options?.expOverrideSec ?? nowSec + ttlSec;
  const sig = await signMediaToken(secret, { fileId, bookingCode, mode, exp });
  const params = new URLSearchParams({
    bc: bookingCode,
    mode,
    exp: String(exp),
    sig,
  });
  if (mode === 'download' && !options?.inlineDownloadMode) {
    params.set('download', '1');
    if (options?.filename) {
      params.set('name', sanitizeDownloadFilename(options.filename));
    }
  }
  return `${workerOrigin.replace(/\/+$/, '')}/api/drive/file/${encodeURIComponent(fileId)}?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// End-to-End AES-256-GCM Encrypted Proof Transport (Blocks F12 Network Image Save)
// ---------------------------------------------------------------------------

const NSENC_MAGIC = new Uint8Array([0x4e, 0x53, 0x45, 0x4e, 0x43, 0x31]); // "NSENC1"

export function encodeBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Derives an ephemeral 256-bit AES key scoped strictly to (bookingCode, expSec).
 * Never written to Firestore or localStorage; expires automatically with the session token.
 */
export async function derivePreviewAesKeyBytes(
  secret: string,
  bookingCode: string,
  expSec: number,
): Promise<Uint8Array> {
  const hmacKey = await getHmacSha256Key(secret);
  const sig = await crypto.subtle.sign(
    'HMAC',
    hmacKey,
    new TextEncoder().encode(`ns-aes-preview:v1:${bookingCode.toUpperCase()}:${Math.floor(expSec)}`),
  );
  return new Uint8Array(sig);
}

export async function encryptPreviewPayload(
  plainBytes: Uint8Array,
  keyBytes: Uint8Array,
  aadLabel: string,
): Promise<Uint8Array> {
  if (keyBytes.length !== 32) {
    throw new Error('AES-256 key must be 32 bytes');
  }
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const aesKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  );
  const cipherBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: new TextEncoder().encode(aadLabel) as BufferSource,
    },
    aesKey,
    plainBytes as BufferSource,
  );
  const cipherBytes = new Uint8Array(cipherBuf);
  const envelope = new Uint8Array(NSENC_MAGIC.length + iv.length + cipherBytes.length);
  envelope.set(NSENC_MAGIC, 0);
  envelope.set(iv, NSENC_MAGIC.length);
  envelope.set(cipherBytes, NSENC_MAGIC.length + iv.length);
  return envelope;
}

export async function decryptPreviewPayload(
  envelopeBytes: Uint8Array,
  keyBytes: Uint8Array,
  aadLabel: string,
): Promise<Uint8Array> {
  if (keyBytes.length !== 32) {
    throw new Error('AES-256 key must be 32 bytes');
  }
  if (envelopeBytes.length <= NSENC_MAGIC.length + 12 + 16) {
    throw new Error('Encrypted preview envelope too short');
  }
  for (let i = 0; i < NSENC_MAGIC.length; i += 1) {
    if (envelopeBytes[i] !== NSENC_MAGIC[i]) {
      throw new Error('Invalid NSENC1 header');
    }
  }
  const iv = envelopeBytes.subarray(NSENC_MAGIC.length, NSENC_MAGIC.length + 12);
  const cipher = envelopeBytes.subarray(NSENC_MAGIC.length + 12);
  const aesKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['decrypt'],
  );
  const plainBuf = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: new TextEncoder().encode(aadLabel) as BufferSource,
    },
    aesKey,
    cipher as BufferSource,
  );
  return new Uint8Array(plainBuf);
}

/**
 * Safely rewrites a Google Drive `thumbnailLink` to a capped low-resolution proof size
 * (default 720px longest edge) so unpaid Gallery previews never expose full-resolution originals.
 */
export function buildResizedDriveThumbnailUrl(
  thumbnailLink: string | null | undefined,
  maxDimension = 720,
): string | null {
  const raw = (thumbnailLink || '').trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  const isGoogleThumbHost =
    host === 'googleusercontent.com' ||
    host.endsWith('.googleusercontent.com') ||
    host === 'drive.google.com';
  if (!isGoogleThumbHost) return null;

  const clamped = Math.max(240, Math.min(900, Math.round(maxDimension)));
  if (/=[swh]\d+[^/]*$/i.test(parsed.pathname)) {
    parsed.pathname = parsed.pathname.replace(/=[swh]\d+[^/]*$/i, `=s${clamped}`);
    return parsed.toString();
  }
  if (parsed.searchParams.has('sz')) {
    parsed.searchParams.set('sz', `s${clamped}`);
    return parsed.toString();
  }
  parsed.pathname = `${parsed.pathname}=s${clamped}`;
  return parsed.toString();
}

// ---------------------------------------------------------------------------
// Binary Magic-Byte Upload Inspection (Blocks SVG / HTML / JS / EXE Spoofing)
// ---------------------------------------------------------------------------

const ALLOWED_IMAGE_RAW_EXT = /\.(jpe?g|png|webp|heic|heif|avif|gif|tiff?|cr2|cr3|nef|arw|dng|raf)$/i;
const DISALLOWED_MIME_RE = /(svg|html|xml|javascript|ecmascript|x-msdownload|x-sh|x-php)/i;

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  const slice = bytes.subarray(start, Math.min(end, bytes.length));
  let out = '';
  for (let i = 0; i < slice.length; i += 1) {
    out += String.fromCharCode(slice[i]);
  }
  return out;
}

export function validateImageOrRawMagicBytes(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
): { ok: true; detectedKind: string } | { ok: false; reason: string } {
  if (!bytes || bytes.length < 12) {
    return { ok: false, reason: 'File too small or corrupted' };
  }
  if (!ALLOWED_IMAGE_RAW_EXT.test(filename)) {
    return { ok: false, reason: 'File extension not permitted' };
  }
  if (mimeType && DISALLOWED_MIME_RE.test(mimeType)) {
    return { ok: false, reason: 'Blocked potentially active content MIME type' };
  }

  // Actively block XML / SVG / HTML / script / executable signatures even if renamed to .jpg
  const headText = asciiSlice(bytes, 0, 96).trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script') ||
    headText.startsWith('#!') ||
    headText.startsWith('%pdf-')
  ) {
    return { ok: false, reason: 'Rejected active/document payload disguised as image' };
  }
  // Block PE/MZ (Windows EXE) and ELF (Linux binary)
  if ((bytes[0] === 0x4d && bytes[1] === 0x5a) || (bytes[0] === 0x7f && asciiSlice(bytes, 1, 4) === 'ELF')) {
    return { ok: false, reason: 'Executable binary rejected' };
  }

  // 1. JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ok: true, detectedKind: 'jpeg' };
  }
  // 2. PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ok: true, detectedKind: 'png' };
  }
  // 3. WebP: RIFF....WEBP
  if (asciiSlice(bytes, 0, 4) === 'RIFF' && asciiSlice(bytes, 8, 12) === 'WEBP') {
    return { ok: true, detectedKind: 'webp' };
  }
  // 4. GIF87a / GIF89a
  const gifSig = asciiSlice(bytes, 0, 6);
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ok: true, detectedKind: 'gif' };
  }
  // 5. ISO BMFF (HEIC / HEIF / AVIF / Canon CR3): offset 4..8 == 'ftyp'
  if (asciiSlice(bytes, 4, 8) === 'ftyp') {
    const brand = asciiSlice(bytes, 8, 12);
    const allowedBrands = new Set([
      'heic',
      'heix',
      'hevc',
      'hevx',
      'heim',
      'heis',
      'mif1',
      'msf1',
      'avif',
      'avis',
      'crx ',
    ]);
    if (allowedBrands.has(brand)) {
      return { ok: true, detectedKind: brand === 'crx ' ? 'cr3' : 'isobmff-image' };
    }
  }
  // 6. TIFF / Canon CR2 / Nikon NEF / Sony ARW / Adobe DNG: II*\0 or MM\0*
  const isTiffLE = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
  const isTiffBE = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
  if (isTiffLE || isTiffBE) {
    if (isTiffLE && asciiSlice(bytes, 8, 10) === 'CR') {
      return { ok: true, detectedKind: 'cr2' };
    }
    return { ok: true, detectedKind: 'tiff-raw' };
  }
  // 7. Fujifilm RAF
  if (asciiSlice(bytes, 0, 15) === 'FUJIFILMCCD-RAW') {
    return { ok: true, detectedKind: 'raf' };
  }

  return { ok: false, reason: 'Unrecognized image or RAW camera binary header' };
}

// ---------------------------------------------------------------------------
// Firebase RS256 ID Token Verification (Web Crypto, zero external deps)
// ---------------------------------------------------------------------------

interface CachedJwkSet {
  keys: Record<string, JsonWebKey>;
  expiresAtMs: number;
  fetchedAtMs: number;
}

let cachedGoogleJwks: CachedJwkSet | null = null;

async function fetchGoogleSecureTokenJwks(forceRefresh = false): Promise<Record<string, JsonWebKey>> {
  const nowMs = Date.now();
  if (cachedGoogleJwks) {
    if (!forceRefresh && cachedGoogleJwks.expiresAtMs > nowMs) {
      return cachedGoogleJwks.keys;
    }
    // Cooldown prevents amplification attacks using forged JWTs with unknown `kid`
    if (forceRefresh && nowMs - cachedGoogleJwks.fetchedAtMs < 60_000) {
      return cachedGoogleJwks.keys;
    }
  }

  const res = await fetch(GOOGLE_SECURETOKEN_JWK_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Google JWKs (${res.status})`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 300), 21600) : 3600;

  const data = (await res.json()) as { keys?: Array<JsonWebKey & { kid?: string }> };
  const map: Record<string, JsonWebKey> = {};
  for (const key of data.keys ?? []) {
    if (key.kid) {
      map[key.kid] = key;
    }
  }
  cachedGoogleJwks = { keys: map, expiresAtMs: nowMs + ttlSec * 1000, fetchedAtMs: nowMs };
  return map;
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectId: string,
  options?: { jwksOverride?: Record<string, JsonWebKey>; nowSec?: number },
): Promise<VerifiedFirebaseUser | null> {
  if (!token || !expectedProjectId) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  let signatureBytes: Uint8Array;
  try {
    const dec = new TextDecoder();
    header = JSON.parse(dec.decode(base64UrlToBytes(parts[0]))) as { alg?: string; kid?: string };
    payload = JSON.parse(dec.decode(base64UrlToBytes(parts[1]))) as Record<string, unknown>;
    signatureBytes = base64UrlToBytes(parts[2]);
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const exp = Number(payload.exp ?? 0);
  const iat = Number(payload.iat ?? 0);
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;

  if (
    payload.aud !== expectedProjectId ||
    payload.iss !== expectedIssuer ||
    !sub ||
    sub.length > 128 ||
    !email ||
    !emailVerified ||
    !Number.isFinite(exp) ||
    exp <= nowSec ||
    !Number.isFinite(iat) ||
    iat > nowSec + 300
  ) {
    return null;
  }

  let jwk: JsonWebKey | undefined;
  if (options?.jwksOverride) {
    jwk = options.jwksOverride[header.kid];
  } else {
    let jwks = await fetchGoogleSecureTokenJwks(false);
    jwk = jwks[header.kid];
    if (!jwk) {
      jwks = await fetchGoogleSecureTokenJwks(true);
      jwk = jwks[header.kid];
    }
  }
  if (!jwk) return null;

  try {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      signatureBytes as BufferSource,
      signingInput as BufferSource,
    );
    if (!valid) return null;
    return { uid: sub, email, emailVerified: true };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Webhook Replay Guard (Idempotency by Bank Reference)
// ---------------------------------------------------------------------------

export function isDuplicateBankRef(
  incomingRef: string,
  processedRefs: unknown,
  lastBankRef?: unknown,
): boolean {
  const normalized = (incomingRef || '').trim().toUpperCase();
  if (!normalized) return false;
  if (typeof lastBankRef === 'string' && lastBankRef.trim().toUpperCase() === normalized) {
    return true;
  }
  if (Array.isArray(processedRefs)) {
    return processedRefs.some(
      (item) => typeof item === 'string' && item.trim().toUpperCase() === normalized,
    );
  }
  return false;
}

export function appendProcessedBankRef(
  incomingRef: string,
  processedRefs: unknown,
  maxEntries = 100,
): string[] {
  const normalized = (incomingRef || '').trim().slice(0, 80);
  const existing = Array.isArray(processedRefs)
    ? processedRefs.filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
    : [];
  if (!normalized) return existing.slice(-maxEntries);
  const deduped = existing.filter((r) => r.trim().toUpperCase() !== normalized.toUpperCase());
  deduped.push(normalized);
  return deduped.slice(-maxEntries);
}

// ---------------------------------------------------------------------------
// Edge Sliding-Window Rate Limiter & Escalating Brute-Force Lockout
// ---------------------------------------------------------------------------

interface RateBucket {
  count: number;
  resetAtMs: number;
}

interface FailureBucket {
  failures: number;
  lockedUntilMs: number;
  lastFailureAtMs: number;
}

export class EdgeSecurityLimiter {
  private readonly rates = new Map<string, RateBucket>();
  private readonly failures = new Map<string, FailureBucket>();
  private readonly maxBuckets: number;

  constructor(maxBuckets = 2000) {
    this.maxBuckets = maxBuckets;
  }

  checkRate(key: string, maxHits: number, windowMs: number, nowMs = Date.now()): {
    allowed: boolean;
    retryAfterSec: number;
  } {
    if (this.rates.size > this.maxBuckets) {
      this.prune(nowMs);
    }
    const existing = this.rates.get(key);
    if (!existing || existing.resetAtMs <= nowMs) {
      this.rates.set(key, { count: 1, resetAtMs: nowMs + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= maxHits) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  getLockoutRemainingSec(key: string, nowMs = Date.now()): number {
    const entry = this.failures.get(key);
    if (!entry) return 0;
    if (entry.lockedUntilMs <= nowMs) return 0;
    return Math.max(1, Math.ceil((entry.lockedUntilMs - nowMs) / 1000));
  }

  recordFailure(
    key: string,
    thresholds: Array<{ attempts: number; lockMs: number }>,
    nowMs = Date.now(),
  ): { failures: number; lockedForSec: number } {
    if (this.failures.size > this.maxBuckets) {
      this.prune(nowMs);
    }
    const prev = this.failures.get(key);
    // Decay old failure counts after 60 minutes of quiet
    const baseFailures = prev && nowMs - prev.lastFailureAtMs < 60 * 60_000 ? prev.failures : 0;
    const nextFailures = baseFailures + 1;

    let lockMs = 0;
    for (const tier of thresholds) {
      if (nextFailures >= tier.attempts) {
        lockMs = Math.max(lockMs, tier.lockMs);
      }
    }

    const lockedUntilMs = lockMs > 0 ? nowMs + lockMs : prev?.lockedUntilMs ?? 0;
    this.failures.set(key, {
      failures: nextFailures,
      lockedUntilMs,
      lastFailureAtMs: nowMs,
    });
    return {
      failures: nextFailures,
      lockedForSec: lockMs > 0 ? Math.ceil(lockMs / 1000) : 0,
    };
  }

  clearFailures(key: string): void {
    this.failures.delete(key);
  }

  private prune(nowMs: number): void {
    for (const [k, v] of this.rates.entries()) {
      if (v.resetAtMs <= nowMs) this.rates.delete(k);
    }
    for (const [k, v] of this.failures.entries()) {
      if (v.lockedUntilMs <= nowMs && nowMs - v.lastFailureAtMs > 60 * 60_000) {
        this.failures.delete(k);
      }
    }
  }
}

/**
 * Verifies SePay / PayOS / generic webhook authentication header against WEBHOOK_SECRET.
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
  const signature =
    typeof payload.signature === 'string' ? payload.signature.trim().toLowerCase() : '';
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

  const prefixedBalance = upper.match(
    /\b(?:TT|THANH\s*TOAN|FINAL)\s*[-:_ ]*\s*(NS[A-Z0-9]{4,16})\b/,
  );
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

function firstNonEmptyTrimmed(...values: unknown[]): string {
  for (const val of values) {
    if (val === null || val === undefined) continue;
    const str = String(val).trim();
    if (str.length > 0) return str;
  }
  return '';
}

function deterministicFallbackRef(
  prefix: string,
  bookingCode: string,
  amount: number,
  rawContent: string,
  hintDate?: unknown,
): string {
  const seed = `${prefix}|${bookingCode}|${amount}|${String(hintDate ?? '')}|${rawContent}`;
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i += 1) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = Math.imul(h2 ^ ch, 2246822507);
  }
  return `${prefix}-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.slice(0, 80);
}

/**
 * Normalizes SePay and PayOS webhook JSON payloads into a unified transaction record.
 */
export function parsePaymentWebhook(payload: unknown): ParsedPaymentWebhook | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const body = payload as Record<string, unknown>;

  if (body.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
    const data = body.data as Record<string, unknown>;
    if (
      (body.code !== undefined && String(body.code) !== '00') ||
      body.success === false ||
      (data.code !== undefined && String(data.code) !== '00')
    ) {
      return null;
    }
    const amount = Number(data.amount ?? 0);
    const desc = String(data.description ?? data.content ?? '');
    const parsed = extractBookingFromTransferText(desc);
    if (!parsed || !Number.isFinite(amount) || amount <= 0) return null;
    const bankRef = (
      firstNonEmptyTrimmed(data.reference, data.paymentLinkId, data.orderCode) ||
      deterministicFallbackRef('PAYOS', parsed.bookingCode, Math.round(amount), desc, data.transactionDateTime)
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

  if ('transferAmount' in body || 'gateway' in body || 'accountNumber' in body) {
    const transferType = String(body.transferType ?? 'in').toLowerCase();
    if (transferType !== 'in') return null;
    const amount = Number(body.transferAmount ?? 0);
    const content = String(body.content ?? body.description ?? '');
    const parsed = extractBookingFromTransferText(content);
    if (!parsed || !Number.isFinite(amount) || amount <= 0) return null;
    // Never use `body.code` as bankRef because SePay populates `body.code` with the
    // shared booking code (e.g. "NS261201") across deposit + balance transfers!
    const referenceCode = firstNonEmptyTrimmed(body.referenceCode);
    const rawIdStr = typeof body.id === 'string' ? body.id.trim() : '';
    const sepayIdNum =
      typeof body.id === 'number'
        ? body.id
        : rawIdStr && /^\d+$/.test(rawIdStr)
          ? Number(rawIdStr)
          : NaN;
    const sepayIdRef =
      Number.isSafeInteger(sepayIdNum) && sepayIdNum > 0
        ? `SEPAY-${sepayIdNum}`
        : rawIdStr.length > 0 && !/^-?\d+(?:\.\d+)?$/.test(rawIdStr)
          ? `SEPAY-${rawIdStr}`
          : '';
    const bankRef = (
      referenceCode ||
      sepayIdRef ||
      deterministicFallbackRef('SEPAY', parsed.bookingCode, Math.round(amount), content, body.transactionDate)
    ).slice(0, 80);
    return {
      provider: 'sepay',
      bookingCode: parsed.bookingCode,
      amount: Math.round(amount),
      bankRef,
      kind: parsed.kind,
      rawContent: content.slice(0, 300),
    };
  }

  const code = normalizeBookingCode(body.bookingCode);
  const amount = Number(body.amount ?? 0);
  if (!isValidBookingCode(code) || !Number.isFinite(amount) || amount <= 0) return null;
  const rawContent = String(body.content ?? '');
  return {
    provider: 'generic',
    bookingCode: code,
    amount: Math.round(amount),
    bankRef: (
      firstNonEmptyTrimmed(body.bankRef) ||
      deterministicFallbackRef('BANK', code, Math.round(amount), rawContent, body.date)
    ).slice(0, 80),
    kind: body.kind === 'balance' ? 'balance' : 'deposit',
    rawContent: rawContent.slice(0, 300),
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
    if (!Number.isFinite(val)) {
      return { nullValue: null };
    }
    if (Number.isSafeInteger(val)) {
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
  updateTime?: string;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const parts = doc.name.split('/');
    out._docId = parts[parts.length - 1];
  }
  if (typeof doc.updateTime === 'string' && doc.updateTime) {
    out._updateTime = doc.updateTime;
  }
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

export function computeGallerySurchargeAmount(
  photos: Array<{ selected?: boolean; tier?: string }>,
  retouchQuota: number,
): number {
  const safeQuota = parseNonNegativeInt(retouchQuota, 0);
  const selected = photos.filter((p) => p && p.selected === true);
  if (selected.length === 0) return 0;

  let surcharge = 0;
  selected.forEach((photo, idx) => {
    const isBeautyPro = photo.tier === 'beauty_pro';
    if (idx < safeQuota) {
      if (isBeautyPro) surcharge += 7000;
    } else {
      surcharge += isBeautyPro ? 12000 : 5000;
    }
  });
  return surcharge;
}

/**
 * Evaluates deposit & full-payment state transitions safely for payment webhooks,
 * requiring full surcharge settlement and rejecting 1,000d unlocks when no amount is set.
 */
export function computeWebhookPaymentOutcome(params: {
  prevPaid: number;
  incomingAmount: number;
  depositAmount: number;
  totalAmount: number;
  galleryBalanceAmount: number;
  surchargeAmount?: number;
  currentStatus: string;
  paymentKind: 'deposit' | 'balance';
}): {
  nextPaid: number;
  isDepositMet: boolean;
  isFullyPaid: boolean;
  nextStatus: string;
} {
  const prevPaid = Math.max(0, Number(params.prevPaid) || 0);
  const incomingAmount = Math.max(0, Number(params.incomingAmount) || 0);
  const depositAmount = Math.max(0, Number(params.depositAmount) || 0);
  const totalAmount = Math.max(0, Number(params.totalAmount) || 0);
  const galleryBalanceAmount = Math.max(0, Number(params.galleryBalanceAmount) || 0);
  const surchargeAmount = Math.max(0, Number(params.surchargeAmount) || 0);

  const nextPaid = prevPaid + incomingAmount;
  const isDepositMet = depositAmount > 0 ? nextPaid >= depositAmount : nextPaid > 0;
  const requiredTotal = totalAmount > 0 ? totalAmount + surchargeAmount : 0;
  const requiredGalleryBalance = galleryBalanceAmount + surchargeAmount;

  const isFullyPaid =
    requiredTotal > 0
      ? nextPaid >= requiredTotal
      : params.paymentKind === 'balance' &&
        requiredGalleryBalance > 0 &&
        nextPaid >= requiredGalleryBalance;

  const currentStatus = params.currentStatus || 'pending';
  const nextStatus =
    isDepositMet && currentStatus === 'pending' ? 'deposited' : currentStatus || 'deposited';

  return { nextPaid, isDepositMet, isFullyPaid, nextStatus };
}

// ---------------------------------------------------------------------------
// Booking Slot Availability Helpers (shared by Worker & tests)
// ---------------------------------------------------------------------------

export const SLOT_AVAILABILITY_COLLECTION = 'slot_availability';
export const PENDING_SLOT_HOLD_TTL_MS = 30 * 60_000;

export type PublicSlotStatus = 'pending' | 'booked' | 'cancelled';

/**
 * Maps internal booking statuses to a minimal public availability state
 * so `/slot_availability` never exposes order progress, bookingCode, or ownerUid.
 */
export function toPublicSlotStatus(rawStatus: unknown): PublicSlotStatus {
  if (rawStatus === 'cancelled') return 'cancelled';
  if (rawStatus === 'pending') return 'pending';
  return 'booked';
}

export function buildSlotAvailabilityDoc(
  date: string,
  slotId: string,
  rawStatus: unknown,
  updatedAt: Date,
): { date: string; slotId: string; status: PublicSlotStatus; updatedAt: Date } {
  return {
    date,
    slotId,
    status: toPublicSlotStatus(rawStatus),
    updatedAt,
  };
}

/**
 * Returns true if an existing `booked_slots` doc may be reclaimed by a new booking:
 * cancelled slots, or stale pending holds older than 30 minutes.
 */
export function isReclaimableSlot(
  existingSlot: Record<string, unknown>,
  nowMs = Date.now(),
  holdTtlMs = PENDING_SLOT_HOLD_TTL_MS,
): boolean {
  if (existingSlot.status === 'cancelled') return true;
  if (existingSlot.status !== 'pending') return false;
  const createdRaw = existingSlot.createdAt;
  const createdMs =
    typeof createdRaw === 'string'
      ? Date.parse(createdRaw)
      : createdRaw instanceof Date
        ? createdRaw.getTime()
        : NaN;
  return Number.isFinite(createdMs) && nowMs - createdMs > holdTtlMs;
}

/**
 * Builds the slot writes to commit in the same Firestore transaction as a payment update.
 * A missing claim is repaired as a booked claim; an existing other customer's claim is left alone.
 */
export function buildPaymentSlotWrites(params: {
  bookingCode: string;
  date: string;
  slotId: string;
  nextStatus: string;
  wasCancelled: boolean;
  ownerUid?: unknown;
  createdAt?: unknown;
  slotDoc: Record<string, unknown> | null;
  now: Date;
}): FirestoreWriteOp[] {
  if (params.wasCancelled || !params.date || !params.slotId) return [];

  const slotKey = `${params.date}_${params.slotId}`;
  const slotBookingCode =
    typeof params.slotDoc?.bookingCode === 'string'
      ? params.slotDoc.bookingCode.trim().toUpperCase()
      : '';
  if (params.slotDoc && slotBookingCode !== params.bookingCode.trim().toUpperCase()) {
    return [];
  }

  const slotWrite: FirestoreWriteOp = params.slotDoc
    ? {
        collection: 'booked_slots',
        docId: slotKey,
        data: { status: params.nextStatus },
        mergeFields: true,
        precondition:
          typeof params.slotDoc._updateTime === 'string' && params.slotDoc._updateTime
            ? { updateTime: params.slotDoc._updateTime }
            : undefined,
      }
    : {
        collection: 'booked_slots',
        docId: slotKey,
        data: {
          bookingCode: params.bookingCode,
          date: params.date,
          slotId: params.slotId,
          status: params.nextStatus,
          ownerUid: normalizeStoredOwnerUid(params.ownerUid),
          createdAt:
            typeof params.createdAt === 'string' && Number.isFinite(Date.parse(params.createdAt))
              ? new Date(params.createdAt)
              : params.createdAt instanceof Date
                ? params.createdAt
                : params.now,
        },
        precondition: { exists: false },
      };

  if (params.slotDoc && !slotWrite.precondition) {
    throw new Error(`Cannot safely settle booking ${params.bookingCode}: slot has no updateTime`);
  }

  return [
    slotWrite,
    {
      collection: SLOT_AVAILABILITY_COLLECTION,
      docId: slotKey,
      data: buildSlotAvailabilityDoc(params.date, params.slotId, params.nextStatus, params.now),
    },
  ];
}

/** Returns whether a Drive upload is proven unreferenced after a failed Firestore response. */
export function shouldTrashDriveFileAfterGalleryWriteFailure(
  writeDefinitelyRejected: boolean,
  readSucceeded: boolean,
  gallery: Record<string, unknown> | null,
  driveFileId: string,
): boolean {
  if (!writeDefinitelyRejected || !readSucceeded) return false;
  const photos = Array.isArray(gallery?.photos) ? gallery.photos : [];
  return !photos.some((photo) => {
    if (!photo || typeof photo !== 'object') return false;
    const record = photo as Record<string, unknown>;
    return record.driveFileId === driveFileId || record.id === `drv-${driveFileId}`;
  });
}

// ---------------------------------------------------------------------------
// Authoritative Catalog Defaults, Vietnam Calendar & Public Booking Validation
// ---------------------------------------------------------------------------

const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const VN_SLOT_END_HOURS: Record<string, number> = {
  morning: 10.5,
  afternoon: 17,
  evening: 20.5,
};

export interface DefaultPackageSpec {
  id: string;
  price: number;
  retouchCount: number;
  isPerStudent?: boolean;
  minTotal?: number;
  minStudents?: number;
  maxStudents?: number;
}

export interface DefaultAddonSpec {
  id: string;
  price: number;
  type: 'toggle' | 'quantity' | 'distance';
  maxQty?: number;
  addsRetouch?: boolean;
}

/**
 * Authoritative fallback table for all 13 Nostaldern packages (mirrors `src/data/catalog.ts`).
 * Firestore `packages/{packageId}` takes precedence when present.
 */
export const DEFAULT_PACKAGES_MAP: Record<string, DefaultPackageSpec> = {
  'solo-basic': { id: 'solo-basic', price: 49_000, retouchCount: 5 },
  'solo-plus': { id: 'solo-plus', price: 69_000, retouchCount: 8 },
  'solo-night': { id: 'solo-night', price: 79_000, retouchCount: 6 },
  'duo-pack': { id: 'duo-pack', price: 79_000, retouchCount: 8 },
  'squad-trio': { id: 'squad-trio', price: 99_000, retouchCount: 12 },
  'squad-max': { id: 'squad-max', price: 120_000, retouchCount: 16 },
  'group-mini': { id: 'group-mini', price: 150_000, retouchCount: 20 },
  'school-event': { id: 'school-event', price: 180_000, retouchCount: 20 },
  'class-yearbook': {
    id: 'class-yearbook',
    price: 15_000,
    retouchCount: 35,
    isPerStudent: true,
    minTotal: 250_000,
    minStudents: 20,
    maxStudents: 45,
  },
  'match-standard': { id: 'match-standard', price: 75_000, retouchCount: 10 },
  'tournament-pack': { id: 'tournament-pack', price: 140_000, retouchCount: 20 },
  'creator-combo': { id: 'creator-combo', price: 129_000, retouchCount: 6 },
  'school-sport-recap': { id: 'school-sport-recap', price: 199_000, retouchCount: 12 },
};

/**
 * Authoritative fallback table for studio add-ons (mirrors `src/data/catalog.ts`).
 */
export const DEFAULT_ADDONS_MAP: Record<string, DefaultAddonSpec> = {
  'extra-person': { id: 'extra-person', price: 25_000, type: 'quantity', maxQty: 2 },
  'extra-time': { id: 'extra-time', price: 20_000, type: 'quantity', maxQty: 4 },
  'extra-location': { id: 'extra-location', price: 20_000, type: 'quantity', maxQty: 3 },
  'far-distance': { id: 'far-distance', price: 20_000, type: 'distance' },
  'extra-retouch-basic': {
    id: 'extra-retouch-basic',
    price: 5_000,
    type: 'quantity',
    maxQty: 30,
    addsRetouch: true,
  },
  'beauty-pro': {
    id: 'beauty-pro',
    price: 12_000,
    type: 'quantity',
    maxQty: 20,
    addsRetouch: true,
  },
  'full-color-preset': { id: 'full-color-preset', price: 35_000, type: 'toggle' },
  'fast-delivery': { id: 'fast-delivery', price: 25_000, type: 'toggle' },
  'mini-reels': { id: 'mini-reels', price: 60_000, type: 'toggle' },
  'action-cam-bts': { id: 'action-cam-bts', price: 30_000, type: 'toggle' },
};

export const DEFAULT_WEEKLY_SLOTS: Record<number, readonly string[]> = {
  0: ['morning', 'afternoon', 'evening'],
  1: ['afternoon'],
  2: ['afternoon'],
  3: ['afternoon'],
  4: ['afternoon'],
  5: ['afternoon', 'evening'],
  6: ['morning', 'afternoon', 'evening'],
};

const MAX_BOOKING_AMOUNT = 50_000_000;
const MAX_BOOKING_DISCOUNT = 10_000_000;
const MIN_BOOKING_TOTAL = 30_000;
const MAX_PROMO_DISCOUNT_RATIO = 0.35;
const MAX_EXTRA_RETOUCH_ADDONS =
  (DEFAULT_ADDONS_MAP['extra-retouch-basic'].maxQty ?? 30) +
  (DEFAULT_ADDONS_MAP['beauty-pro'].maxQty ?? 20);
const MIN_EXTRA_RETOUCH_UNIT_PRICE = DEFAULT_ADDONS_MAP['extra-retouch-basic'].price;

/**
 * Verifies a `YYYY-MM-DD` string is a real Gregorian calendar date (rejects e.g. 2026-02-30).
 */
export function isValidCalendarDate(dateStr: string): boolean {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Returns today's date (`YYYY-MM-DD`) in Vietnam local time (UTC+7).
 */
export function getTodayVnIso(nowMs = Date.now()): string {
  return new Date(nowMs + VN_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Returns true if `dateStr` is today in Vietnam (UTC+7) and `slotId` has already ended
 * (`morning: 10.5`, `afternoon: 17`, `evening: 20.5`).
 */
export function isSlotEndedTodayVn(
  dateStr: string,
  slotId: string,
  nowMs = Date.now(),
): boolean {
  if (dateStr !== getTodayVnIso(nowMs)) return false;
  const endHour = VN_SLOT_END_HOURS[slotId];
  if (endHour === undefined) return false;
  const vnNow = new Date(nowMs + VN_UTC_OFFSET_MS);
  const vnHour = vnNow.getUTCHours() + vnNow.getUTCMinutes() / 60;
  return vnHour >= endHour;
}

/**
 * Authoritative deposit policy:
 * - Total < 120.000đ: 20.000đ (capped at totalAmount if < 20.000đ)
 * - Total >= 120.000đ: 30% rounded to nearest 1.000đ
 */
export function computeAuthoritativeDeposit(totalAmount: number): number {
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) return 0;
  const safeTotal = Math.round(totalAmount);
  if (safeTotal < 120_000) {
    return Math.min(20_000, safeTotal);
  }
  return Math.round((safeTotal * 0.3) / 1000) * 1000;
}

/**
 * Evaluates whether `(dateStr, slotId)` is open under `date_overrides/{date}` and the active
 * weekly schedule profile from `studio_settings/main`.
 */
export function isDateSlotOpenBySchedule(
  dateStr: string,
  slotId: string,
  studioSettings: Record<string, unknown> | null,
  dateOverride: Record<string, unknown> | null,
): { open: boolean; reason?: string } {
  if (!isValidCalendarDate(dateStr)) {
    return { open: false, reason: 'Ngày chụp không hợp lệ.' };
  }

  if (dateOverride) {
    const mode = typeof dateOverride.mode === 'string' ? dateOverride.mode : '';
    const customReason =
      typeof dateOverride.reason === 'string' && dateOverride.reason.trim()
        ? dateOverride.reason.trim()
        : '';
    if (mode === 'closed') {
      return { open: false, reason: customReason || 'Ngày này studio đã khóa lịch.' };
    }
    if (mode === 'open_all') {
      return { open: true };
    }
    if (mode === 'custom') {
      const enabledSlots = Array.isArray(dateOverride.enabledSlots)
        ? dateOverride.enabledSlots.filter((s): s is string => typeof s === 'string')
        : [];
      if (!enabledSlots.includes(slotId)) {
        return { open: false, reason: customReason || 'Ca chụp này đã đóng trong ngày.' };
      }
      return { open: true };
    }
  }

  const [year, month, day] = dateStr.split('-').map(Number);
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();

  let openSlots: readonly string[] = DEFAULT_WEEKLY_SLOTS[dayOfWeek] ?? [];
  if (
    studioSettings &&
    Array.isArray(studioSettings.scheduleProfiles) &&
    studioSettings.scheduleProfiles.length > 0
  ) {
    const profiles = studioSettings.scheduleProfiles.filter(
      (p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'),
    );
    const activeId =
      typeof studioSettings.activeProfileId === 'string' ? studioSettings.activeProfileId : '';
    const activeProfile =
      profiles.find((p) => p.id === activeId) ?? profiles[0] ?? null;
    const weekly =
      activeProfile &&
      activeProfile.weeklySlots &&
      typeof activeProfile.weeklySlots === 'object'
        ? (activeProfile.weeklySlots as Record<string, unknown>)
        : null;
    if (weekly) {
      const candidate = weekly[String(dayOfWeek)];
      if (Array.isArray(candidate)) {
        openSlots = candidate.filter((s): s is string => typeof s === 'string');
      }
    }
  }

  if (!openSlots.includes(slotId)) {
    return { open: false, reason: 'Ca chụp này không mở trong lịch làm việc hiện tại của studio.' };
  }
  return { open: true };
}

export interface DefaultPromoSpec {
  code: string;
  discountType: 'percent' | 'fixed' | 'free_addon';
  discountValue: number;
  freeAddonId?: string;
  minOrder: number;
  enabled: boolean;
}

export interface DefaultSeasonalSpec {
  id: string;
  enabled: boolean;
  startMonthDay: string;
  endMonthDay: string;
  promoCode: string;
  discountType: 'percent' | 'fixed' | 'free_addon';
  discountValue: number;
  freeAddonId?: string;
  minOrder: number;
}

export const DEFAULT_CUSTOM_PROMOS_LIST: readonly DefaultPromoSpec[] = [
  {
    code: 'HSSV10',
    discountType: 'fixed',
    discountValue: 10_000,
    minOrder: 69_000,
    enabled: true,
  },
];

export const DEFAULT_SEASONAL_CAMPAIGNS_LIST: readonly DefaultSeasonalSpec[] = [
  {
    id: 'default',
    enabled: true,
    startMonthDay: '01-01',
    endMonthDay: '12-31',
    promoCode: '',
    discountType: 'fixed',
    discountValue: 0,
    minOrder: 0,
  },
  {
    id: 'tet',
    enabled: true,
    startMonthDay: '01-01',
    endMonthDay: '02-15',
    promoCode: 'TET2026',
    discountType: 'percent',
    discountValue: 10,
    minOrder: 99_000,
  },
  {
    id: 'valentine',
    enabled: true,
    startMonthDay: '02-08',
    endMonthDay: '02-16',
    promoCode: 'LOVE1402',
    discountType: 'fixed',
    discountValue: 15_000,
    minOrder: 79_000,
  },
  {
    id: 'womens_day',
    enabled: true,
    startMonthDay: '03-01',
    endMonthDay: '03-10',
    promoCode: 'HER0803',
    discountType: 'percent',
    discountValue: 10,
    minOrder: 69_000,
  },
  {
    id: 'yearbook',
    enabled: true,
    startMonthDay: '04-15',
    endMonthDay: '06-10',
    promoCode: 'KYYEU',
    discountType: 'free_addon',
    discountValue: 30_000,
    freeAddonId: 'action-cam-bts',
    minOrder: 150_000,
  },
  {
    id: 'teachers_day',
    enabled: true,
    startMonthDay: '11-10',
    endMonthDay: '11-22',
    promoCode: 'TRIAN2011',
    discountType: 'percent',
    discountValue: 15,
    minOrder: 120_000,
  },
  {
    id: 'christmas',
    enabled: true,
    startMonthDay: '12-05',
    endMonthDay: '12-26',
    promoCode: 'NOEL2026',
    discountType: 'free_addon',
    discountValue: 25_000,
    freeAddonId: 'fast-delivery',
    minOrder: 79_000,
  },
];

function isMonthDayInRangeWorker(mmdd: string, start: string, end: string): boolean {
  if (start <= end) return mmdd >= start && mmdd <= end;
  return mmdd >= start || mmdd <= end;
}

function estimateMonthDaySpanWorker(start: string, end: string): number {
  const toDayOfYear = (md: string) => {
    const [m, d] = md.split('-').map(Number);
    return (m - 1) * 31 + d;
  };
  const s = toDayOfYear(start);
  const e = toDayOfYear(end);
  return s <= e ? e - s : 372 - s + e;
}

function parseSeasonalSpec(doc: Record<string, unknown>): DefaultSeasonalSpec | null {
  const id = typeof doc.id === 'string' ? doc.id.trim() : '';
  if (!id) return null;
  const discountType =
    doc.discountType === 'percent' || doc.discountType === 'free_addon'
      ? doc.discountType
      : 'fixed';
  return {
    id,
    enabled: doc.enabled !== false,
    startMonthDay:
      typeof doc.startMonthDay === 'string' && /^\d{2}-\d{2}$/.test(doc.startMonthDay)
        ? doc.startMonthDay
        : '01-01',
    endMonthDay:
      typeof doc.endMonthDay === 'string' && /^\d{2}-\d{2}$/.test(doc.endMonthDay)
        ? doc.endMonthDay
        : '12-31',
    promoCode: typeof doc.promoCode === 'string' ? doc.promoCode.trim().toUpperCase() : '',
    discountType,
    discountValue: parseNonNegativeInt(
      doc.discountValue,
      0,
      discountType === 'percent' ? 100 : MAX_BOOKING_AMOUNT,
    ),
    freeAddonId: typeof doc.freeAddonId === 'string' ? doc.freeAddonId.trim() : undefined,
    minOrder: parseNonNegativeInt(doc.minOrder, 0, MAX_BOOKING_AMOUNT),
  };
}

function resolveActiveSeasonalForWorker(
  campaignDocs: readonly Record<string, unknown>[],
  studioSettings: Record<string, unknown> | null,
  nowMs: number,
): DefaultSeasonalSpec | null {
  const parsed = campaignDocs
    .map(parseSeasonalSpec)
    .filter((c): c is DefaultSeasonalSpec => Boolean(c));
  const list = parsed.length > 0 ? parsed : DEFAULT_SEASONAL_CAMPAIGNS_LIST;
  const defaultCamp = list.find((c) => c.id === 'default') ?? list[0] ?? null;

  const seasonMode = studioSettings?.seasonMode === 'manual' ? 'manual' : 'auto';
  const manualSeasonId =
    typeof studioSettings?.manualSeasonId === 'string' ? studioSettings.manualSeasonId.trim() : '';
  if (seasonMode === 'manual') {
    return list.find((c) => c.id === manualSeasonId) ?? defaultCamp;
  }

  const mmdd = getTodayVnIso(nowMs).slice(5);
  const matches = list.filter(
    (c) =>
      c.id !== 'default' &&
      c.enabled &&
      isMonthDayInRangeWorker(mmdd, c.startMonthDay, c.endMonthDay),
  );
  if (matches.length > 0) {
    matches.sort(
      (a, b) =>
        estimateMonthDaySpanWorker(a.startMonthDay, a.endMonthDay) -
        estimateMonthDaySpanWorker(b.startMonthDay, b.endMonthDay),
    );
    return matches[0];
  }
  return defaultCamp;
}

export interface PublicBookingPricingValidationInput {
  packageId: string;
  pkgDoc: Record<string, unknown> | null;
  peopleCount: number;
  totalAmount: number;
  depositAmount: number;
  discountAmount: number;
  promoCode: string;
  retouchQuota: number | null;
  promoDocs?: readonly Record<string, unknown>[];
  campaignDocs?: readonly Record<string, unknown>[];
  addonDocs?: readonly Record<string, unknown>[];
  studioSettings?: Record<string, unknown> | null;
  nowMs?: number;
}

export type PublicBookingPricingValidationResult =
  | {
      ok: true;
      basePrice: number;
      minAllowedTotal: number;
      expectedMinDeposit: number;
      packageRetouchCount: number;
      normalizedRetouchQuota: number;
    }
  | { ok: false; error: string };

/**
 * Validates booking pricing, discount ceiling, retouchQuota bounds, and minimum deposit
 * against authoritative Firestore `packages/{packageId}` (falling back to `DEFAULT_PACKAGES_MAP`)
 * and, when promo catalogs are provided, verifies promo codes against `promo_codes` and the
 * currently active seasonal campaign.
 */
export function validatePublicBookingPricing(
  input: PublicBookingPricingValidationInput,
): PublicBookingPricingValidationResult {
  const {
    packageId,
    pkgDoc,
    peopleCount,
    totalAmount,
    depositAmount,
    discountAmount,
    promoCode,
    retouchQuota,
    promoDocs,
    campaignDocs,
    addonDocs,
    studioSettings = null,
    nowMs = Date.now(),
  } = input;

  if (
    !Number.isFinite(totalAmount) ||
    !Number.isFinite(depositAmount) ||
    !Number.isFinite(discountAmount) ||
    !Number.isFinite(peopleCount)
  ) {
    return { ok: false, error: 'Giá trị số tiền hoặc số lượng không hợp lệ.' };
  }

  if (
    totalAmount < MIN_BOOKING_TOTAL ||
    totalAmount > MAX_BOOKING_AMOUNT ||
    depositAmount < 20_000 ||
    depositAmount > MAX_BOOKING_AMOUNT ||
    depositAmount > totalAmount ||
    discountAmount < 0 ||
    discountAmount > MAX_BOOKING_DISCOUNT ||
    discountAmount > MAX_BOOKING_AMOUNT
  ) {
    return { ok: false, error: 'Số tiền đơn đặt lịch hoặc tiền cọc nằm ngoài phạm vi hợp lệ.' };
  }

  const fallback = DEFAULT_PACKAGES_MAP[packageId];
  let spec: DefaultPackageSpec;
  if (pkgDoc) {
    if (pkgDoc.enabled === false) {
      return { ok: false, error: 'Gói chụp này hiện đã tạm ngưng mở bán.' };
    }
    const price = parseNonNegativeInt(pkgDoc.price, fallback?.price ?? -1, MAX_BOOKING_AMOUNT);
    if (price < 0) {
      return { ok: false, error: 'Cấu hình giá gói chụp không hợp lệ.' };
    }
    spec = {
      id: packageId,
      price,
      retouchCount: parseNonNegativeInt(pkgDoc.retouchCount, fallback?.retouchCount ?? 5, 200),
      isPerStudent:
        typeof pkgDoc.isPerStudent === 'boolean'
          ? pkgDoc.isPerStudent
          : Boolean(fallback?.isPerStudent),
      minTotal: parseNonNegativeInt(pkgDoc.minTotal, fallback?.minTotal ?? 0, MAX_BOOKING_AMOUNT),
      minStudents: parseNonNegativeInt(pkgDoc.minStudents, fallback?.minStudents ?? 20, 200),
      maxStudents: parseNonNegativeInt(pkgDoc.maxStudents, fallback?.maxStudents ?? 45, 200),
    };
  } else if (fallback) {
    spec = fallback;
  } else {
    return { ok: false, error: 'Gói chụp không tồn tại trên hệ thống.' };
  }

  let basePrice = spec.price;
  if (spec.isPerStudent) {
    const minStudents = Math.max(1, spec.minStudents ?? 20);
    const maxStudents = Math.max(minStudents, spec.maxStudents ?? 45);
    const clampedStudents = Math.min(maxStudents, Math.max(minStudents, Math.round(peopleCount)));
    basePrice = Math.max(spec.minTotal ?? 250_000, clampedStudents * spec.price);
  }

  const normalizedRetouchQuota =
    retouchQuota === null
      ? spec.retouchCount
      : parseNonNegativeInt(retouchQuota, spec.retouchCount, 200);
  const extraQuota = Math.max(0, normalizedRetouchQuota - spec.retouchCount);
  if (extraQuota > MAX_EXTRA_RETOUCH_ADDONS) {
    return {
      ok: false,
      error: 'Số lượng ảnh Retouch vượt quá định mức tối đa của gói và dịch vụ cộng thêm.',
    };
  }

  const minRequiredSubtotal = basePrice + extraQuota * MIN_EXTRA_RETOUCH_UNIT_PRICE;
  const subtotal = totalAmount + discountAmount;
  if (subtotal < minRequiredSubtotal) {
    return {
      ok: false,
      error: 'Tổng giá trị đơn hàng thấp hơn mức tối thiểu của gói chụp và số ảnh Retouch.',
    };
  }

  const cleanPromo = promoCode.trim().toUpperCase();
  let minAllowedTotal: number;
  if (!cleanPromo) {
    if (discountAmount > 0) {
      return { ok: false, error: 'Không thể áp dụng giảm giá khi không có mã ưu đãi.' };
    }
    minAllowedTotal = Math.max(MIN_BOOKING_TOTAL, minRequiredSubtotal);
    if (totalAmount < minAllowedTotal) {
      return { ok: false, error: 'Tổng tiền đơn đặt lịch không khớp bảng giá gói chụp.' };
    }
  } else if (promoDocs !== undefined || campaignDocs !== undefined) {
    const parsedCustom: DefaultPromoSpec[] = (promoDocs ?? [])
      .map((d): DefaultPromoSpec | null => {
        const code = typeof d.code === 'string' ? d.code.trim().toUpperCase() : '';
        if (!code) return null;
        const discountType =
          d.discountType === 'percent' || d.discountType === 'free_addon'
            ? d.discountType
            : 'fixed';
        return {
          code,
          discountType,
          discountValue: parseNonNegativeInt(
            d.discountValue,
            0,
            discountType === 'percent' ? 100 : MAX_BOOKING_AMOUNT,
          ),
          freeAddonId: typeof d.freeAddonId === 'string' ? d.freeAddonId.trim() : undefined,
          minOrder: parseNonNegativeInt(d.minOrder, 0, MAX_BOOKING_AMOUNT),
          enabled: d.enabled !== false,
        };
      })
      .filter((p): p is DefaultPromoSpec => Boolean(p));

    const effectiveCustom =
      parsedCustom.length > 0 ? parsedCustom : DEFAULT_CUSTOM_PROMOS_LIST;
    const matchedCustom = effectiveCustom.find((p) => p.enabled && p.code === cleanPromo);

    const activeSeasonal = resolveActiveSeasonalForWorker(
      campaignDocs ?? [],
      studioSettings,
      nowMs,
    );
    const matchedSeasonal =
      !matchedCustom &&
      activeSeasonal &&
      activeSeasonal.enabled &&
      activeSeasonal.promoCode === cleanPromo
        ? activeSeasonal
        : null;

    const promoSource = matchedCustom ?? matchedSeasonal;
    if (!promoSource) {
      return {
        ok: false,
        error: 'Mã ưu đãi không tồn tại hoặc hiện không nằm trong thời gian áp dụng.',
      };
    }

    let maxValidDiscount = 0;
    if (promoSource.discountType === 'free_addon') {
      const addonId = promoSource.freeAddonId || '';
      const firestoreAddon = (addonDocs ?? []).find(
        (a) => typeof a.id === 'string' && a.id.trim() === addonId,
      );
      if (firestoreAddon && firestoreAddon.enabled === false) {
        return { ok: false, error: 'Dịch vụ tặng kèm của mã ưu đãi hiện đã tạm ngưng.' };
      }
      const fallbackAddon = DEFAULT_ADDONS_MAP[addonId];
      const addonPrice = firestoreAddon
        ? parseNonNegativeInt(firestoreAddon.price, fallbackAddon?.price ?? 0, MAX_BOOKING_AMOUNT)
        : (fallbackAddon?.price ?? 0);
      if (!addonId || addonPrice <= 0) {
        return { ok: false, error: 'Dịch vụ tặng kèm của mã ưu đãi không hợp lệ.' };
      }
      const subtotalWithoutFreeAddon = Math.max(0, subtotal - discountAmount);
      if (subtotalWithoutFreeAddon < promoSource.minOrder) {
        return {
          ok: false,
          error: `Mã ${cleanPromo} chỉ áp dụng cho đơn từ ${promoSource.minOrder.toLocaleString('vi-VN')}đ.`,
        };
      }
      maxValidDiscount = Math.min(subtotal, addonPrice);
    } else {
      if (subtotal < promoSource.minOrder) {
        return {
          ok: false,
          error: `Mã ${cleanPromo} chỉ áp dụng cho đơn từ ${promoSource.minOrder.toLocaleString('vi-VN')}đ.`,
        };
      }
      if (promoSource.discountType === 'percent') {
        maxValidDiscount =
          Math.round(((subtotal * Math.min(100, promoSource.discountValue)) / 100) / 1000) * 1000;
      } else {
        maxValidDiscount = Math.min(subtotal, promoSource.discountValue);
      }
    }

    if (discountAmount > maxValidDiscount) {
      return { ok: false, error: 'Mức giảm giá vượt quá quy định của mã ưu đãi hiện hành.' };
    }
    minAllowedTotal = Math.max(MIN_BOOKING_TOTAL, subtotal - maxValidDiscount);
    if (totalAmount < minAllowedTotal) {
      return { ok: false, error: 'Tổng tiền sau ưu đãi thấp hơn mức sàn hợp lệ của gói chụp.' };
    }
  } else {
    const maxValidDiscount = Math.ceil((subtotal * MAX_PROMO_DISCOUNT_RATIO) / 1000) * 1000;
    if (discountAmount > maxValidDiscount) {
      return { ok: false, error: 'Mức giảm giá vượt quá giới hạn ưu đãi hợp lệ của studio.' };
    }
    minAllowedTotal = Math.max(
      MIN_BOOKING_TOTAL,
      Math.floor(minRequiredSubtotal * (1 - MAX_PROMO_DISCOUNT_RATIO)),
    );
    if (totalAmount < minAllowedTotal) {
      return { ok: false, error: 'Tổng tiền sau ưu đãi thấp hơn mức sàn hợp lệ của gói chụp.' };
    }
  }

  const expectedMinDeposit = computeAuthoritativeDeposit(totalAmount);
  if (depositAmount < expectedMinDeposit) {
    return {
      ok: false,
      error: `Tiền cọc giữ lịch tối thiểu cho đơn này là ${expectedMinDeposit.toLocaleString('vi-VN')}đ.`,
    };
  }

  return {
    ok: true,
    basePrice,
    minAllowedTotal,
    expectedMinDeposit,
    packageRetouchCount: spec.retouchCount,
    normalizedRetouchQuota,
  };
}
