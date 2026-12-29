import { ADDONS, TIME_SLOTS } from '../data/catalog.ts';
import type {
  BankConfig,
  BookedSlot,
  DateOverride,
  GalleryPhoto,
  QuoteBreakdown,
  QuoteInput,
  ScheduleProfile,
  SeasonalCampaign,
  SeasonId,
  TimeSlotId,
} from '../types/studio.ts';

const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const BOOKING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Returns today's date string (`YYYY-MM-DD`) in Vietnam local time (UTC+7),
 * avoiding the 00:00–07:00 VN off-by-one bug caused by UTC `toISOString()`.
 */
export function getTodayVnIso(referenceDate: Date = new Date()): string {
  const vnShifted = new Date(referenceDate.getTime() + VN_UTC_OFFSET_MS);
  return vnShifted.toISOString().slice(0, 10);
}

/** Returns the final calendar date of the current Vietnam-local week (Sunday). */
export function getCurrentWeekendEndIso(todayIso: string = getTodayVnIso()): string {
  const [year, month, day] = todayIso.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  const daysUntilSunday = (7 - date.getDay()) % 7;
  date.setDate(date.getDate() + daysUntilSunday);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function shouldPreserveConfirmedCloudSlot(
  cloudStatus: string,
  localStatus: string,
): boolean {
  const cloudIsConfirmed = cloudStatus !== 'cancelled' && cloudStatus !== 'pending';
  const localIsUnconfirmed = localStatus === 'cancelled' || localStatus === 'pending';
  return cloudIsConfirmed && localIsUnconfirmed;
}

export function slotClaimBelongsToOtherActiveBooking(
  existingBookingCode: string,
  currentBookingCode: string,
  existingStatus: string,
): boolean {
  return Boolean(existingBookingCode.trim()) &&
    existingBookingCode.trim().toUpperCase() !== currentBookingCode.trim().toUpperCase() &&
    existingStatus !== 'cancelled';
}

export function hasCampaignPromoCodeCollision(
  rawCode: string,
  campaigns: SeasonalCampaign[],
): boolean {
  const code = rawCode.trim().toUpperCase();
  return Boolean(code) && campaigns.some((campaign) => campaign.promoCode.trim().toUpperCase() === code);
}

export function requiresCompletedDepositBeforeStatus(
  nextStatus: string,
  paidAmount: number,
  depositAmount: number,
): boolean {
  return nextStatus !== 'pending' && nextStatus !== 'cancelled' && paidAmount < depositAmount;
}

/**
 * Validates common Vietnamese mobile/Zalo and landline phone formats (e.g. 09x, 03x, 05x, 07x, 08x, +84...).
 */
export function isValidVietnamesePhone(raw: string): boolean {
  const cleaned = (raw || '').replace(/[\s.-]+/g, '').trim();
  if (!cleaned) return false;
  return /^(?:0|\+?84)(?:[35789]\d{8}|2\d{8,9})$/.test(cleaned);
}

export function formatVnd(amount: number): string {
  const safe = Math.max(0, Math.round(amount));
  return `${safe.toLocaleString('vi-VN')}đ`;
}

/**
 * Deposit rule from Nostaldern policy:
 * - Total < 120.000đ: fixed 20.000đ deposit (capped at totalAmount if total < 20.000đ)
 * - Total >= 120.000đ: 30% of total rounded to nearest 1.000đ
 */
export function calculateDeposit(totalAmount: number): number {
  const safeTotal = Math.max(0, Math.round(totalAmount));
  if (safeTotal === 0) return 0;
  if (safeTotal < 120000) {
    return Math.min(20000, safeTotal);
  }
  return Math.round((safeTotal * 0.3) / 1000) * 1000;
}

export function calculateQuote(input: QuoteInput): QuoteBreakdown {
  const {
    pkg,
    studentCount,
    selectedAddonToggles,
    addonQuantities,
    distanceTier,
    promoCodeInput,
    activeCampaign,
    allCampaigns,
    customPromos = [],
    addons = ADDONS,
  } = input;

  // 1. Base package price
  let basePrice = pkg.price;
  if (pkg.isPerStudent) {
    const minStudents = pkg.minStudents ?? 20;
    const maxStudents = pkg.maxStudents ?? 45;
    const clampedStudents = Math.min(maxStudents, Math.max(minStudents, studentCount));
    const computed = clampedStudents * pkg.price;
    basePrice = Math.max(pkg.minTotal ?? 250000, computed);
  }

  // 2. Add-ons total & extra retouch tracking
  let addonsTotal = 0;
  let extraRetouchCount = 0;

  for (const addon of addons) {
    if (addon.enabled === false) continue;
    if (addon.type === 'toggle' && selectedAddonToggles.includes(addon.id)) {
      addonsTotal += addon.price;
    } else if (addon.type === 'quantity') {
      const qty = Math.max(0, Math.min(addon.maxQty ?? 20, addonQuantities[addon.id] ?? 0));
      addonsTotal += qty * addon.price;
      if (addon.id === 'extra-retouch-basic' || addon.id === 'beauty-pro') {
        extraRetouchCount += qty;
      }
    } else if (addon.type === 'distance') {
      if (distanceTier === 'mid') addonsTotal += 20000;
      if (distanceTier === 'far') addonsTotal += 35000;
    }
  }

  const subtotal = basePrice + addonsTotal;

  // 3. Campaign codes remain authoritative if imported legacy custom data collides.
  const normalizedCode = promoCodeInput.trim().toUpperCase();
  const todayIso = getTodayVnIso();

  let discountAmount = 0;
  let appliedPromoCode: string | null = null;
  let appliedPromoLabel: string | null = null;
  let freeAddonName: string | null = null;

  if (normalizedCode) {
    const matchedCampaign =
      activeCampaign.enabled &&
      activeCampaign.promoCode.trim().toUpperCase() === normalizedCode
        ? activeCampaign
        : undefined;
    const isReservedOtherCampaignCode =
      !matchedCampaign && hasCampaignPromoCodeCollision(normalizedCode, allCampaigns);
    const matchedCustom =
      !matchedCampaign && !isReservedOtherCampaignCode
        ? customPromos.find(
            (p) =>
              p.enabled &&
              p.code.trim().toUpperCase() === normalizedCode &&
              (!p.expiresAt || p.expiresAt >= todayIso),
          )
        : undefined;

    const promoSource = matchedCustom
      ? {
          code: matchedCustom.code.trim().toUpperCase(),
          label: matchedCustom.label,
          discountType: matchedCustom.discountType,
          discountValue: matchedCustom.discountValue,
          freeAddonId: matchedCustom.freeAddonId,
          minOrder: matchedCustom.minOrder,
        }
      : matchedCampaign
        ? {
            code: matchedCampaign.promoCode.trim().toUpperCase(),
            label: matchedCampaign.promoLabel,
            discountType: matchedCampaign.discountType,
            discountValue: matchedCampaign.discountValue,
            freeAddonId: matchedCampaign.freeAddonId,
            minOrder: matchedCampaign.minOrder,
          }
        : null;

    if (promoSource) {
      if (promoSource.discountType === 'free_addon') {
        const targetAddon = addons.find(
          (a) => a.id === promoSource.freeAddonId && a.enabled !== false,
        );
        if (targetAddon) {
          const userSelectedThatAddon =
            (targetAddon.type === 'toggle' && selectedAddonToggles.includes(targetAddon.id)) ||
            (targetAddon.type === 'quantity' && (addonQuantities[targetAddon.id] ?? 0) > 0);
          const subtotalWithoutFreeAddon = userSelectedThatAddon
            ? Math.max(0, subtotal - targetAddon.price)
            : subtotal;
          if (subtotalWithoutFreeAddon >= promoSource.minOrder) {
            appliedPromoCode = promoSource.code;
            appliedPromoLabel = promoSource.label;
            freeAddonName = targetAddon.name;
            discountAmount = userSelectedThatAddon
              ? Math.min(subtotal, targetAddon.price)
              : 0;
          }
        }
      } else if (subtotal >= promoSource.minOrder) {
        appliedPromoCode = promoSource.code;
        appliedPromoLabel = promoSource.label;
        if (promoSource.discountType === 'percent') {
          discountAmount = Math.round(((subtotal * promoSource.discountValue) / 100) / 1000) * 1000;
        } else if (promoSource.discountType === 'fixed') {
          discountAmount = Math.min(subtotal, promoSource.discountValue);
        }
      }
    }
  }

  const totalAmount = Math.max(0, subtotal - discountAmount);
  const depositAmount = calculateDeposit(totalAmount);
  const remainingAmount = Math.max(0, totalAmount - depositAmount);

  // 4. Smart upsell hint for low-margin Solo Basic
  let upsellHint: string | null = null;
  if (pkg.id === 'solo-basic') {
    upsellHint =
      'Gợi ý tiết kiệm: Chỉ thêm 20.000đ lên gói Solo Plus để có thêm 15 phút chụp và +3 ảnh Retouch.';
  } else if (
    activeCampaign.enabled &&
    activeCampaign.promoCode &&
    !appliedPromoCode &&
    subtotal >= activeCampaign.minOrder &&
    activeCampaign.discountValue > 0
  ) {
    upsellHint = `Đơn đủ điều kiện ưu đãi ${activeCampaign.shortName}: Áp ngay mã ${activeCampaign.promoCode} (${activeCampaign.promoLabel}).`;
  }

  return {
    basePrice,
    addonsTotal,
    subtotal,
    discountAmount,
    appliedPromoCode,
    appliedPromoLabel,
    freeAddonName,
    totalAmount,
    depositAmount,
    remainingAmount,
    totalRetouchQuota: pkg.retouchCount + extraRetouchCount,
    upsellHint,
  };
}

/**
 * Checks whether MM-DD lies inside [startMonthDay, endMonthDay], supporting year-wrap ranges like 12-20 -> 01-10.
 */
export function isMonthDayInRange(mmdd: string, start: string, end: string): boolean {
  if (start <= end) {
    return mmdd >= start && mmdd <= end;
  }
  // Wraps across New Year (e.g. 12-20 .. 02-10)
  return mmdd >= start || mmdd <= end;
}

export function resolveActiveSeason(
  campaigns: SeasonalCampaign[],
  mode: 'auto' | 'manual',
  manualSeasonId: SeasonId,
  referenceDate: Date = new Date(),
): SeasonalCampaign {
  const defaultCampaign = campaigns.find((c) => c.id === 'default') ?? campaigns[0];

  if (mode === 'manual') {
    return campaigns.find((c) => c.id === manualSeasonId) ?? defaultCampaign;
  }

  const mmdd = getTodayVnIso(referenceDate).slice(5);

  // Prioritize specific seasonal campaigns over 'default'
  const seasonalMatches = campaigns.filter(
    (c) => c.id !== 'default' && c.enabled && isMonthDayInRange(mmdd, c.startMonthDay, c.endMonthDay),
  );

  if (seasonalMatches.length > 0) {
    // Prefer narrower date window when two festivals overlap (e.g. Valentine overlapping Tet window)
    seasonalMatches.sort((a, b) => {
      const spanA = estimateMonthDaySpan(a.startMonthDay, a.endMonthDay);
      const spanB = estimateMonthDaySpan(b.startMonthDay, b.endMonthDay);
      return spanA - spanB;
    });
    return seasonalMatches[0];
  }

  return defaultCampaign;
}

function estimateMonthDaySpan(start: string, end: string): number {
  const toDayOfYear = (md: string) => {
    const [m, d] = md.split('-').map(Number);
    return (m - 1) * 31 + d;
  };
  const s = toDayOfYear(start);
  const e = toDayOfYear(end);
  return s <= e ? e - s : 372 - s + e;
}

export interface ResolvedSlotStatus {
  slotId: TimeSlotId;
  label: string;
  timeRange: string;
  state: 'available' | 'booked' | 'closed';
  reason?: string;
}

export function resolveDaySlots(
  dateStr: string,
  profile: ScheduleProfile,
  overrides: DateOverride[],
  bookedSlots: BookedSlot[],
): ResolvedSlotStatus[] {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dateObj = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = dateObj.getUTCDay();

  const override = overrides.find((o) => o.date === dateStr);
  let openSlots: TimeSlotId[] = profile.weeklySlots[dayOfWeek] ?? [];
  let closedReason = 'Trùng lịch học / nghỉ định kỳ';

  if (override) {
    if (override.mode === 'closed') {
      openSlots = [];
      closedReason = override.reason || 'Ngày khóa lịch';
    } else if (override.mode === 'open_all') {
      openSlots = ['morning', 'afternoon', 'evening'];
    } else if (override.mode === 'custom') {
      openSlots = override.enabledSlots;
      closedReason = override.reason || 'Khóa ca riêng';
    }
  }

  // Only deposit-confirmed or further-progressed bookings lock public calendar slots
  // (prevents unauthenticated/spam unpaid pending bookings from DoS-ing the studio schedule).
  const activeBookingsOnDate = bookedSlots.filter(
    (b) => b.date === dateStr && b.status !== 'cancelled' && b.status !== 'pending',
  );

  // Check if selected date is in the past or today in Vietnam UTC+7 so already-passed slots are closed
  const todayVn = getTodayVnIso();
  const vnNow = new Date(Date.now() + VN_UTC_OFFSET_MS);
  const vnHour = vnNow.getUTCHours() + vnNow.getUTCMinutes() / 60;
  const SLOT_END_HOURS: Record<TimeSlotId, number> = {
    morning: 10.5,
    afternoon: 17,
    evening: 20.5,
  };

  return TIME_SLOTS.map((slot) => {
    const isBooked = activeBookingsOnDate.some((b) => b.slotId === slot.id);
    if (isBooked) {
      return {
        slotId: slot.id,
        label: slot.label,
        timeRange: slot.timeRange,
        state: 'booked',
        reason: 'Đã có khách đặt',
      };
    }
    if (dateStr < todayVn) {
      return {
        slotId: slot.id,
        label: slot.label,
        timeRange: slot.timeRange,
        state: 'closed',
        reason: 'Ngày chụp đã qua',
      };
    }
    if (dateStr === todayVn && vnHour >= SLOT_END_HOURS[slot.id]) {
      return {
        slotId: slot.id,
        label: slot.label,
        timeRange: slot.timeRange,
        state: 'closed',
        reason: 'Đã qua giờ ca chụp hôm nay',
      };
    }
    if (!openSlots.includes(slot.id)) {
      return {
        slotId: slot.id,
        label: slot.label,
        timeRange: slot.timeRange,
        state: 'closed',
        reason: closedReason,
      };
    }
    return {
      slotId: slot.id,
      label: slot.label,
      timeRange: slot.timeRange,
      state: 'available',
    };
  });
}

export function buildVietQrUrl(
  bank: BankConfig,
  amount: number,
  bookingCode: string,
  prefix: 'COC' | 'TT' = 'COC',
): string {
  const safeAmount = Math.max(0, Math.round(amount));
  const addInfo = encodeURIComponent(`${prefix} ${bookingCode}`);
  const accountName = encodeURIComponent(bank.bankAccountName);
  return `https://img.vietqr.io/image/${encodeURIComponent(bank.bankId)}-${encodeURIComponent(bank.bankAccount)}-compact2.png?amount=${safeAmount}&addInfo=${addInfo}&accountName=${accountName}`;
}

export function resolvePaymentQrUrl(
  bank: BankConfig,
  amount: number,
  bookingCode: string,
  prefix: 'COC' | 'TT' = 'COC',
): string {
  const customQr = bank.qrImageUrl?.trim();
  if (customQr) {
    return customQr;
  }
  return buildVietQrUrl(bank, amount, bookingCode, prefix);
}

export function generateBookingCode(date: Date = new Date()): string {
  const vnIso = getTodayVnIso(date); // YYYY-MM-DD in Vietnam UTC+7
  const yy = vnIso.slice(2, 4);
  const mm = vnIso.slice(5, 7);
  const dd = vnIso.slice(8, 10);
  // 4 unambiguous alphanumeric characters (> 1,000,000 combinations/day) matching `NS[A-Z0-9]{4,16}`
  let suffix = '';
  const randomBytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(randomBytes);
    for (let i = 0; i < 4; i += 1) {
      suffix += BOOKING_CODE_ALPHABET[randomBytes[i] % BOOKING_CODE_ALPHABET.length];
    }
  } else {
    for (let i = 0; i < 4; i += 1) {
      suffix +=
        BOOKING_CODE_ALPHABET[Math.floor(Math.random() * BOOKING_CODE_ALPHABET.length)];
    }
  }
  return `NS${yy}${mm}${dd}${suffix}`;
}

