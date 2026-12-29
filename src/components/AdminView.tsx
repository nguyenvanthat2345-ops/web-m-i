import { User } from 'firebase/auth';
import {
  Bot,
  CalendarCog,
  CalendarPlus,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderCode,
  ImagePlus,
  Kanban,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  MessageSquare,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_SEASONAL_CAMPAIGNS, TIME_SLOTS } from '../data/catalog';
import {
  clearSavedAdminBridgeConfig,
  hydrateAdminBridgeConfig,
} from '../services/bridgeApi';
import { subscribeAllChatThreadsForAdmin } from '../services/chatStore';
import { isVerifiedAdminUser, signInWithGoogle, signOutUser } from '../services/firebase';
import {
  fetchSystemUpdateStatus,
  runSystemSyncAndUpdate,
  SystemSyncStep,
  SystemUpdateStatus,
} from '../services/systemUpdateApi';
import {
  AddonItem,
  BookingRecord,
  BookingStatus,
  ChatThread,
  CustomPromoCode,
  DateOverride,
  GalleryPhoto,
  GalleryRecord,
  PhotoPackage,
  PortfolioItem,
  ScheduleProfile,
  SeasonalCampaign,
  SeasonId,
  SiteContent,
  StudioSettings,
  TimeSlotId,
} from '../types/studio';
import { countTotalUnreadForAdmin } from '../utils/chatLogic';
import { compressImageFile, normalizeImageUrl } from '../utils/mediaHelper';
import { downloadBookingIcs } from '../utils/calendarExport';
import { downloadAgreementPdf } from '../utils/pdfAgreement';
import {
  buildGoogleMapsDirectionsUrl,
  parseCoordsFromInput,
} from '../utils/locationHelper';
import {
  calculateDeposit,
  calculateGallerySelection,
  formatDateVi,
  formatVnd,
  generateBookingCode,
  generatePin,
  generateRawFilterScripts,
  getTodayVnIso,
  requiresCompletedDepositBeforeStatus,
} from '../utils/studioLogic';
import { loadAdminPrefs, saveAdminPrefs } from '../utils/adminPrefs';
import { isLocalhostHostname } from '../utils/uiUxHelpers';
import { AdminAiStudioPanel } from './admin/AdminAiStudioPanel';
import { AdminChatPanel } from './admin/AdminChatPanel';
import { AdminOverviewPanel, AdminSectionId } from './admin/AdminOverviewPanel';
import { AdminPhotosPanel } from './admin/AdminPhotosPanel';
import { AdminPricingPanel } from './admin/AdminPricingPanel';
import { AdminPromosPanel } from './admin/AdminPromosPanel';
import { AdminSitePanel } from './admin/AdminSitePanel';
import { AdminSystemUpdatePanel } from './admin/AdminSystemUpdatePanel';
import { CanonDppCard } from './admin/CanonDppCard';
import { PWAInstallButton } from './PWAInstallButton';
import { QrStudioPanel } from './QrStudioPanel';

interface AdminViewProps {
  authUser: User | null;
  settings: StudioSettings;
  siteContent: SiteContent;
  portfolio: PortfolioItem[];
  customPromos: CustomPromoCode[];
  packages: PhotoPackage[];
  addons: AddonItem[];
  campaigns: SeasonalCampaign[];
  activeCampaign: SeasonalCampaign;
  dateOverrides: DateOverride[];
  bookings: BookingRecord[];
  galleries: GalleryRecord[];
  onUpdateSettings: (next: StudioSettings) => void;
  onUpdateSiteContent: (next: SiteContent) => void;
  onAddPortfolioItem: (item: PortfolioItem) => void;
  onUpdatePortfolioItem: (item: PortfolioItem) => void;
  onDeletePortfolioItem: (id: string) => void;
  onReorderPortfolio: (nextList: PortfolioItem[]) => void;
  onUpsertPromo: (promo: CustomPromoCode) => void;
  onDeletePromo: (id: string) => void;
  onUpsertPackage: (pkg: PhotoPackage) => void;
  onDeletePackage: (id: string) => void;
  onResetPackages: () => void;
  onUpdateAddons: (next: AddonItem[]) => void;
  onUpdateCampaign: (next: SeasonalCampaign) => void;
  onUpsertOverride: (ov: DateOverride) => void;
  onDeleteOverride: (dateStr: string) => void;
  onCreateBookingManual: (
    booking: BookingRecord,
  ) => void | Promise<{ ok: boolean; error?: string; localOnly?: boolean }>;
  onUpdateBooking: (updated: BookingRecord, options?: { skipCloudSync?: boolean }) => void;
  onDeleteBooking: (bookingCode: string) => void;
  onUpdateGallery: (
    updated: GalleryRecord,
    options?: { skipCloudSync?: boolean; mergePhoto?: GalleryPhoto },
  ) => void;
  onMergeCloudGalleries?: (incoming: GalleryRecord[]) => void;
  onPreviewSeasonOnHome: (seasonId: SeasonId) => void;
  onImportFullBackup: (backup: Record<string, unknown>) => boolean;
  onGoHome: () => void;
  isDesktopShell?: boolean;
}

const KANBAN_STATUSES: { id: BookingStatus; label: string }[] = [
  { id: 'pending', label: 'Chờ cọc' },
  { id: 'deposited', label: 'Đã cọc' },
  { id: 'shot', label: 'Đã chụp' },
  { id: 'selecting', label: 'Đang chọn ảnh' },
  { id: 'retouching', label: 'Đang Retouch' },
  { id: 'delivered', label: 'Đã giao' },
];

const CANCELLED_STATUS_COLUMN: { id: BookingStatus; label: string } = {
  id: 'cancelled',
  label: 'Đơn đã hủy',
};

const WEEKDAYS_ORDER = [
  { day: 1, label: 'Thứ 2' },
  { day: 2, label: 'Thứ 3' },
  { day: 3, label: 'Thứ 4' },
  { day: 4, label: 'Thứ 5' },
  { day: 5, label: 'Thứ 6' },
  { day: 6, label: 'Thứ 7 (Cuối tuần)' },
  { day: 0, label: 'Chủ Nhật (Cuối tuần)' },
];

