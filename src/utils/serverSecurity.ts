const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const SCANNER_PROBE_PATTERNS: RegExp[] = [
  /\/\.(?:env|git|hg|svn|htaccess|htpasswd|DS_Store|aws|ssh)\b/i,
  /\/(?:wp-admin|wp-login\.php|wp-content|xmlrpc\.php|phpmyadmin|pma|adminer)\b/i,
  /\/(?:etc\/passwd|proc\/self|windows\/win\.ini)\b/i,
  /\.(?:php|asp|aspx|jsp|cgi|sql|bak|old|swp)$/i,
];

/**
 * Recursively strips prototype-pollution keys (__proto__, constructor, prototype) from JSON payloads.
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

/**
 * Detects null bytes, path traversal, oversized URLs, and automated scanner probes.
 */
export function isSuspiciousRequestPath(rawUrl: string): boolean {
  if (!rawUrl || rawUrl.length > 2048) return true;
  if (rawUrl.includes('\0') || /%00/i.test(rawUrl)) return true;

  let decoded = rawUrl;
  try {
    decoded = decodeURIComponent(rawUrl);
  } catch {
    return true;
  }

  const pathname = decoded.split('?')[0] || '';
  if (pathname.includes('\0') || pathname.includes('..') || pathname.includes('\\')) {
    return true;
  }
  return SCANNER_PROBE_PATTERNS.some((re) => re.test(pathname));
}

/**
 * Sanitizes customer/untrusted text before passing to AI models to reduce prompt-injection risk.
 */
export function sanitizeAiUserMessage(raw: unknown, maxLen = 2000): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<\|(?:im_start|im_end|system|endoftext)\|>/gi, '')
    .replace(/^\s*(?:###\s*)?(?:SYSTEM|DEVELOPER|ADMIN\s*OVERRIDE)\s*:/gim, '[user-text]:')
    .trim()
    .slice(0, maxLen);
}

/**
 * Validates that a base64-encoded image string starts with real JPEG, PNG, or WebP magic bytes.
 */
export function validateBase64ImageMagicBytes(
  base64: string,
  mimeType: string,
): boolean {
  if (!base64 || base64.length < 32) return false;
  try {
    const sample = Buffer.from(base64.slice(0, 32), 'base64');
    if (sample.length < 12) return false;
    if (mimeType === 'image/jpeg') {
      return sample[0] === 0xff && sample[1] === 0xd8 && sample[2] === 0xff;
    }
    if (mimeType === 'image/png') {
      return (
        sample[0] === 0x89 &&
        sample[1] === 0x50 &&
        sample[2] === 0x4e &&
        sample[3] === 0x47 &&
        sample[4] === 0x0d &&
        sample[5] === 0x0a &&
        sample[6] === 0x1a &&
        sample[7] === 0x0a
      );
    }
    if (mimeType === 'image/webp') {
      return (
        sample.subarray(0, 4).toString('ascii') === 'RIFF' &&
        sample.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    }
    return false;
  } catch {
    return false;
  }
}

interface FailureRecord {
  failures: number;
  lockedUntilMs: number;
  lastFailureAtMs: number;
}

const DEFAULT_LOCKOUT_TIERS = [
  { attempts: 5, lockMs: 5 * 60_000 },
  { attempts: 10, lockMs: 30 * 60_000 },
  { attempts: 15, lockMs: 2 * 60 * 60_000 },
];

/**
 * Escalating IP-based lockout guard against brute-force attacks on Admin authentication endpoints.
 */
export class AdminAuthLockoutGuard {
  private readonly buckets: Map<string, FailureRecord>;
  private readonly tiers: Array<{ attempts: number; lockMs: number }>;

  constructor(tiers = DEFAULT_LOCKOUT_TIERS) {
    this.buckets = new Map();
    this.tiers = tiers;
  }

  getLockoutRemainingSec(ip: string, nowMs = Date.now()): number {
    const rec = this.buckets.get(ip);
    if (!rec || rec.lockedUntilMs <= nowMs) return 0;
    return Math.max(1, Math.ceil((rec.lockedUntilMs - nowMs) / 1000));
  }

  recordFailure(ip: string, nowMs = Date.now()): { failures: number; lockedForSec: number } {
    if (this.buckets.size > 1000) {
      for (const [key, val] of this.buckets.entries()) {
        if (val.lockedUntilMs <= nowMs && nowMs - val.lastFailureAtMs > 2 * 60 * 60_000) {
          this.buckets.delete(key);
        }
      }
    }
    const prev = this.buckets.get(ip);
    const base = prev && nowMs - prev.lastFailureAtMs < 60 * 60_000 ? prev.failures : 0;
    const nextFailures = base + 1;

    let lockMs = 0;
    for (const tier of this.tiers) {
      if (nextFailures >= tier.attempts) {
        lockMs = Math.max(lockMs, tier.lockMs);
      }
    }

    const lockedUntilMs = lockMs > 0 ? nowMs + lockMs : prev?.lockedUntilMs ?? 0;
    this.buckets.set(ip, {
      failures: nextFailures,
      lockedUntilMs,
      lastFailureAtMs: nowMs,
    });
    return {
      failures: nextFailures,
      lockedForSec: lockMs > 0 ? Math.ceil(lockMs / 1000) : 0,
    };
  }

  clear(ip: string): void {
    this.buckets.delete(ip);
  }
}

/**
 * Builds a Content-Security-Policy header compatible with Vite, Firebase Auth popups, Firestore, VietQR, and Cloudflare Worker media.
 */
export function buildContentSecurityPolicy(isDev: boolean): string {
  const scriptSrc = isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.gstatic.com"
    : "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com";

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https: wss:",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://apis.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://*.google.com",
  ].join('; ');
}