export function generatePin(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint16Array(1);
    crypto.getRandomValues(arr);
    return String(1000 + (arr[0] % 9000));
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

export interface GallerySelectionSummary {
  selectedCount: number;
  includedCount: number;
  extraBasicCount: number;
  extraBeautyProCount: number;
  beautyUpgradeInsideQuotaCount: number;
  surchargeTotal: number;
  retouchBriefText: string;
}

export function calculateGallerySelection(
  photos: GalleryPhoto[],
  retouchQuota: number,
): GallerySelectionSummary {
  const selected = photos.filter((p) => p.selected);
  const selectedCount = selected.length;
  const includedCount = Math.min(selectedCount, retouchQuota);

  // Basic retouch inside quota is free; Beauty Pro inside quota costs +7.000đ upgrade (12k - 5k)
  // Extra photos beyond quota cost +5.000đ (basic) or +12.000đ (beauty_pro)
  let extraBasicCount = 0;
  let extraBeautyProCount = 0;
  let beautyUpgradeInsideQuotaCount = 0;
  let surchargeTotal = 0;

  selected.forEach((photo, idx) => {
    const insideQuota = idx < retouchQuota;
    if (insideQuota) {
      if (photo.tier === 'beauty_pro') {
        beautyUpgradeInsideQuotaCount += 1;
        surchargeTotal += 7000;
      }
    } else {
      if (photo.tier === 'beauty_pro') {
        extraBeautyProCount += 1;
        surchargeTotal += 12000;
      } else {
        extraBasicCount += 1;
        surchargeTotal += 5000;
      }
    }
  });

  const lines = selected.map((p, i) => {
    const tierLabel = p.tier === 'beauty_pro' ? 'Beauty Pro' : 'Cơ bản';
    const tagsStr = p.tags.length > 0 ? `[${p.tags.join(', ')}]` : '[Mặc định Nostaldern]';
    const noteStr = p.note.trim() ? ` — Ghi chú: ${p.note.trim()}` : '';
    return `${i + 1}. ${p.rawFilename} (${tierLabel}) ${tagsStr}${noteStr}`;
  });

  return {
    selectedCount,
    includedCount,
    extraBasicCount,
    extraBeautyProCount,
    beautyUpgradeInsideQuotaCount,
    surchargeTotal,
    retouchBriefText: lines.join('\n'),
  };
}

function sanitizeBatchText(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/[&|<>%^"`!]/g, '')
    .trim();
}

function sanitizeRawFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || '';
  return base.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 120);
}

