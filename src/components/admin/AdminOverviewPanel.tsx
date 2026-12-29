import {
  AlertCircle,
  CalendarCog,
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  FileText,
  FolderOpen,
  ImagePlus,
  Link2,
  Palette,
  PauseCircle,
  PlusCircle,
  Rocket,
  SlidersHorizontal,
  Tag,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import {
  AddonItem,
  BookingRecord,
  CustomPromoCode,
  DateOverride,
  GalleryRecord,
  PhotoPackage,
  PortfolioItem,
  ScheduleProfile,
  SeasonalCampaign,
  SeasonId,
  SiteContent,
  StudioSettings,
} from '../../types/studio';
import { getPublicWebOrigin } from '../../utils/appMode';
import { downloadBookingIcs } from '../../utils/calendarExport';
import { downloadAgreementPdf } from '../../utils/pdfAgreement';
import { formatDateVi, formatVnd, getTodayVnIso } from '../../utils/studioLogic';

export type AdminSectionId =
  | 'overview'
  | 'chat'
  | 'ai_studio'
  | 'photos'
  | 'promos'
  | 'pricing'
  | 'site'
  | 'seasons'
  | 'schedule'
  | 'kanban'
  | 'gallery_raw'
  | 'qr_bank'
  | 'system_update';

interface AdminOverviewPanelProps {
  settings: StudioSettings;
  siteContent: SiteContent;
  portfolio: PortfolioItem[];
  customPromos: CustomPromoCode[];
  packages: PhotoPackage[];
  addons: AddonItem[];
  campaigns: SeasonalCampaign[];
  activeCampaign: SeasonalCampaign;
  activeProfile: ScheduleProfile;
  dateOverrides: DateOverride[];
  bookings: BookingRecord[];
  galleries: GalleryRecord[];
  onNavigateTab: (tab: AdminSectionId) => void;
  onOpenManualBooking: () => void;
  onOpenGalleryCode: (bookingCode: string) => void;
  onUpdateSettings: (next: StudioSettings) => void;
  onUpdateSiteContent: (next: SiteContent) => void;
  onUpdateBooking: (updated: BookingRecord) => void;
  onPreviewSeasonOnHome: (seasonId: SeasonId) => void;
  onImportFullBackup: (backup: Record<string, unknown>) => boolean;
}

export function AdminOverviewPanel({
  settings,
  siteContent,
  portfolio,
  customPromos,
  packages,
  addons,
  campaigns,
  activeCampaign,
  activeProfile,
  dateOverrides,
  bookings,
  galleries,
  onNavigateTab,
  onOpenManualBooking,
  onOpenGalleryCode,
  onUpdateSettings,
  onUpdateSiteContent,
  onUpdateBooking,
  onPreviewSeasonOnHome,
  onImportFullBackup,
}: AdminOverviewPanelProps) {
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [copiedUrlKey, setCopiedUrlKey] = useState<'public' | 'admin' | null>(null);

  const activeBookings = bookings.filter((b) => b.status !== 'cancelled');
  const pendingBookings = activeBookings.filter((b) => b.status === 'pending');
  const totalProjected = activeBookings.reduce((sum, b) => sum + b.totalAmount, 0);
  const totalPaid = activeBookings.reduce((sum, b) => sum + b.paidAmount, 0);
  const activePromosCount = customPromos.filter((p) => p.enabled).length;
  const visiblePackagesCount = packages.filter((p) => p.enabled !== false).length;

  const recentBookings = [...activeBookings]
    .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
    .slice(0, 5);

  // Current month (Vietnam UTC+7) revenue & top-package insights
  const currentMonthPrefix = getTodayVnIso().slice(0, 7); // YYYY-MM
  const monthLabel = `${currentMonthPrefix.slice(5, 7)}/${currentMonthPrefix.slice(0, 4)}`;
  const monthBookings = activeBookings.filter(
    (b) => (b.date || b.createdAtIso || '').slice(0, 7) === currentMonthPrefix,
  );
  const monthProjected = monthBookings.reduce((sum, b) => sum + b.totalAmount, 0);
  const monthPaid = monthBookings.reduce((sum, b) => sum + b.paidAmount, 0);
  const packageCountMap = new Map<string, number>();
  const slotCountMap = new Map<string, number>();
  for (const b of monthBookings) {
    const cleanPkg = (b.packageName || 'Khác').split(' (')[0].trim();
    packageCountMap.set(cleanPkg, (packageCountMap.get(cleanPkg) ?? 0) + 1);
    slotCountMap.set(b.slotId, (slotCountMap.get(b.slotId) ?? 0) + 1);
  }
  const topPackages = Array.from(packageCountMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  const SLOT_NAMES: Record<string, string> = {
    morning: 'Ca Sáng',
    afternoon: 'Ca Chiều',
    evening: 'Ca Tối',
  };
  const topSlotEntry = Array.from(slotCountMap.entries()).sort((a, b) => b[1] - a[1])[0];

  const launchChecklist = [
    {
      id: 'photos',
      done: Boolean(siteContent.heroCoverUrl?.trim()) && portfolio.length >= 3,
      label: 'Ảnh bìa Hero & bộ ảnh mẫu Portfolio',
      detail:
        portfolio.length >= 3
          ? `Đã có ảnh bìa & ${portfolio.length} ảnh mẫu`
          : `Hiện có ${portfolio.length} ảnh — nên có ít nhất 3 ảnh mẫu`,
      tab: 'photos' as AdminSectionId,
    },
    {
      id: 'bank',
      done: Boolean(settings.bank.bankAccount?.trim()) && Boolean(settings.bank.bankAccountName?.trim()),
      label: 'Tài khoản ngân hàng & mã VietQR',
      detail: settings.bank.bankAccount?.trim()
        ? `${settings.bank.bankName || settings.bank.bankId} · ${settings.bank.bankAccount}`
        : 'Chưa điền số tài khoản nhận cọc',
      tab: 'qr_bank' as AdminSectionId,
    },
    {
      id: 'contact',
      done: Boolean(siteContent.zaloPhone?.trim()) && Boolean(siteContent.region?.trim()),
      label: 'Số Zalo liên hệ & Khu vực chụp',
      detail: `${siteContent.zaloPhone || 'Chưa có SĐT'} · ${siteContent.region || 'Chưa có khu vực'}`,
      tab: 'site' as AdminSectionId,
    },
    {
      id: 'pricing',
      done: visiblePackagesCount > 0,
      label: 'Bảng giá & gói chụp đang mở bán',
      detail: `${visiblePackagesCount} gói chụp đang hiển thị ngoài trang khách`,
      tab: 'pricing' as AdminSectionId,
    },
  ];
  const readyCount = launchChecklist.filter((item) => item.done).length;

  const handleCopyStudioUrl = (kind: 'public' | 'admin') => {
    const publicOrigin = getPublicWebOrigin();
    const adminOrigin =
      typeof window !== 'undefined' ? window.location.origin : publicOrigin;
    const targetUrl = kind === 'admin' ? `${adminOrigin}/?mode=admin` : `${publicOrigin}/`;
    try {
      void navigator.clipboard.writeText(targetUrl);
      setCopiedUrlKey(kind);
      window.setTimeout(() => setCopiedUrlKey(null), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleExportBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 2,
      settings,
      siteContent,
      portfolio,
      customPromos,
      packages,
      addons,
      campaigns,
      overrides: dateOverrides,
      bookings,
      galleries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nostaldern-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBackupMessage('Đã tải tệp sao lưu toàn bộ cấu hình & đơn hàng (.json).');
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const ok = onImportFullBackup(parsed);
      setBackupMessage(
        ok
          ? 'Đã khôi phục toàn bộ cấu hình từ tệp sao lưu thành công.'
          : 'Tệp JSON không đúng định dạng sao lưu của Nostaldern.',
      );
    } catch {
      setBackupMessage('Không thể đọc tệp JSON. Vui lòng chọn đúng tệp sao lưu.');
    }
  };

  const showBanner = siteContent.showSeasonalBanner !== false;
  const showPortfolio = siteContent.showPortfolio !== false;
  const bookingPaused = siteContent.bookingPaused === true;

  return (
    <div className="space-y-6">
      {/* 1. 4 Real Studio Metrics Strip */}
      <div className="grid grid-cols-1 divide-y divide-[var(--border-hairline)] rounded-2xl border border-hairline bg-surface sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Doanh thu dự kiến</p>
          <p className="font-mono-num mt-1.5 text-2xl font-bold text-ink">
            {formatVnd(totalProjected)}
          </p>
          <p className="font-mono-num mt-1 text-xs text-ink-secondary">
            Đã thu cọc: <strong className="text-season">{formatVnd(totalPaid)}</strong>
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Đơn đặt lịch</p>
          <p className="font-mono-num mt-1.5 text-2xl font-bold text-ink">
            {activeBookings.length} đơn
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            {pendingBookings.length > 0 ? (
              <span className="font-semibold text-amber-600 dark:text-amber-400">
                {pendingBookings.length} đơn chờ duyệt cọc
              </span>
            ) : (
              'Tất cả đơn đã xác nhận'
            )}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Nội dung đang mở</p>
          <p className="font-mono-num mt-1.5 text-2xl font-bold text-ink">
            {portfolio.length} ảnh · {activePromosCount} mã
          </p>
          <p className="font-mono-num mt-1 text-xs text-ink-secondary">
            {visiblePackagesCount}/{packages.length} gói chụp đang bán
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Giao diện &amp; Lịch học</p>
          <p className="mt-1.5 truncate text-base font-bold text-season">
            {activeCampaign.shortName}
          </p>
          <p className="mt-1 truncate text-xs text-ink-secondary">{activeProfile.academicYear}</p>
        </div>
      </div>

      {/* 1B. Pre-Launch Readiness Checklist & 1-Click Share Links */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <p className="font-mono-num flex items-center gap-1.5 text-[11px] font-semibold text-season">
              <Rocket className="h-3.5 w-3.5" />
              SẴN SÀNG XUẤT BẢN · {readyCount}/{launchChecklist.length} HẠNG MỤC HOÀN TẤT
            </p>
            <h2 className="mt-1 text-base font-semibold text-ink">
              Kiểm tra nhanh trước khi gửi link cho khách
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleCopyStudioUrl('public')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-season px-3.5 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
            >
              {copiedUrlKey === 'public' ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedUrlKey === 'public' ? 'Đã chép link Web Khách' : 'Chép link Web Khách'}
            </button>
            <button
              type="button"
              onClick={() => handleCopyStudioUrl('admin')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs font-semibold text-ink hover:bg-subtle"
            >
              {copiedUrlKey === 'admin' ? (
                <Check className="h-3.5 w-3.5 text-season" />
              ) : (
                <Link2 className="h-3.5 w-3.5 text-season" />
              )}
              {copiedUrlKey === 'admin' ? 'Đã chép link Admin' : 'Chép link Admin Online'}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {launchChecklist.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigateTab(item.tab)}
              className="flex items-start justify-between gap-3 rounded-xl border border-hairline bg-canvas p-3.5 text-left transition-colors hover:border-season/60"
            >
              <div className="flex items-start gap-2.5">
                {item.done ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                )}
                <div>
                  <p className="text-xs font-semibold text-ink">{item.label}</p>
                  <p className="mt-0.5 text-[11px] text-ink-muted">{item.detail}</p>
                </div>
              </div>
              <span className="shrink-0 text-[11px] font-semibold text-season">Kiểm tra</span>
            </button>
          ))}
        </div>
      </div>

      {/* 2. Quick Actions Grid (6 Direct Power Shortcuts) */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">Thao tác quản trị nhanh</h2>
          <span className="text-xs text-ink-muted">
            Chọn nhanh chức năng thường dùng để chỉnh sửa tức thì
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <button
            type="button"
            onClick={() => onNavigateTab('photos')}
            className="flex items-start gap-3 rounded-xl border border-hairline bg-canvas p-4 text-left transition-colors hover:border-season/60"
          >
            <ImagePlus className="mt-0.5 h-5 w-5 shrink-0 text-season" />
            <div>
              <p className="text-sm font-semibold text-ink">Đăng ảnh bìa &amp; Portfolio</p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Tải từ máy hoặc dán link Google Drive
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenManualBooking}
            className="flex items-start gap-3 rounded-xl border border-hairline bg-canvas p-4 text-left transition-colors hover:border-season/60"
          >
            <PlusCircle className="mt-0.5 h-5 w-5 shrink-0 text-season" />
            <div>
              <p className="text-sm font-semibold text-ink">Tạo đơn thủ công (Khách Zalo)</p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Tự khóa ca lịch &amp; sinh mã Gallery
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('promos')}
            className="flex items-start gap-3 rounded-xl border border-hairline bg-canvas p-4 text-left transition-colors hover:border-season/60"
          >
            <Tag className="mt-0.5 h-5 w-5 shrink-0 text-season" />
            <div>
              <p className="text-sm font-semibold text-ink">Tạo &amp; bật/tắt mã giảm giá</p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Giảm tiền, giảm % hoặc tặng dịch vụ
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('pricing')}
            className="flex items-start gap-3 rounded-xl border border-hairline bg-canvas p-4 text-left transition-colors hover:border-season/60"
          >
            <SlidersHorizontal className="mt-0.5 h-5 w-5 shrink-0 text-season" />
            <div>
              <p className="text-sm font-semibold text-ink">Chỉnh bảng giá &amp; gói chụp</p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Đổi giá, thêm gói mới hoặc ẩn gói
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('schedule')}
            className="flex items-start gap-3 rounded-xl border border-hairline bg-canvas p-4 text-left transition-colors hover:border-season/60"
          >
            <CalendarCog className="mt-0.5 h-5 w-5 shrink-0 text-season" />
            <div>
              <p className="text-sm font-semibold text-ink">Lịch năm học &amp; Khóa ngày thi</p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Đổi ca nhận chụp theo kỳ học mới
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('site')}
            className="flex items-start gap-3 rounded-xl border border-hairline bg-canvas p-4 text-left transition-colors hover:border-season/60"
          >
            <FileText className="mt-0.5 h-5 w-5 shrink-0 text-season" />
            <div>
              <p className="text-sm font-semibold text-ink">Sửa Điều khoản &amp; Minh bạch</p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Chỉnh quy định cọc, Zalo, TikTok, Logo
              </p>
            </div>
          </button>
        </div>
      </div>

      {/* 3. Live Website Controls + Instant Season Switcher */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Live Website Visibility & Booking Pause Switches */}
        <div className="rounded-2xl border border-hairline bg-surface p-6 lg:col-span-7">
          <div className="flex items-baseline justify-between gap-2 border-b border-hairline pb-3">
            <h2 className="text-base font-semibold text-ink">Quyền bật / tắt trực tiếp trên Web</h2>
            <span className="font-mono-num text-[11px] text-season">Áp dụng tức thì</span>
          </div>

          <div className="mt-3 divide-y divide-[var(--border-hairline)] text-sm">
            <label className="flex cursor-pointer items-center justify-between gap-4 py-3.5">
              <div>
                <p className="font-medium text-ink">Thanh khuyến mãi mùa lễ đầu trang</p>
                <p className="text-xs text-ink-muted">
                  Hiện dải ưu đãi và nút nhảy nhanh đến bảng giá ngay dưới thanh menu.
                </p>
              </div>
              <input
                type="checkbox"
                checked={showBanner}
                onChange={(e) =>
                  onUpdateSiteContent({ ...siteContent, showSeasonalBanner: e.target.checked })
                }
                className="h-5 w-5 shrink-0 accent-[var(--accent-season)]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-4 py-3.5">
              <div>
                <p className="font-medium text-ink">Hiển thị mục Portfolio (Selected Works)</p>
                <p className="text-xs text-ink-muted">
                  Có thể tạm ẩn nếu bạn đang chuẩn bị bộ ảnh mới, sau đó bật lại bằng 1 chạm.
                </p>
              </div>
              <input
                type="checkbox"
                checked={showPortfolio}
                onChange={(e) =>
                  onUpdateSiteContent({ ...siteContent, showPortfolio: e.target.checked })
                }
                className="h-5 w-5 shrink-0 accent-[var(--accent-season)]"
              />
            </label>

            <div className="py-3.5">
              <label className="flex cursor-pointer items-center justify-between gap-4">
                <div>
                  <p className="flex items-center gap-1.5 font-medium text-ink">
                    <PauseCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    Tạm ngưng nhận đặt lịch online
                  </p>
                  <p className="text-xs text-ink-muted">
                    Bật khi vào tuần thi hoặc bận dài ngày — khách vẫn xem bảng giá nhưng không gửi
                    đơn mới.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={bookingPaused}
                  onChange={(e) =>
                    onUpdateSiteContent({ ...siteContent, bookingPaused: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[var(--accent-season)]"
                />
              </label>

              {bookingPaused && (
                <div className="mt-3">
                  <label
                    htmlFor="booking-paused-msg"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Thông báo hiển thị cho khách khi tạm ngưng:
                  </label>
                  <textarea
                    id="booking-paused-msg"
                    rows={2}
                    value={siteContent.bookingPausedMessage || ''}
                    onChange={(e) =>
                      onUpdateSiteContent({
                        ...siteContent,
                        bookingPausedMessage: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Instant Season Switcher + Full Backup/Restore */}
        <div className="flex flex-col justify-between gap-6 lg:col-span-5">
          <div className="rounded-2xl border border-hairline bg-surface p-6">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Palette className="h-4 w-4 text-season" />
              <span>Đổi nhanh Giao diện Mùa lễ</span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Đang bật: <strong className="text-ink">{activeCampaign.name}</strong>
            </p>

            <div className="mt-3 space-y-2.5">
              <select
                aria-label="Chọn nhanh chế độ mùa lễ"
                value={settings.seasonMode === 'auto' ? '__auto__' : settings.manualSeasonId}
                onChange={(e) => {
                  if (e.target.value === '__auto__') {
                    onUpdateSettings({ ...settings, seasonMode: 'auto' });
                  } else {
                    onUpdateSettings({
                      ...settings,
                      seasonMode: 'manual',
                      manualSeasonId: e.target.value as SeasonId,
                    });
                  }
                }}
                className="w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink"
              >
                <option value="__auto__">Tự động theo lịch năm hiện tại</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    Ép bật: {c.shortName} ({c.promoCode || 'Mặc định'})
                  </option>
                ))}
              </select>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onPreviewSeasonOnHome(activeCampaign.id)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-season px-3 py-2 text-xs font-semibold"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Xem ngoài web
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('seasons')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                >
                  Sửa màu/chữ
                </button>
              </div>
            </div>
          </div>

          {/* Backup & Restore JSON */}
          <div className="rounded-2xl border border-hairline bg-surface p-6">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <FileJson className="h-4 w-4 text-season" />
              <span>Sao lưu &amp; Khôi phục toàn bộ Web</span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Xuất file dự phòng toàn bộ bảng giá, mã giảm, ảnh, điều khoản &amp; đơn hàng.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle"
              >
                <Download className="h-3.5 w-3.5" />
                Tải sao lưu (.json)
              </button>
              <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle">
                <Upload className="h-3.5 w-3.5" />
                Khôi phục file
                <input
                  type="file"
                  accept="application/json"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleImportFile(file);
                  }}
                />
              </label>
            </div>
            {backupMessage && (
              <p className="mt-2 text-xs font-medium text-season">{backupMessage}</p>
            )}
          </div>
        </div>
      </div>

      {/* Monthly Revenue & Top Packages Summary */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Thống kê nhanh tháng {monthLabel}
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Tổng hợp các đơn không hủy có lịch chụp hoặc ngày tạo trong tháng {monthLabel}.
            </p>
          </div>
          <span className="font-mono-num rounded-full bg-season-soft px-3 py-1 text-xs font-semibold text-season">
            {monthBookings.length} đơn tháng này
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-hairline bg-canvas p-4">
            <p className="text-[11px] font-medium text-ink-muted">Doanh thu dự kiến tháng</p>
            <p className="mt-1 font-mono-num text-xl font-bold text-ink">
              {formatVnd(monthProjected)}
            </p>
            <p className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">
              Đã thu thực tế: <strong>{formatVnd(monthPaid)}</strong>
            </p>
          </div>

          <div className="rounded-xl border border-hairline bg-canvas p-4">
            <p className="text-[11px] font-medium text-ink-muted">Gói bán chạy nhất</p>
            {topPackages.length === 0 ? (
              <p className="mt-1 text-xs text-ink-muted">Chưa có đơn tháng này</p>
            ) : (
              <ul className="mt-1.5 space-y-1 text-xs text-ink">
                {topPackages.map(([name, count]) => (
                  <li key={name} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{name}</span>
                    <span className="font-mono-num shrink-0 font-bold text-season">
                      {count} đơn
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-hairline bg-canvas p-4">
            <p className="text-[11px] font-medium text-ink-muted">Ca chụp đặt nhiều nhất</p>
            <p className="mt-1 text-lg font-bold text-ink">
              {topSlotEntry ? SLOT_NAMES[topSlotEntry[0]] || topSlotEntry[0] : '—'}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-secondary">
              {topSlotEntry
                ? `${topSlotEntry[1]} đơn đã chọn khung giờ này`
                : 'Sẽ tự động tổng hợp khi có đơn'}
            </p>
          </div>
        </div>
      </div>

      {/* 4. Compact High-Density Action Queue of Recent Bookings */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Đơn đặt lịch gần đây</h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Duyệt cọc nhanh, tải hợp đồng PDF hoặc mở thẳng Gallery đơn chụp.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('kanban')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-season hover:underline"
          >
            Xem tất cả ({bookings.length})
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>

        {recentBookings.length === 0 ? (
          <div className="py-8 text-center text-xs text-ink-muted">
            Chưa có đơn đặt lịch nào. Bạn có thể bấm “Tạo đơn thủ công” khi khách đặt qua Zalo.
          </div>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-hairline text-ink-muted">
                  <th className="py-3 pr-3 font-semibold">Mã đơn</th>
                  <th className="px-3 py-3 font-semibold">Khách hàng</th>
                  <th className="px-3 py-3 font-semibold">Gói &amp; Lịch chụp</th>
                  <th className="px-3 py-3 text-right font-semibold">Tổng / Đã cọc</th>
                  <th className="py-3 pl-3 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {recentBookings.map((b) => (
                  <tr key={b.bookingCode} className="hover:bg-canvas/70">
                    <td className="py-3 pr-3 font-mono-num font-bold text-season">
                      {b.bookingCode}
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-semibold text-ink">{b.customerName}</p>
                      <p className="font-mono-num text-[11px] text-ink-muted">{b.customerPhone}</p>
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-ink">{b.packageName}</p>
                      <p className="font-mono-num text-[11px] text-ink-muted">
                        {formatDateVi(b.date)} · {b.slotLabel}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-mono-num">
                      <p className="font-bold text-ink">{formatVnd(b.totalAmount)}</p>
                      <p
                        className={`text-[11px] ${
                          b.paidAmount >= b.depositAmount
                            ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                            : 'font-semibold text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {b.paidAmount >= b.depositAmount
                          ? `Đã cọc ${formatVnd(b.paidAmount)}`
                          : `Chờ cọc ${formatVnd(b.depositAmount)}`}
                      </p>
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {b.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBooking({
                                ...b,
                                status: 'deposited',
                                paidAmount: Math.max(b.paidAmount, b.depositAmount),
                                confirmedAtIso: new Date().toISOString(),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-season px-2.5 py-1.5 text-[11px] font-semibold"
                          >
                            <Check className="h-3 w-3" />
                            Duyệt cọc
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => downloadBookingIcs(b)}
                          title="Tải lịch .ics (có nhắc hẹn trước 90 phút)"
                          aria-label={`Thêm lịch .ics đơn ${b.bookingCode}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
                        >
                          <CalendarPlus className="h-3 w-3 text-season" />
                          .ics
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenGalleryCode(b.bookingCode)}
                          aria-label={`Mở Gallery đơn ${b.bookingCode}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
                        >
                          <FolderOpen className="h-3 w-3" />
                          Gallery
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadAgreementPdf(b, settings.bank)}
                          aria-label={`Tải PDF đơn ${b.bookingCode}`}
                          className="rounded-lg border border-hairline bg-canvas p-1.5 text-ink hover:bg-subtle"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
