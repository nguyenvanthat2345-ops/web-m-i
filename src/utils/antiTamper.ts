import {
  AddonItem,
  BookedSlot,
  BookingRecord,
  CustomPromoCode,
  DateOverride,
  PhotoPackage,
  ScheduleProfile,
  SeasonalCampaign,
} from '../types/studio';
import { calculateDeposit, calculateQuote, getTodayVnIso, resolveDaySlots } from './studioLogic';

const INTEGRITY_SALT = 'NS_GUARD_V3_8F2A91D0';

/**
 * Deterministic 64-bit double-FNV fingerprint used to detect client-side
 * DevTools / localStorage tampering of pricing, bank, and gallery cache records.
 */
export function computeIntegrityFingerprint(value: unknown): string {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  const input = `${INTEGRITY_SALT}:${serialized}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

interface SignedCacheEnvelope<T> {
  __ns_v: 3;
  __ns_sig: string;
  data: T;
}

export function wrapSignedCache<T>(data: T): string {
  const envelope: SignedCacheEnvelope<T> = {
    __ns_v: 3,
    __ns_sig: computeIntegrityFingerprint(data),
    data,
  };
  return JSON.stringify(envelope);
}

/**
 * Unwraps a signed cache string. Returns null if the JSON was modified in DevTools
 * Application -> Local Storage or is corrupted.
 */
export function unwrapSignedCache<T>(raw: string | null | undefined): {
  data: T | null;
  tampered: boolean;
} {
  if (!raw) return { data: null, tampered: false };
  try {
    const parsed = JSON.parse(raw) as Partial<SignedCacheEnvelope<T>>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.__ns_v === 3 &&
      typeof parsed.__ns_sig === 'string' &&
      'data' in parsed
    ) {
      const expected = computeIntegrityFingerprint(parsed.data);
      if (expected !== parsed.__ns_sig) {
        return { data: null, tampered: true };
      }
      return { data: parsed.data as T, tampered: false };
    }
    // Reject unsigned raw JSON for protected keys (e.g., manual DevTools injection)
    return { data: null, tampered: true };
  } catch {
    return { data: null, tampered: true };
  }
}

export interface AuthoritativeBookingContext {
  packages: PhotoPackage[];
  addons: AddonItem[];
  customPromos: CustomPromoCode[];
  activeCampaign: SeasonalCampaign;
  allCampaigns: SeasonalCampaign[];
  activeProfile: ScheduleProfile;
  dateOverrides: DateOverride[];
  bookedSlots: BookedSlot[];
  selectedAddonToggles?: string[];
  addonQuantities?: Record<string, number>;
  distanceTier?: 'none' | 'mid' | 'far';
}

export interface AuthoritativeBookingResult {
  valid: boolean;
  tampered: boolean;
  reason?: string;
  booking?: BookingRecord;
}

/**
 * Re-computes booking price, deposit, discount, retouch quota, slot availability,
 * and payment status exclusively from authoritative in-memory studio catalog state.
 * Neutralizes F12 DOM/React/state tampering before saving to state or Firestore.
 */
export function recomputeAuthoritativeBooking(
  draft: BookingRecord,
  ctx: AuthoritativeBookingContext,
): AuthoritativeBookingResult {
  const pkg = ctx.packages.find((p) => p.id === draft.packageId && p.enabled !== false);
  if (!pkg) {
    return {
      valid: false,
      tampered: true,
      reason: 'Gói chụp không hợp lệ hoặc đã ngừng mở bán.',
    };
  }

  if (draft.date < getTodayVnIso()) {
    return {
      valid: false,
      tampered: true,
      reason: 'Không thể đặt ngày chụp trong quá khứ.',
    };
  }

  const daySlots = resolveDaySlots(
    draft.date,
    ctx.activeProfile,
    ctx.dateOverrides,
    ctx.bookedSlots,
  );
  const slotInfo = daySlots.find((s) => s.slotId === draft.slotId);
  if (!slotInfo || slotInfo.state !== 'available') {
    return {
      valid: false,
      tampered: true,
      reason: 'Ca chụp đã bị khóa hoặc trùng lịch. Không thể tạo đơn.',
    };
  }

  const studentCount = pkg.isPerStudent
    ? Math.max(
        pkg.minStudents ?? 10,
        Math.min(pkg.maxStudents ?? 120, Math.round(Number(draft.peopleCount) || 10)),
      )
    : 1;

  // Derive addon inputs either from explicit structured selection or from summary fallback
  let selectedAddonToggles = ctx.selectedAddonToggles ?? [];
  const addonQuantities: Record<string, number> = { ...(ctx.addonQuantities ?? {}) };
  let distanceTier: 'none' | 'mid' | 'far' = ctx.distanceTier ?? 'none';

  if (selectedAddonToggles.length === 0 && Object.keys(addonQuantities).length === 0 && draft.addonSummary.length > 0) {
    const inferredToggles: string[] = [];
    for (const line of draft.addonSummary) {
      if (line.includes('>12km')) {
        distanceTier = 'far';
        continue;
      }
      if (line.includes('7–12km') || line.includes('7-12km')) {
        distanceTier = 'mid';
        continue;
      }
      for (const addon of ctx.addons) {
        if (addon.enabled === false) continue;
        if (!line.startsWith(addon.name) && line !== addon.id) continue;
        if (addon.type === 'toggle') {
          inferredToggles.push(addon.id);
          break;
        } else if (addon.type === 'quantity') {
          const match = line.match(/×(\d+)/);
          const maxQty = addon.maxQty ?? 20;
          const qty = match ? Math.max(1, Math.min(maxQty, Number(match[1]))) : 1;
          addonQuantities[addon.id] = qty;
          break;
        }
      }
    }
    selectedAddonToggles = inferredToggles;
  }

  const authoritativeQuote = calculateQuote({
    pkg,
    studentCount,
    selectedAddonToggles,
    addonQuantities,
    distanceTier,
    promoCodeInput: draft.promoCode || '',
    activeCampaign: ctx.activeCampaign,
    allCampaigns: ctx.allCampaigns,
    customPromos: ctx.customPromos,
    addons: ctx.addons.filter((a) => a.enabled !== false),
  });

  const safeTotal = Math.max(30_000, authoritativeQuote.totalAmount);
  const safeDeposit = calculateDeposit(safeTotal);
  const wasTampered =
    draft.totalAmount !== safeTotal ||
    draft.depositAmount !== safeDeposit ||
    draft.paidAmount !== 0 ||
    draft.status !== 'pending' ||
    Boolean(draft.bankRef) ||
    draft.discountAmount !== authoritativeQuote.discountAmount;

  const cleanBooking: BookingRecord = {
    ...draft,
    packageId: pkg.id,
    packageName: pkg.isPerStudent ? `${pkg.name} (${studentCount} bạn)` : pkg.name,
    peopleCount: pkg.isPerStudent ? studentCount : Math.max(1, Math.min(60, Math.round(draft.peopleCount || 1))),
    promoCode: authoritativeQuote.appliedPromoCode || '',
    discountAmount: authoritativeQuote.discountAmount,
    totalAmount: safeTotal,
    depositAmount: safeDeposit,
    paidAmount: 0,
    status: 'pending',
    bankRef: '',
    confirmedAtIso: undefined,
    retouchQuota: authoritativeQuote.totalRetouchQuota,
  };

  return {
    valid: true,
    tampered: wasTampered,
    booking: cleanBooking,
  };
}

export interface PinLockoutState {
  failedAttempts: number;
  lockedUntilMs: number;
}

/**
 * Progressive brute-force protection for 4-digit Gallery PINs:
 * 5 wrong attempts -> 30s lock, 8 -> 120s lock, 12+ -> 300s lock.
 */
export function recordFailedPinAttempt(
  prev: PinLockoutState,
  nowMs = Date.now(),
): PinLockoutState {
  const nextCount = prev.failedAttempts + 1;
  let cooldownMs = 0;
  if (nextCount >= 12) cooldownMs = 300_000;
  else if (nextCount >= 8) cooldownMs = 120_000;
  else if (nextCount >= 5) cooldownMs = 30_000;

  return {
    failedAttempts: nextCount,
    lockedUntilMs: cooldownMs > 0 ? nowMs + cooldownMs : prev.lockedUntilMs,
  };
}

export function getPinLockRemainingSec(state: PinLockoutState, nowMs = Date.now()): number {
  if (state.lockedUntilMs <= nowMs) return 0;
  return Math.ceil((state.lockedUntilMs - nowMs) / 1000);
}

/**
 * Watches an unpaid gallery photo container and triggers `onTamper` if a user deletes
 * or hides the watermark overlay node via DevTools Elements Inspector.
 */
export function observeWatermarkIntegrity(
  container: HTMLElement | null,
  watermarkSelector: string,
  onTamper: () => void,
  expectedCount = 1,
): () => void {
  if (!container || typeof MutationObserver === 'undefined') return () => {};

  const check = () => {
    const nodes = container.querySelectorAll<HTMLElement>(watermarkSelector);
    if (nodes.length < expectedCount) {
      onTamper();
      return;
    }
    for (const wm of Array.from(nodes)) {
      const style = window.getComputedStyle(wm);
      const opacity = Number.parseFloat(style.opacity || '1');
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        opacity < 0.35 ||
        wm.offsetWidth < 20 ||
        wm.offsetHeight < 20
      ) {
        onTamper();
        return;
      }
    }
  };

  const observer = new MutationObserver(() => {
    check();
  });
  observer.observe(container, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'hidden'],
  });

  const intervalId = window.setInterval(check, 2200);
  return () => {
    observer.disconnect();
    window.clearInterval(intervalId);
  };
}

const PROTECTED_STORAGE_KEYS = new Set([
  'nostaldern_settings_v2',
  'nostaldern_packages_v2',
  'nostaldern_custom_promos_v2',
  'nostaldern_campaigns_v2',
  'nostaldern_galleries_v2',
  'nostaldern_bookings_v2',
]);

/**
 * Installs non-intrusive client-side anti-tamper shields:
 * - Blocks right-click / drag-save on protected portfolio & unpaid gallery media.
 * - Detects cross-tab or DevTools localStorage tampering and triggers cloud re-sync.
 * - On public production storefront, discourages casual DevTools/View-Source shortcuts
 *   and prints a clear security warning in the browser console.
 */
export function installClientAntiTamperGuard(options: {
  isAdminMode: boolean;
  isProduction: boolean;
  onProtectedStorageTamper: () => void;
}): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleContextMenu = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-protected-media="true"]')) {
      e.preventDefault();
    }
  };

  const handleDragStart = (e: DragEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-protected-media="true"]')) {
      e.preventDefault();
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (options.isAdminMode || !options.isProduction) return;
    const key = e.key.toUpperCase();
    const ctrlOrMeta = e.ctrlKey || e.metaKey;
    const isDevToolsShortcut =
      e.key === 'F12' ||
      (ctrlOrMeta && e.shiftKey && (key === 'I' || key === 'J' || key === 'C')) ||
      (ctrlOrMeta && (key === 'U' || key === 'S'));
    if (isDevToolsShortcut) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleStorage = (e: StorageEvent) => {
    if (options.isAdminMode) return;
    if (!e.key || PROTECTED_STORAGE_KEYS.has(e.key)) {
      options.onProtectedStorageTamper();
    }
  };

  document.addEventListener('contextmenu', handleContextMenu);
  document.addEventListener('dragstart', handleDragStart);
  window.addEventListener('keydown', handleKeyDown, true);
  window.addEventListener('storage', handleStorage);

  if (options.isProduction && !options.isAdminMode) {
    try {
      // Standard browser console self-XSS & anti-tamper security notice
      console.warn(
        '%cNOSTALDERN SECURITY SHIELD',
        'color:#F2B705;background:#09090B;padding:4px 8px;font-weight:bold;border-radius:4px;',
        'Mọi chỉnh sửa giá, trạng thái thanh toán hoặc quyền quản trị trên trình duyệt đều không có hiệu lực trên máy chủ và cơ sở dữ liệu.',
      );
    } catch {
      // Ignore console restrictions
    }
  }

  return () => {
    document.removeEventListener('contextmenu', handleContextMenu);
    document.removeEventListener('dragstart', handleDragStart);
    window.removeEventListener('keydown', handleKeyDown, true);
    window.removeEventListener('storage', handleStorage);
  };
}
