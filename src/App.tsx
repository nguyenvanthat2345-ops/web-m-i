import { onAuthStateChanged, User } from 'firebase/auth';
import {
  ArrowRight,
  CalendarDays,
  ExternalLink,
  MessageSquare,
  Phone,
  QrCode,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { BookingSection } from './components/BookingSection';
import { CustomerAiWidget } from './components/CustomerAiWidget';
import { AppRoute, Navbar } from './components/Navbar';
import { PortfolioSection } from './components/PortfolioSection';
import { ProcessFaqSection } from './components/ProcessFaqSection';
import {
  ADDONS,
  BRAND_LOGO_URL,
  DEFAULT_SEASONAL_CAMPAIGNS,
  DEFAULT_SITE_CONTENT,
  DEFAULT_STUDIO_SETTINGS,
  PACKAGES,
} from './data/catalog';
import { BookingPrefillPayload } from './types/ai';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { saveAiPersona } from './services/aiApi';
import {
  createBookingViaWorker,
  fetchAdminGalleriesViaWorker,
  hydrateAdminBridgeConfig,
  isBridgeConfigured,
} from './services/bridgeApi';
import { getSavedCustomerThreadId, subscribeSingleChatThread } from './services/chatStore';
import { auth, isVerifiedAdminUser, testConnection } from './services/firebase';
import { notifyAdminEventFireAndForget } from './services/pushNotifications';
import {
  deleteBookingFromCloud,
  deleteDateOverrideFromCloud,
  deletePackageFromCloud,
  deletePortfolioItemFromCloud,
  deletePromoCodeFromCloud,
  fetchAuthorizedBookings,
  fetchAuthorizedGalleries,
  fetchPublicStudioData,
  loadLocalState,
  patchGalleryFieldsToCloud,
  persistLocalState,
  syncAddonsToCloud,
  syncBookingToCloud,
  syncCampaignToCloud,
  syncDateOverrideToCloud,
  syncGalleryToCloud,
  syncPackageToCloud,
  syncPortfolioItemToCloud,
  syncPortfolioOrderToCloud,
  syncPromoCodeToCloud,
  syncSiteContentToCloud,
  syncStudioSettingsToCloud,
} from './services/studioStore';
import {
  AddonItem,
  BookedSlot,
  BookingRecord,
  CustomPromoCode,
  DateOverride,
  GalleryRecord,
  PackageCategory,
  PhotoPackage,
  PortfolioItem,
  SeasonalCampaign,
  SeasonId,
  SiteContent,
  StudioSettings,
  UiUxConfig,
} from './types/studio';
import {
  resolveAppModeConfig,
  resolveInitialRoute,
  sanitizeRouteForMode,
} from './utils/appMode';
import {
  installClientAntiTamperGuard,
  recomputeAuthoritativeBooking,
} from './utils/antiTamper';
import { sanitizeExternalHref, sanitizeImageSrc } from './utils/mediaHelper';
import { resolveActiveSeason, shouldPreserveConfirmedCloudSlot } from './utils/studioLogic';
import {
  getUiUxFontScalePercent,
  getUiUxRadiusTokens,
  resolveActiveThemeTokens,
  sanitizeUiUxConfig,
} from './utils/uiUxHelpers';

const LazyAdminView = lazy(() =>
  import('./components/AdminView').then((mod) => ({ default: mod.AdminView })),
);
const LazyGalleryView = lazy(() =>
  import('./components/GalleryView').then((mod) => ({ default: mod.GalleryView })),
);
const LazyLiveChatView = lazy(() =>
  import('./components/LiveChatView').then((mod) => ({ default: mod.LiveChatView })),
);
const LazyVietQrModal = lazy(() =>
  import('./components/VietQrModal').then((mod) => ({ default: mod.VietQrModal })),
);
const LazyShareQrModal = lazy(() =>
  import('./components/ShareQrModal').then((mod) => ({ default: mod.ShareQrModal })),
);
const LazyTermsModal = lazy(() =>
  import('./components/TermsModal').then((mod) => ({ default: mod.TermsModal })),
);
const LazyOrderTrackerModal = lazy(() =>
  import('./components/OrderTrackerModal').then((mod) => ({ default: mod.OrderTrackerModal })),
);

const DANGEROUS_BACKUP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stripDangerousKeys(value: unknown, depth = 0): unknown {
  if (depth > 16 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item, depth + 1));
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (DANGEROUS_BACKUP_KEYS.has(key)) continue;
    clean[key] = stripDangerousKeys(val, depth + 1);
  }
  return clean;
}

function hasFalseSyncResult(res: unknown): boolean {
  if (res === false) return true;
  if (Array.isArray(res)) return res.some(hasFalseSyncResult);
  return false;
}

