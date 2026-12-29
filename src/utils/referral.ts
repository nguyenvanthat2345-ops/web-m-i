import { DEFAULT_PUBLIC_WEB_ORIGIN } from './appMode';

export function buildReferralCodeFromBooking(bookingCode: string): string {
  const clean = (bookingCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
  if (!clean) return '';
  return clean.startsWith('REF-') ? clean : `REF-${clean}`;
}

export function buildReferralShareUrl(bookingCode: string, origin = ''): string {
  const code = buildReferralCodeFromBooking(bookingCode);
  const base = (origin || DEFAULT_PUBLIC_WEB_ORIGIN).replace(/\/+$/, '');
  if (!code) return `${base}/#booking`;
  return `${base}/?ref=${encodeURIComponent(code)}#booking`;
}

export function sanitizeReferralCode(raw: string | null | undefined): string {
  const clean = (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  return clean;
}

export function extractReferralCodeFromSearch(search: string | null | undefined): string {
  if (!search) return '';
  try {
    const params = new URLSearchParams(search);
    return sanitizeReferralCode(params.get('ref'));
  } catch {
    return '';
  }
}