export function generateRawFilterScripts(bookingCode: string, photos: GalleryPhoto[]): {
  powershell: string;
  python: string;
} {
  const safeCode = bookingCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'DON_CHUP';
  const selected = photos.filter((p) => p.selected);
  const rawList = selected.map((p) => sanitizeRawFilename(p.rawFilename || p.filename)).filter(Boolean);

  const psFiles = rawList.map((f) => `"${f}"`).join(', ');
  const powershell = `# Nostaldern RAW (.CR2/.CR3) Filter Script — Don ${safeCode}
$SourceDir = ".\\RAW_Originals"
$TargetDir = ".\\02_Can_Retouch_${safeCode}"
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
$Files = @(${psFiles})
foreach ($f in $Files) {
  $base = [System.IO.Path]::GetFileNameWithoutExtension($f)
  $candidates = @($f, "$base.CR2", "$base.CR3", "$base.cr2", "$base.cr3")
  $copied = $false
  foreach ($cand in $candidates) {
    $src = Join-Path $SourceDir $cand
    if (Test-Path $src) {
      Copy-Item $src -Destination $TargetDir -Force
      Write-Host "Copied $cand"
      $copied = $true
      break
    }
  }
  if (-not $copied) { Write-Warning "Missing $f" }
}`;

  const pyFiles = rawList.map((f) => `    "${f}",`).join('\n');
  const python = `# Nostaldern RAW (.CR2/.CR3) Filter Script — Don ${safeCode}
import os, shutil

SOURCE_DIR = "./RAW_Originals"
TARGET_DIR = "./02_Can_Retouch_${safeCode}"
os.makedirs(TARGET_DIR, exist_ok=True)

FILES = [
${pyFiles}
]

for filename in FILES:
    stem, _ = os.path.splitext(filename)
    copied = False
    for cand in [filename, f"{stem}.CR2", f"{stem}.CR3", f"{stem}.cr2", f"{stem}.cr3"]:
        src = os.path.join(SOURCE_DIR, cand)
        if os.path.exists(src):
            shutil.copy2(src, os.path.join(TARGET_DIR, cand))
            print(f"Copied {cand}")
            copied = True
            break
    if not copied:
        print(f"Missing {filename}")`;

  return { powershell, python };
}

