import {
  CalendarDays,
  Check,
  Copy,
  Download,
  MapPin,
  Minus,
  Palette,
  Plus,
  Sun,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { SeasonThemeTokens, TimeSlotId } from '../types/studio';
import { PhotoTonePreset } from '../utils/bookingNotes';
import {
  buildShootPlanShareText,
  calculateSplitPerPerson,
  exportShootPlanPng,
  resolveShootPlanTip,
  ShootPlanData,
} from '../utils/shootPlanCanvas';
import { formatVnd } from '../utils/studioLogic';

export interface ShootPlanCardProps {
  brandName: string;
  seasonName: string;
  packageName: string;
  retouchQuota: number;
  dateLabel: string;
  slotId: TimeSlotId | '';
  slotLabel: string;
  location: string;
  presetSpotTip: { area?: string; bestTime: string; outfitTip: string } | null;
  selectedTone: PhotoTonePreset | null;
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;
  defaultPeopleCount: number;
  appliedPromoCode: string | null;
  discountAmount: number;
  zaloPhone: string;
  tiktokHandle: string;
  region: string;
  seasonTheme: SeasonThemeTokens;
}

/**
 * Purely presentational "Kế hoạch buổi chụp Nostaldern" contact sheet card.
 * Receives authoritative quote, schedule, spot tip, and tone props from parent;
 * never recalculates pricing or calendar availability.
 */
export function ShootPlanCard({
  brandName,
  seasonName,
  packageName,
  retouchQuota,
  dateLabel,
  slotId,
  slotLabel,
  location,
  presetSpotTip,
  selectedTone,
  totalAmount,
  depositAmount,
  remainingAmount,
  defaultPeopleCount,
  appliedPromoCode,
  discountAmount,
  zaloPhone,
  tiktokHandle,
  region,
  seasonTheme,
}: ShootPlanCardProps) {
  const [splitCount, setSplitCount] = useState<number>(Math.max(1, defaultPeopleCount));
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [previewPngUrl, setPreviewPngUrl] = useState<string | null>(null);
  const planFingerprint = JSON.stringify({
    brandName,
    seasonName,
    packageName,
    retouchQuota,
    dateLabel,
    slotId,
    slotLabel,
    location,
    presetSpotTip,
    selectedTone,
    totalAmount,
    depositAmount,
    remainingAmount,
    splitCount,
    appliedPromoCode,
    discountAmount,
    zaloPhone,
    tiktokHandle,
    region,
    seasonTheme,
  });
  const currentPlanFingerprintRef = useRef(planFingerprint);
  currentPlanFingerprintRef.current = planFingerprint;

  useEffect(() => {
    setSplitCount(Math.max(1, Math.min(60, Math.round(defaultPeopleCount || 1))));
  }, [defaultPeopleCount]);

  // Clear previously exported PNG preview whenever any plan input changes so mobile users never save a stale card
  useEffect(() => {
    setPreviewPngUrl(null);
    setExportNotice(null);
  }, [planFingerprint]);

  const resolvedLocation = location.trim() || 'Chưa nhập địa điểm (Châu Thành / Long Xuyên)';
  const tip = resolveShootPlanTip(presetSpotTip, slotId);
  const perPerson = calculateSplitPerPerson(totalAmount, splitCount);

  const planData: ShootPlanData = {
    brandName,
    seasonName,
    packageName,
    retouchQuota,
    dateLabel,
    slotLabel,
    locationLabel: resolvedLocation,
    tip,
    tone: selectedTone,
    totalAmount,
    depositAmount,
    remainingAmount,
    splitCount,
    appliedPromoCode,
    discountAmount,
    zaloPhone,
    tiktokHandle,
    region,
    theme: seasonTheme,
  };

  const handleCopyZalo = async () => {
    const text = buildShootPlanShareText(planData);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setExportNotice(null);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setExportNotice('Trình duyệt không hỗ trợ copy tự động — bạn có thể lưu ảnh kế hoạch PNG bên cạnh.');
    }
  };

  const handleDownloadPng = async () => {
    if (exporting) return;
    setExporting(true);
    setExportNotice(null);
    try {
      const requestedFingerprint = planFingerprint;
      const res = await exportShootPlanPng(
        planData,
        () => currentPlanFingerprintRef.current === requestedFingerprint,
      );
      if (res.cancelled) return;
      if (res.ok) {
        setExportNotice('Đã lưu ảnh kế hoạch (PNG)! Nếu đang mở trong Zalo/TikTok, nhấn giữ ảnh xem trước bên dưới để lưu.');
        if (res.dataUrl) {
          setPreviewPngUrl(res.dataUrl);
        }
      } else if (res.dataUrl) {
        setPreviewPngUrl(res.dataUrl);
        setExportNotice('Nhấn giữ ảnh xem trước bên dưới để lưu về máy.');
      } else {
        setExportNotice('Không thể xuất ảnh PNG trên trình duyệt này. Hãy dùng nút Copy gửi nhóm Zalo.');
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      id="shoot-plan-card"
      className="mt-5 scroll-mt-24 overflow-hidden rounded-2xl border border-hairline bg-canvas"
    >
      {/* Analog Contact Sheet Mini Header */}
      <div className="flex items-center justify-between gap-2 border-b border-hairline bg-subtle/70 px-4 py-2.5">
        <div className="min-w-0">
          <p className="font-mono-num text-[10px] font-bold tracking-[0.14em] text-season uppercase">
            Analog Sheet · Kế hoạch buổi chụp
          </p>
          <h4 className="truncate font-editorial text-base font-semibold text-ink">
            {packageName}
          </h4>
        </div>
        <span className="font-mono-num shrink-0 rounded-md border border-hairline bg-surface px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
          {retouchQuota} retouch
        </span>
      </div>

      {/* Structured Plan Details */}
      <div className="space-y-3 p-4 text-xs">
        <div className="grid grid-cols-1 gap-2.5">
          <div className="flex items-start gap-2.5">
            <CalendarDays className="mt-0.5 h-3.5 w-3.5 shrink-0 text-season" />
            <div className="min-w-0">
              <p className="text-[11px] text-ink-muted">Ngày &amp; ca chụp</p>
              <p className="font-medium text-ink">
                <span className="font-mono-num font-semibold">{dateLabel}</span> · {slotLabel}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-season" />
            <div className="min-w-0">
              <p className="text-[11px] text-ink-muted">Địa điểm dự kiến</p>
              <p className="break-words font-medium text-ink">{resolvedLocation}</p>
            </div>
          </div>

          {/* Light hour & Outfit tip (Preset vs General Slot Fallback) */}
          <div className="rounded-xl border border-hairline bg-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                <Sun className="h-3.5 w-3.5 text-season" />
                Ánh sáng đẹp &amp; Outfit
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  tip.isPreset
                    ? 'bg-season-soft text-season'
                    : 'bg-subtle text-ink-secondary'
                }`}
              >
                {tip.sourceLabel}
              </span>
            </div>
            <p className="mt-1.5 leading-relaxed text-ink-secondary">
              <strong className="text-ink">Giờ đẹp:</strong> {tip.bestTime}
            </p>
            <p className="mt-0.5 leading-relaxed text-ink-secondary">
              <strong className="text-ink">Outfit:</strong> {tip.outfitTip}
            </p>
          </div>

          {/* Selected Color Tone */}
          {selectedTone && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-season/30 bg-season-soft px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <Palette className="h-3.5 w-3.5 shrink-0 text-season" />
                <div className="min-w-0">
                  <p className="text-[10px] font-medium text-ink-muted">Tone màu chọn</p>
                  <p className="truncate text-xs font-semibold text-ink">{selectedTone.label}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
                {selectedTone.swatches.map((hex, i) => (
                  <span
                    key={`${selectedTone.id}_sw_${i}`}
                    className="h-3.5 w-3.5 rounded-full border border-black/15 dark:border-white/20"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Totals + Split-Bill Calculator (Display-Only Division of Authoritative Total) */}
        <div className="rounded-xl border border-hairline bg-surface p-3.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-ink-muted">Tổng · Cọc giữ lịch</span>
            <span className="font-mono-num font-semibold text-ink">
              {formatVnd(totalAmount)} ·{' '}
              <span className="text-season">cọc {formatVnd(depositAmount)}</span>
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5">
            <div className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-season" />
              <span className="text-xs font-semibold text-ink">Chia đầu người</span>
              <div className="ml-1 inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas p-0.5">
                <button
                  type="button"
                  onClick={() => setSplitCount((c) => Math.max(1, c - 1))}
                  aria-label="Giảm số bạn chia tiền"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-ink transition-colors hover:bg-subtle"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="font-mono-num min-w-[26px] text-center text-xs font-bold text-ink">
                  {splitCount}
                </span>
                <button
                  type="button"
                  onClick={() => setSplitCount((c) => Math.min(60, c + 1))}
                  aria-label="Tăng số bạn chia tiền"
                  className="flex h-6 w-6 items-center justify-center rounded-md text-ink transition-colors hover:bg-subtle"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="text-right">
              <p className="font-mono-num text-sm font-bold text-season">
                {splitCount > 1 ? `~${formatVnd(perPerson)}` : formatVnd(totalAmount)}
                <span className="text-[11px] font-medium text-ink-muted"> / bạn</span>
              </p>
            </div>
          </div>
        </div>

        {/* 2 Shared Actions: Copy Zalo + Save PNG */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void handleCopyZalo()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-surface px-3 py-2.5 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 shrink-0 text-season" />
                <span>Đã chép gửi Zalo!</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 shrink-0 text-season" />
                <span>Copy gửi nhóm Zalo</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleDownloadPng()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-season px-3 py-2.5 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5 shrink-0" />
            <span>{exporting ? 'Đang vẽ PNG...' : 'Lưu ảnh kế hoạch (PNG)'}</span>
          </button>
        </div>

        {exportNotice && (
          <p role="status" className="text-[11px] leading-relaxed text-ink-secondary">
            {exportNotice}
          </p>
        )}

        {previewPngUrl && (
          <div className="rounded-xl border border-hairline bg-surface p-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-ink-muted">
              <span>Ảnh kế hoạch vừa tạo (nhấn giữ để lưu trên điện thoại)</span>
              <button
                type="button"
                onClick={() => setPreviewPngUrl(null)}
                className="font-semibold text-season hover:underline"
              >
                Ẩn
              </button>
            </div>
            <img
              src={previewPngUrl}
              alt={`Ảnh kế hoạch buổi chụp ${packageName}`}
              className="mx-auto max-h-64 w-auto rounded-lg border border-hairline object-contain"
            />
          </div>
        )}
      </div>
    </div>
  );
}