export default function App() {
  const initialLocal = useMemo(() => loadLocalState(), []);
  const urlParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);

  const currentPathname = useMemo(() => {
    if (typeof window === 'undefined') return '/';
    return window.location.pathname;
  }, []);

  const currentHostname = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return window.location.hostname;
  }, []);

  const modeConfig = useMemo(
    () =>
      resolveAppModeConfig(
        import.meta.env.VITE_APP_MODE,
        import.meta.env.PROD,
        urlParams,
        currentPathname,
        currentHostname,
      ),
    [urlParams, currentPathname, currentHostname],
  );

  const initialRoute: AppRoute = resolveInitialRoute(modeConfig, urlParams, currentPathname);

  const [route, setRoute] = useState<AppRoute>(initialRoute);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [customerUnreadChat, setCustomerUnreadChat] = useState(0);
  const isOnline = useOnlineStatus();
  const [settings, setSettings] = useState<StudioSettings>(initialLocal.settings);
  const [siteContent, setSiteContent] = useState<SiteContent>(initialLocal.siteContent);
  const [portfolio, setPortfolio] = useState<PortfolioItem[]>(initialLocal.portfolio);
  const [customPromos, setCustomPromos] = useState<CustomPromoCode[]>(initialLocal.customPromos);
  const [packages, setPackages] = useState<PhotoPackage[]>(initialLocal.packages);
  const [addons, setAddons] = useState<AddonItem[]>(initialLocal.addons);
  const [campaigns, setCampaigns] = useState<SeasonalCampaign[]>(initialLocal.campaigns);
  const [dateOverrides, setDateOverrides] = useState<DateOverride[]>(initialLocal.overrides);
  const [bookings, setBookings] = useState<BookingRecord[]>(initialLocal.bookings);
  const [galleries, setGalleries] = useState<GalleryRecord[]>(initialLocal.galleries);
  const [cloudBookedSlots, setCloudBookedSlots] = useState<BookedSlot[]>([]);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);

  const [activeBookingModal, setActiveBookingModal] = useState<BookingRecord | null>(null);
  const bookingsRef = useRef<BookingRecord[]>(bookings);
  bookingsRef.current = bookings;
  const galleriesRef = useRef<GalleryRecord[]>(galleries);
  galleriesRef.current = galleries;
  const activeBookingModalRef = useRef<BookingRecord | null>(activeBookingModal);
  activeBookingModalRef.current = activeBookingModal;
  const wasSignedInRef = useRef<boolean>(false);
  const [aiBookingPrefill, setAiBookingPrefill] = useState<BookingPrefillPayload | null>(null);
  const [bookingCategoryFocus, setBookingCategoryFocus] = useState<{
    category: PackageCategory;
    nonce: number;
  } | null>(null);
  const [liveChatInitialDraft, setLiveChatInitialDraft] = useState<string>('');
  const [shareQrOpen, setShareQrOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [trackerOpen, setTrackerOpen] = useState(false);
  const [galleryPreload, setGalleryPreload] = useState<{ code: string; pin: string }>({
    code: urlParams.get('id') || '',
    pin: '',
  });

  const activeCampaign = useMemo(
    () => resolveActiveSeason(campaigns, settings.seasonMode, settings.manualSeasonId),
    [campaigns, settings.seasonMode, settings.manualSeasonId],
  );

  const activeProfile = useMemo(
    () =>
      settings.scheduleProfiles.find((p) => p.id === settings.activeProfileId) ??
      settings.scheduleProfiles[0],
    [settings],
  );

  const allBookedSlots: BookedSlot[] = useMemo(() => {
    const map = new Map<string, BookedSlot>();
    for (const s of cloudBookedSlots) {
      map.set(`${s.date}_${s.slotId}`, s);
    }
    for (const b of bookings) {
      const slotKey = `${b.date}_${b.slotId}`;
      const existing = map.get(slotKey);
      if (existing && shouldPreserveConfirmedCloudSlot(existing.status, b.status)) {
        continue;
      }
      map.set(slotKey, {
        bookingCode: b.bookingCode,
        date: b.date,
        slotId: b.slotId,
        status: b.status,
        ownerUid: b.ownerUid,
      });
    }
    return Array.from(map.values());
  }, [cloudBookedSlots, bookings]);

  const uiUx = useMemo(() => sanitizeUiUxConfig(siteContent.uiUx), [siteContent.uiUx]);

  // Apply 7-season theme + Light/Darkroom + Admin UI/UX CSS tokens cleanly to :root
  useEffect(() => {
    const root = document.documentElement;
    const resolved = resolveActiveThemeTokens(activeCampaign.theme, uiUx);
    const radius = getUiUxRadiusTokens(uiUx.borderRadius);

    root.classList.toggle('dark', resolved.isDark);
    root.style.setProperty('--bg-canvas', resolved.bgCanvas);
    root.style.setProperty('--bg-surface', resolved.bgSurface);
    root.style.setProperty('--bg-subtle', resolved.bgSubtle);
    root.style.setProperty('--ink-primary', resolved.inkPrimary);
    root.style.setProperty('--ink-secondary', resolved.inkSecondary);
    root.style.setProperty('--ink-muted', resolved.inkMuted);
    root.style.setProperty('--accent-season', resolved.accentSeason);
    root.style.setProperty('--accent-season-soft', resolved.accentSoft);
    root.style.setProperty('--accent-on', resolved.accentOn);
    root.style.setProperty('--ui-radius-card', radius.card);
    root.style.setProperty('--ui-radius-control', radius.control);
    root.style.setProperty('--ui-radius-btn', radius.button);
    root.style.fontSize = getUiUxFontScalePercent(uiUx.fontScale);
    root.dataset.reducedMotion = uiUx.reducedMotion ? 'true' : 'false';

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolved.bgCanvas);
    }
  }, [activeCampaign, uiUx]);

  // Boot Firebase connection check, public config load, Auth listener & Anti-Tamper guard
  useEffect(() => {
    void testConnection();
    const hydrateFromCloud = () => {
      void fetchPublicStudioData().then((remote) => {
        if (remote.settings) {
          setSettings(remote.settings);
          persistLocalState({ settings: remote.settings });
          if (remote.settings.aiPersona) {
            saveAiPersona(remote.settings.aiPersona);
          }
        }
        if (remote.siteContent) {
          setSiteContent(remote.siteContent);
          persistLocalState({ siteContent: remote.siteContent });
        }
        if (remote.portfolio) {
          setPortfolio(remote.portfolio);
          persistLocalState({ portfolio: remote.portfolio });
        }
        if (remote.customPromos) {
          setCustomPromos(remote.customPromos);
          persistLocalState({ customPromos: remote.customPromos });
        }
        if (remote.packages) {
          setPackages(remote.packages);
          persistLocalState({ packages: remote.packages });
        }
        if (remote.addons) {
          setAddons(remote.addons);
          persistLocalState({ addons: remote.addons });
        }
        if (remote.campaigns) {
          setCampaigns(remote.campaigns);
          persistLocalState({ campaigns: remote.campaigns });
        }
        if (remote.overrides) {
          setDateOverrides(remote.overrides);
          persistLocalState({ overrides: remote.overrides });
        }
        if (remote.bookedSlots) setCloudBookedSlots(remote.bookedSlots);
      });
    };

    hydrateFromCloud();

    const removeTamperGuard = installClientAntiTamperGuard({
      isAdminMode: modeConfig.adminAllowed,
      isProduction: import.meta.env.PROD,
      onProtectedStorageTamper: () => {
        hydrateFromCloud();
      },
    });

    const unsub = onAuthStateChanged(auth, (user) => {
      const wasSignedIn = wasSignedInRef.current;
      wasSignedInRef.current = Boolean(user);
      setAuthUser(user);
      if (user && user.emailVerified) {
        void fetchAuthorizedBookings()
          .then((remoteBookings) => {
            setBookings(remoteBookings);
            persistLocalState({ bookings: remoteBookings });
          })
          .catch(() => {});

        const isAdmin = isVerifiedAdminUser(user);
        if (isAdmin) {
          hydrateAdminBridgeConfig();
        }
        const canFetchSignedAdmin = isAdmin && isBridgeConfigured();

        void Promise.all([
          fetchAuthorizedGalleries().catch(() => null as GalleryRecord[] | null),
          canFetchSignedAdmin
            ? fetchAdminGalleriesViaWorker().catch(() => [] as GalleryRecord[])
            : Promise.resolve([] as GalleryRecord[]),
        ]).then(([remoteGalleries, signedAdminGalleries]) => {
          if (remoteGalleries === null && signedAdminGalleries.length === 0) return;
          const map = new Map<string, GalleryRecord>();
          (remoteGalleries ?? []).forEach((g) => map.set(g.bookingCode.toUpperCase(), g));
          signedAdminGalleries.forEach((sg) => {
            const key = sg.bookingCode.toUpperCase();
            const existing = map.get(key);
            map.set(
              key,
              existing
                ? {
                    ...existing,
                    ...sg,
                    photos: sg.photos.length > 0 ? sg.photos : existing.photos,
                  }
                : sg,
            );
          });
          const merged = Array.from(map.values());
          setGalleries(merged);
          persistLocalState({ galleries: merged });
        });
      } else if ((wasSignedIn && !user) || !modeConfig.adminAllowed) {
        setBookings([]);
        setGalleries([]);
        persistLocalState({ bookings: [], galleries: [] });
      }
    });
    return () => {
      unsub();
      removeTamperGuard();
    };
  }, [modeConfig.adminAllowed]);

  // Track unread Studio replies for the customer's active Live Chat thread
  useEffect(() => {
    if (modeConfig.isDesktopAdminShell) return;
    const savedThreadId = getSavedCustomerThreadId();
    if (!savedThreadId) {
      setCustomerUnreadChat(0);
      return;
    }
    return subscribeSingleChatThread(savedThreadId, (thread) => {
      setCustomerUnreadChat(thread?.unreadByCustomer ?? 0);
    });
  }, [modeConfig.isDesktopAdminShell, route]);

  // Set window title cleanly for Desktop Admin App vs Public Web
  useEffect(() => {
    if (modeConfig.isDesktopAdminShell && route === 'admin') {
      document.title = `${siteContent.brandName} — Admin Desktop Studio`;
    } else {
      document.title = `${siteContent.brandName} — Student Photography & Media`;
    }
  }, [modeConfig.isDesktopAdminShell, route, siteContent.brandName]);

  const handleNavigate = (nextRoute: AppRoute, sectionId?: string) => {
    const safeRoute = sanitizeRouteForMode(nextRoute, modeConfig);
    setRoute(safeRoute);
    if (safeRoute === 'home') {
      window.setTimeout(() => {
        if (!sectionId || sectionId === 'top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
        }
      }, 40);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const runCloudSync = (label: string, op: Promise<unknown>) => {
    void op
      .then((res) => {
        if (hasFalseSyncResult(res)) {
          setCloudSyncError(
            `Chưa đồng bộ được "${label}" lên web khách vì bạn chưa đăng nhập tài khoản Google Admin trên cửa sổ này. Thay đổi hiện mới lưu trên máy cục bộ.`,
          );
          return;
        }
        setCloudSyncError((prev) => (prev && prev.includes(label) ? null : prev));
      })
      .catch((err) => {
        const raw = err instanceof Error ? err.message : String(err || '');
        const shortMsg = raw.includes('permission-denied')
          ? 'không đủ quyền Firestore (hãy đăng nhập đúng tài khoản Google Admin và deploy firestore.rules mới)'
          : 'mất kết nối hoặc dữ liệu bị từ chối bởi Firestore';
        setCloudSyncError(
          `Chưa đồng bộ được "${label}" lên Cloud: ${shortMsg}. Thay đổi hiện mới lưu cục bộ trên máy này.`,
        );
      });
  };

  const handleUpdateSettings = (next: StudioSettings) => {
    setSettings(next);
    persistLocalState({ settings: next });
    runCloudSync('Cài đặt Studio', syncStudioSettingsToCloud(next));
  };

  const siteSyncTimerRef = useRef<number | null>(null);

  const handleUpdateSiteContent = (next: SiteContent) => {
    setSiteContent(next);
    persistLocalState({ siteContent: next });
    if (siteSyncTimerRef.current !== null) {
      window.clearTimeout(siteSyncTimerRef.current);
    }
    siteSyncTimerRef.current = window.setTimeout(() => {
      siteSyncTimerRef.current = null;
      runCloudSync('Nội dung Website', syncSiteContentToCloud(next));
    }, 350);
  };

  const handleAddPortfolioItem = (item: PortfolioItem) => {
    const withOrder: PortfolioItem = { ...item, sortOrder: 0 };
    const updated = [withOrder, ...portfolio].map((p, idx) => ({ ...p, sortOrder: idx }));
    setPortfolio(updated);
    persistLocalState({ portfolio: updated });
    runCloudSync(
      'Thêm ảnh Portfolio',
      Promise.all([syncPortfolioItemToCloud(withOrder), syncPortfolioOrderToCloud(updated)]),
    );
  };

  const handleUpdatePortfolioItem = (item: PortfolioItem) => {
    setPortfolio((prev) => {
      const updated = prev.map((p) => (p.id === item.id ? item : p));
      persistLocalState({ portfolio: updated });
      return updated;
    });
    runCloudSync('Cập nhật ảnh Portfolio', syncPortfolioItemToCloud(item));
  };

  const handleDeletePortfolioItem = (id: string) => {
    setPortfolio((prev) => {
      const updated = prev.filter((p) => p.id !== id);
      persistLocalState({ portfolio: updated });
      return updated;
    });
    runCloudSync('Xóa ảnh Portfolio', deletePortfolioItemFromCloud(id));
  };

  const handleReorderPortfolio = (nextList: PortfolioItem[]) => {
    const ordered = nextList.map((item, idx) => ({ ...item, sortOrder: idx }));
    setPortfolio(ordered);
    persistLocalState({ portfolio: ordered });
    runCloudSync('Thứ tự Portfolio', syncPortfolioOrderToCloud(ordered));
  };

  const handleUpsertPromo = (promo: CustomPromoCode) => {
    setCustomPromos((prev) => {
      const exists = prev.some((p) => p.id === promo.id);
      const updated = exists ? prev.map((p) => (p.id === promo.id ? promo : p)) : [promo, ...prev];
      persistLocalState({ customPromos: updated });
      return updated;
    });
    runCloudSync(`Mã ưu đãi ${promo.code}`, syncPromoCodeToCloud(promo));
  };

  const handleDeletePromo = (id: string) => {
    setCustomPromos((prev) => {
      const updated = prev.filter((p) => p.id !== id);
      persistLocalState({ customPromos: updated });
      return updated;
    });
    runCloudSync('Xóa mã ưu đãi', deletePromoCodeFromCloud(id));
  };

  const handleUpsertPackage = (pkg: PhotoPackage) => {
    setPackages((prev) => {
      const exists = prev.some((p) => p.id === pkg.id);
      const updated = exists ? prev.map((p) => (p.id === pkg.id ? pkg : p)) : [...prev, pkg];
      persistLocalState({ packages: updated });
      return updated;
    });
    runCloudSync(`Gói ${pkg.name}`, syncPackageToCloud(pkg));
  };

  const handleDeletePackage = (id: string) => {
    setPackages((prev) => {
      const updated = prev.filter((p) => p.id !== id);
      persistLocalState({ packages: updated });
      return updated;
    });
    runCloudSync('Xóa gói chụp', deletePackageFromCloud(id));
  };

  const handleResetPackages = () => {
    const customIdsToRemove = packages
      .filter((pkg) => !PACKAGES.some((def) => def.id === pkg.id))
      .map((pkg) => pkg.id);
    setPackages(PACKAGES);
    persistLocalState({ packages: PACKAGES });
    runCloudSync(
      'Khôi phục gói chụp mặc định',
      Promise.all([
        ...PACKAGES.map((pkg) => syncPackageToCloud(pkg)),
        ...customIdsToRemove.map((id) => deletePackageFromCloud(id)),
      ]),
    );
  };

  const handleUpdateAddons = (next: AddonItem[]) => {
    setAddons(next);
    persistLocalState({ addons: next });
    runCloudSync('Dịch vụ Add-on', syncAddonsToCloud(next));
  };

  const campaignSyncTimersRef = useRef<Map<string, number>>(new Map());

  const handleUpdateCampaign = (next: SeasonalCampaign) => {
    setCampaigns((prev) => {
      const updated = prev.map((c) => (c.id === next.id ? next : c));
      persistLocalState({ campaigns: updated });
      return updated;
    });
    const prevTimer = campaignSyncTimersRef.current.get(next.id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }
    const timer = window.setTimeout(() => {
      campaignSyncTimersRef.current.delete(next.id);
      runCloudSync(`Chiến dịch ${next.name}`, syncCampaignToCloud(next));
    }, 350);
    campaignSyncTimersRef.current.set(next.id, timer);
  };

  const handleUpsertOverride = (ov: DateOverride) => {
    setDateOverrides((prev) => {
      const exists = prev.some((item) => item.date === ov.date);
      const updated = exists
        ? prev.map((item) => (item.date === ov.date ? ov : item))
        : [...prev, ov];
      updated.sort((a, b) => a.date.localeCompare(b.date));
      persistLocalState({ overrides: updated });
      return updated;
    });
    runCloudSync(`Lịch ngày ${ov.date}`, syncDateOverrideToCloud(ov));
  };

  const handleDeleteOverride = (dateStr: string) => {
    setDateOverrides((prev) => {
      const updated = prev.filter((item) => item.date !== dateStr);
      persistLocalState({ overrides: updated });
      return updated;
    });
    runCloudSync(`Xóa lịch ngày ${dateStr}`, deleteDateOverrideFromCloud(dateStr));
  };

  const registerBookingRecord = (booking: BookingRecord, openModal: boolean) => {
    setBookings((prev) => {
      const newBookings = [booking, ...prev];
      persistLocalState({ bookings: newBookings });
      return newBookings;
    });

    const balanceAmount = Math.max(0, booking.totalAmount - booking.depositAmount);

    // Initialize clean 2-way Gallery record ready for Drive 5 TB folder linkage
    const newGallery: GalleryRecord = {
      bookingCode: booking.bookingCode,
      ownerUid: booking.ownerUid,
      customerName: booking.customerName,
      packageName: booking.packageName,
      pin: booking.galleryPin,
      driveFolderUrl: booking.driveFolderUrl || '',
      rootFolderId: booking.rootFolderId,
      rawFolderId: booking.rawFolderId,
      retouchFolderId: booking.retouchFolderId,
      retouchQuota: booking.retouchQuota,
      selectionLocked: false,
      balancePaid: false,
      balanceAmount,
      updatedAtIso: new Date().toISOString(),
      photos: [],
    };

    setGalleries((prev) => {
      const nextGalleries = [newGallery, ...prev];
      persistLocalState({ galleries: nextGalleries });
      return nextGalleries;
    });

    if (openModal) {
      setActiveBookingModal(booking);
    }
  };

  const handleCreateBooking = async (
    booking: BookingRecord,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (siteContent.bookingPaused) {
      return {
        ok: false,
        error:
          siteContent.bookingPausedMessage ||
          'Studio hiện đang tạm ngưng nhận lịch mới. Vui lòng liên hệ Zalo.',
      };
    }

    const verified = recomputeAuthoritativeBooking(booking, {
      packages,
      addons,
      customPromos,
      activeCampaign,
      allCampaigns: campaigns,
      activeProfile,
      dateOverrides,
      bookedSlots: allBookedSlots,
    });
    if (!verified.valid || !verified.booking) {
      return {
        ok: false,
        error: verified.reason || 'Thông tin đặt lịch chưa hợp lệ hoặc ca chụp đã kín.',
      };
    }

    const finalBooking: BookingRecord = authUser?.emailVerified
      ? { ...verified.booking, ownerUid: authUser.uid }
      : verified.booking;

    // Persist authoritatively BEFORE displaying the real VietQR transfer modal
    if (authUser?.emailVerified) {
      const synced = await syncBookingToCloud(finalBooking, 'create').catch(() => false);
      if (!synced && isBridgeConfigured()) {
        const res = await createBookingViaWorker(finalBooking, finalBooking.addonSummary);
        if (!res.ok) return res;
      }
    } else if (isBridgeConfigured()) {
      const res = await createBookingViaWorker(finalBooking, finalBooking.addonSummary);
      if (!res.ok) return res;
    }

    registerBookingRecord(finalBooking, true);
    notifyAdminEventFireAndForget({
      type: 'new_booking',
      bookingCode: finalBooking.bookingCode,
      customerName: finalBooking.customerName,
      packageName: finalBooking.packageName,
      date: finalBooking.date,
    });
    return { ok: true };
  };

  const handleCreateBookingFromAdmin = async (
    booking: BookingRecord,
  ): Promise<{ ok: boolean; error?: string; localOnly?: boolean }> => {
    if (authUser?.emailVerified) {
      try {
        const synced = await syncBookingToCloud(booking, 'create');
        if (!synced) {
          registerBookingRecord(booking, false);
          return {
            ok: true,
            localOnly: true,
            error: 'Chưa đồng bộ được Cloud — đơn mới lưu cục bộ trên máy này.',
          };
        }
        registerBookingRecord(booking, false);
        setCloudSyncError((prev) =>
          prev && prev.includes(booking.bookingCode) ? null : prev,
        );
        return { ok: true };
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err || '');
        const reason = /permission-denied|already-exists/i.test(raw)
          ? 'Ca chụp này có thể đã kín hoặc bị từ chối bởi Firestore.'
          : 'Không thể ghi đơn lên Cloud. Vui lòng kiểm tra kết nối mạng.';
        setCloudSyncError(`Tạo đơn thủ công ${booking.bookingCode} thất bại: ${reason}`);
        return { ok: false, error: reason };
      }
    }

    registerBookingRecord(booking, false);
    setCloudSyncError(
      `Đơn thủ công ${booking.bookingCode} mới lưu cục bộ (chưa đăng nhập Google Admin nên chưa khóa ca trên lịch khách).`,
    );
    return {
      ok: true,
      localOnly: true,
      error: 'Đơn mới lưu cục bộ (chưa đăng nhập Google Admin để khóa ca trên Cloud).',
    };
  };

  const handleUpdateBooking = (
    updated: BookingRecord,
    options?: { skipCloudSync?: boolean },
  ) => {
    setBookings((prev) => {
      const next = prev.map((b) => (b.bookingCode === updated.bookingCode ? updated : b));
      persistLocalState({ bookings: next });
      return next;
    });
    if (activeBookingModal?.bookingCode === updated.bookingCode) {
      setActiveBookingModal(updated);
    }
    if (!options?.skipCloudSync) {
      runCloudSync(`Cập nhật đơn ${updated.bookingCode}`, syncBookingToCloud(updated, 'update'));
    }
  };

  const handleDeleteBooking = (bookingCode: string) => {
    const cleanCode = bookingCode.trim().toUpperCase();
    const targetBooking = bookings.find((b) => b.bookingCode.toUpperCase() === cleanCode);
    setBookings((prev) => {
      const next = prev.filter((b) => b.bookingCode.toUpperCase() !== cleanCode);
      persistLocalState({ bookings: next });
      return next;
    });
    setGalleries((prev) => {
      const next = prev.filter((g) => g.bookingCode.toUpperCase() !== cleanCode);
      persistLocalState({ galleries: next });
      return next;
    });
    setCloudBookedSlots((prev) =>
      prev.filter((s) =>
        s.bookingCode
          ? s.bookingCode.toUpperCase() !== cleanCode
          : !(targetBooking && s.date === targetBooking.date && s.slotId === targetBooking.slotId),
      ),
    );
    if (activeBookingModal?.bookingCode.toUpperCase() === cleanCode) {
      setActiveBookingModal(null);
    }
    runCloudSync(
      `Xóa đơn ${cleanCode}`,
      deleteBookingFromCloud(
        cleanCode,
        targetBooking ? { date: targetBooking.date, slotId: targetBooking.slotId } : undefined,
      ),
    );
  };

  const handleImportFullBackup = (rawBackup: Record<string, unknown>): boolean => {
    const sanitized = stripDangerousKeys(rawBackup);
    if (!isPlainRecord(sanitized)) return false;
    const backup = sanitized;
    const hasKnownKey =
      'settings' in backup ||
      'siteContent' in backup ||
      'packages' in backup ||
      'bookings' in backup;
    if (!hasKnownKey) return false;

    // Cancel any pending debounced cloud writes so stale edits do not overwrite restored data
    if (siteSyncTimerRef.current !== null) {
      window.clearTimeout(siteSyncTimerRef.current);
      siteSyncTimerRef.current = null;
    }
    campaignSyncTimersRef.current.forEach((timerId) => {
      window.clearTimeout(timerId);
    });
    campaignSyncTimersRef.current.clear();

    const patch: Parameters<typeof persistLocalState>[0] = {};
    const cloudTasks: Promise<unknown>[] = [];
    const isAdminCloudSignedIn = isVerifiedAdminUser(authUser);

    if (isPlainRecord(backup.settings)) {
      const raw = backup.settings;
      const rawBank = isPlainRecord(raw.bank) ? raw.bank : {};
      const validProfiles = Array.isArray(raw.scheduleProfiles)
        ? raw.scheduleProfiles.filter(
            (p): p is StudioSettings['scheduleProfiles'][number] =>
              isPlainRecord(p) &&
              typeof p.id === 'string' &&
              p.id.trim().length > 0 &&
              typeof p.name === 'string' &&
              isPlainRecord(p.weeklySlots),
          )
        : [];
      const scheduleProfiles =
        validProfiles.length > 0 ? validProfiles : DEFAULT_STUDIO_SETTINGS.scheduleProfiles;
      const activeProfileId =
        typeof raw.activeProfileId === 'string' &&
        scheduleProfiles.some((p) => p.id === raw.activeProfileId)
          ? raw.activeProfileId
          : scheduleProfiles[0].id;
      const next: StudioSettings = {
        ...DEFAULT_STUDIO_SETTINGS,
        bank: {
          bankId:
            typeof rawBank.bankId === 'string' && rawBank.bankId.trim()
              ? rawBank.bankId
              : DEFAULT_STUDIO_SETTINGS.bank.bankId,
          bankName:
            typeof rawBank.bankName === 'string' && rawBank.bankName.trim()
              ? rawBank.bankName
              : DEFAULT_STUDIO_SETTINGS.bank.bankName,
          bankAccount:
            typeof rawBank.bankAccount === 'string' && rawBank.bankAccount.trim()
              ? rawBank.bankAccount
              : DEFAULT_STUDIO_SETTINGS.bank.bankAccount,
          bankAccountName:
            typeof rawBank.bankAccountName === 'string' && rawBank.bankAccountName.trim()
              ? rawBank.bankAccountName
              : DEFAULT_STUDIO_SETTINGS.bank.bankAccountName,
          qrImageUrl:
            typeof rawBank.qrImageUrl === 'string'
              ? rawBank.qrImageUrl
              : DEFAULT_STUDIO_SETTINGS.bank.qrImageUrl,
        },
        seasonMode: raw.seasonMode === 'manual' ? 'manual' : 'auto',
        manualSeasonId:
          typeof raw.manualSeasonId === 'string' &&
          DEFAULT_SEASONAL_CAMPAIGNS.some((c) => c.id === raw.manualSeasonId)
            ? (raw.manualSeasonId as SeasonId)
            : DEFAULT_STUDIO_SETTINGS.manualSeasonId,
        activeProfileId,
        scheduleProfiles,
        ...(isPlainRecord(raw.aiPersona)
          ? {
              aiPersona: {
                assistantName:
                  typeof raw.aiPersona.assistantName === 'string' &&
                  raw.aiPersona.assistantName.trim()
                    ? raw.aiPersona.assistantName.slice(0, 60)
                    : DEFAULT_STUDIO_SETTINGS.aiPersona?.assistantName || 'Nosta',
                customInstructions:
                  typeof raw.aiPersona.customInstructions === 'string'
                    ? raw.aiPersona.customInstructions.slice(0, 2000)
                    : DEFAULT_STUDIO_SETTINGS.aiPersona?.customInstructions || '',
                autoReplyInLiveChat:
                  typeof raw.aiPersona.autoReplyInLiveChat === 'boolean'
                    ? raw.aiPersona.autoReplyInLiveChat
                    : true,
              },
            }
          : {}),
      };
      setSettings(next);
      patch.settings = next;
      cloudTasks.push(syncStudioSettingsToCloud(next));
    }

    if (isPlainRecord(backup.siteContent)) {
      const raw = backup.siteContent;
      const validHighlights = Array.isArray(raw.highlights)
        ? raw.highlights.filter(
            (h): h is SiteContent['highlights'][number] =>
              isPlainRecord(h) &&
              typeof h.kicker === 'string' &&
              typeof h.title === 'string' &&
              typeof h.subtitle === 'string',
          )
        : [];
      const pickStr = (key: keyof SiteContent, fallback: string): string =>
        typeof raw[key] === 'string' ? (raw[key] as string) : fallback;
      const pickBool = (key: keyof SiteContent, fallback: boolean): boolean =>
        typeof raw[key] === 'boolean' ? (raw[key] as boolean) : fallback;
      const next: SiteContent = {
        ...DEFAULT_SITE_CONTENT,
        brandName: pickStr('brandName', DEFAULT_SITE_CONTENT.brandName),
        brandSubtitle: pickStr('brandSubtitle', DEFAULT_SITE_CONTENT.brandSubtitle),
        logoUrl: pickStr('logoUrl', DEFAULT_SITE_CONTENT.logoUrl),
        zaloPhone: pickStr('zaloPhone', DEFAULT_SITE_CONTENT.zaloPhone),
        zaloUrl: pickStr('zaloUrl', DEFAULT_SITE_CONTENT.zaloUrl),
        tiktokHandle: pickStr('tiktokHandle', DEFAULT_SITE_CONTENT.tiktokHandle),
        tiktokUrl: pickStr('tiktokUrl', DEFAULT_SITE_CONTENT.tiktokUrl),
        region: pickStr('region', DEFAULT_SITE_CONTENT.region),
        cameraGear: pickStr('cameraGear', DEFAULT_SITE_CONTENT.cameraGear),
        heroCoverUrl: pickStr('heroCoverUrl', DEFAULT_SITE_CONTENT.heroCoverUrl),
        heroCaption: pickStr('heroCaption', DEFAULT_SITE_CONTENT.heroCaption),
        portfolioHeading: pickStr('portfolioHeading', DEFAULT_SITE_CONTENT.portfolioHeading),
        portfolioSubheading: pickStr('portfolioSubheading', DEFAULT_SITE_CONTENT.portfolioSubheading),
        beforeAfterTitle: pickStr('beforeAfterTitle', DEFAULT_SITE_CONTENT.beforeAfterTitle),
        beforeAfterSubtitle: pickStr('beforeAfterSubtitle', DEFAULT_SITE_CONTENT.beforeAfterSubtitle),
        beforeAfterExif: pickStr('beforeAfterExif', DEFAULT_SITE_CONTENT.beforeAfterExif),
        beforeAfterRawUrl: pickStr('beforeAfterRawUrl', DEFAULT_SITE_CONTENT.beforeAfterRawUrl),
        beforeAfterRetouchUrl: pickStr(
          'beforeAfterRetouchUrl',
          DEFAULT_SITE_CONTENT.beforeAfterRetouchUrl,
        ),
        aboutKicker: pickStr('aboutKicker', DEFAULT_SITE_CONTENT.aboutKicker),
        aboutTitle: pickStr('aboutTitle', DEFAULT_SITE_CONTENT.aboutTitle),
        aboutBody: pickStr('aboutBody', DEFAULT_SITE_CONTENT.aboutBody),
        bookingTermsNote: pickStr('bookingTermsNote', DEFAULT_SITE_CONTENT.bookingTermsNote),
        showSeasonalBanner: pickBool(
          'showSeasonalBanner',
          DEFAULT_SITE_CONTENT.showSeasonalBanner !== false,
        ),
        showPortfolio: pickBool('showPortfolio', DEFAULT_SITE_CONTENT.showPortfolio !== false),
        bookingPaused: pickBool('bookingPaused', Boolean(DEFAULT_SITE_CONTENT.bookingPaused)),
        bookingPausedMessage: pickStr(
          'bookingPausedMessage',
          DEFAULT_SITE_CONTENT.bookingPausedMessage || '',
        ),
        heroHeadingFont:
          raw.heroHeadingFont === 'sans' || raw.heroHeadingFont === 'editorial'
            ? raw.heroHeadingFont
            : DEFAULT_SITE_CONTENT.heroHeadingFont,
        heroHeadingSize:
          raw.heroHeadingSize === 'compact' ||
          raw.heroHeadingSize === 'large' ||
          raw.heroHeadingSize === 'default'
            ? raw.heroHeadingSize
            : DEFAULT_SITE_CONTENT.heroHeadingSize,
        heroPrimaryCta: pickStr('heroPrimaryCta', DEFAULT_SITE_CONTENT.heroPrimaryCta || ''),
        heroSecondaryCta: pickStr('heroSecondaryCta', DEFAULT_SITE_CONTENT.heroSecondaryCta || ''),
        heroPlateTopRight: pickStr(
          'heroPlateTopRight',
          DEFAULT_SITE_CONTENT.heroPlateTopRight || '',
        ),
        heroPlateBottomLeft: pickStr(
          'heroPlateBottomLeft',
          DEFAULT_SITE_CONTENT.heroPlateBottomLeft || '',
        ),
        pricingHeading: pickStr('pricingHeading', DEFAULT_SITE_CONTENT.pricingHeading || ''),
        highlights:
          validHighlights.length > 0 ? validHighlights : DEFAULT_SITE_CONTENT.highlights,
        uiUx: sanitizeUiUxConfig(isPlainRecord(raw.uiUx) ? (raw.uiUx as Partial<UiUxConfig>) : undefined),
      };
      setSiteContent(next);
      patch.siteContent = next;
      cloudTasks.push(syncSiteContentToCloud(next));
    }

    if (Array.isArray(backup.portfolio)) {
      const next: PortfolioItem[] = backup.portfolio
        .filter(
          (item): item is PortfolioItem =>
            isPlainRecord(item) &&
            typeof item.id === 'string' &&
            typeof item.title === 'string' &&
            typeof item.imageUrl === 'string',
        )
        .map((item, idx) => ({
          ...item,
          categoryLabel: typeof item.categoryLabel === 'string' ? item.categoryLabel : 'Portfolio',
          exif: typeof item.exif === 'string' ? item.exif : '',
          location: typeof item.location === 'string' ? item.location : '',
          aspect: item.aspect === 'portrait' ? 'portrait' : 'landscape',
          sortOrder: idx,
        }));
      setPortfolio(next);
      patch.portfolio = next;
      cloudTasks.push(syncPortfolioOrderToCloud(next));
    }

    if (Array.isArray(backup.customPromos)) {
      const next: CustomPromoCode[] = backup.customPromos
        .filter(
          (p): p is CustomPromoCode =>
            isPlainRecord(p) &&
            typeof p.id === 'string' &&
            typeof p.code === 'string' &&
            typeof p.discountValue === 'number' &&
            Number.isFinite(p.discountValue),
        )
        .map((p) => ({
          ...p,
          code: p.code.trim().toUpperCase(),
          label: typeof p.label === 'string' ? p.label : p.code,
          discountType:
            p.discountType === 'percent' || p.discountType === 'free_addon'
              ? p.discountType
              : 'fixed',
          discountValue:
            p.discountType === 'percent'
              ? Math.min(100, Math.max(0, p.discountValue))
              : Math.min(50_000_000, Math.max(0, p.discountValue)),
          minOrder:
            typeof p.minOrder === 'number' && Number.isFinite(p.minOrder)
              ? Math.min(50_000_000, Math.max(0, p.minOrder))
              : 0,
          enabled: Boolean(p.enabled),
        }));
      setCustomPromos(next);
      patch.customPromos = next;
      next.forEach((p) => cloudTasks.push(syncPromoCodeToCloud(p)));
    }

    if (Array.isArray(backup.packages)) {
      const validPackages: PhotoPackage[] = backup.packages
        .filter(
          (p): p is PhotoPackage =>
            isPlainRecord(p) &&
            typeof p.id === 'string' &&
            p.id.trim().length > 0 &&
            typeof p.name === 'string' &&
            p.name.trim().length > 0 &&
            typeof p.price === 'number' &&
            Number.isFinite(p.price) &&
            p.price >= 0,
        )
        .map((p) => {
          const base = PACKAGES.find((def) => def.id === p.id);
          return {
            ...(base ?? {
              category: 'solo' as PackageCategory,
              categoryLabel: '01. Solo & Portrait',
              duration: '45 phút',
              retouchCount: 5,
              description: '',
            }),
            ...p,
            price: Math.min(50_000_000, Math.max(0, Math.round(p.price))),
            retouchCount:
              typeof p.retouchCount === 'number' && Number.isFinite(p.retouchCount)
                ? Math.min(200, Math.max(0, Math.round(p.retouchCount)))
                : (base?.retouchCount ?? 5),
            enabled: p.enabled !== false,
          };
        });
      const next = validPackages.length > 0 ? validPackages : PACKAGES;
      setPackages(next);
      patch.packages = next;
      next.forEach((p) => cloudTasks.push(syncPackageToCloud(p)));
    }

    if (Array.isArray(backup.addons)) {
      const validAddons: AddonItem[] = backup.addons
        .filter(
          (a): a is AddonItem =>
            isPlainRecord(a) &&
            typeof a.id === 'string' &&
            a.id.trim().length > 0 &&
            typeof a.name === 'string' &&
            typeof a.price === 'number' &&
            Number.isFinite(a.price) &&
            a.price >= 0,
        )
        .map((a) => {
          const base = ADDONS.find((def) => def.id === a.id);
          return {
            ...(base ?? {
              unitLabel: '',
              type: 'toggle' as const,
              description: '',
            }),
            ...a,
            price: Math.min(50_000_000, Math.max(0, Math.round(a.price))),
            enabled: a.enabled !== false,
          };
        });
      const next = validAddons.length > 0 ? validAddons : ADDONS;
      setAddons(next);
      patch.addons = next;
      cloudTasks.push(syncAddonsToCloud(next));
    }

    if (Array.isArray(backup.campaigns)) {
      const byId = new Map<string, Record<string, unknown>>();
      backup.campaigns.forEach((c) => {
        if (isPlainRecord(c) && typeof c.id === 'string') {
          byId.set(c.id, c);
        }
      });
      const next: SeasonalCampaign[] = DEFAULT_SEASONAL_CAMPAIGNS.map((base) => {
        const raw = byId.get(base.id);
        if (!raw) return base;
        const rawTheme = isPlainRecord(raw.theme) ? raw.theme : {};
        const discountType =
          raw.discountType === 'percent' ||
          raw.discountType === 'fixed' ||
          raw.discountType === 'free_addon'
            ? raw.discountType
            : base.discountType;
        const rawVal =
          typeof raw.discountValue === 'number' && Number.isFinite(raw.discountValue)
            ? Math.max(0, raw.discountValue)
            : base.discountValue;
        const pickCampStr = (key: keyof SeasonalCampaign, fallback: string): string =>
          typeof raw[key] === 'string' ? (raw[key] as string) : fallback;
        const pickThemeStr = (
          key: keyof SeasonalCampaign['theme'],
          fallback: string,
        ): string => (typeof rawTheme[key] === 'string' ? (rawTheme[key] as string) : fallback);
        return {
          ...base,
          id: base.id,
          name: pickCampStr('name', base.name),
          shortName: pickCampStr('shortName', base.shortName),
          enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
          startMonthDay: pickCampStr('startMonthDay', base.startMonthDay),
          endMonthDay: pickCampStr('endMonthDay', base.endMonthDay),
          kicker: pickCampStr('kicker', base.kicker),
          headline: pickCampStr('headline', base.headline),
          subheadline: pickCampStr('subheadline', base.subheadline),
          bannerText: pickCampStr('bannerText', base.bannerText),
          promoCode: pickCampStr('promoCode', base.promoCode),
          promoLabel: pickCampStr('promoLabel', base.promoLabel),
          discountType,
          discountValue:
            discountType === 'percent' ? Math.min(100, rawVal) : Math.min(50_000_000, rawVal),
          freeAddonId:
            typeof raw.freeAddonId === 'string' ? raw.freeAddonId : base.freeAddonId,
          minOrder:
            typeof raw.minOrder === 'number' && Number.isFinite(raw.minOrder)
              ? Math.min(50_000_000, Math.max(0, raw.minOrder))
              : base.minOrder,
          featuredPackageIds: Array.isArray(raw.featuredPackageIds)
            ? raw.featuredPackageIds.filter((id): id is string => typeof id === 'string')
            : base.featuredPackageIds,
          seasonalBonusNote: pickCampStr('seasonalBonusNote', base.seasonalBonusNote),
          heroImage: pickCampStr('heroImage', base.heroImage),
          theme: {
            bgCanvas: pickThemeStr('bgCanvas', base.theme.bgCanvas),
            bgSurface: pickThemeStr('bgSurface', base.theme.bgSurface),
            bgSubtle: pickThemeStr('bgSubtle', base.theme.bgSubtle),
            inkPrimary: pickThemeStr('inkPrimary', base.theme.inkPrimary),
            inkSecondary: pickThemeStr('inkSecondary', base.theme.inkSecondary),
            inkMuted: pickThemeStr('inkMuted', base.theme.inkMuted),
            accentSeason: pickThemeStr('accentSeason', base.theme.accentSeason),
            accentSoft: pickThemeStr('accentSoft', base.theme.accentSoft),
            accentOn: pickThemeStr('accentOn', base.theme.accentOn),
            motifLabel: pickThemeStr('motifLabel', base.theme.motifLabel),
          },
        };
      });
      setCampaigns(next);
      patch.campaigns = next;
      next.forEach((c) => cloudTasks.push(syncCampaignToCloud(c)));
    }

    if (Array.isArray(backup.overrides)) {
      const next: DateOverride[] = backup.overrides
        .filter(
          (o): o is DateOverride =>
            isPlainRecord(o) &&
            typeof o.date === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(o.date) &&
            (o.mode === 'closed' || o.mode === 'custom' || o.mode === 'open_all'),
        )
        .map((o) => ({
          date: o.date,
          mode: o.mode,
          reason: typeof o.reason === 'string' ? o.reason : '',
          enabledSlots: Array.isArray(o.enabledSlots)
            ? o.enabledSlots.filter(
                (s): s is 'morning' | 'afternoon' | 'evening' =>
                  s === 'morning' || s === 'afternoon' || s === 'evening',
              )
            : [],
        }));
      setDateOverrides(next);
      patch.overrides = next;
      next.forEach((o) => cloudTasks.push(syncDateOverrideToCloud(o)));
    }

    if (Array.isArray(backup.bookings)) {
      const next: BookingRecord[] = backup.bookings
        .filter(
          (b): b is BookingRecord =>
            isPlainRecord(b) &&
            typeof b.bookingCode === 'string' &&
            b.bookingCode.trim().length > 0 &&
            typeof b.customerName === 'string' &&
            typeof b.date === 'string' &&
            typeof b.slotId === 'string' &&
            typeof b.totalAmount === 'number' &&
            Number.isFinite(b.totalAmount),
        )
        .map((b) => ({
          ...b,
          addonSummary: Array.isArray(b.addonSummary)
            ? b.addonSummary.filter((s): s is string => typeof s === 'string')
            : [],
          depositAmount:
            typeof b.depositAmount === 'number' && Number.isFinite(b.depositAmount)
              ? Math.max(0, b.depositAmount)
              : 0,
          paidAmount:
            typeof b.paidAmount === 'number' && Number.isFinite(b.paidAmount)
              ? Math.max(0, b.paidAmount)
              : 0,
        }));
      setBookings(next);
      patch.bookings = next;
      if (isAdminCloudSignedIn) {
        next.forEach((b) => cloudTasks.push(syncBookingToCloud(b, 'update')));
      }
    }

    if (Array.isArray(backup.galleries)) {
      const next: GalleryRecord[] = backup.galleries
        .filter(
          (g): g is GalleryRecord =>
            isPlainRecord(g) &&
            typeof g.bookingCode === 'string' &&
            g.bookingCode.trim().length > 0 &&
            typeof g.pin === 'string' &&
            Array.isArray(g.photos),
        )
        .map((g) => ({
          ...g,
          customerName: typeof g.customerName === 'string' ? g.customerName : 'Khách hàng',
          packageName: typeof g.packageName === 'string' ? g.packageName : 'Gói chụp Nostaldern',
          driveFolderUrl: typeof g.driveFolderUrl === 'string' ? g.driveFolderUrl : '',
          retouchQuota:
            typeof g.retouchQuota === 'number' && Number.isFinite(g.retouchQuota)
              ? Math.max(0, Math.round(g.retouchQuota))
              : 5,
          selectionLocked: Boolean(g.selectionLocked),
          balancePaid: Boolean(g.balancePaid),
          balanceAmount:
            typeof g.balanceAmount === 'number' && Number.isFinite(g.balanceAmount)
              ? Math.max(0, g.balanceAmount)
              : 0,
          updatedAtIso:
            typeof g.updatedAtIso === 'string' ? g.updatedAtIso : new Date().toISOString(),
        }));
      setGalleries(next);
      patch.galleries = next;
      if (isAdminCloudSignedIn) {
        next.forEach((g) => cloudTasks.push(syncGalleryToCloud(g)));
      }
    }

    persistLocalState(patch);
    if (cloudTasks.length > 0) {
      runCloudSync('Khôi phục bản sao lưu lên Cloud', Promise.all(cloudTasks));
    }
    return true;
  };

  const handleConfirmPayment = (bookingCode: string, paidAmount: number, bankRef: string) => {
    const cleanCode = bookingCode.trim().toUpperCase();
    const nowIso = new Date().toISOString();

    const applyPayment = (target: BookingRecord): BookingRecord => {
      const nextPaid = Math.max(target.paidAmount, paidAmount);
      const isDeposited = nextPaid >= target.depositAmount && target.depositAmount > 0;
      return {
        ...target,
        paidAmount: nextPaid,
        bankRef: bankRef || target.bankRef,
        status: isDeposited
          ? target.status === 'pending'
            ? 'deposited'
            : target.status
          : target.status,
        confirmedAtIso: isDeposited ? target.confirmedAtIso || nowIso : target.confirmedAtIso,
      };
    };

    const modalFallback =
      activeBookingModalRef.current &&
      activeBookingModalRef.current.bookingCode.toUpperCase() === cleanCode
        ? activeBookingModalRef.current
        : null;
    const knownBooking =
      bookingsRef.current.find((b) => b.bookingCode.toUpperCase() === cleanCode) ?? modalFallback;

    setActiveBookingModal((prev) =>
      prev && prev.bookingCode.toUpperCase() === cleanCode ? applyPayment(prev) : prev,
    );

    setBookings((prev) => {
      const existing = prev.find((b) => b.bookingCode.toUpperCase() === cleanCode);
      const source = existing ?? modalFallback;
      if (!source) return prev;
      const updated = applyPayment(source);
      const nextBookings = existing
        ? prev.map((b) => (b.bookingCode.toUpperCase() === cleanCode ? updated : b))
        : [updated, ...prev];
      persistLocalState({ bookings: nextBookings });
      return nextBookings;
    });

    setGalleries((prev) => {
      const idx = prev.findIndex((g) => g.bookingCode.toUpperCase() === cleanCode);
      if (idx === -1) return prev;
      const current = prev[idx];
      const effectivePaid = knownBooking
        ? Math.max(knownBooking.paidAmount, paidAmount)
        : paidAmount;
      const nextBalanceAmount = knownBooking
        ? Math.max(0, knownBooking.totalAmount - effectivePaid)
        : current.balanceAmount;
      const nextBalancePaid =
        current.balancePaid ||
        (knownBooking
          ? effectivePaid >= knownBooking.totalAmount && knownBooking.totalAmount > 0
          : false);
      const nextGalleries = prev.map((g, i) =>
        i === idx
          ? {
              ...g,
              balanceAmount: nextBalanceAmount,
              balancePaid: nextBalancePaid,
              updatedAtIso: nowIso,
            }
          : g,
      );
      persistLocalState({ galleries: nextGalleries });
      return nextGalleries;
    });
  };

  const handleUpdateGallery = (
    updated: GalleryRecord,
    options?: { skipCloudSync?: boolean; mergePhoto?: GalleryRecord['photos'][number] },
  ) => {
    const cleanCode = updated.bookingCode.toUpperCase();
    const prevGallery = galleriesRef.current.find(
      (g) => g.bookingCode.toUpperCase() === cleanCode,
    );
    const isMetadataOnlyEdit =
      Boolean(prevGallery) &&
      !options?.mergePhoto &&
      prevGallery!.photos === updated.photos;

    setGalleries((prev) => {
      const existing = prev.find((g) => g.bookingCode.toUpperCase() === cleanCode);
      let resolved: GalleryRecord = updated;
      if (options?.mergePhoto && existing) {
        const incomingPhoto = options.mergePhoto;
        const mergedPhotos = existing.photos.some((p) => p.id === incomingPhoto.id)
          ? existing.photos.map((p) => (p.id === incomingPhoto.id ? incomingPhoto : p))
          : [...existing.photos, incomingPhoto];
        resolved = {
          ...existing,
          rootFolderId: updated.rootFolderId ?? existing.rootFolderId,
          rawFolderId: updated.rawFolderId ?? existing.rawFolderId,
          retouchFolderId: updated.retouchFolderId ?? existing.retouchFolderId,
          driveFolderUrl: updated.driveFolderUrl || existing.driveFolderUrl,
          updatedAtIso: updated.updatedAtIso,
          photos: mergedPhotos,
        };
      }
      const next = existing
        ? prev.map((g) => (g.bookingCode.toUpperCase() === cleanCode ? resolved : g))
        : [resolved, ...prev];
      persistLocalState({ galleries: next });
      return next;
    });
    if (!options?.skipCloudSync) {
      const cloudPromise = isMetadataOnlyEdit
        ? patchGalleryFieldsToCloud(updated.bookingCode, {
            balancePaid: updated.balancePaid,
            selectionLocked: updated.selectionLocked,
            driveFolderUrl: updated.driveFolderUrl,
            rootFolderId: updated.rootFolderId,
            rawFolderId: updated.rawFolderId,
            retouchFolderId: updated.retouchFolderId,
            pin: updated.pin,
            retouchQuota: updated.retouchQuota,
            balanceAmount: updated.balanceAmount,
            customerName: updated.customerName,
            packageName: updated.packageName,
            updatedAtIso: updated.updatedAtIso,
          }).catch(() => syncGalleryToCloud(updated))
        : syncGalleryToCloud(updated);
      runCloudSync(`Thư viện ${updated.bookingCode}`, cloudPromise);
    }
  };

  const handleMergeCloudGalleries = (incoming: GalleryRecord[]) => {
    setGalleries((prev) => {
      const map = new Map<string, GalleryRecord>();
      prev.forEach((g) => map.set(g.bookingCode.toUpperCase(), g));
      incoming.forEach((g) => map.set(g.bookingCode.toUpperCase(), g));
      const next = Array.from(map.values());
      persistLocalState({ galleries: next });
      return next;
    });
  };

  const handlePreviewSeasonOnHome = (seasonId: SeasonId) => {
    handleUpdateSettings({
      ...settings,
      seasonMode: 'manual',
      manualSeasonId: seasonId,
    });
    handleNavigate('home', 'top');
  };

  const heroPhotoUrl = sanitizeImageSrc(activeCampaign.heroImage || siteContent.heroCoverUrl);
  const safeLogoUrl = sanitizeImageSrc(siteContent.logoUrl) || BRAND_LOGO_URL;
  const safeZaloUrl = sanitizeExternalHref(siteContent.zaloUrl) || 'https://zalo.me';
  const safeTiktokUrl = sanitizeExternalHref(siteContent.tiktokUrl) || 'https://www.tiktok.com';
  const showingDesktopAdmin = modeConfig.adminAllowed && route === 'admin';
  const heroSpacingClass =
    uiUx.spacingDensity === 'compact'
      ? 'pt-7 pb-10 sm:pt-9 sm:pb-12'
      : uiUx.spacingDensity === 'airy'
        ? 'pt-14 pb-20 sm:pt-20 sm:pb-24'
        : 'pt-10 pb-14 sm:pt-14 sm:pb-18';
  const showMobileBar = !showingDesktopAdmin && !modeConfig.isDesktopAdminShell && uiUx.showMobileQuickBar;

  return (
    <div id="top" className={`min-h-screen bg-canvas text-ink ${showMobileBar ? 'pb-16 md:pb-0' : ''}`}>
      {/* Admin-Configurable Top Announcement Bar */}
      {!showingDesktopAdmin && uiUx.announcementEnabled && uiUx.announcementText.trim() && (
        <div className="bg-season px-4 py-2 text-center text-xs font-medium text-[var(--accent-on)]">
          <div className="mx-auto max-w-6xl">{uiUx.announcementText}</div>
        </div>
      )}

      {!showingDesktopAdmin ? (
        <>
          {modeConfig.isDesktopAdminShell && (
            <div className="border-b border-hairline bg-surface px-4 py-2 text-xs text-ink">
              <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
                <span className="font-mono-num text-ink-secondary">
                  Đang xem trước giao diện khách hàng
                </span>
                <button
                  type="button"
                  onClick={() => handleNavigate('admin')}
                  className="rounded-lg bg-season px-3 py-1 font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90"
                >
                  Quay lại Admin
                </button>
              </div>
            </div>
          )}
          <Navbar
            activeRoute={route}
            brandName={siteContent.brandName}
            logoUrl={siteContent.logoUrl}
            chatUnreadCount={customerUnreadChat}
            sticky={uiUx.stickyNavbar}
            buttonStyle={uiUx.buttonStyle}
            onNavigate={handleNavigate}
            onOpenTracker={() => setTrackerOpen(true)}
          />
        </>
      ) : (
        <header className="sticky top-0 z-40 border-b border-hairline bg-surface/95 backdrop-blur-sm">
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src={safeLogoUrl}
                alt={`Logo ${siteContent.brandName}`}
                referrerPolicy="no-referrer"
                className="h-7 w-7 shrink-0 rounded-full border border-hairline bg-white object-cover"
              />
              <span className="font-mono-num truncate text-sm font-bold tracking-tight text-ink">
                {siteContent.brandName} · Admin Studio
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-3 text-xs text-ink-muted">
              {!isOnline && (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                  <WifiOff className="h-3.5 w-3.5" />
                  Đang ngoại tuyến
                </span>
              )}
              <button
                type="button"
                onClick={() => handleNavigate('home', 'top')}
                className="rounded-lg border border-hairline bg-canvas px-2.5 py-1 font-medium text-ink transition-colors hover:bg-subtle"
              >
                Xem web khách
              </button>
              <span className="hidden font-mono-num sm:inline">Firebase: nostaldern-drive</span>
            </div>
          </div>
        </header>
      )}

      {showingDesktopAdmin && cloudSyncError && (
        <div
          role="alert"
          className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3">
            <span>{cloudSyncError}</span>
            <button
              type="button"
              onClick={() => setCloudSyncError(null)}
              className="shrink-0 font-semibold underline"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      <main>
        {route === 'home' && (
          <>
            {/* Seasonal Promotion Strip (Admin Toggleable) */}
            {siteContent.showSeasonalBanner !== false && (
              <div className="border-b border-hairline bg-season-soft">
                <div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:px-6">
                  <div className="flex items-start gap-2 text-ink sm:items-center">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-season sm:mt-0" />
                    <p className="leading-relaxed">
                      <span className="font-semibold text-season">{activeCampaign.shortName}</span>
                      <span aria-hidden="true" className="mx-1.5 text-ink-muted">
                        ·
                      </span>
                      <span>{activeCampaign.bannerText}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleNavigate('home', 'pricing')}
                    className="self-start shrink-0 whitespace-nowrap font-mono-num text-[11px] font-bold text-season underline underline-offset-4 sm:self-auto"
                  >
                    Xem bảng giá ưu đãi
                  </button>
                </div>
              </div>
            )}

            {/* Editorial Hero (Admin-Configurable Split / Reversed / Centered Layout) */}
            <section className={`mx-auto max-w-6xl px-4 sm:px-6 ${heroSpacingClass}`}>
              <div
                className={`grid grid-cols-1 items-stretch gap-8 ${
                  uiUx.heroLayout === 'centered' ? '' : 'lg:grid-cols-12'
                }`}
              >
                {/* Typography & Primary Focal CTA */}
                <div
                  className={`flex flex-col justify-between gap-8 ${
                    uiUx.heroLayout === 'centered'
                      ? 'mx-auto max-w-3xl items-center text-center'
                      : uiUx.heroLayout === 'reversed'
                        ? 'lg:order-2 lg:col-span-7'
                        : 'lg:col-span-7'
                  }`}
                >
                  <div>
                    <p className="font-mono-num text-xs text-season">{activeCampaign.kicker}</p>
                    <h1
                      className={`mt-4 font-semibold leading-[1.12] tracking-tight text-ink ${
                        siteContent.heroHeadingFont === 'sans' ? 'font-sans' : 'font-editorial'
                      } ${
                        siteContent.heroHeadingSize === 'compact'
                          ? 'text-3xl sm:text-4xl lg:text-[2.65rem]'
                          : siteContent.heroHeadingSize === 'large'
                            ? 'text-4xl sm:text-5xl lg:text-[3.75rem]'
                            : 'text-4xl sm:text-5xl lg:text-[3.25rem]'
                      }`}
                    >
                      {activeCampaign.headline}
                    </h1>
                    <p
                      className={`mt-5 text-base leading-relaxed text-ink-secondary ${
                        uiUx.heroLayout === 'centered' ? 'mx-auto max-w-2xl' : 'max-w-xl'
                      }`}
                    >
                      {activeCampaign.subheadline}
                    </p>

                    <div
                      className={`mt-8 flex flex-wrap items-center gap-4 ${
                        uiUx.heroLayout === 'centered' ? 'justify-center' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleNavigate('home', 'booking')}
                        data-btn-style={uiUx.buttonStyle}
                        className="ui-btn-primary inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-6 py-3.5 text-sm font-semibold transition-opacity hover:opacity-90"
                      >
                        {siteContent.heroPrimaryCta?.trim() || 'Đặt lịch & Tính báo giá'}
                        <ArrowRight className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleNavigate('gallery')}
                        data-btn-style={uiUx.buttonStyle}
                        className="ui-btn-secondary inline-flex shrink-0 items-center gap-2 whitespace-nowrap border border-hairline bg-surface px-5 py-3.5 text-sm font-medium text-ink transition-colors hover:bg-subtle"
                      >
                        {siteContent.heroSecondaryCta?.trim() || 'Vào Gallery nhận ảnh'}
                      </button>
                    </div>
                  </div>

                  {/* Quiet Campaign Note */}
                  <div className="w-full border-t border-hairline pt-5 text-xs text-ink-secondary">
                    <span className="font-semibold text-ink">{activeCampaign.theme.motifLabel}</span>
                    <span className="mx-2 text-ink-muted">·</span>
                    <span>{activeCampaign.seasonalBonusNote}</span>
                  </div>
                </div>

                {/* Real Uploaded Photo OR Minimalist NL Studio Viewfinder Plate */}
                <div
                  className={`ui-card relative flex min-h-[340px] flex-col justify-between overflow-hidden border border-hairline bg-surface ${
                    uiUx.heroLayout === 'centered'
                      ? 'mx-auto w-full max-w-3xl'
                      : uiUx.heroLayout === 'reversed'
                        ? 'lg:order-1 lg:col-span-5'
                        : 'lg:col-span-5'
                  }`}
                >
                  {heroPhotoUrl ? (
                    <>
                      <img
                        src={heroPhotoUrl}
                        alt={`Ảnh chụp thực tế ${siteContent.brandName} — ${activeCampaign.name}`}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-5 text-white">
                        <p className="font-mono-num text-[11px] opacity-90">
                          {siteContent.brandName} · {activeCampaign.shortName.toUpperCase()}
                        </p>
                        <p className="mt-1 text-sm font-medium">{siteContent.heroCaption}</p>
                      </div>
                    </>
                  ) : (
                    <div className="flex h-full flex-col justify-between p-6 sm:p-7">
                      <div className="flex items-center justify-between font-mono-num text-[11px] text-ink-muted">
                        <span>{activeCampaign.shortName.toUpperCase()}</span>
                        <span>{siteContent.heroPlateTopRight?.trim() || 'MINIMALIST · RAW'}</span>
                      </div>

                      <div className="my-auto flex flex-col items-center py-6 text-center">
                        <img
                          src={safeLogoUrl}
                          alt={`Logo ${siteContent.brandName}`}
                          referrerPolicy="no-referrer"
                          className="h-32 w-32 rounded-full border border-hairline bg-white object-cover shadow-xs"
                        />
                        <p className="mt-5 font-mono-num text-sm font-bold tracking-[0.18em] text-ink">
                          {siteContent.brandName}
                        </p>
                        <p className="mt-1 text-xs text-ink-secondary">
                          {siteContent.brandSubtitle}
                        </p>
                        <p className="mt-2 font-mono-num text-[11px] text-ink-muted">
                          {siteContent.heroCaption}
                        </p>
                      </div>

                      <div className="flex items-center justify-between border-t border-hairline pt-4 text-xs">
                        <span className="font-mono-num text-[11px] text-ink-muted">
                          {siteContent.heroPlateBottomLeft?.trim() || 'Hậu kỳ thủ công · RAW'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleNavigate('chat')}
                          className="inline-flex items-center gap-1.5 font-semibold text-season hover:underline"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          Nhắn tư vấn trực tiếp
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Full-Width 4-Column Studio Strip Below Hero Split (Admin Toggleable) */}
              {uiUx.showHighlightsStrip && (
                <div className="mt-10 grid grid-cols-2 gap-4 border-t border-hairline pt-8 lg:grid-cols-4">
                  {siteContent.highlights.slice(0, 4).map((hl, idx) => (
                    <div key={idx}>
                      <p className="font-mono-num text-xs text-ink-muted">{hl.kicker}</p>
                      <p className="mt-1 text-sm font-semibold text-ink">
                        {hl.title || (idx === 2 ? activeProfile?.academicYear : '')}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-secondary">{hl.subtitle}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Portfolio (Admin Toggleable) */}
            {siteContent.showPortfolio !== false && (
              <PortfolioSection
                portfolio={portfolio}
                siteContent={siteContent}
                onOpenChat={() => handleNavigate('chat')}
                onBookCategory={(category) => {
                  setBookingCategoryFocus({ category, nonce: Date.now() });
                  handleNavigate('home', 'pricing');
                }}
              />
            )}

            {/* Packages + Interactive Quote Calculator + Calendar + Booking Form */}
            <BookingSection
              packages={packages}
              addons={addons}
              customPromos={customPromos}
              siteContent={siteContent}
              activeCampaign={activeCampaign}
              allCampaigns={campaigns}
              activeProfile={activeProfile}
              dateOverrides={dateOverrides}
              bookedSlots={allBookedSlots}
              initialPackageId={urlParams.get('pkg') || undefined}
              aiPrefill={aiBookingPrefill}
              onConsumeAiPrefill={() => setAiBookingPrefill(null)}
              categoryFocus={bookingCategoryFocus}
              onOpenTermsModal={() => setTermsOpen(true)}
              onCreateBooking={handleCreateBooking}
            />

            {/* 3-Step Workflow + Studio Transparency + Interactive FAQ (Admin Toggleable) */}
            {uiUx.showProcessFaq && (
              <ProcessFaqSection
                siteContent={siteContent}
                onGoBooking={() => handleNavigate('home', 'booking')}
                onOpenChat={() => handleNavigate('chat')}
              />
            )}
          </>
        )}

        {route === 'gallery' && (
          <Suspense
            fallback={
              <div className="mx-auto max-w-6xl px-4 py-16 text-center text-sm text-ink-muted">
                Đang tải Gallery trả ảnh...
              </div>
            }
          >
            <LazyGalleryView
              authUser={authUser}
              galleries={galleries}
              bank={settings.bank}
              initialBookingCode={galleryPreload.code}
              initialPin={galleryPreload.pin}
              onUpdateGallery={handleUpdateGallery}
            />
          </Suspense>
        )}

        {route === 'chat' && (
          <Suspense
            fallback={
              <div className="mx-auto max-w-6xl px-4 py-16 text-center text-sm text-ink-muted">
                Đang mở Hộp thư Chat trực tiếp...
              </div>
            }
          >
            <LazyLiveChatView
              siteContent={siteContent}
              initialDraftMessage={liveChatInitialDraft}
              onConsumeInitialDraft={() => setLiveChatInitialDraft('')}
              onGoBooking={() => handleNavigate('home', 'booking')}
            />
          </Suspense>
        )}

        {showingDesktopAdmin && (
          <Suspense
            fallback={
              <div className="mx-auto max-w-7xl px-4 py-16 text-center text-sm text-ink-muted">
                Đang khởi động Nostaldern Admin Studio...
              </div>
            }
          >
            <LazyAdminView
              authUser={authUser}
              settings={settings}
              siteContent={siteContent}
              portfolio={portfolio}
              customPromos={customPromos}
              packages={packages}
              addons={addons}
              campaigns={campaigns}
              activeCampaign={activeCampaign}
              dateOverrides={dateOverrides}
              bookings={bookings}
              galleries={galleries}
              onUpdateSettings={handleUpdateSettings}
              onUpdateSiteContent={handleUpdateSiteContent}
              onAddPortfolioItem={handleAddPortfolioItem}
              onUpdatePortfolioItem={handleUpdatePortfolioItem}
              onDeletePortfolioItem={handleDeletePortfolioItem}
              onReorderPortfolio={handleReorderPortfolio}
              onUpsertPromo={handleUpsertPromo}
              onDeletePromo={handleDeletePromo}
              onUpsertPackage={handleUpsertPackage}
              onDeletePackage={handleDeletePackage}
              onResetPackages={handleResetPackages}
              onUpdateAddons={handleUpdateAddons}
              onUpdateCampaign={handleUpdateCampaign}
              onUpsertOverride={handleUpsertOverride}
              onDeleteOverride={handleDeleteOverride}
              onCreateBookingManual={handleCreateBookingFromAdmin}
              onUpdateBooking={handleUpdateBooking}
              onDeleteBooking={handleDeleteBooking}
              onUpdateGallery={handleUpdateGallery}
              onMergeCloudGalleries={handleMergeCloudGalleries}
              onPreviewSeasonOnHome={handlePreviewSeasonOnHome}
              onImportFullBackup={handleImportFullBackup}
              onGoHome={() => handleNavigate('home', 'top')}
              isDesktopShell={modeConfig.isDesktopAdminShell}
            />
          </Suspense>
        )}
      </main>

      {/* Quiet Editorial Footer (Public Customer Web Only — Never shows Admin links) */}
      {!showingDesktopAdmin && (
        <footer className="border-t border-hairline bg-surface">
          <div className="mx-auto flex max-w-6xl flex-col justify-between gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-center">
            <div className="flex items-center gap-3.5">
              <img
                src={safeLogoUrl}
                alt={`Logo ${siteContent.brandName}`}
                referrerPolicy="no-referrer"
                className="h-11 w-11 rounded-full border border-hairline bg-white object-cover"
              />
              <div>
                <p className="font-mono-num text-sm font-bold text-ink">{siteContent.brandName}</p>
                <p className="text-xs text-ink-muted">
                  {siteContent.brandSubtitle} · {siteContent.region}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-ink-secondary">
              <a
                href={safeZaloUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 hover:text-ink"
              >
                Zalo {siteContent.zaloPhone}
                <ExternalLink className="h-3 w-3" />
              </a>
              <span aria-hidden="true" className="text-ink-muted">
                ·
              </span>
              <a
                href={safeTiktokUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 hover:text-ink"
              >
                TikTok {siteContent.tiktokHandle}
                <ExternalLink className="h-3 w-3" />
              </a>
              <span aria-hidden="true" className="text-ink-muted">
                ·
              </span>
              <button
                type="button"
                onClick={() => handleNavigate('chat')}
                className="inline-flex items-center gap-1 font-medium text-ink hover:underline hover:underline-offset-4"
              >
                <MessageSquare className="h-3.5 w-3.5 text-season" />
                Chat trực tiếp
              </button>
              <span aria-hidden="true" className="text-ink-muted">
                ·
              </span>
              <button
                type="button"
                onClick={() => setTermsOpen(true)}
                className="underline underline-offset-4 hover:text-ink"
              >
                Điều khoản &amp; Minh bạch
              </button>
              <button
                type="button"
                onClick={() => setShareQrOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-3 py-1.5 font-semibold text-ink hover:bg-subtle"
              >
                <QrCode className="h-3.5 w-3.5 text-season" />
                Chia sẻ / QR Web
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* Return-to-Admin Floating Bar ONLY when Admin Desktop user temporarily previews Customer Web */}
      {modeConfig.isDesktopAdminShell && !showingDesktopAdmin && (
        <div className="fixed right-4 bottom-4 z-40">
          <button
            type="button"
            onClick={() => handleNavigate('admin')}
            className="inline-flex items-center gap-2 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold shadow-md transition-opacity hover:opacity-90"
          >
            Quay lại Admin Desktop
          </button>
        </div>
      )}

      {/* VietQR + PDF Agreement Modal */}
      {activeBookingModal && (
        <Suspense fallback={null}>
          <LazyVietQrModal
            booking={activeBookingModal}
            bank={settings.bank}
            zaloUrl={safeZaloUrl}
            zaloPhone={siteContent.zaloPhone}
            onClose={() => setActiveBookingModal(null)}
            onConfirmPayment={handleConfirmPayment}
            onOpenGallery={(code, pin) => {
              setActiveBookingModal(null);
              setGalleryPreload({ code, pin });
              handleNavigate('gallery');
            }}
          />
        </Suspense>
      )}

      {/* Homepage Branded QR Share Modal */}
      {shareQrOpen && (
        <Suspense fallback={null}>
          <LazyShareQrModal activeCampaign={activeCampaign} onClose={() => setShareQrOpen(false)} />
        </Suspense>
      )}

      {/* Autonomous Customer AI Concierge (Admin-Configurable Visibility, Side, Greeting & Quick Prompts) */}
      {!showingDesktopAdmin && !modeConfig.isDesktopAdminShell && uiUx.showAiWidget && (
        <CustomerAiWidget
          siteContent={siteContent}
          activeCampaign={activeCampaign}
          packages={packages}
          addons={addons}
          customPromos={customPromos}
          bank={settings.bank}
          activeProfile={activeProfile}
          dateOverrides={dateOverrides}
          bookedSlots={allBookedSlots}
          aiPersona={settings.aiPersona}
          position={uiUx.aiWidgetPosition}
          greetingOverride={uiUx.aiGreetingOverride}
          quickPrompts={uiUx.aiQuickPrompts}
          mobileBottomOffset={showMobileBar}
          onNavigate={handleNavigate}
          onPrefillBooking={(payload) => setAiBookingPrefill(payload)}
          onHandoffToLiveChat={(summary) => {
            setLiveChatInitialDraft(summary);
            handleNavigate('chat');
          }}
        />
      )}

      {/* Mobile Bottom Quick Action Bar (Admin Toggleable) */}
      {showMobileBar && (
        <nav
          aria-label="Thao tác nhanh trên điện thoại"
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t border-hairline bg-surface/95 backdrop-blur-sm md:hidden"
        >
          <button
            type="button"
            onClick={() => handleNavigate('home', 'booking')}
            className="flex items-center justify-center gap-1.5 bg-season py-3 text-xs font-semibold text-[var(--accent-on)]"
          >
            <CalendarDays className="h-3.5 w-3.5" />
            Đặt lịch
          </button>
          <button
            type="button"
            onClick={() => handleNavigate('chat')}
            className="flex items-center justify-center gap-1.5 border-r border-hairline py-3 text-xs font-semibold text-ink"
          >
            <MessageSquare className="h-3.5 w-3.5 text-season" />
            {customerUnreadChat > 0 ? `Chat (${customerUnreadChat})` : 'Chat Studio'}
          </button>
          <a
            href={safeZaloUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 py-3 text-xs font-semibold text-ink"
          >
            <Phone className="h-3.5 w-3.5 text-season" />
            Zalo ngay
          </a>
        </nav>
      )}

      {/* Terms & Photographer Transparency Modal */}
      {termsOpen && (
        <Suspense fallback={null}>
          <LazyTermsModal siteContent={siteContent} onClose={() => setTermsOpen(false)} />
        </Suspense>
      )}

      {/* Order Progress Tracker Modal */}
      {trackerOpen && (
        <Suspense fallback={null}>
          <LazyOrderTrackerModal
            open={trackerOpen}
            onClose={() => setTrackerOpen(false)}
            bookings={bookings}
            galleries={galleries}
            onOpenGallery={(code, pin) => {
              setGalleryPreload({ code, pin });
              handleNavigate('gallery');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