export function generateDppLaunchBat(
  bookingCode: string,
  photos: GalleryPhoto[],
  options?: {
    customDppPath?: string;
    rawRootFolder?: string;
    customerName?: string;
  },
): string {
  const safeCode = bookingCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'DON_CHUP';
  const safeCustomer = sanitizeBatchText(options?.customerName || 'Khach hang');
  const safeDppPath = sanitizeBatchText(
    options?.customDppPath || 'C:\\Program Files\\Canon\\Digital Photo Professional 4\\DPP4.exe',
  );
  const safeRawFolder = sanitizeBatchText(options?.rawRootFolder || '');

  const selected = photos.filter((p) => p.selected);
  const targetPhotos = selected.length > 0 ? selected : photos;
  const stems = Array.from(
    new Set(
      targetPhotos
        .map((p) => sanitizeRawFilename(p.rawFilename || p.filename))
        .filter(Boolean)
        .map((f) => f.replace(/\.[^.]+$/, '')),
    ),
  );

  const briefLines = selected.map((p, idx) => {
    const tierLabel = p.tier === 'beauty_pro' ? 'Beauty Pro' : 'Co ban';
    const tags = p.tags.length > 0 ? `[${sanitizeBatchText(p.tags.join(', '))}]` : '[Mac dinh]';
    const note = p.note.trim() ? ` - Ghi chu: ${sanitizeBatchText(p.note)}` : '';
    return `${idx + 1}. ${sanitizeRawFilename(p.rawFilename || p.filename)} (${tierLabel}) ${tags}${note}`;
  });

  const copyCommands =
    stems.length > 0
      ? stems
          .map(
            (stem) =>
              `if exist "%SRC_DIR%\\${stem}.CR2" (copy /Y "%SRC_DIR%\\${stem}.CR2" "%OUT_DIR%\\" >nul & set /a COPIED+=1) else if exist "%SRC_DIR%\\${stem}.CR3" (copy /Y "%SRC_DIR%\\${stem}.CR3" "%OUT_DIR%\\" >nul & set /a COPIED+=1) else if exist "%SRC_DIR%\\${stem}.JPG" (copy /Y "%SRC_DIR%\\${stem}.JPG" "%OUT_DIR%\\" >nul & set /a COPIED+=1) else (echo [THIEU] ${stem}.CR2/.CR3)`,
          )
          .join('\r\n')
      : 'echo Khong co danh sach file chon cu the, se mo thang thu muc RAW goc.';

  const briefCommands =
    briefLines.length > 0
      ? briefLines.map((line) => `>> "%BRIEF_FILE%" echo ${line}`).join('\r\n')
      : '>> "%BRIEF_FILE%" echo Khach chua de lai ghi chu retouch rieng.';

  const sourceLine = safeRawFolder
    ? `set "SRC_DIR=${safeRawFolder}"`
    : 'set "SRC_DIR=%~dp0"';

  return [
    '@echo off',
    'chcp 65001 >nul',
    `title Nostaldern x Canon DPP 4 — Don ${safeCode}`,
    'echo ============================================================',
    `echo   NOSTALDERN CANON DPP 4 LAUNCHER — DON ${safeCode}`,
    `echo   Khach hang: ${safeCustomer}`,
    'echo ============================================================',
    sourceLine,
    'if "%SRC_DIR:~-1%"=="\\" set "SRC_DIR=%SRC_DIR:~0,-1%"',
    `set "OUT_DIR=%SRC_DIR%\\02_Can_Retouch_${safeCode}"`,
    'if not exist "%OUT_DIR%" mkdir "%OUT_DIR%"',
    'set /a COPIED=0',
    '',
    'echo Dang loc anh khach chon (.CR2 / .CR3) vao %OUT_DIR% ...',
    copyCommands,
    '',
    'set "BRIEF_FILE=%OUT_DIR%\\YEU_CAU_RETOUCH.txt"',
    `> "%BRIEF_FILE%" echo NOSTALDERN PHIEU RETOUCH — DON ${safeCode} (${safeCustomer})`,
    '>> "%BRIEF_FILE%" echo ============================================================',
    briefCommands,
    'echo Da sao chep %COPIED% file va tao phieu YEU_CAU_RETOUCH.txt.',
    '',
    'set "DPP_EXE="',
    `if exist "${safeDppPath}" set "DPP_EXE=${safeDppPath}"`,
    'if not defined DPP_EXE if exist "C:\\Program Files\\Canon\\Digital Photo Professional 4\\DPP4.exe" set "DPP_EXE=C:\\Program Files\\Canon\\Digital Photo Professional 4\\DPP4.exe"',
    'if not defined DPP_EXE if exist "C:\\Program Files (x86)\\Canon\\Digital Photo Professional 4\\DPP4.exe" set "DPP_EXE=C:\\Program Files (x86)\\Canon\\Digital Photo Professional 4\\DPP4.exe"',
    '',
    'if defined DPP_EXE (',
    '  echo Dang mo Canon Digital Photo Professional 4...',
    '  start "" "%DPP_EXE%" "%OUT_DIR%"',
    ') else (',
    '  echo [CHUA TIM THAY DPP4.exe] Dang mo thu muc ket qua bang Explorer...',
    '  explorer "%OUT_DIR%"',
    ')',
    'timeout /t 3 >nul',
  ].join('\r\n');
}

export function detectInAppBrowser(userAgent: string): string | null {
  const ua = userAgent || '';
  if (/Zalo/i.test(ua)) return 'Zalo';
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/TikTok|BytedanceWebview|Musical_ly/i.test(ua)) return 'TikTok';
  return null;
}

export function getUpcomingDates(startDate: Date = new Date(), daysCount = 21): string[] {
  const [year, month, day] = getTodayVnIso(startDate).split('-').map(Number);
  const list: string[] = [];
  for (let i = 0; i < daysCount; i += 1) {
    const d = new Date(Date.UTC(year, month - 1, day + i));
    list.push(d.toISOString().slice(0, 10));
  }
  return list;
}

export function formatDateVi(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  return `${weekdays[dt.getDay()]}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}