export function AdminView({
  authUser,
  settings,
  siteContent,
  portfolio,
  customPromos,
  packages,
  addons,
  campaigns,
  activeCampaign,
  dateOverrides,
  bookings,
  galleries,
  onUpdateSettings,
  onUpdateSiteContent,
  onAddPortfolioItem,
  onUpdatePortfolioItem,
  onDeletePortfolioItem,
  onReorderPortfolio,
  onUpsertPromo,
  onDeletePromo,
  onUpsertPackage,
  onDeletePackage,
  onResetPackages,
  onUpdateAddons,
  onUpdateCampaign,
  onUpsertOverride,
  onDeleteOverride,
  onCreateBookingManual,
  onUpdateBooking,
  onDeleteBooking,
  onUpdateGallery,
  onMergeCloudGalleries,
  onPreviewSeasonOnHome,
  onImportFullBackup,
  onGoHome,
  isDesktopShell = false,
}: AdminViewProps) {
  const canUseLocalBypass =
    typeof window !== 'undefined' && isLocalhostHostname(window.location.hostname);

  const [demoAccess, setDemoAccess] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (!isLocalhostHostname(window.location.hostname)) {
      window.sessionStorage.removeItem('nostaldern_admin_session');
      return false;
    }
    if (isDesktopShell) return true;
    return window.sessionStorage.getItem('nostaldern_admin_session') === '1';
  });
  const [authError, setAuthError] = useState<string | null>(null);
  const [screenLocked, setScreenLocked] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('nostaldern_admin_locked') === '1';
  });
  const [lockReason, setLockReason] = useState<'idle' | 'manual' | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem('nostaldern_admin_locked') === '1' ? 'manual' : null;
  });

  // Hydrate saved Worker bridge credentials immediately when AdminView mounts
  useEffect(() => {
    hydrateAdminBridgeConfig();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (screenLocked) {
      window.localStorage.setItem('nostaldern_admin_locked', '1');
    } else {
      window.localStorage.removeItem('nostaldern_admin_locked');
    }
  }, [screenLocked]);

  // Synchronize Admin lock screen state across tabs via localStorage storage events
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== 'nostaldern_admin_locked') return;
      const nextLocked = e.newValue === '1';
      setScreenLocked(nextLocked);
      setLockReason(nextLocked ? 'manual' : null);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const lastActivityRef = useRef<number>(Date.now());
  const [activeTab, setActiveTabState] = useState<AdminSectionId>(
    () => loadAdminPrefs().activeTab,
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => loadAdminPrefs().sidebarCollapsed,
  );
  const [chatThreads, setChatThreads] = useState<ChatThread[]>([]);
  const [confirmDeleteBookingCode, setConfirmDeleteBookingCode] = useState<string | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemUpdateStatus | null>(null);
  const [checkingSystem, setCheckingSystem] = useState(false);
  const [autoPullEnabled, setAutoPullEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('nostaldern_admin_auto_update') === '1';
  });
  const [updatingSystem, setUpdatingSystem] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [syncSteps, setSyncSteps] = useState<SystemSyncStep[]>([]);
  const [reloadingSoon, setReloadingSoon] = useState(false);

  const setActiveTab = (nextTab: AdminSectionId) => {
    setActiveTabState(nextTab);
    saveAdminPrefs({ activeTab: nextTab });
  };

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      saveAdminPrefs({ sidebarCollapsed: next });
      return next;
    });
  };

  // Booking search, filter & manual Zalo booking creation state
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<'all' | BookingStatus>('all');
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualLocation, setManualLocation] = useState('Phố đi bộ / Ngoại cảnh');
  const [manualDate, setManualDate] = useState(() => getTodayVnIso());
  const [manualSlotId, setManualSlotId] = useState<TimeSlotId>('afternoon');
  const [manualPackageId, setManualPackageId] = useState<string>(packages[0]?.id ?? 'solo-standard');
  const [manualNotes, setManualNotes] = useState('');
  const [manualDeposited, setManualDeposited] = useState(true);
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [depositPrompt, setDepositPrompt] = useState<{
    booking: BookingRecord;
    nextStatus: BookingStatus;
    amountInput: string;
    error: string | null;
    confirmOverpay: boolean;
  } | null>(null);

  // Schedule profile creation state
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileYear, setNewProfileYear] = useState('2027–2028 · Học kỳ 1');

  // Date override form state
  const [ovDate, setOvDate] = useState('2026-12-25');
  const [ovMode, setOvMode] = useState<'closed' | 'open_all' | 'custom'>('closed');
  const [ovReason, setOvReason] = useState('Nghỉ lễ / Bận việc gia đình');

  // Season editor selected season
  const [editingSeasonId, setEditingSeasonId] = useState<SeasonId>(activeCampaign.id);

  // RAW script & Gallery photo upload state
  const [selectedGalleryCode, setSelectedGalleryCode] = useState(
    galleries[0]?.bookingCode || bookings[0]?.bookingCode || '',
  );
  const [galleryPhotoUrl, setGalleryPhotoUrl] = useState('');
  const [galleryFilename, setGalleryFilename] = useState('');
  const [scriptLang, setScriptLang] = useState<'powershell' | 'python'>('powershell');
  const [copiedScript, setCopiedScript] = useState(false);

  const selectedGallery: GalleryRecord | undefined = selectedGalleryCode
    ? galleries.find((g) => g.bookingCode.toUpperCase() === selectedGalleryCode.toUpperCase())
    : galleries[0];
  const selectedBookingMissingGallery =
    !selectedGallery && selectedGalleryCode
      ? bookings.find((b) => b.bookingCode.toUpperCase() === selectedGalleryCode.toUpperCase())
      : undefined;

  const [driveUrlDraft, setDriveUrlDraft] = useState(selectedGallery?.driveFolderUrl || '');
  const driveUrlTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (driveUrlTimerRef.current !== null) {
      window.clearTimeout(driveUrlTimerRef.current);
      driveUrlTimerRef.current = null;
    }
    setDriveUrlDraft(selectedGallery?.driveFolderUrl || '');
  }, [selectedGallery?.bookingCode, selectedGallery?.driveFolderUrl]);

  useEffect(() => {
    return () => {
      if (driveUrlTimerRef.current !== null) {
        window.clearTimeout(driveUrlTimerRef.current);
        driveUrlTimerRef.current = null;
      }
    };
  }, []);

  const isRealAdmin = isVerifiedAdminUser(authUser);
  const hasAccess = isRealAdmin || (canUseLocalBypass && demoAccess);

  // 15-minute idle Auto-Lock to protect customer PII, bank settings, and Drive keys if left unattended
  useEffect(() => {
    if (!hasAccess || screenLocked || typeof window === 'undefined') return;
    const IDLE_LOCK_MS = 15 * 60 * 1000;
    lastActivityRef.current = Date.now();

    const bumpActivity = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    events.forEach((ev) => window.addEventListener(ev, bumpActivity, { passive: true }));

    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= IDLE_LOCK_MS) {
        setLockReason('idle');
        setScreenLocked(true);
      }
    }, 15_000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bumpActivity));
      window.clearInterval(timer);
    };
  }, [hasAccess, screenLocked]);

  useEffect(() => {
    if (!hasAccess || screenLocked) return;
    return subscribeAllChatThreadsForAdmin(isRealAdmin, setChatThreads);
  }, [hasAccess, isRealAdmin, screenLocked]);

  const handleToggleAutoPull = (enabled: boolean) => {
    setAutoPullEnabled(enabled);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('nostaldern_admin_auto_update', enabled ? '1' : '0');
    }
  };

  // Two-way GitHub Sync & Auto-Update (push local changes -> pull latest code -> install deps -> reload)
  const triggerSystemUpdateNow = async () => {
    if (updatingSystem) return;
    setUpdatingSystem(true);
    setUpdateNotice(null);
    setUpdateError(null);
    setSyncSteps([]);
    try {
      const result = await runSystemSyncAndUpdate();
      setSyncSteps(result.steps);
      if (result.status) {
        setSystemStatus(result.status);
      }
      if (!result.ok) {
        setUpdateError(result.error || 'Không thể đồng bộ và cập nhật từ GitHub.');
        return;
      }
      setUpdateNotice(
        result.message || 'Đã đồng bộ xong với GitHub! Đang tự động tải lại giao diện mới nhất...',
      );
      setReloadingSoon(true);
      window.setTimeout(() => {
        window.location.reload();
      }, 1500);
    } catch {
      setUpdateError('Mất kết nối máy chủ Admin Local khi đang đồng bộ.');
    } finally {
      setUpdatingSystem(false);
    }
  };

  const checkSystemUpdateStatus = async (allowAutoPull = false) => {
    if (checkingSystem) return;
    setCheckingSystem(true);
    setUpdateError(null);
    if (!allowAutoPull) {
      setUpdateNotice(null);
    }
    try {
      const data = await fetchSystemUpdateStatus();
      if (data) {
        setSystemStatus(data);
        if (!allowAutoPull) {
          const timeStr = new Date().toLocaleTimeString('vi-VN');
          if (!data.supported) {
            const curHost = typeof window !== 'undefined' ? window.location.host : 'Cloud';
            setUpdateError(
              `Bạn đang mở Admin trên Web Online (${curHost}) nên không quét được file code trên ổ cứng máy tính. Hãy mở bản Local (http://localhost:3000/?mode=admin) hoặc chuyển sang chế độ Local ở icon góc phải dưới màn hình Windows để đồng bộ GitHub.`,
            );
          } else if (data.isUpToDate) {
            setUpdateNotice(
              `Đã kiểm tra lúc ${timeStr}: Mã nguồn trên máy và GitHub đã đồng bộ mới nhất (0 file chờ đẩy).`,
            );
          } else {
            const parts: string[] = [];
            if (data.localChangedCount > 0) {
              parts.push(`${data.localChangedCount} file mới/đã sửa trên máy`);
            }
            if (data.aheadCount > 0) {
              parts.push(`${data.aheadCount} commit chưa push`);
            }
            if (data.behindCount > 0) {
              parts.push(`${data.behindCount} bản cập nhật mới từ GitHub`);
            }
            setUpdateNotice(
              `Đã kiểm tra lúc ${timeStr}: Phát hiện ${parts.join(', ')}. Bấm “Cập nhật & Đồng bộ ngay” để đẩy lên GitHub!`,
            );
          }
        }
        if (allowAutoPull && autoPullEnabled && data.supported && !data.isUpToDate) {
          void triggerSystemUpdateNow();
        }
      }
    } catch (err) {
      if (!allowAutoPull) {
        setUpdateError(
          err instanceof Error ? err.message : 'Không thể kiểm tra trạng thái cập nhật.',
        );
      }
    } finally {
      setCheckingSystem(false);
    }
  };

  useEffect(() => {
    if (!hasAccess || screenLocked) return;
    void checkSystemUpdateStatus(true);
    const timer = window.setInterval(() => {
      void checkSystemUpdateStatus(true);
    }, 180_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasAccess, screenLocked, autoPullEnabled]);

  const unreadChatCount = countTotalUnreadForAdmin(chatThreads);

  const handleGoogleLogin = async () => {
    setAuthError(null);
    try {
      const user = await signInWithGoogle();
      if (!isVerifiedAdminUser(user)) {
        setAuthError(
          'Tài khoản Google này không có quyền quản trị Nostaldern Studio. Vui lòng đăng nhập đúng Gmail chủ studio.',
        );
      }
    } catch {
      setAuthError(
        canUseLocalBypass
          ? 'Không thể mở popup đăng nhập Google trong môi trường này. Bạn có thể bấm Mở giao diện Quản trị ngay (Local) để chỉnh sửa.'
          : 'Không thể mở popup đăng nhập Google. Hãy kiểm tra trình duyệt có chặn popup không hoặc kiểm tra tên miền đã thêm vào Firebase Authentication → Authorized domains chưa.',
      );
    }
  };

  if (!hasAccess) {
    return (
      <section className="mx-auto max-w-lg px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-hairline bg-surface p-8">
          <div className="flex items-center gap-2 font-mono-num text-xs text-season">
            <ShieldCheck className="h-4 w-4" />
            <span>Nostaldern Admin Studio</span>
          </div>
          <h1 className="mt-2 font-editorial text-3xl font-semibold text-ink">
            Quản trị toàn bộ Website
          </h1>
          <p className="mt-2 text-sm text-ink-secondary">
            Chỉnh giao diện UI/UX, thêm ảnh thực tế, tạo mã giảm giá, đổi bảng giá, cấu hình AI
            Nosta và quản lý lịch chụp tại một nơi duy nhất.
          </p>

          {!canUseLocalBypass && (
            <div className="mt-4 rounded-xl border border-hairline bg-canvas px-4 py-3 text-xs leading-relaxed text-ink-secondary">
              <strong className="text-ink">Bảo mật Online đang bật:</strong> Chỉ tài khoản Google
              chủ studio đã được xác minh mới có quyền mở trang Quản trị trên mạng công khai.
            </div>
          )}

          {authError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {authError}
            </div>
          )}

          <div className="mt-6 space-y-3">
            <button
              type="button"
              onClick={handleGoogleLogin}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-season px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-90"
            >
              <LogIn className="h-4 w-4" />
              Đăng nhập Google Admin (Đồng bộ Cloud)
            </button>

            {canUseLocalBypass && (
              <button
                type="button"
                onClick={() => {
                  setDemoAccess(true);
                  if (typeof window !== 'undefined') {
                    window.sessionStorage.setItem('nostaldern_admin_session', '1');
                  }
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-hairline bg-canvas px-5 py-3 text-xs font-semibold text-ink hover:bg-subtle"
              >
                Mở giao diện Quản trị ngay (Local)
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (screenLocked) {
    return (
      <section className="mx-auto max-w-md px-4 py-20 sm:px-6">
        <div className="rounded-2xl border border-hairline bg-surface p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-season-soft text-season">
            <Lock className="h-6 w-6" />
          </div>
          <p className="mt-4 font-mono-num text-xs text-season">Nostaldern Admin · Chế độ khóa an toàn</p>
          <h1 className="mt-1.5 font-editorial text-2xl font-semibold text-ink">
            Phiên quản trị đang tạm khóa
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
            {lockReason === 'idle'
              ? 'Hệ thống tự động khóa sau 15 phút không thao tác để bảo vệ dữ liệu khách hàng và kho Google Drive 5 TB.'
              : 'Bạn đã khóa thủ công màn hình quản trị. Xác nhận lại để tiếp tục làm việc.'}
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-left text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {authError}
            </div>
          )}

          <div className="mt-6 space-y-2.5">
            {isRealAdmin || !canUseLocalBypass ? (
              <button
                type="button"
                onClick={async () => {
                  setAuthError(null);
                  try {
                    const user = await signInWithGoogle();
                    if (!isVerifiedAdminUser(user)) {
                      setAuthError('Tài khoản này không có quyền mở khóa phiên quản trị Studio.');
                      return;
                    }
                    lastActivityRef.current = Date.now();
                    setScreenLocked(false);
                    setLockReason(null);
                  } catch {
                    setAuthError('Không thể xác thực lại Google. Vui lòng thử lại.');
                  }
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-season px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-90"
              >
                <ShieldCheck className="h-4 w-4" />
                Xác thực lại Gmail chủ để mở khóa
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  lastActivityRef.current = Date.now();
                  setScreenLocked(false);
                  setLockReason(null);
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-season px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-90"
              >
                <ShieldCheck className="h-4 w-4" />
                Mở khóa phiên Admin Local
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                clearSavedAdminBridgeConfig();
                setScreenLocked(false);
                setLockReason(null);
                setDemoAccess(false);
                if (typeof window !== 'undefined') {
                  window.sessionStorage.removeItem('nostaldern_admin_session');
                  window.localStorage.removeItem('nostaldern_admin_locked');
                }
                void signOutUser().catch(() => {});
                onGoHome();
              }}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-xs font-semibold text-ink-secondary hover:text-ink"
            >
              <LogOut className="h-3.5 w-3.5" />
              Đăng xuất hoàn toàn
            </button>
          </div>
        </div>
      </section>
    );
  }

  const activeProfile =
    settings.scheduleProfiles.find((p) => p.id === settings.activeProfileId) ??
    settings.scheduleProfiles[0];

  const editingCampaign =
    campaigns.find((c) => c.id === editingSeasonId) ?? campaigns[0];

  const toggleProfileWeeklySlot = (dayOfWeek: number, slotId: TimeSlotId) => {
    const currentSlots = activeProfile.weeklySlots[dayOfWeek] ?? [];
    const nextSlots = currentSlots.includes(slotId)
      ? currentSlots.filter((s) => s !== slotId)
      : [...currentSlots, slotId];

    const updatedProfile: ScheduleProfile = {
      ...activeProfile,
      weeklySlots: {
        ...activeProfile.weeklySlots,
        [dayOfWeek]: nextSlots,
      },
    };

    onUpdateSettings({
      ...settings,
      scheduleProfiles: settings.scheduleProfiles.map((p) =>
        p.id === updatedProfile.id ? updatedProfile : p,
      ),
    });
  };

  const handleCreateProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;
    const id = `profile-${Date.now()}`;
    const created: ScheduleProfile = {
      id,
      name: newProfileName.trim(),
      academicYear: newProfileYear.trim() || 'Năm học mới',
      description: 'Hồ sơ lịch nhận chụp tùy chỉnh theo năm học.',
      weeklySlots: {
        0: ['morning', 'afternoon', 'evening'],
        1: [],
        2: [],
        3: [],
        4: [],
        5: ['afternoon'],
        6: ['morning', 'afternoon', 'evening'],
      },
    };
    onUpdateSettings({
      ...settings,
      activeProfileId: id,
      scheduleProfiles: [...settings.scheduleProfiles, created],
    });
    setNewProfileName('');
  };

  const handleSaveOverride = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ovDate) return;
    onUpsertOverride({
      date: ovDate,
      mode: ovMode,
      reason: ovReason.trim() || (ovMode === 'closed' ? 'Ngày bận' : 'Mở lịch đặc biệt'),
      enabledSlots: ovMode === 'open_all' ? ['morning', 'afternoon', 'evening'] : [],
    });
  };

  const handleCopyScript = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleAddGalleryPhotoByUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGallery) return;
    const cleanUrl = normalizeImageUrl(galleryPhotoUrl);
    if (!cleanUrl) return;
    const baseName = (galleryFilename.trim() || `IMG_${6100 + selectedGallery.photos.length}`)
      .replace(/\.(jpg|jpeg|png|cr2)$/i, '')
      .toUpperCase();
    const newPhoto: GalleryPhoto = {
      id: `gp-${Date.now()}`,
      filename: `${baseName}.JPG`,
      rawFilename: `${baseName}.CR2`,
      previewUrl: cleanUrl,
      finalUrl: cleanUrl,
      selected: false,
      tier: 'basic',
      tags: [],
      note: '',
    };
    onUpdateGallery({
      ...selectedGallery,
      photos: [...selectedGallery.photos, newPhoto],
      updatedAtIso: new Date().toISOString(),
    });
    setGalleryPhotoUrl('');
    setGalleryFilename('');
  };

  const handleUploadGalleryFiles = async (files: FileList | null) => {
    if (!selectedGallery || !files || files.length === 0) return;
    const added: GalleryPhoto[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i];
      try {
        const dataUrl = await compressImageFile(f, 1200, 0.8);
        const baseName = f.name.replace(/\.[^.]+$/, '').toUpperCase();
        added.push({
          id: `gp-${Date.now()}-${i}`,
          filename: `${baseName}.JPG`,
          rawFilename: `${baseName}.CR2`,
          previewUrl: dataUrl,
          finalUrl: dataUrl,
          selected: false,
          tier: 'basic',
          tags: [],
          note: '',
        });
      } catch {
        // Skip invalid file
      }
    }
    if (added.length > 0) {
      onUpdateGallery({
        ...selectedGallery,
        photos: [...selectedGallery.photos, ...added],
        updatedAtIso: new Date().toISOString(),
      });
    }
  };

  const handleCreateManualBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (manualSubmitting) return;
    if (!manualName.trim() || !manualPhone.trim()) return;
    const pkg = packages.find((p) => p.id === manualPackageId) ?? packages[0];
    if (!pkg) return;

    setManualError(null);
    const totalAmount = pkg.isPerStudent
      ? Math.max(pkg.minTotal ?? 250000, (pkg.minStudents ?? 20) * pkg.price)
      : pkg.price;
    const depositAmount = calculateDeposit(totalAmount);
    const slotDef = TIME_SLOTS.find((s) => s.id === manualSlotId) ?? TIME_SLOTS[1];
    const nowIso = new Date().toISOString();

    const record: BookingRecord = {
      bookingCode: generateBookingCode(),
      ownerUid: authUser?.uid || 'admin-manual',
      customerName: manualName.trim(),
      customerPhone: manualPhone.trim(),
      location: manualLocation.trim() || 'Thỏa thuận qua Zalo',
      date: manualDate,
      slotId: manualSlotId,
      slotLabel: `${slotDef.label} (${slotDef.timeRange})`,
      packageId: pkg.id,
      packageName: pkg.name,
      addonSummary: [],
      promoCode: '',
      discountAmount: 0,
      seasonId: activeCampaign.id,
      peopleCount: pkg.isPerStudent ? (pkg.minStudents ?? 20) : 1,
      notes: manualNotes.trim() || 'Đơn tạo thủ công từ Admin (Khách Zalo)',
      paymentMethod: 'zalo_hold',
      bankRef: manualDeposited ? 'ADMIN-MANUAL' : '',
      totalAmount,
      depositAmount,
      paidAmount: manualDeposited ? depositAmount : 0,
      status: manualDeposited ? 'deposited' : 'pending',
      allowPortfolio: true,
      galleryPin: generatePin(),
      retouchQuota: pkg.retouchCount,
      createdAtIso: nowIso,
      confirmedAtIso: manualDeposited ? nowIso : undefined,
    };

    setManualSubmitting(true);
    try {
      const res = await onCreateBookingManual(record);
      if (res && !res.ok) {
        setManualError(res.error || 'Không thể lưu đơn thủ công lên hệ thống.');
        return;
      }
      setManualName('');
      setManualPhone('');
      setManualNotes('');
      setManualError(null);
      setShowManualForm(false);
    } finally {
      setManualSubmitting(false);
    }
  };

  const NAV_GROUPS: {
    groupLabel: string;
    items: { id: AdminSectionId; label: string; count?: number; icon: typeof ImagePlus }[];
  }[] = [
    {
      groupLabel: 'Trung tâm điều khiển',
      items: [
        { id: 'overview', label: 'Tổng quan Studio', icon: LayoutDashboard },
        {
          id: 'chat',
          label: 'Hộp thư Chat',
          count: unreadChatCount > 0 ? unreadChatCount : chatThreads.length,
          icon: MessageSquare,
        },
        { id: 'ai_studio', label: 'Trợ lý AI & Chỉnh ảnh', icon: Bot },
      ],
    },
    {
      groupLabel: 'Chỉnh sửa Website',
      items: [
        { id: 'photos', label: 'Kho ảnh & Drive 5 TB', count: bookings.length, icon: ImagePlus },
        { id: 'promos', label: 'Mã giảm giá', count: customPromos.length, icon: Tag },
        { id: 'pricing', label: 'Bảng giá & Gói chụp', count: packages.length, icon: SlidersHorizontal },
        { id: 'site', label: 'Giao diện UI/UX & Nội dung', icon: FileText },
        { id: 'seasons', label: '7 Mùa lễ & Bảng màu', icon: Palette },
      ],
    },
    {
      groupLabel: 'Vận hành Studio',
      items: [
        { id: 'schedule', label: 'Lịch năm học & Khóa ca', icon: CalendarCog },
        { id: 'kanban', label: 'Đơn đặt lịch', count: bookings.length, icon: Kanban },
        { id: 'gallery_raw', label: 'Gallery & Canon DPP 4', icon: FolderCode },
        { id: 'qr_bank', label: 'QR Studio & Ngân hàng', icon: QrCode },
        {
          id: 'system_update',
          label: 'Hệ thống & Cập nhật',
          count:
            systemStatus?.supported && !systemStatus.isUpToDate
              ? (systemStatus.behindCount || 0) +
                (systemStatus.aheadCount || 0) +
                (systemStatus.localChangedCount || 0)
              : undefined,
          icon: RefreshCw,
        },
      ],
    },
  ];

  const allNavItems = NAV_GROUPS.flatMap((g) => g.items);
  const currentTabMeta = allNavItems.find((i) => i.id === activeTab) ?? allNavItems[0];

  return (
    <section className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 sm:py-8">
      {/* Top Admin Breadcrumb & Action Bar */}
      <div className="flex flex-col justify-between gap-4 border-b border-hairline pb-4 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <p className="font-mono-num truncate text-xs text-season">
            {isDesktopShell ? 'Desktop Admin' : 'Admin Studio'} / {currentTabMeta.label} ·{' '}
            {isRealAdmin ? `Cloud Sync (${authUser?.email})` : 'Đang lưu Local'}
          </p>
          <h1 className="mt-0.5 font-editorial text-2xl font-semibold text-ink sm:text-[1.75rem]">
            Quản trị {siteContent.brandName}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={sidebarCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle lg:inline-flex"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5 text-season" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5 text-season" />
            )}
            {sidebarCollapsed ? 'Mở thanh bên' : 'Thu gọn'}
          </button>
          <PWAInstallButton label="Cài vào Windows" />
          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-surface px-3.5 py-2 text-xs font-semibold text-ink hover:bg-subtle"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Xem Web khách
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthError(null);
              setLockReason('manual');
              setScreenLocked(true);
            }}
            title="Khóa ngay màn hình Admin (tự động khóa sau 15 phút rảnh)"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle"
          >
            <Lock className="h-3.5 w-3.5 text-season" />
            Khóa ngay
          </button>
          {!isRealAdmin ? (
            <button
              type="button"
              onClick={handleGoogleLogin}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 py-2 text-xs font-semibold"
            >
              <LogIn className="h-3.5 w-3.5" />
              Đồng bộ Google Cloud
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                clearSavedAdminBridgeConfig();
                setDemoAccess(false);
                if (typeof window !== 'undefined') {
                  window.sessionStorage.removeItem('nostaldern_admin_session');
                  window.localStorage.removeItem('nostaldern_admin_locked');
                }
                void signOutUser().catch(() => {});
              }}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-surface px-3.5 py-2 text-xs font-semibold text-ink"
            >
              <LogOut className="h-3.5 w-3.5" />
              Đăng xuất
            </button>
          )}
        </div>
      </div>

      {/* Global System Update & Sync Notification Banner */}
      {systemStatus?.supported && (!systemStatus.isUpToDate || updateNotice || updateError) && (
        <div
          role="status"
          className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
            updateError
              ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200'
              : updateNotice
                ? 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200'
          }`}
        >
          <div className="min-w-0 flex-1">
            {updateError ? (
              <p className="font-semibold">{updateError}</p>
            ) : updateNotice ? (
              <p className="font-semibold">{updateNotice}</p>
            ) : (
              <p>
                <strong className="text-amber-900 dark:text-amber-200">
                  Hệ thống chưa đồng bộ mới nhất:
                </strong>{' '}
                {systemStatus.behindCount > 0 && (
                  <span>
                    Có <strong>{systemStatus.behindCount} bản mới</strong> từ GitHub
                    {systemStatus.remoteMessage ? ` (“${systemStatus.remoteMessage}”)` : ''}
                    {systemStatus.localChangedCount > 0 || systemStatus.aheadCount > 0 ? ' · ' : ''}
                  </span>
                )}
                {(systemStatus.localChangedCount > 0 || systemStatus.aheadCount > 0) && (
                  <span>
                    Có{' '}
                    <strong>
                      {systemStatus.localChangedCount > 0
                        ? `${systemStatus.localChangedCount} file thay đổi`
                        : `${systemStatus.aheadCount} bản lưu cục bộ`}
                    </strong>{' '}
                    chờ tải lên GitHub.
                  </span>
                )}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            {activeTab !== 'system_update' && (
              <button
                type="button"
                onClick={() => setActiveTab('system_update')}
                className="rounded-xl border border-hairline bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-subtle"
              >
                Xem chi tiết
              </button>
            )}
            {!systemStatus.isUpToDate && (
              <button
                type="button"
                disabled={updatingSystem}
                onClick={() => void triggerSystemUpdateNow()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-season px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${updatingSystem ? 'animate-spin' : ''}`} />
                {updatingSystem ? 'Đang đồng bộ...' : 'Cập nhật & Đồng bộ ngay'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile Compact Section Picker */}
      <div className="mt-4 lg:hidden">
        <label htmlFor="mobile-admin-tab" className="block text-xs font-medium text-ink-muted">
          Chọn mục cần chỉnh sửa:
        </label>
        <select
          id="mobile-admin-tab"
          value={activeTab}
          onChange={(e) => setActiveTab(e.target.value as AdminSectionId)}
          className="mt-1.5 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-sm font-semibold text-ink"
        >
          {NAV_GROUPS.map((group) => (
            <optgroup key={group.groupLabel} label={group.groupLabel}>
              {group.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                  {item.count !== undefined ? ` (${item.count})` : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      {/* Desktop Collapsible Sidebar + Wide Workspace Canvas */}
      <div className="mt-5 lg:flex lg:items-start lg:gap-6">
        <aside
          aria-label="Danh mục quản trị"
          className={`hidden shrink-0 rounded-2xl border border-hairline bg-surface transition-all lg:sticky lg:top-20 lg:block ${
            sidebarCollapsed ? 'w-[68px] space-y-4 p-2.5' : 'w-60 space-y-5 p-3.5'
          }`}
        >
          {NAV_GROUPS.map((group) => (
            <div key={group.groupLabel}>
              {!sidebarCollapsed && (
                <p className="px-2.5 text-[11px] font-semibold tracking-wide text-ink-muted">
                  {group.groupLabel}
                </p>
              )}
              <nav className={sidebarCollapsed ? 'space-y-1' : 'mt-1.5 space-y-0.5'}>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      title={
                        sidebarCollapsed
                          ? `${item.label}${item.count !== undefined ? ` (${item.count})` : ''}`
                          : undefined
                      }
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                      className={`flex w-full items-center rounded-xl text-xs font-semibold transition-colors ${
                        sidebarCollapsed
                          ? 'justify-center p-2.5'
                          : 'justify-between gap-2 px-2.5 py-2 text-left'
                      } ${
                        active
                          ? 'bg-season'
                          : 'text-ink-secondary hover:bg-subtle hover:text-ink'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" />
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!sidebarCollapsed && item.count !== undefined && (
                        <span className="font-mono-num shrink-0 text-[11px] opacity-80">
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>
          ))}
        </aside>

        {/* Main Workspace Panel */}
        <div className="min-w-0 flex-1">
          {activeTab === 'overview' && (
            <AdminOverviewPanel
              settings={settings}
              siteContent={siteContent}
              portfolio={portfolio}
              customPromos={customPromos}
              packages={packages}
              addons={addons}
              campaigns={campaigns}
              activeCampaign={activeCampaign}
              activeProfile={activeProfile}
              dateOverrides={dateOverrides}
              bookings={bookings}
              galleries={galleries}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onOpenManualBooking={() => {
                setActiveTab('kanban');
                setShowManualForm(true);
              }}
              onOpenGalleryCode={(code) => {
                setSelectedGalleryCode(code);
                setActiveTab('gallery_raw');
              }}
              onUpdateSettings={onUpdateSettings}
              onUpdateSiteContent={onUpdateSiteContent}
              onUpdateBooking={onUpdateBooking}
              onPreviewSeasonOnHome={onPreviewSeasonOnHome}
              onImportFullBackup={onImportFullBackup}
            />
          )}

          {activeTab === 'chat' && (
            <AdminChatPanel
              brandName={siteContent.brandName}
              threads={chatThreads}
              isCloudSynced={isRealAdmin}
              studioContext={{
                brandName: siteContent.brandName,
                region: siteContent.region,
                zaloPhone: siteContent.zaloPhone,
                bank: settings.bank,
                activePromo: activeCampaign.promoCode,
                packages: packages
                  .filter((p) => p.enabled !== false)
                  .map((p) => ({ id: p.id, name: p.name, price: p.price })),
              }}
            />
          )}

          {activeTab === 'ai_studio' && (
            <AdminAiStudioPanel
              brandName={siteContent.brandName}
              bookings={bookings}
              packages={packages}
              customPromos={customPromos}
              campaigns={campaigns}
              chatThreads={chatThreads}
              aiPersona={settings.aiPersona}
              isCloudSynced={isRealAdmin}
              onUpdateAiPersona={(nextPersona) =>
                onUpdateSettings({
                  ...settings,
                  aiPersona: nextPersona,
                })
              }
              onSwitchTab={(tab) => setActiveTab(tab)}
              onUpdateBooking={onUpdateBooking}
              onUpsertPromo={onUpsertPromo}
            />
          )}

          {activeTab === 'photos' && (
            <AdminPhotosPanel
              siteContent={siteContent}
              portfolio={portfolio}
              bookings={bookings}
              galleries={galleries}
              onUpdateSiteContent={onUpdateSiteContent}
              onAddPortfolioItem={onAddPortfolioItem}
              onUpdatePortfolioItem={onUpdatePortfolioItem}
              onDeletePortfolioItem={onDeletePortfolioItem}
              onReorderPortfolio={onReorderPortfolio}
              onUpdateBooking={onUpdateBooking}
              onDeleteBooking={onDeleteBooking}
              onUpdateGallery={onUpdateGallery}
              onMergeCloudGalleries={onMergeCloudGalleries}
              onOpenDppForCode={(code) => {
                setSelectedGalleryCode(code);
                setActiveTab('gallery_raw');
              }}
            />
          )}

          {activeTab === 'promos' && (
            <AdminPromosPanel
              customPromos={customPromos}
              campaigns={campaigns}
              addons={addons}
              onUpsertPromo={onUpsertPromo}
              onDeletePromo={onDeletePromo}
            />
          )}

          {activeTab === 'pricing' && (
            <AdminPricingPanel
              packages={packages}
              addons={addons}
              onUpsertPackage={onUpsertPackage}
              onDeletePackage={onDeletePackage}
              onResetPackages={onResetPackages}
              onUpdateAddons={onUpdateAddons}
            />
          )}

          {activeTab === 'site' && (
            <AdminSitePanel
              siteContent={siteContent}
              activeCampaign={activeCampaign}
              onUpdateSiteContent={onUpdateSiteContent}
              onUpdateCampaign={onUpdateCampaign}
            />
          )}

          {/* TAB: 7 SEASONAL THEMES & PROMOTIONS */}
          {activeTab === 'seasons' && (
            <div className="space-y-6">
              <div className="flex flex-col justify-between gap-4 rounded-2xl border border-hairline bg-surface p-6 md:flex-row md:items-center">
                <div>
                  <h2 className="text-lg font-semibold text-ink">
                    Chế độ kích hoạt giao diện &amp; bảng giá mùa lễ
                  </h2>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Đang hiển thị trên trang chủ:{' '}
                    <strong className="text-season">{activeCampaign.name}</strong> (
                    {settings.seasonMode === 'auto'
                      ? 'Tự động theo ngày hiện tại'
                      : 'Đang ép bật thủ công'}
                    )
                  </p>
                </div>

                <div className="flex items-center gap-1.5 rounded-xl bg-subtle p-1">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, seasonMode: 'auto' })}
                    className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                      settings.seasonMode === 'auto'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary'
                    }`}
                  >
                    Tự động theo lịch năm
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        ...settings,
                        seasonMode: 'manual',
                        manualSeasonId: editingSeasonId,
                      })
                    }
                    className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                      settings.seasonMode === 'manual'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary'
                    }`}
                  >
                    Chuyển tay cố định
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                {campaigns.map((camp) => {
                  const isSelected = camp.id === editingSeasonId;
                  const isLive = camp.id === activeCampaign.id;
                  return (
                    <button
                      key={camp.id}
                      type="button"
                      onClick={() => setEditingSeasonId(camp.id)}
                      className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition-all ${
                        isSelected
                          ? 'border-strong bg-surface ring-1 ring-inset'
                          : 'border-hairline bg-surface'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="h-4 w-4 rounded-full border border-black/20"
                            style={{ backgroundColor: camp.theme.accentSeason }}
                            aria-hidden="true"
                          />
                          <span className="font-mono-num text-[11px] text-ink-muted">
                            {camp.id === 'default'
                              ? 'Quanh năm'
                              : `${camp.startMonthDay} → ${camp.endMonthDay}`}
                          </span>
                        </div>
                        <h3 className="mt-3 text-sm font-bold text-ink">{camp.shortName}</h3>
                        <p className="mt-1 line-clamp-2 text-xs text-ink-secondary">
                          {camp.promoLabel}
                        </p>
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-hairline pt-2.5 text-[11px]">
                        <span className="font-mono-num font-bold text-ink">
                          {camp.promoCode || 'Chuẩn'}
                        </span>
                        <span className={isLive ? 'font-bold text-emerald-700 dark:text-emerald-400' : 'text-ink-muted'}>
                          {isLive ? 'Đang chạy' : camp.enabled ? 'Sẵn sàng' : 'Đang tắt'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-2xl border border-hairline bg-surface p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-hairline pb-4">
                  <div>
                    <p className="font-mono-num text-xs text-season">
                      Chỉnh sửa toàn diện mùa lễ · {editingCampaign.id}
                    </p>
                    <h3 className="mt-1 text-xl font-bold text-ink">{editingCampaign.name}</h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink">
                      <input
                        type="checkbox"
                        checked={editingCampaign.enabled}
                        onChange={(e) =>
                          onUpdateCampaign({ ...editingCampaign, enabled: e.target.checked })
                        }
                        className="h-4 w-4 accent-[var(--accent-season)]"
                      />
                      Bật mùa này
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const base = DEFAULT_SEASONAL_CAMPAIGNS.find(
                          (c) => c.id === editingCampaign.id,
                        );
                        if (base) onUpdateCampaign(base);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Khôi phục gốc
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateSettings({
                          ...settings,
                          seasonMode: 'manual',
                          manualSeasonId: editingCampaign.id,
                        });
                        onPreviewSeasonOnHome(editingCampaign.id);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-season px-4 py-2 text-xs font-semibold"
                    >
                      <Eye className="h-4 w-4" />
                      Bật &amp; Xem ngay trên Trang chủ
                    </button>
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-ink-secondary">
                      Tên mùa lễ đầy đủ
                    </label>
                    <input
                      type="text"
                      value={editingCampaign.name}
                      onChange={(e) =>
                        onUpdateCampaign({ ...editingCampaign, name: e.target.value })
                      }
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Tên ngắn hiển thị
                      </label>
                      <input
                        type="text"
                        value={editingCampaign.shortName}
                        onChange={(e) =>
                          onUpdateCampaign({ ...editingCampaign, shortName: e.target.value })
                        }
                        className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Nhãn chiến dịch
                      </label>
                      <input
                        type="text"
                        value={editingCampaign.theme.motifLabel}
                        onChange={(e) =>
                          onUpdateCampaign({
                            ...editingCampaign,
                            theme: { ...editingCampaign.theme, motifLabel: e.target.value },
                          })
                        }
                        className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-ink-secondary">
                      Ngày bắt đầu tự động (MM-DD)
                    </label>
                    <input
                      type="text"
                      value={editingCampaign.startMonthDay}
                      onChange={(e) =>
                        onUpdateCampaign({ ...editingCampaign, startMonthDay: e.target.value })
                      }
                      className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-secondary">
                      Ngày kết thúc tự động (MM-DD)
                    </label>
                    <input
                      type="text"
                      value={editingCampaign.endMonthDay}
                      onChange={(e) =>
                        onUpdateCampaign({ ...editingCampaign, endMonthDay: e.target.value })
                      }
                      className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                    />
                  </div>

                  {/* Promo & Discount Settings */}
                  <div>
                    <label className="block text-xs font-medium text-ink-secondary">
                      Mã giảm giá mùa này
                    </label>
                    <input
                      type="text"
                      value={editingCampaign.promoCode}
                      onChange={(e) =>
                        onUpdateCampaign({
                          ...editingCampaign,
                          promoCode: e.target.value.toUpperCase(),
                        })
                      }
                      className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm font-bold uppercase text-ink"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-ink-secondary">
                      Loại ưu đãi
                    </label>
                    <select
                      value={editingCampaign.discountType}
                      onChange={(e) => {
                        const nextType = e.target.value as 'fixed' | 'percent' | 'free_addon';
                        onUpdateCampaign({
                          ...editingCampaign,
                          discountType: nextType,
                          discountValue:
                            nextType === 'percent'
                              ? Math.min(100, Math.max(0, editingCampaign.discountValue))
                              : editingCampaign.discountValue,
                        });
                      }}
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                    >
                      <option value="fixed">Giảm tiền trực tiếp (VNĐ)</option>
                      <option value="percent">Giảm theo phần trăm (%)</option>
                      <option value="free_addon">Tặng miễn phí dịch vụ Add-on</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        {editingCampaign.discountType === 'percent'
                          ? 'Mức giảm (%)'
                          : 'Giá trị giảm (VNĐ)'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={editingCampaign.discountType === 'percent' ? 100 : 50000000}
                        value={editingCampaign.discountValue}
                        onChange={(e) => {
                          const raw = Math.max(0, Number(e.target.value) || 0);
                          onUpdateCampaign({
                            ...editingCampaign,
                            discountValue:
                              editingCampaign.discountType === 'percent'
                                ? Math.min(100, raw)
                                : Math.min(50_000_000, raw),
                          });
                        }}
                        className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Đơn tối thiểu (VNĐ)
                      </label>
                      <input
                        type="number"
                        step={1000}
                        value={editingCampaign.minOrder}
                        onChange={(e) =>
                          onUpdateCampaign({
                            ...editingCampaign,
                            minOrder: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                      />
                    </div>
                  </div>

                  {editingCampaign.discountType === 'free_addon' ? (
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Dịch vụ Add-on tặng kèm miễn phí
                      </label>
                      <select
                        value={editingCampaign.freeAddonId || ''}
                        onChange={(e) =>
                          onUpdateCampaign({ ...editingCampaign, freeAddonId: e.target.value })
                        }
                        className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                      >
                        <option value="">-- Chọn dịch vụ tặng --</option>
                        {addons.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({formatVnd(a.price)})
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Mô tả ngắn ưu đãi (hiển thị cạnh mã)
                      </label>
                      <input
                        type="text"
                        value={editingCampaign.promoLabel}
                        onChange={(e) =>
                          onUpdateCampaign({ ...editingCampaign, promoLabel: e.target.value })
                        }
                        className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                      />
                    </div>
                  )}

                  {/* Full Season Color Palette */}
                  <div className="md:col-span-2 rounded-xl border border-hairline bg-canvas p-4">
                    <p className="text-xs font-semibold text-ink">
                      Bảng màu giao diện mùa này (tùy chỉnh tự do)
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
                      <div>
                        <label className="block text-[11px] text-ink-secondary">Màu nhấn chính</label>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            type="color"
                            value={editingCampaign.theme.accentSeason}
                            onChange={(e) =>
                              onUpdateCampaign({
                                ...editingCampaign,
                                theme: { ...editingCampaign.theme, accentSeason: e.target.value },
                              })
                            }
                            className="h-9 w-10 cursor-pointer rounded-lg border border-hairline bg-surface p-0.5"
                          />
                          <span className="font-mono-num text-[11px] text-ink-muted">
                            {editingCampaign.theme.accentSeason}
                          </span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] text-ink-secondary">Màu nền trang</label>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            type="color"
                            value={editingCampaign.theme.bgCanvas}
                            onChange={(e) =>
                              onUpdateCampaign({
                                ...editingCampaign,
                                theme: { ...editingCampaign.theme, bgCanvas: e.target.value },
                              })
                            }
                            className="h-9 w-10 cursor-pointer rounded-lg border border-hairline bg-surface p-0.5"
                          />
                          <span className="font-mono-num text-[11px] text-ink-muted">
                            {editingCampaign.theme.bgCanvas}
                          </span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] text-ink-secondary">Màu nền thẻ</label>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            type="color"
                            value={editingCampaign.theme.bgSurface}
                            onChange={(e) =>
                              onUpdateCampaign({
                                ...editingCampaign,
                                theme: { ...editingCampaign.theme, bgSurface: e.target.value },
                              })
                            }
                            className="h-9 w-10 cursor-pointer rounded-lg border border-hairline bg-surface p-0.5"
                          />
                          <span className="font-mono-num text-[11px] text-ink-muted">
                            {editingCampaign.theme.bgSurface}
                          </span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] text-ink-secondary">Màu chữ chính</label>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            type="color"
                            value={editingCampaign.theme.inkPrimary}
                            onChange={(e) =>
                              onUpdateCampaign({
                                ...editingCampaign,
                                theme: { ...editingCampaign.theme, inkPrimary: e.target.value },
                              })
                            }
                            className="h-9 w-10 cursor-pointer rounded-lg border border-hairline bg-surface p-0.5"
                          />
                          <span className="font-mono-num text-[11px] text-ink-muted">
                            {editingCampaign.theme.inkPrimary}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Season Specific Hero Image */}
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-ink-secondary">
                      Ảnh bìa riêng cho mùa này (tùy chọn)
                    </label>
                    <div className="mt-1.5 flex items-center gap-2">
                      <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle">
                        <Upload className="h-3.5 w-3.5" />
                        Chọn ảnh
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            void compressImageFile(f, 1280, 0.82).then((url) =>
                              onUpdateCampaign({ ...editingCampaign, heroImage: url }),
                            );
                          }}
                        />
                      </label>
                      <input
                        type="url"
                        value={
                          editingCampaign.heroImage.startsWith('data:')
                            ? ''
                            : editingCampaign.heroImage
                        }
                        onChange={(e) =>
                          onUpdateCampaign({
                            ...editingCampaign,
                            heroImage: normalizeImageUrl(e.target.value),
                          })
                        }
                        placeholder="Hoặc dán link ảnh mùa này..."
                        className="flex-1 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                      />
                      {editingCampaign.heroImage && (
                        <button
                          type="button"
                          onClick={() => onUpdateCampaign({ ...editingCampaign, heroImage: '' })}
                          className="text-xs text-red-700 underline dark:text-red-300"
                        >
                          Xóa
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-ink-secondary">
                      Dòng nhãn nhỏ trên tiêu đề (Kicker)
                    </label>
                    <input
                      type="text"
                      value={editingCampaign.kicker}
                      onChange={(e) =>
                        onUpdateCampaign({ ...editingCampaign, kicker: e.target.value })
                      }
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs text-ink"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-ink-secondary">
                      Tiêu đề lớn Hero (H1) theo mùa lễ
                    </label>
                    <input
                      type="text"
                      value={editingCampaign.headline}
                      onChange={(e) =>
                        onUpdateCampaign({ ...editingCampaign, headline: e.target.value })
                      }
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm font-semibold text-ink"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-ink-secondary">
                      Đoạn mô tả Hero theo mùa lễ
                    </label>
                    <textarea
                      rows={2}
                      value={editingCampaign.subheadline}
                      onChange={(e) =>
                        onUpdateCampaign({ ...editingCampaign, subheadline: e.target.value })
                      }
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-ink-secondary">
                      Ghi chú cuối Hero mùa lễ
                    </label>
                    <input
                      type="text"
                      value={editingCampaign.seasonalBonusNote}
                      onChange={(e) =>
                        onUpdateCampaign({ ...editingCampaign, seasonalBonusNote: e.target.value })
                      }
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-ink-secondary">
                      Thông báo ưu đãi trên thanh Banner
                    </label>
                    <input
                      type="text"
                      value={editingCampaign.bannerText}
                      onChange={(e) =>
                        onUpdateCampaign({ ...editingCampaign, bannerText: e.target.value })
                      }
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: FLEXIBLE SCHOOL-YEAR SCHEDULE MANAGER */}
          {activeTab === 'schedule' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="rounded-2xl border border-hairline bg-surface p-6 lg:col-span-7">
                  <h2 className="text-lg font-semibold text-ink">
                    Hồ sơ Lịch Năm Học / Học Kỳ đang áp dụng
                  </h2>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Năm nay nhận chiều T2–T6 + cả ngày T7–CN, năm sau đổi lịch học bạn chỉ cần bấm
                    sửa ô bên dưới hoặc tạo hồ sơ năm học mới.
                  </p>

                  <div className="mt-4 space-y-2.5">
                    {settings.scheduleProfiles.map((prof) => {
                      const isActive = prof.id === activeProfile.id;
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ ...settings, activeProfileId: prof.id })
                          }
                          className={`flex w-full items-start justify-between gap-4 rounded-xl border p-4 text-left transition-colors ${
                            isActive ? 'border-season bg-season-soft' : 'border-hairline bg-canvas'
                          }`}
                        >
                          <div>
                            <p className="text-sm font-bold text-ink">{prof.name}</p>
                            <p className="mt-0.5 font-mono-num text-[11px] text-season">
                              {prof.academicYear}
                            </p>
                            <p className="mt-1 text-xs text-ink-secondary">{prof.description}</p>
                          </div>
                          <span className="shrink-0 font-mono-num text-xs font-bold text-ink">
                            {isActive ? 'Đang bật' : 'Chọn'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <form
                  onSubmit={handleCreateProfile}
                  className="rounded-2xl border border-hairline bg-surface p-6 lg:col-span-5"
                >
                  <h3 className="text-base font-semibold text-ink">
                    Tạo hồ sơ lịch cho năm học mới
                  </h3>
                  <div className="mt-4 space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Tên hồ sơ lịch
                      </label>
                      <input
                        type="text"
                        value={newProfileName}
                        onChange={(e) => setNewProfileName(e.target.value)}
                        placeholder="VD: Năm học mới (Học chiều, rảnh sáng)"
                        className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Niên khóa / Ghi chú kỳ
                      </label>
                      <input
                        type="text"
                        value={newProfileYear}
                        onChange={(e) => setNewProfileYear(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold"
                    >
                      <Plus className="h-4 w-4" />
                      Tạo &amp; Kích hoạt hồ sơ mới
                    </button>
                  </div>
                </form>
              </div>

              <div className="rounded-2xl border border-hairline bg-surface p-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-lg font-semibold text-ink">
                    Bảng giờ nhận chụp hàng tuần — {activeProfile.name}
                  </h3>
                  <span className="text-xs text-ink-muted">
                    Bấm từng ô để Mở / Khóa ca (tự cập nhật ngay ngoài Trang chủ)
                  </span>
                </div>

                <div className="mt-5 overflow-x-auto">
                  <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-hairline text-ink-muted">
                        <th className="py-3 pr-4 font-semibold">Ngày trong tuần</th>
                        {TIME_SLOTS.map((slot) => (
                          <th key={slot.id} className="px-3 py-3 text-center font-semibold">
                            <div>{slot.label}</div>
                            <div className="font-mono-num text-[11px] font-normal">
                              {slot.timeRange}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {WEEKDAYS_ORDER.map((row) => {
                        const enabled = activeProfile.weeklySlots[row.day] ?? [];
                        const isWeekend = row.day === 0 || row.day === 6;
                        return (
                          <tr key={row.day}>
                            <td className="py-3 pr-4 font-semibold text-ink">
                              <span className={isWeekend ? 'text-season' : ''}>{row.label}</span>
                            </td>
                            {TIME_SLOTS.map((slot) => {
                              const open = enabled.includes(slot.id);
                              return (
                                <td key={slot.id} className="px-3 py-2.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => toggleProfileWeeklySlot(row.day, slot.id)}
                                    aria-pressed={open}
                                    className={`inline-flex min-w-[100px] items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                                      open
                                        ? 'border-season bg-season'
                                        : 'border-hairline bg-canvas text-ink-muted hover:text-ink'
                                    }`}
                                  >
                                    {open ? <Check className="h-3.5 w-3.5" /> : null}
                                    {open ? 'Mở nhận' : 'Đóng'}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <form
                  onSubmit={handleSaveOverride}
                  className="rounded-2xl border border-hairline bg-surface p-6 lg:col-span-5"
                >
                  <h3 className="text-base font-semibold text-ink">Khóa ngày thi / Mở lẻ ngày lễ</h3>
                  <div className="mt-4 space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Chọn ngày
                      </label>
                      <input
                        type="date"
                        value={ovDate}
                        onChange={(e) => setOvDate(e.target.value)}
                        className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Trạng thái
                      </label>
                      <select
                        value={ovMode}
                        onChange={(e) =>
                          setOvMode(e.target.value as 'closed' | 'open_all' | 'custom')
                        }
                        className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                      >
                        <option value="closed">Khóa cả ngày (Đi thi / Bận)</option>
                        <option value="open_all">Mở cả 3 ca (Dịp lễ / Nghỉ học)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Lý do hiển thị cho khách
                      </label>
                      <input
                        type="text"
                        value={ovReason}
                        onChange={(e) => setOvReason(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm text-ink"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-season px-4 py-2.5 text-xs font-semibold"
                    >
                      Lưu ngoại lệ ngày
                    </button>
                  </div>
                </form>

                <div className="rounded-2xl border border-hairline bg-surface p-6 lg:col-span-7">
                  <h3 className="text-base font-semibold text-ink">
                    Danh sách ngày ngoại lệ đang áp dụng ({dateOverrides.length})
                  </h3>
                  <div className="mt-4 divide-y divide-[var(--border-hairline)]">
                    {dateOverrides.length === 0 ? (
                      <p className="py-4 text-xs text-ink-muted">Chưa có ngày khóa/mở lẻ nào.</p>
                    ) : (
                      dateOverrides.map((ov) => (
                        <div
                          key={ov.date}
                          className="flex items-center justify-between gap-4 py-3 text-xs"
                        >
                          <div>
                            <p className="font-mono-num font-bold text-ink">
                              {formatDateVi(ov.date)} ·{' '}
                              <span
                                className={
                                  ov.mode === 'closed'
                                    ? 'text-red-700 dark:text-red-300'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {ov.mode === 'closed' ? 'Khóa cả ngày' : 'Mở full 3 ca'}
                              </span>
                            </p>
                            <p className="mt-0.5 text-ink-muted">{ov.reason}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onDeleteOverride(ov.date)}
                            aria-label={`Xóa ngoại lệ ngày ${ov.date}`}
                            className="rounded-lg border border-hairline p-2 text-ink-muted hover:text-red-700 dark:hover:text-red-300"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: KANBAN BOOKINGS PIPELINE + SEARCH + MANUAL ZALO BOOKING */}
          {activeTab === 'kanban' && (() => {
            const q = bookingSearch.trim().toLowerCase();
            const filteredBookings = bookings.filter((b) => {
              const matchesQuery =
                !q ||
                b.bookingCode.toLowerCase().includes(q) ||
                b.customerName.toLowerCase().includes(q) ||
                b.customerPhone.toLowerCase().includes(q) ||
                b.packageName.toLowerCase().includes(q);
              const matchesStatus =
                bookingStatusFilter === 'all' || b.status === bookingStatusFilter;
              return matchesQuery && matchesStatus;
            });

            const hasCancelled = filteredBookings.some((b) => b.status === 'cancelled');
            const visibleColumns =
              bookingStatusFilter === 'all'
                ? hasCancelled
                  ? [...KANBAN_STATUSES, CANCELLED_STATUS_COLUMN]
                  : KANBAN_STATUSES
                : bookingStatusFilter === 'cancelled'
                  ? [CANCELLED_STATUS_COLUMN]
                  : KANBAN_STATUSES.filter((c) => c.id === bookingStatusFilter);

            return (
              <div className="space-y-5">
                {/* Search, Filter & Manual Booking Toolbar */}
                <div className="flex flex-col gap-3 rounded-2xl border border-hairline bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-1 flex-wrap items-center gap-2.5">
                    <div className="relative min-w-[200px] flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                      <input
                        type="search"
                        value={bookingSearch}
                        onChange={(e) => setBookingSearch(e.target.value)}
                        placeholder="Tìm theo mã đơn, tên khách, SĐT..."
                        className="w-full rounded-xl border border-hairline bg-canvas py-2 pr-3 pl-9 text-xs text-ink"
                      />
                    </div>
                    <select
                      aria-label="Lọc trạng thái đơn"
                      value={bookingStatusFilter}
                      onChange={(e) =>
                        setBookingStatusFilter(e.target.value as 'all' | BookingStatus)
                      }
                      className="rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink"
                    >
                      <option value="all">Tất cả trạng thái ({bookings.length})</option>
                      {KANBAN_STATUSES.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label} ({bookings.filter((b) => b.status === s.id).length})
                        </option>
                      ))}
                      <option value="cancelled">
                        {CANCELLED_STATUS_COLUMN.label} (
                        {bookings.filter((b) => b.status === 'cancelled').length})
                      </option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowManualForm((prev) => !prev)}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 py-2 text-xs font-semibold"
                  >
                    {showManualForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                    {showManualForm ? 'Đóng form tạo đơn' : 'Tạo đơn thủ công (Khách Zalo)'}
                  </button>
                </div>

                {/* Inline Manual Zalo Booking Form */}
                {showManualForm && (
                  <form
                    onSubmit={handleCreateManualBooking}
                    className="rounded-2xl border border-season/40 bg-surface p-6"
                  >
                    <div className="border-b border-hairline pb-3">
                      <h3 className="text-base font-semibold text-ink">
                        Tạo đơn đặt lịch thủ công (Khách đặt qua Zalo / Trực tiếp)
                      </h3>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        Đơn mới sẽ tự động khóa ca chụp trên lịch công khai và sinh mã Gallery + PIN
                        cho khách.
                      </p>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <label className="block text-xs font-medium text-ink-secondary">
                          Tên khách hàng *
                        </label>
                        <input
                          type="text"
                          required
                          value={manualName}
                          onChange={(e) => setManualName(e.target.value)}
                          placeholder="VD: Nguyễn Minh Anh"
                          className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-ink-secondary">
                          Số điện thoại / Zalo *
                        </label>
                        <input
                          type="tel"
                          required
                          value={manualPhone}
                          onChange={(e) => setManualPhone(e.target.value)}
                          placeholder="09xx xxx xxx"
                          className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-ink-secondary">
                          Chọn gói chụp
                        </label>
                        <select
                          value={manualPackageId}
                          onChange={(e) => setManualPackageId(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-ink"
                        >
                          {packages.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatVnd(p.price)}
                              {p.isPerStudent ? '/HS' : ''})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-ink-secondary">
                          Ngày chụp
                        </label>
                        <input
                          type="date"
                          required
                          value={manualDate}
                          onChange={(e) => setManualDate(e.target.value)}
                          className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-ink-secondary">
                          Khung giờ
                        </label>
                        <select
                          value={manualSlotId}
                          onChange={(e) => setManualSlotId(e.target.value as TimeSlotId)}
                          className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                        >
                          {TIME_SLOTS.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label} ({s.timeRange})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-ink-secondary">
                          Địa điểm chụp
                        </label>
                        <input
                          type="text"
                          value={manualLocation}
                          onChange={(e) => setManualLocation(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                        />
                      </div>

                      <div className="sm:col-span-2 lg:col-span-3">
                        <label className="block text-xs font-medium text-ink-secondary">
                          Ghi chú đơn chụp
                        </label>
                        <input
                          type="text"
                          value={manualNotes}
                          onChange={(e) => setManualNotes(e.target.value)}
                          placeholder="Concept áo dài, nhóm 3 bạn, lưu ý giờ hẹn..."
                          className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                        />
                      </div>
                    </div>

                    {manualError && (
                      <p
                        role="alert"
                        className="mt-3 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-800 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200"
                      >
                        {manualError}
                      </p>
                    )}

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-hairline pt-4">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-ink">
                        <input
                          type="checkbox"
                          checked={manualDeposited}
                          onChange={(e) => setManualDeposited(e.target.checked)}
                          className="h-4 w-4 accent-[var(--accent-season)]"
                        />
                        Đánh dấu đã nhận cọc (khóa lịch ngay lập tức)
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setManualError(null);
                            setShowManualForm(false);
                          }}
                          className="rounded-xl border border-hairline bg-canvas px-4 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={manualSubmitting}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-season px-5 py-2 text-xs font-semibold disabled:opacity-60"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {manualSubmitting ? 'Đang lưu Cloud...' : 'Lưu & Khóa ca lịch'}
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Kanban Columns */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {visibleColumns.map((col) => {
                    const colBookings = filteredBookings.filter((b) => b.status === col.id);
                    return (
                      <div
                        key={col.id}
                        className="flex flex-col rounded-2xl border border-hairline bg-surface p-4"
                      >
                        <div className="flex items-center justify-between border-b border-hairline pb-3">
                          <h3 className="text-sm font-bold text-ink">{col.label}</h3>
                          <span className="font-mono-num text-xs text-ink-muted">
                            {colBookings.length}
                          </span>
                        </div>

                        <div className="mt-3 space-y-3">
                          {colBookings.length === 0 ? (
                            <p className="py-4 text-center text-xs text-ink-muted">Chưa có đơn</p>
                          ) : (
                            colBookings.map((b) => (
                              <div
                                key={b.bookingCode}
                                className="rounded-xl border border-hairline bg-canvas p-3.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono-num font-bold text-season">
                                    {b.bookingCode}
                                  </span>
                                  <span className="font-mono-num font-bold text-ink">
                                    {formatVnd(b.totalAmount)}
                                  </span>
                                </div>
                                <p className="mt-1 text-sm font-semibold text-ink">
                                  {b.customerName}
                                </p>
                                <p className="text-ink-secondary">
                                  {b.packageName} · {b.customerPhone}
                                </p>
                                <p className="mt-1 font-mono-num text-[11px] text-ink-muted">
                                  {formatDateVi(b.date)} · {b.slotId} · PIN {b.galleryPin}
                                </p>
                                <p className="mt-1 text-[11px] text-ink-secondary">
                                  {b.location}
                                </p>
                                {(() => {
                                  const coords = parseCoordsFromInput(b.location);
                                  if (!coords) return null;
                                  return (
                                    <a
                                      href={buildGoogleMapsDirectionsUrl(coords)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-season underline underline-offset-2"
                                    >
                                      <MapPin className="h-3 w-3" />
                                      Chỉ đường Google Maps
                                    </a>
                                  );
                                })()}
                                <p className="mt-1 text-[11px] text-ink-muted">
                                  Đã cọc: <strong>{formatVnd(b.paidAmount)}</strong> /{' '}
                                  {formatVnd(b.depositAmount)} ·{' '}
                                  {b.allowPortfolio ? 'Cho đăng Portfolio' : 'Riêng tư tuyệt đối'}
                                </p>

                                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                                  <select
                                    aria-label={`Đổi trạng thái đơn ${b.bookingCode}`}
                                    value={b.status}
                                    onChange={(e) => {
                                      const nextStatus = e.target.value as BookingStatus;
                                      const requiresDepositCheck = requiresCompletedDepositBeforeStatus(
                                        nextStatus,
                                        b.paidAmount,
                                        b.depositAmount,
                                      );
                                      if (requiresDepositCheck) {
                                        setDepositPrompt({
                                          booking: b,
                                          nextStatus,
                                          amountInput: String(Math.max(b.depositAmount, b.paidAmount)),
                                          error: null,
                                          confirmOverpay: false,
                                        });
                                        return;
                                      }
                                      onUpdateBooking({
                                        ...b,
                                        status: nextStatus,
                                      });
                                    }}
                                    className="min-w-[110px] flex-1 rounded-lg border border-hairline bg-surface px-2 py-1.5 text-[11px] font-medium text-ink"
                                  >
                                    {KANBAN_STATUSES.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.label}
                                      </option>
                                    ))}
                                    <option value="cancelled">Đã hủy</option>
                                  </select>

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
                                      className="rounded-lg bg-season px-2.5 py-1.5 text-[11px] font-semibold"
                                    >
                                      Duyệt cọc
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedGalleryCode(b.bookingCode);
                                      setActiveTab('gallery_raw');
                                    }}
                                    aria-label={`Mở Gallery đơn ${b.bookingCode}`}
                                    className="rounded-lg border border-hairline bg-surface px-2 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
                                  >
                                    Gallery
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => downloadBookingIcs(b)}
                                    title="Thêm vào Lịch điện thoại (.ics · nhắc trước 90 phút)"
                                    aria-label={`Xuất lịch .ics đơn ${b.bookingCode}`}
                                    className="rounded-lg border border-hairline bg-surface p-1.5 text-season hover:bg-subtle"
                                  >
                                    <CalendarPlus className="h-3.5 w-3.5" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => downloadAgreementPdf(b, settings.bank)}
                                    aria-label={`Tải PDF đơn ${b.bookingCode}`}
                                    className="rounded-lg border border-hairline bg-surface p-1.5 text-ink hover:bg-subtle"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </button>

                                  {confirmDeleteBookingCode === b.bookingCode ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onDeleteBooking(b.bookingCode);
                                          setConfirmDeleteBookingCode(null);
                                        }}
                                        className="rounded-lg bg-red-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700"
                                      >
                                        Xóa hẳn
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteBookingCode(null)}
                                        className="rounded-lg border border-hairline bg-surface px-2 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
                                      >
                                        Hủy
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteBookingCode(b.bookingCode)}
                                      aria-label={`Xóa đơn ${b.bookingCode}`}
                                      className="rounded-lg border border-hairline bg-surface p-1.5 text-ink-muted hover:border-red-300 hover:text-red-700 dark:hover:border-red-700 dark:hover:text-red-300"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* TAB: GALLERY UPLOADER, CANON DPP 4 & RAW .CR2/.CR3 SCRIPT */}
          {activeTab === 'gallery_raw' && !selectedGallery && (
            <div className="rounded-2xl border border-hairline bg-surface p-10 text-center">
              {selectedBookingMissingGallery ? (
                <>
                  <p className="font-mono-num text-xs font-bold text-season">
                    Đơn {selectedBookingMissingGallery.bookingCode} · PIN{' '}
                    {selectedBookingMissingGallery.galleryPin}
                  </p>
                  <h2 className="mt-1.5 text-base font-semibold text-ink">
                    Đơn của {selectedBookingMissingGallery.customerName} chưa khởi tạo thư viện
                    Gallery
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-lg text-xs text-ink-secondary">
                    Hệ thống không tự mở nhầm Gallery của đơn khác. Bạn có thể mở mục Kho ảnh &amp;
                    Drive 5 TB để tạo thư mục Drive cho đơn này, hoặc tạo khung Gallery rỗng ngay
                    tại đây.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setActiveTab('photos')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-season px-4 py-2 text-xs font-semibold text-[var(--accent-on)]"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      Mở Kho Drive 5 TB cho đơn {selectedBookingMissingGallery.bookingCode}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const b = selectedBookingMissingGallery;
                        onUpdateGallery({
                          bookingCode: b.bookingCode,
                          ownerUid: b.ownerUid,
                          customerName: b.customerName,
                          packageName: b.packageName,
                          pin: b.galleryPin,
                          driveFolderUrl: b.driveFolderUrl || '',
                          rootFolderId: b.rootFolderId,
                          rawFolderId: b.rawFolderId,
                          retouchFolderId: b.retouchFolderId,
                          retouchQuota: b.retouchQuota,
                          selectionLocked: false,
                          balancePaid: b.paidAmount >= b.totalAmount && b.totalAmount > 0,
                          balanceAmount: Math.max(0, b.totalAmount - Math.max(b.paidAmount, b.depositAmount)),
                          photos: [],
                          updatedAtIso: new Date().toISOString(),
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-4 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Khởi tạo khung Gallery ngay
                    </button>
                  </div>
                  {galleries.length > 0 && (
                    <div className="mt-5 flex items-center justify-center gap-2 text-xs">
                      <span className="text-ink-muted">Hoặc chuyển sang Gallery đã có:</span>
                      <select
                        aria-label="Chọn đơn Gallery khác"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) setSelectedGalleryCode(e.target.value);
                        }}
                        className="rounded-xl border border-hairline bg-canvas px-3 py-1.5 text-xs font-semibold text-ink"
                      >
                        <option value="">-- Chọn đơn khác --</option>
                        {galleries.map((g) => (
                          <option key={g.bookingCode} value={g.bookingCode}>
                            {g.bookingCode} — {g.customerName}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <h2 className="text-base font-semibold text-ink">
                    {selectedGalleryCode
                      ? `Chưa tìm thấy Gallery cho đơn ${selectedGalleryCode}`
                      : 'Chưa có đơn hàng nào để mở Gallery & Canon DPP 4'}
                  </h2>
                  <p className="mt-1.5 text-xs text-ink-secondary">
                    Khi có khách đặt lịch hoặc bạn tạo đơn thủ công, thư viện ảnh và công cụ lọc
                    file RAW mở Canon DPP 4 sẽ tự động hiện sẵn tại đây.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setActiveTab('photos')}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-4 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                    >
                      <ImagePlus className="h-3.5 w-3.5 text-season" />
                      Mở Kho Drive 5 TB
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('kanban');
                        setShowManualForm(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-season px-4 py-2 text-xs font-semibold"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tạo đơn chụp mới
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'gallery_raw' && selectedGallery && (
            <div className="space-y-6">
              {/* Canon DPP 4 RAW Studio Integration */}
              <CanonDppCard
                bookingCode={selectedGallery.bookingCode}
                customerName={selectedGallery.customerName}
                photos={selectedGallery.photos}
                retouchQuota={selectedGallery.retouchQuota}
              />

              {/* Upload real preview photos into Client Gallery */}
              <div className="rounded-2xl border border-hairline bg-surface p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-ink">
                      Tải ảnh cho khách chọn (Đơn {selectedGallery.bookingCode})
                    </h2>
                    <p className="mt-1 text-xs text-ink-secondary">
                      Chọn nhiều ảnh từ máy tính hoặc dán link ảnh Drive để khách vào Gallery (PIN{' '}
                      <strong className="font-mono-num">{selectedGallery.pin}</strong>) thả tim chọn
                      ảnh Retouch.
                    </p>
                  </div>
                  <select
                    aria-label="Chọn đơn Gallery"
                    value={selectedGallery.bookingCode}
                    onChange={(e) => setSelectedGalleryCode(e.target.value)}
                    className="rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink"
                  >
                    {galleries.map((g) => (
                      <option key={g.bookingCode} value={g.bookingCode}>
                        {g.bookingCode} — {g.customerName} (PIN: {g.pin})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <label className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold">
                    <Upload className="h-4 w-4" />
                    Chọn nhiều ảnh từ máy
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="sr-only"
                      onChange={(e) => void handleUploadGalleryFiles(e.target.files)}
                    />
                  </label>

                  <form
                    onSubmit={handleAddGalleryPhotoByUrl}
                    className="flex flex-1 flex-wrap gap-2"
                  >
                    <input
                      type="text"
                      value={galleryFilename}
                      onChange={(e) => setGalleryFilename(e.target.value)}
                      placeholder="Tên file (VD: IMG_6041)"
                      className="font-mono-num w-36 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                    />
                    <input
                      type="url"
                      value={galleryPhotoUrl}
                      onChange={(e) => setGalleryPhotoUrl(e.target.value)}
                      placeholder="Hoặc dán link ảnh Google Drive..."
                      className="min-w-[180px] flex-1 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                    />
                    <button
                      type="submit"
                      className="rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                    >
                      Thêm link
                    </button>
                  </form>
                </div>

                {selectedGallery.photos.length > 0 && (
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                    {selectedGallery.photos.map((ph) => (
                      <div
                        key={ph.id}
                        className="relative overflow-hidden rounded-xl border border-hairline bg-canvas"
                      >
                        <img
                          src={ph.previewUrl}
                          alt={ph.filename}
                          referrerPolicy="no-referrer"
                          className="aspect-square w-full object-cover"
                        />
                        <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[10px]">
                          <span className="font-mono-num truncate font-semibold text-ink">
                            {ph.filename}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateGallery({
                                ...selectedGallery,
                                photos: selectedGallery.photos.filter((x) => x.id !== ph.id),
                              })
                            }
                            aria-label={`Xóa ảnh ${ph.filename}`}
                            className="text-red-700 dark:text-red-300"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="space-y-5 rounded-2xl border border-hairline bg-surface p-6 lg:col-span-5">
                  <div>
                    <h3 className="text-base font-semibold text-ink">
                      Cầu nối Google Drive &amp; Mở khóa tải Final
                    </h3>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-ink-secondary">
                      Link thư mục Google Drive 5TB
                    </label>
                    <input
                      type="url"
                      value={driveUrlDraft}
                      onChange={(e) => {
                        const nextUrl = e.target.value;
                        setDriveUrlDraft(nextUrl);
                        if (driveUrlTimerRef.current !== null) {
                          window.clearTimeout(driveUrlTimerRef.current);
                        }
                        const targetGallery = selectedGallery;
                        driveUrlTimerRef.current = window.setTimeout(() => {
                          driveUrlTimerRef.current = null;
                          onUpdateGallery({
                            ...targetGallery,
                            driveFolderUrl: nextUrl,
                            updatedAtIso: new Date().toISOString(),
                          });
                        }, 400);
                      }}
                      onBlur={() => {
                        if (driveUrlTimerRef.current !== null) {
                          window.clearTimeout(driveUrlTimerRef.current);
                          driveUrlTimerRef.current = null;
                          onUpdateGallery({
                            ...selectedGallery,
                            driveFolderUrl: driveUrlDraft,
                            updatedAtIso: new Date().toISOString(),
                          });
                        }
                      }}
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateGallery({
                          ...selectedGallery,
                          selectionLocked: !selectedGallery.selectionLocked,
                        })
                      }
                      className="rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs font-semibold text-ink"
                    >
                      {selectedGallery.selectionLocked ? 'Mở lại Vòng 1' : 'Khóa Vòng 1'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateGallery({
                          ...selectedGallery,
                          balancePaid: !selectedGallery.balancePaid,
                        })
                      }
                      className="rounded-xl bg-season px-3.5 py-2 text-xs font-semibold"
                    >
                      {selectedGallery.balancePaid
                        ? 'Đã mở khóa tải Final'
                        : 'Xác nhận TT & Mở khóa tải'}
                    </button>
                  </div>

                  {(() => {
                    const summary = calculateGallerySelection(
                      selectedGallery.photos,
                      selectedGallery.retouchQuota,
                    );
                    return (
                      <div className="rounded-xl border border-hairline bg-canvas p-4">
                        <p className="font-mono-num text-xs font-bold text-ink">
                          Phiếu Retouch · {summary.selectedCount} tấm
                        </p>
                        <pre className="mt-2 whitespace-pre-wrap font-mono-num text-[11px] leading-relaxed text-ink-secondary">
                          {summary.retouchBriefText || 'Khách chưa chọn tấm ảnh nào.'}
                        </pre>
                      </div>
                    );
                  })()}
                </div>

                <div className="space-y-4 rounded-2xl border border-hairline bg-surface p-6 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-ink">
                        Script lọc file RAW (.CR2) tự động
                      </h3>
                    </div>
                    <div className="flex gap-1 rounded-lg bg-subtle p-1">
                      <button
                        type="button"
                        onClick={() => setScriptLang('powershell')}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                          scriptLang === 'powershell' ? 'bg-surface text-ink' : 'text-ink-secondary'
                        }`}
                      >
                        PowerShell (Win)
                      </button>
                      <button
                        type="button"
                        onClick={() => setScriptLang('python')}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                          scriptLang === 'python' ? 'bg-surface text-ink' : 'text-ink-secondary'
                        }`}
                      >
                        Python
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const scripts = generateRawFilterScripts(
                      selectedGallery.bookingCode,
                      selectedGallery.photos,
                    );
                    const activeCode =
                      scriptLang === 'powershell' ? scripts.powershell : scripts.python;
                    return (
                      <>
                        <pre className="max-h-[300px] overflow-auto rounded-xl border border-hairline bg-[#141413] p-4 font-mono-num text-xs leading-relaxed text-[#F5F4F0]">
                          {activeCode}
                        </pre>
                        <button
                          type="button"
                          onClick={() => handleCopyScript(activeCode)}
                          className="inline-flex items-center gap-2 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold"
                        >
                          {copiedScript ? (
                            <Check className="h-4 w-4" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                          {copiedScript ? 'Đã chép Script lọc .CR2!' : 'Sao chép Script lọc RAW'}
                        </button>
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}

          {/* TAB: QR STUDIO & VIETQR BANK SETTINGS */}
          {activeTab === 'qr_bank' && (
            <div className="space-y-6">
              <QrStudioPanel
                bookings={bookings}
                activeCampaign={activeCampaign}
                packages={packages}
              />

              <div className="rounded-2xl border border-hairline bg-surface p-6">
                <h3 className="text-base font-semibold text-ink">
                  Cấu hình tài khoản &amp; mã QR nhận chuyển khoản
                </h3>
                <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-8">
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Mã ngân hàng / BIN VietQR (VD: 970454, MB, VCB)
                      </label>
                      <input
                        type="text"
                        value={settings.bank.bankId}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            bank: { ...settings.bank, bankId: e.target.value.toUpperCase() },
                          })
                        }
                        className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm font-bold text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Tên ngân hàng hiển thị
                      </label>
                      <input
                        type="text"
                        value={settings.bank.bankName}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            bank: { ...settings.bank, bankName: e.target.value },
                          })
                        }
                        className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm font-semibold text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Số tài khoản
                      </label>
                      <input
                        type="text"
                        value={settings.bank.bankAccount}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            bank: { ...settings.bank, bankAccount: e.target.value },
                          })
                        }
                        className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm font-bold text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary">
                        Tên chủ tài khoản (không dấu)
                      </label>
                      <input
                        type="text"
                        value={settings.bank.bankAccountName}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            bank: {
                              ...settings.bank,
                              bankAccountName: e.target.value.toUpperCase(),
                            },
                          })
                        }
                        className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-sm font-bold text-ink"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-ink-secondary">
                        Ảnh QR ngân hàng gắn sẵn (để trống nếu muốn tự sinh VietQR động)
                      </label>
                      <input
                        type="text"
                        value={settings.bank.qrImageUrl ?? ''}
                        placeholder="/assets/aistudio/tknh_4643ae47.jpg"
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            bank: {
                              ...settings.bank,
                              qrImageUrl: e.target.value,
                            },
                          })
                        }
                        className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col items-center justify-center rounded-xl border border-hairline bg-canvas p-4 lg:col-span-4">
                    {settings.bank.qrImageUrl?.trim() ? (
                      <img
                        src={settings.bank.qrImageUrl.trim()}
                        alt={`QR tài khoản ${settings.bank.bankAccountName}`}
                        className="w-44 rounded-xl border border-hairline bg-white"
                      />
                    ) : (
                      <p className="text-center text-xs text-ink-muted">
                        Đang dùng mã VietQR tự sinh theo STK
                      </p>
                    )}
                    <p className="mt-2 text-center font-mono-num text-xs font-bold text-ink">
                      {settings.bank.bankAccountName}
                    </p>
                    <p className="text-center font-mono-num text-[11px] text-ink-muted">
                      {settings.bank.bankName} · {settings.bank.bankAccount}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 13: SYSTEM STATUS & TWO-WAY GITHUB AUTO-UPDATER */}
          {activeTab === 'system_update' && (
            <AdminSystemUpdatePanel
              status={systemStatus}
              checking={checkingSystem}
              updating={updatingSystem}
              autoPullEnabled={autoPullEnabled}
              syncSteps={syncSteps}
              updateMessage={updateNotice}
              updateError={updateError}
              reloadingSoon={reloadingSoon}
              onToggleAutoPull={handleToggleAutoPull}
              onCheckNow={() => void checkSystemUpdateStatus(false)}
              onUpdateNow={() => void triggerSystemUpdateNow()}
            />
          )}
        </div>
      </div>

      {/* Quick prompt for actual paid amount when switching an unpaid order to deposited/later status */}
      {depositPrompt && (() => {
        const rawTrimmed = depositPrompt.amountInput.trim();
        const numericVal = rawTrimmed === '' ? Number.NaN : Number(rawTrimmed);
        const parsedAmount =
          Number.isFinite(numericVal) && Math.round(numericVal) > 0
            ? Math.round(numericVal)
            : null;
        const isOverMaxCap = parsedAmount !== null && parsedAmount > 50_000_000;
        const isBelowDeposit =
          parsedAmount !== null && parsedAmount < depositPrompt.booking.depositAmount;
        const isOverTotal =
          parsedAmount !== null && !isOverMaxCap && parsedAmount > depositPrompt.booking.totalAmount;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="deposit-prompt-title"
            onClick={() => setDepositPrompt(null)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setDepositPrompt(null);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          >
            <form
              noValidate
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                if (parsedAmount === null) {
                  setDepositPrompt((prev) =>
                    prev
                      ? {
                          ...prev,
                          error: 'Vui lòng nhập số tiền thực nhận hợp lệ lớn hơn 0đ.',
                        }
                      : null,
                  );
                  return;
                }
                if (isOverMaxCap) {
                  setDepositPrompt((prev) =>
                    prev
                      ? {
                          ...prev,
                          error: 'Số tiền thực nhận không được vượt quá 50.000.000đ.',
                        }
                      : null,
                  );
                  return;
                }
                if (isBelowDeposit) {
                  setDepositPrompt((prev) =>
                    prev
                      ? {
                          ...prev,
                          error: 'Số tiền đã nhận phải đạt tối thiểu tiền cọc trước khi chuyển trạng thái.',
                        }
                      : null,
                  );
                  return;
                }
                if (isOverTotal && !depositPrompt.confirmOverpay) {
                  setDepositPrompt((prev) =>
                    prev
                      ? {
                          ...prev,
                          error:
                            'Vui lòng tích xác nhận thu vượt tổng đơn ban đầu (có phụ phí) trước khi lưu.',
                        }
                      : null,
                  );
                  return;
                }
                const { booking, nextStatus } = depositPrompt;
                onUpdateBooking({
                  ...booking,
                  status: nextStatus,
                  paidAmount: parsedAmount,
                  ...(!booking.confirmedAtIso
                    ? { confirmedAtIso: new Date().toISOString() }
                    : {}),
                });
                setDepositPrompt(null);
              }}
              className="w-full max-w-sm rounded-2xl border border-hairline bg-surface p-6 shadow-xl"
            >
              <h3 id="deposit-prompt-title" className="text-base font-semibold text-ink">
                Xác nhận số tiền thực nhận ({depositPrompt.booking.bookingCode})
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                Bạn đang chuyển đơn của <strong>{depositPrompt.booking.customerName}</strong> sang{' '}
                <strong>
                  {KANBAN_STATUSES.find((s) => s.id === depositPrompt.nextStatus)?.label ??
                    depositPrompt.nextStatus}
                </strong>{' '}
                nhưng đơn chưa ghi nhận tiền cọc. Nhập số tiền thực nhận để doanh thu khớp chuẩn:
              </p>
              <div className="mt-4">
                <label
                  htmlFor="deposit-prompt-amount"
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Số tiền thực nhận (VNĐ · cọc {formatVnd(depositPrompt.booking.depositAmount)} /
                  tổng đơn {formatVnd(depositPrompt.booking.totalAmount)})
                </label>
                <input
                  id="deposit-prompt-amount"
                  type="number"
                  min={depositPrompt.booking.depositAmount}
                  max={50000000}
                  step={1000}
                  autoFocus
                  aria-invalid={Boolean(depositPrompt.error || isOverMaxCap || isBelowDeposit)}
                  value={depositPrompt.amountInput}
                  onChange={(e) =>
                    setDepositPrompt((prev) =>
                      prev
                        ? {
                            ...prev,
                            amountInput: e.target.value,
                            error: null,
                            confirmOverpay: false,
                          }
                        : null,
                    )
                  }
                  className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm font-bold text-ink"
                />
              </div>

              {isOverMaxCap && (
                <p
                  role="alert"
                  className="mt-2.5 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  Số tiền thực nhận không được vượt quá 50.000.000đ.
                </p>
              )}

              {isBelowDeposit && (
                <p
                  role="alert"
                  className="mt-2.5 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  Số tiền đã nhận phải đạt tối thiểu tiền cọc trước khi chuyển trạng thái.
                </p>
              )}

              {isOverTotal && parsedAmount !== null && (
                <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <p className="leading-relaxed">
                    Số tiền <strong className="font-mono-num">{formatVnd(parsedAmount)}</strong> lớn
                    hơn tổng đơn ban đầu (
                    <strong className="font-mono-num">
                      {formatVnd(depositPrompt.booking.totalAmount)}
                    </strong>
                    ), có thể do phụ phí retouch thêm hoặc phát sinh.
                  </p>
                  <label className="mt-2.5 flex cursor-pointer items-start gap-2 font-semibold">
                    <input
                      type="checkbox"
                      checked={depositPrompt.confirmOverpay}
                      onChange={(e) =>
                        setDepositPrompt((prev) =>
                          prev
                            ? {
                                ...prev,
                                confirmOverpay: e.target.checked,
                                error: e.target.checked ? null : prev.error,
                              }
                            : null,
                        )
                      }
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-season)]"
                    />
                    <span>Xác nhận thu vượt tổng đơn ban đầu (có phụ phí)</span>
                  </label>
                </div>
              )}

              {depositPrompt.error && !isOverMaxCap && (
                <p
                  role="alert"
                  className="mt-2.5 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  {depositPrompt.error}
                </p>
              )}

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDepositPrompt(null)}
                  className="rounded-xl border border-hairline bg-canvas px-4 py-2 text-xs font-semibold text-ink hover:bg-subtle"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={
                    isBelowDeposit ||
                    isOverMaxCap ||
                    (isOverTotal && !depositPrompt.confirmOverpay)
                  }
                  className="rounded-xl bg-season px-4 py-2 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  Xác nhận lưu
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </section>
  );
}
