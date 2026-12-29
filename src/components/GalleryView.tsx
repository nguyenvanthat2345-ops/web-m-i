import { downloadZip } from 'client-zip';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Heart,
  ImagePlus,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Maximize2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ADMIN_EMAIL, RETOUCH_TAGS } from '../data/catalog';
import { signInWithGoogle, signOutUser } from '../services/firebase';
import {
  formatFileSize,
  GalleryUnlockError,
  isBridgeConfigured,
  resolvePhotoDownloadUrl,
  resolvePhotoPreviewUrl,
  saveGallerySelectionViaWorker,
  unlockGalleryViaWorker,
} from '../services/bridgeApi';
import { subscribeGalleryRealtime } from '../services/studioStore';
import { BankConfig, DrivePhotoKind, GalleryPhoto, GalleryRecord } from '../types/studio';
import {
  getPinLockRemainingSec,
  observeWatermarkIntegrity,
  PinLockoutState,
  recordFailedPinAttempt,
  unwrapSignedCache,
  wrapSignedCache,
} from '../utils/antiTamper';
import { sanitizeExternalHref } from '../utils/mediaHelper';
import {
  buildReferralCodeFromBooking,
  buildReferralShareUrl,
} from '../utils/referral';
import { GalleryCompareModal } from './GalleryCompareModal';
import { GalleryPhotoboothModal } from './GalleryPhotoboothModal';
import { WatermarkedProofCanvas } from './WatermarkedProofCanvas';
import {
  calculateGallerySelection,
  detectInAppBrowser,
  formatVnd,
  resolvePaymentQrUrl,
} from '../utils/studioLogic';

const PIN_LOCK_STORAGE_KEY = 'nostaldern_pin_lock_v1';

function readPinLockState(): PinLockoutState {
  if (typeof window === 'undefined') return { failedAttempts: 0, lockedUntilMs: 0 };
  const raw = window.sessionStorage.getItem(PIN_LOCK_STORAGE_KEY);
  const { data } = unwrapSignedCache<PinLockoutState>(raw);
  if (data && typeof data.failedAttempts === 'number' && typeof data.lockedUntilMs === 'number') {
    return data;
  }
  return { failedAttempts: 0, lockedUntilMs: 0 };
}

function writePinLockState(state: PinLockoutState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PIN_LOCK_STORAGE_KEY, wrapSignedCache(state));
  } catch {
    // Ignore storage quota restrictions
  }
}

interface GalleryViewProps {
  authUser: User | null;
  galleries: GalleryRecord[];
  bank: BankConfig;
  initialBookingCode?: string;
  initialPin?: string;
  onUpdateGallery: (updated: GalleryRecord, options?: { skipCloudSync?: boolean }) => void;
}

export function GalleryView({
  authUser,
  galleries,
  bank,
  initialBookingCode = '',
  initialPin = '',
  onUpdateGallery,
}: GalleryViewProps) {
  const isVerifiedCustomer = Boolean(authUser && authUser.emailVerified);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [codeInput, setCodeInput] = useState(initialBookingCode || '');
  const [pinInput, setPinInput] = useState(initialPin || '');
  const [unlockedCode, setUnlockedCode] = useState<string | null>(null);
  const [unlockedPin, setUnlockedPin] = useState<string>('');
  const [remoteGallery, setRemoteGallery] = useState<GalleryRecord | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [syncingSelection, setSyncingSelection] = useState(false);
  const [lockingSelection, setLockingSelection] = useState(false);
  const [selectionSyncError, setSelectionSyncError] = useState<string | null>(null);
  const [pendingRetryLock, setPendingRetryLock] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [folderTab, setFolderTab] = useState<'all' | 'raw' | 'retouch'>('all');
  const [selectionFilter, setSelectionFilter] = useState<'all' | 'selected' | 'unselected'>('all');
  const [shareCopied, setShareCopied] = useState(false);
  const [referralCopied, setReferralCopied] = useState(false);
  const [inAppLinkCopied, setInAppLinkCopied] = useState(false);
  const [qrSaveHint, setQrSaveHint] = useState<string | null>(null);
  const [qrSaveNeedsDirectLink, setQrSaveNeedsDirectLink] = useState(false);
  const [paidMsgCopied, setPaidMsgCopied] = useState(false);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [lightboxPhotoId, setLightboxPhotoId] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [photoboothOpen, setPhotoboothOpen] = useState(false);
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const [isZipping, setIsZipping] = useState(false);
  const [qrBalanceError, setQrBalanceError] = useState(false);
  const selectionDebounceRef = useRef<number | null>(null);
  const selectionSeqRef = useRef(0);
  const pendingDraftGalleryRef = useRef<GalleryRecord | null>(null);
  const flushSelectionToWorkerRef = useRef<(next: GalleryRecord) => Promise<boolean>>(
    async () => true,
  );
  const zipAbortRef = useRef<AbortController | null>(null);

  const flushPendingDraft = useCallback(() => {
    if (selectionDebounceRef.current !== null) {
      window.clearTimeout(selectionDebounceRef.current);
      selectionDebounceRef.current = null;
    }
    const pendingDraft = pendingDraftGalleryRef.current;
    if (pendingDraft) {
      pendingDraftGalleryRef.current = null;
      void flushSelectionToWorkerRef.current(pendingDraft);
    }
  }, []);

  // Sync prefilled booking code / PIN when opened from OrderTrackerModal while Gallery is already mounted
  useEffect(() => {
    const cleanCode = initialBookingCode.trim().toUpperCase();
    if (cleanCode) setCodeInput(cleanCode);
    if (initialPin) setPinInput(initialPin);
    if (cleanCode && unlockedCode && cleanCode !== unlockedCode.toUpperCase()) {
      flushPendingDraft();
      zipAbortRef.current?.abort();
      zipAbortRef.current = null;
      setUnlockedCode(null);
      setUnlockedPin('');
      setRemoteGallery(null);
      setActivePhotoId(null);
      setLightboxPhotoId(null);
      setBrokenPhotoIds({});
    }
  }, [initialBookingCode, initialPin, unlockedCode, flushPendingDraft]);

  useEffect(() => {
    return () => {
      flushPendingDraft();
      zipAbortRef.current?.abort();
      zipAbortRef.current = null;
    };
  }, [flushPendingDraft]);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [brokenPhotoIds, setBrokenPhotoIds] = useState<Record<string, boolean>>({});
  const [pinLockout, setPinLockout] = useState<PinLockoutState>(() => readPinLockState());
  const [lockRemainingSec, setLockRemainingSec] = useState<number>(() =>
    getPinLockRemainingSec(readPinLockState()),
  );
  const [watermarkTampered, setWatermarkTampered] = useState(false);
  const photoGridRef = useRef<HTMLDivElement | null>(null);
  const lightboxStageRef = useRef<HTMLDivElement | null>(null);

  const inAppBrowser = useMemo(
    () => (typeof navigator !== 'undefined' ? detectInAppBrowser(navigator.userAgent) : null),
    [],
  );

  // Immediately lock Gallery whenever Google session signs out
  useEffect(() => {
    if (!isVerifiedCustomer) {
      if (selectionDebounceRef.current !== null) {
        window.clearTimeout(selectionDebounceRef.current);
        selectionDebounceRef.current = null;
      }
      pendingDraftGalleryRef.current = null;
      zipAbortRef.current?.abort();
      zipAbortRef.current = null;
      setUnlockedCode(null);
      setUnlockedPin('');
      setRemoteGallery(null);
      setActivePhotoId(null);
      setLightboxPhotoId(null);
      setBrokenPhotoIds({});
    }
  }, [isVerifiedCustomer]);

  const localGallery = galleries.find(
    (g) => g.bookingCode.toUpperCase() === (unlockedCode || '').toUpperCase(),
  );

  const activeGallery: GalleryRecord | undefined = !isVerifiedCustomer
    ? undefined
    : remoteGallery &&
        unlockedCode &&
        remoteGallery.bookingCode.toUpperCase() === unlockedCode.toUpperCase()
      ? remoteGallery
      : localGallery;

  const safeDriveFolderUrl = sanitizeExternalHref(activeGallery?.driveFolderUrl);

  const bridgeActive = isBridgeConfigured();

  const refreshFromWorkerRef = useRef<(manual?: boolean) => Promise<void>>(async () => {});
  const commitGalleryChangeRef = useRef<
    (next: GalleryRecord, persistSelectionToCloud?: boolean) => Promise<boolean>
  >(async () => true);

  // Poll Worker when waiting for Round 2 balance payment webhook or cloud gallery changes
  const refreshFromWorker = useCallback(
    async (manual = false) => {
      if (!activeGallery || !unlockedPin || !bridgeActive) return;
      if (manual) setCheckingPayment(true);
      try {
        const fresh = await unlockGalleryViaWorker(activeGallery.bookingCode, unlockedPin);
        if (fresh) {
          setBrokenPhotoIds({});
          setRemoteGallery(fresh);
          onUpdateGallery(fresh, { skipCloudSync: true });
        }
      } catch {
        // Ignore transient network failures
      } finally {
        if (manual) setCheckingPayment(false);
      }
    },
    [activeGallery, bridgeActive, onUpdateGallery, unlockedPin],
  );
  refreshFromWorkerRef.current = refreshFromWorker;

  // Realtime Firestore subscription on unlocked gallery (e.g. instant balancePaid unlock via webhook).
  // When Worker Bridge is active, NEVER overwrite signed Worker media URLs with unsigned Firestore photo URLs;
  // instead re-sync freshly signed URLs from the Worker whenever balancePaid or photo count changes.
  useEffect(() => {
    const code = activeGallery?.bookingCode;
    if (!code) return;
    const unsub = subscribeGalleryRealtime(code, (patch) => {
      if (bridgeActive) {
        let shouldRefreshSignedUrls = false;
        setRemoteGallery((prev) => {
          if (!prev || prev.bookingCode.toUpperCase() !== code.toUpperCase()) return prev;
          const balanceChanged =
            patch.balancePaid !== undefined && patch.balancePaid !== prev.balancePaid;
          const photoCountChanged =
            Array.isArray(patch.photos) && patch.photos.length !== prev.photos.length;
          if (balanceChanged || photoCountChanged) {
            shouldRefreshSignedUrls = true;
          }
          return {
            ...prev,
            ...(patch.driveFolderUrl ? { driveFolderUrl: patch.driveFolderUrl } : {}),
            ...(patch.rootFolderId ? { rootFolderId: patch.rootFolderId } : {}),
            ...(patch.rawFolderId ? { rawFolderId: patch.rawFolderId } : {}),
            ...(patch.retouchFolderId ? { retouchFolderId: patch.retouchFolderId } : {}),
            ...(patch.selectionLocked !== undefined ? { selectionLocked: patch.selectionLocked } : {}),
            ...(patch.balancePaid !== undefined ? { balancePaid: patch.balancePaid } : {}),
          };
        });
        if (shouldRefreshSignedUrls) {
          void refreshFromWorkerRef.current(false);
        }
        return;
      }

      setRemoteGallery((prev) => {
        if (!prev || prev.bookingCode.toUpperCase() !== code.toUpperCase()) return prev;
        const merged: GalleryRecord = {
          ...prev,
          ...(patch.driveFolderUrl ? { driveFolderUrl: patch.driveFolderUrl } : {}),
          ...(patch.rootFolderId ? { rootFolderId: patch.rootFolderId } : {}),
          ...(patch.rawFolderId ? { rawFolderId: patch.rawFolderId } : {}),
          ...(patch.retouchFolderId ? { retouchFolderId: patch.retouchFolderId } : {}),
          ...(patch.selectionLocked !== undefined ? { selectionLocked: patch.selectionLocked } : {}),
          ...(patch.balancePaid !== undefined ? { balancePaid: patch.balancePaid } : {}),
          ...(patch.photos ? { photos: patch.photos } : {}),
        };
        onUpdateGallery(merged, { skipCloudSync: true });
        return merged;
      });
    });
    return () => unsub();
  }, [activeGallery?.bookingCode, bridgeActive, onUpdateGallery]);

  useEffect(() => {
    if (!activeGallery || !activeGallery.selectionLocked || activeGallery.balancePaid || !bridgeActive) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshFromWorker(false);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activeGallery, bridgeActive, refreshFromWorker]);

  const rawPhotos = useMemo(
    () => (activeGallery?.photos ?? []).filter((p) => (p.folderType ?? 'raw') === 'raw'),
    [activeGallery],
  );
  const retouchPhotos = useMemo(
    () => (activeGallery?.photos ?? []).filter((p) => p.folderType === 'retouch'),
    [activeGallery],
  );

  const visiblePhotos = useMemo(() => {
    if (!activeGallery) return [];
    const base =
      folderTab === 'raw'
        ? rawPhotos
        : folderTab === 'retouch'
          ? retouchPhotos
          : activeGallery.photos;
    if (selectionFilter === 'selected') return base.filter((p) => p.selected);
    if (selectionFilter === 'unselected') return base.filter((p) => !p.selected);
    return base;
  }, [activeGallery, folderTab, rawPhotos, retouchPhotos, selectionFilter]);

  const summary = useMemo(() => {
    if (!activeGallery) return null;
    return calculateGallerySelection(activeGallery.photos, activeGallery.retouchQuota);
  }, [activeGallery]);

  // Keyboard navigation + H/Space heart selection inside Fullscreen Lightbox
  useEffect(() => {
    if (!lightboxPhotoId || visiblePhotos.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const idx = visiblePhotos.findIndex((p) => p.id === lightboxPhotoId);
      if (e.key === 'Escape') {
        setLightboxPhotoId(null);
      } else if (e.key === 'ArrowRight' && idx >= 0) {
        setLightboxPhotoId(visiblePhotos[(idx + 1) % visiblePhotos.length].id);
      } else if (e.key === 'ArrowLeft' && idx >= 0) {
        setLightboxPhotoId(visiblePhotos[(idx - 1 + visiblePhotos.length) % visiblePhotos.length].id);
      } else if (
        (e.key === 'h' || e.key === 'H' || e.key === ' ') &&
        idx >= 0 &&
        activeGallery &&
        !activeGallery.selectionLocked
      ) {
        e.preventDefault();
        const target = visiblePhotos[idx];
        const nextPhotos = activeGallery.photos.map((p) =>
          p.id === target.id ? { ...p, selected: !p.selected } : p,
        );
        const nextGallery: GalleryRecord = {
          ...activeGallery,
          photos: nextPhotos,
          updatedAtIso: new Date().toISOString(),
        };
        void commitGalleryChangeRef.current(nextGallery, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeGallery, lightboxPhotoId, visiblePhotos]);

  // Live 1s countdown while PIN brute-force lock is active
  useEffect(() => {
    const remaining = getPinLockRemainingSec(pinLockout);
    setLockRemainingSec(remaining);
    if (remaining <= 0) return;
    const timer = window.setInterval(() => {
      const next = getPinLockRemainingSec(pinLockout);
      setLockRemainingSec(next);
      if (next <= 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pinLockout]);

  // Reset tamper shield, broken thumbnails, and QR fallback hints when switching galleries or after balance is verified paid
  useEffect(() => {
    setWatermarkTampered(false);
    setQrSaveHint(null);
    setQrSaveNeedsDirectLink(false);
    setQrBalanceError(false);
    setBrokenPhotoIds({});
  }, [activeGallery?.bookingCode, activeGallery?.balancePaid]);

  // Watch unpaid photo grid for DevTools watermark deletion or CSS hiding
  useEffect(() => {
    if (!activeGallery || activeGallery.balancePaid || watermarkTampered || visiblePhotos.length === 0) {
      return;
    }
    return observeWatermarkIntegrity(
      photoGridRef.current,
      '[data-watermark-shield="true"]',
      () => {
        setLightboxPhotoId(null);
        setWatermarkTampered(true);
      },
      visiblePhotos.length,
    );
  }, [activeGallery, visiblePhotos.length, watermarkTampered]);

  // Watch unpaid lightbox stage for DevTools watermark removal
  useEffect(() => {
    if (!activeGallery || activeGallery.balancePaid || !lightboxPhotoId || watermarkTampered) {
      return;
    }
    return observeWatermarkIntegrity(
      lightboxStageRef.current,
      '[data-watermark-shield="true"]',
      () => {
        setLightboxPhotoId(null);
        setWatermarkTampered(true);
      },
      1,
    );
  }, [activeGallery, lightboxPhotoId, watermarkTampered]);

  const registerPinFailure = useCallback((baseMessage: string) => {
    setPinLockout((prev) => {
      const next = recordFailedPinAttempt(prev);
      writePinLockState(next);
      const sec = getPinLockRemainingSec(next);
      setLockRemainingSec(sec);
      if (sec > 0) {
        setAuthError(
          `Nhập sai PIN quá nhiều lần. Vui lòng thử lại sau ${sec} giây để bảo vệ thư viện ảnh.`,
        );
      } else {
        setAuthError(baseMessage);
      }
      return next;
    });
  }, []);

  const clearPinFailure = useCallback(() => {
    const clean: PinLockoutState = { failedAttempts: 0, lockedUntilMs: 0 };
    setPinLockout(clean);
    setLockRemainingSec(0);
    writePinLockState(clean);
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setSigningInGoogle(true);
    try {
      const user = await signInWithGoogle();
      if (!user.emailVerified) {
        setAuthError('Tài khoản Google của bạn chưa xác minh email. Vui lòng dùng Gmail đã xác minh.');
      }
    } catch {
      setAuthError(
        'Không thể mở cửa sổ đăng nhập Google. Vui lòng tắt chặn popup hoặc mở bằng Chrome / Safari.',
      );
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!isVerifiedCustomer || !authUser) {
      setAuthError('Vui lòng đăng nhập tài khoản Google ở Bước 1 để mở khóa bộ ảnh riêng tư.');
      return;
    }
    const remaining = getPinLockRemainingSec(pinLockout);
    if (remaining > 0) {
      setLockRemainingSec(remaining);
      setAuthError(
        `Hệ thống tạm khóa mở PIN trong ${remaining} giây để chống dò mã tự động.`,
      );
      return;
    }

    const cleanCode = codeInput.trim().toUpperCase();
    const cleanPin = pinInput.trim();
    if (!cleanCode || !cleanPin) return;

    setUnlocking(true);
    try {
      // 1. Verify Google RS256 ID Token + PIN + Owner Binding via Cloudflare Worker
      if (bridgeActive) {
        try {
          const cloudGallery = await unlockGalleryViaWorker(cleanCode, cleanPin);
          if (cloudGallery) {
            clearPinFailure();
            setBrokenPhotoIds({});
            setRemoteGallery(cloudGallery);
            onUpdateGallery(cloudGallery, { skipCloudSync: true });
            setUnlockedCode(cloudGallery.bookingCode);
            setUnlockedPin(cleanPin);
            return;
          }
        } catch (err) {
          if (err instanceof GalleryUnlockError && err.kind === 'invalid_pin') {
            registerPinFailure(err.message);
          } else {
            const msg =
              err instanceof Error
                ? err.message
                : 'Không thể kết nối máy chủ Gallery. Vui lòng thử lại.';
            setAuthError(msg);
          }
          return;
        }
      }

      // 2. Fallback to authorized local galleries (still enforcing owner check when bound)
      const matched = galleries.find(
        (g) => g.bookingCode.toUpperCase() === cleanCode && g.pin === cleanPin,
      );
      if (!matched) {
        registerPinFailure('Sai mã đơn hoặc mã PIN 4 số. Vui lòng kiểm tra lại phiếu đặt lịch.');
        return;
      }
      const isStudioAdmin = (authUser.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase();
      const boundUid = (matched.ownerUid || '').trim();
      const isUnbound =
        !boundUid ||
        boundUid === 'guest-web' ||
        boundUid === 'guest-local' ||
        boundUid === 'admin-upload';
      if (!isUnbound && boundUid !== authUser.uid && !isStudioAdmin) {
        setAuthError('Bộ ảnh này thuộc tài khoản Google khác. Vui lòng đăng nhập đúng Gmail đã đặt lịch.');
        return;
      }
      clearPinFailure();
      setBrokenPhotoIds({});
      setRemoteGallery(null);
      setUnlockedCode(matched.bookingCode);
      setUnlockedPin(cleanPin);
    } finally {
      setUnlocking(false);
    }
  };

  const flushSelectionToWorker = useCallback(
    async (next: GalleryRecord): Promise<boolean> => {
      if (!bridgeActive || !unlockedPin) return true;
      const mySeq = ++selectionSeqRef.current;
      setSyncingSelection(true);
      try {
        const ok = await saveGallerySelectionViaWorker(
          next.bookingCode,
          unlockedPin,
          next.photos,
          next.selectionLocked,
        );
        if (!ok) {
          if (mySeq === selectionSeqRef.current) {
            setSelectionSyncError(
              'Chưa lưu được danh sách ảnh lên máy chủ. Vui lòng kiểm tra mạng và bấm thử lại.',
            );
          }
          return false;
        }
        if (mySeq === selectionSeqRef.current) {
          setSelectionSyncError(null);
          setPendingRetryLock(false);
        }
        return true;
      } catch (err) {
        if (mySeq === selectionSeqRef.current) {
          setSelectionSyncError(
            err instanceof Error
              ? err.message
              : 'Chưa lưu được danh sách ảnh lên máy chủ. Vui lòng kiểm tra mạng và bấm thử lại.',
          );
        }
        return false;
      } finally {
        if (mySeq === selectionSeqRef.current) {
          setSyncingSelection(false);
        }
      }
    },
    [bridgeActive, unlockedPin],
  );
  flushSelectionToWorkerRef.current = flushSelectionToWorker;

  const commitGalleryChange = async (
    next: GalleryRecord,
    persistSelectionToCloud = true,
    immediate = false,
  ): Promise<boolean> => {
    setRemoteGallery(next);
    onUpdateGallery(next, { skipCloudSync: bridgeActive });
    if (persistSelectionToCloud && bridgeActive && unlockedPin) {
      if (selectionDebounceRef.current !== null) {
        window.clearTimeout(selectionDebounceRef.current);
        selectionDebounceRef.current = null;
      }
      if (immediate) {
        pendingDraftGalleryRef.current = null;
        return flushSelectionToWorker(next);
      } else {
        pendingDraftGalleryRef.current = next;
        selectionDebounceRef.current = window.setTimeout(() => {
          selectionDebounceRef.current = null;
          const draft = pendingDraftGalleryRef.current;
          pendingDraftGalleryRef.current = null;
          if (draft) {
            void flushSelectionToWorker(draft);
          }
        }, 450);
      }
    }
    return true;
  };
  commitGalleryChangeRef.current = commitGalleryChange;

  const updatePhoto = (photoId: string, updater: (p: GalleryPhoto) => GalleryPhoto) => {
    if (!activeGallery || activeGallery.selectionLocked) return;
    const nextPhotos = activeGallery.photos.map((p) => (p.id === photoId ? updater(p) : p));
    const nextGallery: GalleryRecord = {
      ...activeGallery,
      photos: nextPhotos,
      updatedAtIso: new Date().toISOString(),
    };
    setPendingRetryLock(false);
    void commitGalleryChange(nextGallery, true, false);
  };

  const handleLockSelection = async () => {
    if (!activeGallery || !summary || summary.selectedCount === 0 || lockingSelection) return;
    const nextGallery: GalleryRecord = {
      ...activeGallery,
      selectionLocked: true,
      updatedAtIso: new Date().toISOString(),
    };

    if (bridgeActive && unlockedPin) {
      if (selectionDebounceRef.current !== null) {
        window.clearTimeout(selectionDebounceRef.current);
        selectionDebounceRef.current = null;
      }
      pendingDraftGalleryRef.current = null;
      setLockingSelection(true);
      try {
        const synced = await flushSelectionToWorker(nextGallery);
        if (!synced) {
          setPendingRetryLock(true);
          return;
        }
        setRemoteGallery(nextGallery);
        onUpdateGallery(nextGallery, { skipCloudSync: true });
      } finally {
        setLockingSelection(false);
      }
      return;
    }

    await commitGalleryChange(nextGallery, true, true);
  };

  const handleDownloadSingle = (photo: GalleryPhoto) => {
    if (!activeGallery?.balancePaid) return;
    const url = resolvePhotoDownloadUrl(photo);
    const a = document.createElement('a');
    a.href = url;
    a.download = photo.filename;
    a.rel = 'noreferrer';
    a.click();
  };

  const handleDownloadZip = async (mode: 'all' | 'filtered' = 'all') => {
    if (!activeGallery || !activeGallery.balancePaid || isZipping) return;
    const listToZip = mode === 'filtered' ? visiblePhotos : activeGallery.photos;
    if (listToZip.length === 0) return;

    zipAbortRef.current?.abort();
    const controller = new AbortController();
    zipAbortRef.current = controller;

    setIsZipping(true);
    setZipProgress(`Đang nén 0/${listToZip.length} ảnh gốc...`);

    const usedEntryNames = new Set<string>();
    const buildUniqueZipPath = (photo: GalleryPhoto): string => {
      const folderPrefix = photo.folderType === 'retouch' ? '02_Retouch' : '01_Anh_Goc';
      const baseName = photo.filename || `${photo.id}.jpg`;
      let candidate = `${folderPrefix}/${baseName}`;
      let counter = 2;
      while (usedEntryNames.has(candidate.toLowerCase())) {
        const dotIdx = baseName.lastIndexOf('.');
        const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
        const ext = dotIdx > 0 ? baseName.slice(dotIdx) : '';
        candidate = `${folderPrefix}/${stem}_${counter}${ext}`;
        counter += 1;
      }
      usedEntryNames.add(candidate.toLowerCase());
      return candidate;
    };

    const fetchWithSingleRetry = async (photo: GalleryPhoto): Promise<Blob> => {
      const url = resolvePhotoDownloadUrl(photo);
      if (!url) throw new Error('Thiếu đường dẫn tải ảnh');
      let lastError: unknown;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        try {
          const res = await fetch(url, { signal: controller.signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return await res.blob();
        } catch (err) {
          if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            throw err;
          }
          lastError = err;
          if (attempt === 0) {
            await new Promise((resolve) => window.setTimeout(resolve, 400));
          }
        }
      }
      throw lastError instanceof Error ? lastError : new Error('Lỗi tải tệp');
    };

    let processedCount = 0;
    let succeededCount = 0;
    const failedFilenames: string[] = [];

    async function* generateZipEntries(): AsyncGenerator<{ name: string; input: Blob }> {
      for (const photo of listToZip) {
        if (controller.signal.aborted) return;
        try {
          const blob = await fetchWithSingleRetry(photo);
          if (controller.signal.aborted) return;
          succeededCount += 1;
          yield { name: buildUniqueZipPath(photo), input: blob };
        } catch (err) {
          if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            return;
          }
          failedFilenames.push(photo.filename || photo.id);
        } finally {
          processedCount += 1;
          if (!controller.signal.aborted) {
            setZipProgress(`Đang nén ${processedCount}/${listToZip.length} ảnh gốc...`);
          }
        }
      }
    }

    try {
      const zipBlob = await downloadZip(generateZipEntries()).blob();
      if (controller.signal.aborted) return;

      if (succeededCount === 0) {
        setZipProgress(
          'Không tải được ảnh nào để nén .ZIP. Hãy thử làm mới hoặc mở thư mục Google Drive.',
        );
        return;
      }

      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Nostaldern_${activeGallery.bookingCode}_${mode === 'filtered' ? 'Filtered' : 'Originals'}.zip`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);

      if (failedFilenames.length > 0) {
        const preview =
          failedFilenames.slice(0, 3).join(', ') +
          (failedFilenames.length > 3 ? ` (+${failedFilenames.length - 3} tệp)` : '');
        setZipProgress(
          `Đã tải ${succeededCount}/${listToZip.length} ảnh. Lỗi ${failedFilenames.length} tệp: ${preview}`,
        );
      } else {
        setZipProgress('Đã tải xong file .ZIP nguyên bản!');
        window.setTimeout(() => setZipProgress(null), 2600);
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setZipProgress('Không thể nén tự động, hãy tải từng ảnh hoặc mở thư mục Google Drive.');
    } finally {
      if (zipAbortRef.current === controller) {
        zipAbortRef.current = null;
        setIsZipping(false);
      }
    }
  };

  const editingPhoto = activeGallery?.photos.find((p) => p.id === activePhotoId) ?? null;
  const lightboxPhoto = visiblePhotos.find((p) => p.id === lightboxPhotoId) ?? null;
  const lightboxIndex = lightboxPhoto
    ? visiblePhotos.findIndex((p) => p.id === lightboxPhoto.id)
    : -1;

  return (
    <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
      {/* In-App Browser Warning */}
      {inAppBrowser && (
        <div
          role="status"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Bạn đang mở trang bằng trình duyệt bên trong <strong>{inAppBrowser}</strong>. Để đăng
              nhập Google, tải ảnh gốc không nén, file .ZIP hoặc PDF ổn định nhất, hãy bấm dấu ba
              chấm góc phải và chọn <strong>“Mở bằng Safari / Chrome”</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const url = typeof window !== 'undefined' ? window.location.href : '';
              void navigator.clipboard
                ?.writeText(url)
                .then(() => {
                  setInAppLinkCopied(true);
                  window.setTimeout(() => setInAppLinkCopied(false), 2200);
                })
                .catch(() => {});
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/70 bg-surface px-3 py-1.5 font-semibold text-ink hover:bg-subtle"
          >
            {inAppLinkCopied ? (
              <Check className="h-3.5 w-3.5 text-season" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-season" />
            )}
            {inAppLinkCopied ? 'Đã chép link!' : 'Chép link mở Safari / Chrome'}
          </button>
        </div>
      )}

      {/* 2-Layer Security Gate: Mandatory Verified Google Sign-In + Order Code & PIN */}
      {!activeGallery ? (
        <div className="mx-auto max-w-lg rounded-2xl border border-hairline bg-surface p-8">
          <div className="flex items-center gap-2 font-mono-num text-xs text-season">
            <Lock className="h-4 w-4" />
            <span>Gallery 2 Lớp Bảo Mật · Google Drive 5 TB Nguyên Bản</span>
          </div>
          <h1 className="mt-2 font-editorial text-3xl font-semibold text-ink">
            Chọn ảnh Retouch &amp; Tải ảnh gốc
          </h1>
          <p className="mt-2 text-sm text-ink-secondary">
            Để chống đánh cắp ảnh và bảo vệ quyền riêng tư, bộ ảnh chỉ mở khi xác thực tài khoản
            Google kèm Mã đơn và PIN 4 số.
          </p>

          {/* Step 1: Mandatory Google Account Verification */}
          <div className="mt-6 rounded-xl border border-hairline bg-canvas p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono-num text-[11px] font-bold uppercase text-season">
                Bước 1 · Xác thực tài khoản Google
              </p>
              {isVerifiedCustomer && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Đã xác minh
                </span>
              )}
            </div>

            {!isVerifiedCustomer ? (
              <div className="mt-3 space-y-3">
                <p className="text-xs leading-relaxed text-ink-secondary">
                  Lần mở đầu tiên sẽ gắn chặt quyền xem bộ ảnh với Gmail của bạn để người lạ dù có
                  mã PIN cũng không thể mở ké.
                </p>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={signingInGoogle}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-season px-4 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  {signingInGoogle ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <LogIn className="h-4 w-4" />
                  )}
                  {signingInGoogle ? 'Đang mở đăng nhập Google...' : 'Đăng nhập bằng Google để mở Gallery'}
                </button>
              </div>
            ) : (
              <div className="mt-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-ink">{authUser?.email}</p>
                  <p className="text-[11px] text-ink-muted">
                    Tài khoản đã xác minh, sẵn sàng mở khóa bộ ảnh của bạn.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink-secondary hover:text-ink"
                >
                  <LogOut className="h-3 w-3" />
                  Đổi Gmail
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleUnlock} className="mt-5 space-y-4">
            <p className="font-mono-num text-[11px] font-bold uppercase text-ink-muted">
              Bước 2 · Nhập Mã đơn &amp; Mã PIN 4 số
            </p>
            <div>
              <label
                htmlFor="gallery-code"
                className="block text-xs font-medium text-ink-secondary"
              >
                Mã đơn đặt lịch
              </label>
              <input
                id="gallery-code"
                type="text"
                required
                disabled={!isVerifiedCustomer}
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="VD: NS261201"
                className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm font-bold uppercase text-ink disabled:opacity-55"
              />
            </div>

            <div>
              <label
                htmlFor="gallery-pin"
                className="block text-xs font-medium text-ink-secondary"
              >
                Mã PIN bảo mật (4 chữ số)
              </label>
              <input
                id="gallery-pin"
                type="password"
                inputMode="numeric"
                maxLength={4}
                required
                disabled={!isVerifiedCustomer}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Nhập mã PIN 4 số"
                className="font-mono-num mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm font-bold tracking-widest text-ink disabled:opacity-55"
              />
            </div>

            {authError && (
              <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300">
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={!isVerifiedCustomer || unlocking || lockRemainingSec > 0}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-season px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-55"
            >
              {unlocking && <Loader2 className="h-4 w-4 animate-spin" />}
              {!isVerifiedCustomer
                ? 'Hãy đăng nhập Google ở Bước 1 trước'
                : lockRemainingSec > 0
                  ? `Tạm khóa kiểm tra PIN (${lockRemainingSec}s)`
                  : unlocking
                    ? 'Đang xác thực & tải thư viện...'
                    : 'Mở thư viện ảnh'}
            </button>
          </form>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Gallery Header & Quota Tracker */}
          <div className="flex flex-col justify-between gap-6 rounded-2xl border border-hairline bg-surface p-6 lg:flex-row lg:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-2 font-mono-num text-xs text-season">
                <span>Đơn {activeGallery.bookingCode}</span>
                <span aria-hidden="true">·</span>
                <span>{activeGallery.packageName}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeGallery.selectionLocked
                    ? 'Vòng 2: Trả ảnh Final'
                    : 'Vòng 1: Chọn ảnh Retouch'}
                </span>
                {syncingSelection && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-ink-muted">Đang lưu Cloud...</span>
                  </>
                )}
              </div>
              <h1 className="mt-1.5 font-editorial text-2xl font-semibold text-ink sm:text-3xl">
                Thư viện ảnh của {activeGallery.customerName}
              </h1>
              <p className="mt-1 text-xs text-ink-secondary">
                Định mức gói: <strong>{activeGallery.retouchQuota} tấm retouch cơ bản</strong> ·
                Chọn thêm: +5.000đ/tấm cơ bản hoặc +12.000đ/tấm Beauty Pro.
              </p>
            </div>

            {summary && (
              <div className="flex flex-wrap items-center gap-4">
                <div className="rounded-xl bg-subtle px-4 py-2.5 text-right">
                  <p className="text-[11px] text-ink-muted">Đã chọn retouch</p>
                  <p className="font-mono-num text-lg font-bold text-ink">
                    {summary.selectedCount} / {activeGallery.retouchQuota} tấm
                  </p>
                  {summary.surchargeTotal > 0 && (
                    <p className="font-mono-num text-[11px] font-bold text-amber-800 dark:text-amber-300">
                      Phụ phí thêm: +{formatVnd(summary.surchargeTotal)}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  {!activeGallery.selectionLocked ? (
                    <button
                      type="button"
                      disabled={summary.selectedCount === 0 || lockingSelection}
                      onClick={() => void handleLockSelection()}
                      className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {lockingSelection ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )}
                      {lockingSelection ? 'Đang lưu & chốt ảnh...' : 'Chốt danh sách chọn ảnh'}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-mono-num text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      Đã chốt {summary.selectedCount} ảnh cho thợ
                    </span>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        const shareUrl = `${window.location.origin}/?id=${encodeURIComponent(activeGallery.bookingCode)}`;
                        const msg = `Gallery ảnh Nostaldern · Mã đơn: ${activeGallery.bookingCode} · PIN: ${unlockedPin || activeGallery.pin}\n${shareUrl}`;
                        void navigator.clipboard
                          ?.writeText(msg)
                          .then(() => {
                            setShareCopied(true);
                            window.setTimeout(() => setShareCopied(false), 2000);
                          })
                          .catch(() => {});
                      }}
                      className="inline-flex items-center gap-1 text-season hover:underline"
                    >
                      {shareCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {shareCopied ? 'Đã chép link & PIN' : 'Chép link & PIN'}
                    </button>
                    {bridgeActive && (
                      <button
                        type="button"
                        onClick={() => void refreshFromWorker(true)}
                        disabled={checkingPayment}
                        className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink"
                      >
                        <RefreshCw className={`h-3 w-3 ${checkingPayment ? 'animate-spin' : ''}`} />
                        Làm mới
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        flushPendingDraft();
                        zipAbortRef.current?.abort();
                        zipAbortRef.current = null;
                        setUnlockedCode(null);
                        setUnlockedPin('');
                        setRemoteGallery(null);
                        setActivePhotoId(null);
                        setLightboxPhotoId(null);
                        setBrokenPhotoIds({});
                      }}
                      className="text-ink-muted underline underline-offset-4 hover:text-ink"
                    >
                      Đổi mã đơn khác
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Selection sync error banner with retry button */}
          {selectionSyncError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {pendingRetryLock
                    ? `Chưa chốt được danh sách ảnh lên máy chủ: ${selectionSyncError}`
                    : selectionSyncError}
                </span>
              </div>
              <button
                type="button"
                disabled={syncingSelection || lockingSelection}
                onClick={() =>
                  void (pendingRetryLock
                    ? handleLockSelection()
                    : flushSelectionToWorker(activeGallery))
                }
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50 dark:border-red-700 dark:bg-red-950/60 dark:text-red-200 dark:hover:bg-red-900/60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingSelection || lockingSelection ? 'animate-spin' : ''}`}
                />
                {pendingRetryLock ? 'Thử lại chốt ảnh' : 'Thử lưu lại'}
              </button>
            </div>
          )}

          {/* Surcharge warning banner if exceeding quota */}
          {summary && summary.surchargeTotal > 0 && !activeGallery.selectionLocked && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Bạn đã chọn vượt định mức hoặc nâng cấp Beauty Pro:{' '}
                <strong>
                  {summary.extraBasicCount > 0 ? `${summary.extraBasicCount} tấm cơ bản (+5k)` : ''}{' '}
                  {summary.extraBeautyProCount > 0
                    ? `${summary.extraBeautyProCount} tấm Beauty Pro (+12k)`
                    : ''}{' '}
                  {summary.beautyUpgradeInsideQuotaCount > 0
                    ? `${summary.beautyUpgradeInsideQuotaCount} tấm nâng Beauty Pro (+7k)`
                    : ''}
                </strong>{' '}
                → Phụ phí tạm tính:{' '}
                <strong className="font-mono-num">+{formatVnd(summary.surchargeTotal)}</strong>.
              </p>
            </div>
          )}

          {/* Round 2 Payment & Uncompressed Download Bar */}
          {activeGallery.selectionLocked && summary && (
            <div className="rounded-2xl border border-season/30 bg-surface p-6">
              {!activeGallery.balancePaid ? (
                <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-12">
                  <div className="md:col-span-7">
                    <p className="font-mono-num text-xs text-season">
                      Vòng 2 · Thanh toán phần còn lại để mở khóa tải ảnh gốc không nén
                    </p>
                    <h2 className="mt-1 text-xl font-bold text-ink">
                      Tổng cần thanh toán:{' '}
                      <span className="font-mono-num text-season">
                        {formatVnd(activeGallery.balanceAmount + summary.surchargeTotal)}
                      </span>
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                      Bao gồm phần còn lại của gói ({formatVnd(activeGallery.balanceAmount)}) + phụ
                      phí chọn thêm ảnh ({formatVnd(summary.surchargeTotal)}). Sau khi quét VietQR
                      với nội dung{' '}
                      <strong className="font-mono-num text-ink">
                        TT {activeGallery.bookingCode}
                      </strong>
                      , webhook ngân hàng sẽ tự mở khóa tải ảnh nguyên bản realtime.
                    </p>

                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void refreshFromWorker(true)}
                        disabled={checkingPayment}
                        className="inline-flex items-center gap-2 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${checkingPayment ? 'animate-spin' : ''}`}
                        />
                        {checkingPayment ? 'Đang kiểm tra thanh toán...' : 'Kiểm tra trạng thái thanh toán'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const totalDue = activeGallery.balanceAmount + summary.surchargeTotal;
                          const msg = `Mình đã thanh toán phần còn lại đơn ${activeGallery.bookingCode} số tiền ${formatVnd(totalDue)} (ND: TT ${activeGallery.bookingCode}), nhờ Nostaldern mở khóa tải ảnh gốc giúp nhé!`;
                          void navigator.clipboard
                            ?.writeText(msg)
                            .then(() => {
                              setPaidMsgCopied(true);
                              window.setTimeout(() => setPaidMsgCopied(false), 2200);
                            })
                            .catch(() => {});
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-xs font-semibold text-ink hover:bg-subtle"
                      >
                        {paidMsgCopied ? (
                          <Check className="h-3.5 w-3.5 text-season" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-season" />
                        )}
                        {paidMsgCopied ? 'Đã chép tin báo TT!' : 'Copy tin báo đã TT'}
                      </button>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
                        <Lock className="h-3.5 w-3.5 text-season" />
                        Link thư mục Google Drive gốc &amp; nút tải sẽ tự mở sau khi thanh toán.
                      </span>
                    </div>
                  </div>
                  {(() => {
                    const qrBalanceUrl = resolvePaymentQrUrl(
                      bank,
                      activeGallery.balanceAmount + summary.surchargeTotal,
                      activeGallery.bookingCode,
                      'TT',
                    );
                    const trimmedQrBalanceUrl = qrBalanceUrl.trim();
                    const safeQrBalanceHref =
                      sanitizeExternalHref(trimmedQrBalanceUrl) ||
                      (trimmedQrBalanceUrl.startsWith('/assets/') &&
                      !trimmedQrBalanceUrl.includes('..')
                        ? trimmedQrBalanceUrl
                        : '');

                    return (
                      <div className="flex flex-col items-center justify-center md:col-span-5">
                        {!qrBalanceError ? (
                          <img
                            src={qrBalanceUrl}
                            alt={`Mã QR chuyển khoản ${bank.bankAccountName}`}
                            referrerPolicy="no-referrer"
                            onError={() => setQrBalanceError(true)}
                            className="w-52 rounded-xl border border-hairline bg-white"
                          />
                        ) : (
                          <div className="rounded-xl border border-hairline bg-canvas p-4 text-center font-mono-num text-xs">
                            <p className="font-bold text-ink">{bank.bankAccount}</p>
                            <p className="mt-1 text-season">TT {activeGallery.bookingCode}</p>
                          </div>
                        )}
                        <p className="mt-2 text-center text-[11px] text-ink-muted">
                          {bank.bankName} ·{' '}
                          <strong className="font-mono-num text-ink">{bank.bankAccount}</strong>
                        </p>
                        {!qrBalanceError && (
                          <div className="mt-2 flex flex-col items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                setQrSaveHint(null);
                                setQrSaveNeedsDirectLink(false);
                                try {
                                  if (!safeQrBalanceHref) throw new Error('Invalid QR URL');
                                  const res = await fetch(safeQrBalanceHref, { mode: 'cors' });
                                  if (!res.ok) throw new Error('CORS blocked');
                                  const blob = await res.blob();
                                  if (blob.size <= 0) throw new Error('Empty blob');
                                  const objectUrl = URL.createObjectURL(blob);
                                  const link = document.createElement('a');
                                  link.href = objectUrl;
                                  link.download = `VietQR_TT_${activeGallery.bookingCode}.png`;
                                  document.body.appendChild(link);
                                  link.click();
                                  document.body.removeChild(link);
                                  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
                                  setQrSaveHint(
                                    'Đã tải ảnh QR. Mở app Ngân hàng → Quét từ thư viện ảnh.',
                                  );
                                } catch {
                                  setQrSaveNeedsDirectLink(true);
                                  setQrSaveHint(
                                    'Nguồn ảnh QR chặn tải trực tiếp trên trình duyệt này. Hãy nhấn giữ trực tiếp vào ảnh QR ở trên hoặc bấm “Mở ảnh QR trực tiếp” bên dưới để lưu về máy.',
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-[11px] font-semibold text-ink hover:bg-subtle"
                            >
                              <Download className="h-3.5 w-3.5 text-season" />
                              Lưu ảnh QR về máy
                            </button>
                            {safeQrBalanceHref && (
                              <a
                                href={safeQrBalanceHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={
                                  qrSaveNeedsDirectLink
                                    ? 'inline-flex items-center gap-1 rounded-lg bg-season px-3 py-1.5 text-[11px] font-semibold text-[var(--accent-on)] hover:opacity-90'
                                    : 'inline-flex items-center gap-1 text-[11px] font-medium text-season underline underline-offset-2 hover:opacity-80'
                                }
                              >
                                Mở ảnh QR trực tiếp
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        )}
                        {qrSaveHint && (
                          <p
                            role="status"
                            className="mt-1.5 text-center text-[11px] leading-snug text-ink-secondary"
                          >
                            {qrSaveHint}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                  <div>
                    <p className="font-mono-num text-xs text-emerald-700 dark:text-emerald-400">
                      Đã thanh toán hoàn tất · Sẵn sàng tải chất lượng nguyên bản từ Drive 5 TB
                    </p>
                    <h2 className="mt-1 text-lg font-bold text-ink">
                      Tải file gốc không nén ({activeGallery.photos.length} tệp)
                    </h2>
                    <p className="mt-1 text-xs text-ink-secondary">
                      Mọi ảnh đều truyền trực tiếp từ Google Drive không nén mờ. Hệ thống tải tuần
                      tự dạng luồng để hạn chế tràn RAM trên điện thoại.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      disabled={isZipping}
                      onClick={() => void handleDownloadZip('all')}
                      className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl bg-season px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90"
                    >
                      <FolderArchive className="h-4 w-4" />
                      {zipProgress || 'Tải tất cả (.ZIP nguyên bản)'}
                    </button>
                    {safeDriveFolderUrl && (
                      <a
                        href={safeDriveFolderUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-xs font-semibold text-ink hover:bg-subtle"
                      >
                        Mở thư mục Drive gốc
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* Share Referral Code Card */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-canvas px-4 py-3">
                <div className="min-w-0 text-xs">
                  <p className="font-semibold text-ink">
                    Giới thiệu bạn bè cùng lớp — Tích lượt tặng ảnh Retouch
                  </p>
                  <p className="mt-0.5 text-ink-secondary">
                    Mã của bạn:{' '}
                    <strong className="font-mono-num text-season">
                      {buildReferralCodeFromBooking(activeGallery.bookingCode)}
                    </strong>{' '}
                    — gửi link này cho bạn bè đặt lịch để cả hai đều nhận ưu đãi!
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const origin =
                      typeof window !== 'undefined' ? window.location.origin : '';
                    const shareUrl = buildReferralShareUrl(activeGallery.bookingCode, origin);
                    void navigator.clipboard?.writeText(shareUrl).catch(() => {});
                    setReferralCopied(true);
                    window.setTimeout(() => setReferralCopied(false), 2200);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-surface px-3 py-2 text-xs font-semibold text-ink hover:border-season"
                >
                  {referralCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                      Đã sao chép link!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-season" />
                      Sao chép link giới thiệu
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Folder Filter Tabs (All / 01_Anh_Goc / 02_Retouch) */}
          {activeGallery.photos.length > 0 && (
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div
                role="tablist"
                aria-label="Lọc thư mục ảnh từ Google Drive"
                className="inline-flex w-fit items-center gap-1 rounded-xl bg-subtle p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={folderTab === 'all'}
                  onClick={() => setFolderTab('all')}
                  className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                    folderTab === 'all'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Tất cả ({activeGallery.photos.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={folderTab === 'raw'}
                  onClick={() => setFolderTab('raw')}
                  className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                    folderTab === 'raw'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Ảnh gốc ({rawPhotos.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={folderTab === 'retouch'}
                  onClick={() => setFolderTab('retouch')}
                  className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                    folderTab === 'retouch'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Ảnh Retouch ({retouchPhotos.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="tablist"
                  aria-label="Lọc trạng thái tim chọn"
                  className="inline-flex items-center gap-1 rounded-xl bg-subtle p-1"
                >
                  {(
                    [
                      { id: 'all', label: 'Mọi trạng thái' },
                      { id: 'selected', label: `Đã tim (${summary?.selectedCount ?? 0})` },
                      { id: 'unselected', label: 'Chưa tim' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={selectionFilter === opt.id}
                      onClick={() => setSelectionFilter(opt.id)}
                      className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                        selectionFilter === opt.id
                          ? 'bg-surface text-ink shadow-xs'
                          : 'text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {visiblePhotos.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => setCompareOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:border-season"
                  >
                    <Columns2 className="h-3.5 w-3.5 text-season" />
                    So sánh 2 ảnh
                  </button>
                )}
                {visiblePhotos.length >= 4 && (
                  <button
                    type="button"
                    onClick={() => setPhotoboothOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:border-season"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-season" />
                    Photobooth 4 ô
                  </button>
                )}
                {activeGallery.balancePaid && (
                  <button
                    type="button"
                    disabled={isZipping || visiblePhotos.length === 0}
                    onClick={() => void handleDownloadZip('filtered')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-season hover:underline disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {zipProgress || `Tải .ZIP đang lọc (${visiblePhotos.length})`}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Photo Grid */}
          {visiblePhotos.length === 0 ? (
            <div className="rounded-2xl border border-hairline bg-surface p-10 text-center">
              <p className="font-mono-num text-xs text-season">Đơn {activeGallery.bookingCode}</p>
              <h2 className="mt-2 font-editorial text-2xl font-semibold text-ink">
                {activeGallery.photos.length === 0
                  ? 'Ảnh chọn lọc đang được Nostaldern tải lên Drive 5 TB'
                  : 'Chưa có ảnh nào trong thư mục đang chọn'}
              </h2>
              <p className="mx-auto mt-2 max-w-lg text-sm text-ink-secondary">
                {activeGallery.photos.length === 0
                  ? 'Sau buổi chụp, thợ sẽ lọc ảnh lỗi và đẩy thẳng từ Admin lên Google Drive 5 TB để bạn thả tim chọn ảnh Retouch và tải bản gốc nguyên bản tại đây.'
                  : 'Hãy chuyển sang tab Tất cả hoặc Ảnh gốc để xem các bức ảnh đã tải lên.'}
              </p>
              {activeGallery.balancePaid && safeDriveFolderUrl && (
                <a
                  href={safeDriveFolderUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-xs font-semibold text-ink hover:bg-subtle"
                >
                  Mở thư mục Google Drive của đơn
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {watermarkTampered && !activeGallery.balancePaid && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200"
                >
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>
                      Phát hiện chỉnh sửa lớp bảo vệ ảnh xem trước trên trình duyệt. Ảnh đã được tạm
                      làm mờ để bảo vệ bản quyền trước khi thanh toán.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWatermarkTampered(false)}
                    className="rounded-lg bg-rose-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-800"
                  >
                    Khôi phục chế độ xem an toàn
                  </button>
                </div>
              )}

              <div
                ref={photoGridRef}
                className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
              >
                {visiblePhotos.map((photo) => {
                  const kind: DrivePhotoKind = photo.folderType ?? 'raw';
                  const isUnpaid = !activeGallery.balancePaid;
                  const previewSrc = resolvePhotoPreviewUrl(photo);
                  const isBroken = brokenPhotoIds[photo.id];
                  return (
                    <div
                      key={photo.id}
                      className={`overflow-hidden rounded-2xl border bg-surface transition-all ${
                        photo.selected ? 'border-season ring-1 ring-inset' : 'border-hairline'
                      }`}
                    >
                      <div
                        data-protected-media={isUnpaid ? 'true' : undefined}
                        className={`group relative aspect-[4/3] w-full overflow-hidden bg-subtle ${
                          isUnpaid ? 'select-none' : ''
                        }`}
                      >
                        {previewSrc && !isBroken ? (
                          isUnpaid ? (
                            <WatermarkedProofCanvas
                              src={previewSrc}
                              alt={photo.filename}
                              bookingCode={activeGallery.bookingCode}
                              driveFileId={photo.driveFileId}
                              previewCryptoKey={activeGallery.previewCryptoKey}
                              maxDimension={720}
                              blurred={watermarkTampered}
                              onError={() =>
                                setBrokenPhotoIds((prev) => ({ ...prev, [photo.id]: true }))
                              }
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                            />
                          ) : (
                            <img
                              src={previewSrc}
                              alt={photo.filename}
                              crossOrigin="anonymous"
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              draggable
                              onError={() =>
                                setBrokenPhotoIds((prev) => ({ ...prev, [photo.id]: true }))
                              }
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                            />
                          )
                        ) : (
                          <div className="flex h-full flex-col items-center justify-center p-4 text-center text-xs text-ink-muted">
                            <ImagePlus className="h-7 w-7 opacity-45" />
                            <p className="mt-2 font-mono-num font-semibold text-ink">
                              {photo.filename}
                            </p>
                            <p className="mt-0.5 text-[11px]">
                              Ảnh lưu trên Google Drive 5 TB
                            </p>
                          </div>
                        )}

                        {isUnpaid && (
                          <div
                            data-watermark-shield="true"
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-6 overflow-hidden bg-black/12 select-none"
                          >
                            <span className="-rotate-12 font-mono-num text-[11px] font-bold tracking-[0.26em] text-white/55 drop-shadow">
                              NOSTALDERN · PREVIEW CHƯA MỞ KHÓA
                            </span>
                            <span className="-rotate-12 font-mono-num text-[10px] font-semibold tracking-[0.22em] text-white/45 drop-shadow">
                              {activeGallery.bookingCode} · BẢN XEM TRƯỚC
                            </span>
                          </div>
                        )}

                      {/* Lightbox Zoom Button */}
                      <button
                        type="button"
                        onClick={() => setLightboxPhotoId(photo.id)}
                        aria-label={`Xem phóng to ảnh ${photo.filename}`}
                        className="absolute bottom-3 left-3 flex h-9 w-9 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white opacity-90 transition-opacity hover:bg-black/80"
                      >
                        <Maximize2 className="h-4 w-4" />
                      </button>

                      {/* Heart toggle button */}
                      {!activeGallery.selectionLocked && (
                        <button
                          type="button"
                          onClick={() =>
                            updatePhoto(photo.id, (p) => ({ ...p, selected: !p.selected }))
                          }
                          aria-label={
                            photo.selected
                              ? `Bỏ chọn ảnh ${photo.filename}`
                              : `Chọn retouch ảnh ${photo.filename}`
                          }
                          className={`absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full border transition-colors ${
                            photo.selected
                              ? 'border-season bg-season'
                              : 'border-white/40 bg-black/50 text-white hover:bg-black/75'
                          }`}
                        >
                          <Heart
                            className="h-4 w-4"
                            fill={photo.selected ? 'currentColor' : 'none'}
                          />
                        </button>
                      )}
                    </div>

                    <div className="space-y-2.5 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono-num text-xs font-bold text-ink">
                          {photo.filename}
                        </span>
                        <span className="shrink-0 font-mono-num text-[11px] text-ink-muted">
                          {kind === 'retouch' ? 'Retouch' : 'Ảnh gốc'}
                          {photo.sizeBytes ? ` · ${formatFileSize(photo.sizeBytes)}` : ''}
                        </span>
                      </div>

                      <p className="text-[11px] text-ink-secondary">
                        {photo.selected
                          ? photo.tier === 'beauty_pro'
                            ? 'Đã chọn · Beauty Pro'
                            : 'Đã chọn · Retouch cơ bản'
                          : 'Chưa chọn retouch'}
                      </p>

                      {photo.tags.length > 0 && (
                        <p className="text-xs text-ink-secondary">
                          Yêu cầu: {photo.tags.join(' · ')}
                        </p>
                      )}
                      {photo.note && (
                        <p className="text-xs italic text-ink-muted">“{photo.note}”</p>
                      )}

                      <div className="flex items-center gap-2 pt-1">
                        {!activeGallery.selectionLocked && (
                          <button
                            type="button"
                            onClick={() => setActivePhotoId(photo.id)}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-ink hover:bg-subtle"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-season" />
                            Ghi chú Retouch
                          </button>
                        )}

                        {activeGallery.balancePaid ? (
                          <button
                            type="button"
                            onClick={() => handleDownloadSingle(photo)}
                            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold ${
                              activeGallery.selectionLocked
                                ? 'flex-1 bg-season'
                                : 'border border-hairline bg-surface text-ink hover:bg-subtle'
                            }`}
                          >
                            <Download className="h-3.5 w-3.5" />
                            Tải gốc
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                            <Lock className="h-3 w-3 shrink-0" />
                            Thanh toán để tải gốc
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Fullscreen Lightbox Modal */}
      {lightboxPhoto && activeGallery && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Xem chi tiết ảnh ${lightboxPhoto.filename}`}
          className="fixed inset-0 z-50 flex flex-col bg-black/92 p-4 text-white"
          onClick={() => setLightboxPhotoId(null)}
        >
          <div
            className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 pb-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="truncate font-mono-num text-sm font-bold">{lightboxPhoto.filename}</p>
              <p className="font-mono-num text-xs text-white/70">
                {lightboxIndex + 1} / {visiblePhotos.length} ·{' '}
                {(lightboxPhoto.folderType ?? 'raw') === 'retouch'
                  ? '02_Retouch'
                  : '01_Anh_Goc'}
                {lightboxPhoto.sizeBytes ? ` · ${formatFileSize(lightboxPhoto.sizeBytes)}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {activeGallery.balancePaid && (
                <button
                  type="button"
                  onClick={() => handleDownloadSingle(lightboxPhoto)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-black hover:bg-white/90"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải file gốc không nén
                </button>
              )}
              <button
                type="button"
                onClick={() => setLightboxPhotoId(null)}
                aria-label="Đóng xem phóng to"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/25 bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            ref={lightboxStageRef}
            data-protected-media={!activeGallery.balancePaid ? 'true' : undefined}
            className={`relative mx-auto flex min-h-0 w-full max-w-6xl flex-1 items-center justify-center ${
              !activeGallery.balancePaid ? 'select-none' : ''
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {visiblePhotos.length > 1 && (
              <button
                type="button"
                aria-label="Ảnh trước"
                onClick={() =>
                  setLightboxPhotoId(
                    visiblePhotos[(lightboxIndex - 1 + visiblePhotos.length) % visiblePhotos.length]
                      .id,
                  )
                }
                className="absolute left-2 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white hover:bg-black/85"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}

            {!activeGallery.balancePaid ? (
              <WatermarkedProofCanvas
                src={resolvePhotoPreviewUrl(lightboxPhoto)}
                alt={lightboxPhoto.filename}
                bookingCode={activeGallery.bookingCode}
                driveFileId={lightboxPhoto.driveFileId}
                previewCryptoKey={activeGallery.previewCryptoKey}
                maxDimension={760}
                blurred={watermarkTampered}
                className="max-h-[82vh] max-w-full rounded-xl object-contain"
              />
            ) : (
              <img
                src={resolvePhotoPreviewUrl(lightboxPhoto)}
                alt={lightboxPhoto.filename}
                referrerPolicy="no-referrer"
                draggable
                className="max-h-[82vh] max-w-full rounded-xl object-contain"
              />
            )}

            {!activeGallery.balancePaid && (
              <div
                data-watermark-shield="true"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-12 overflow-hidden select-none"
              >
                <span className="-rotate-12 font-mono-num text-base font-bold tracking-[0.3em] text-white/55 drop-shadow sm:text-xl">
                  NOSTALDERN · PREVIEW CHƯA MỞ KHÓA
                </span>
                <span className="-rotate-12 font-mono-num text-xs font-semibold tracking-[0.25em] text-white/45 drop-shadow">
                  {activeGallery.bookingCode} · CHỈ XEM TRƯỚC TRƯỚC KHI THANH TOÁN
                </span>
              </div>
            )}

              {visiblePhotos.length > 1 && (
                <button
                  type="button"
                  aria-label="Ảnh tiếp theo"
                  onClick={() =>
                    setLightboxPhotoId(visiblePhotos[(lightboxIndex + 1) % visiblePhotos.length].id)
                  }
                  className="absolute right-2 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/60 text-white hover:bg-black/85"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
            </div>

            <div
              className="mx-auto mt-3 flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 text-xs text-white/80"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="font-mono-num text-[11px] text-white/65">
                Phím tắt: ← / → lướt ảnh · {!activeGallery.selectionLocked ? 'H hoặc Space tim chọn · ' : ''}Esc đóng
              </span>
              {!activeGallery.selectionLocked && (
                <button
                  type="button"
                  onClick={() =>
                    updatePhoto(lightboxPhoto.id, (p) => ({ ...p, selected: !p.selected }))
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                    lightboxPhoto.selected
                      ? 'bg-rose-600 text-white hover:bg-rose-700'
                      : 'border border-white/25 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  <Heart className={`h-3.5 w-3.5 ${lightboxPhoto.selected ? 'fill-current' : ''}`} />
                  {lightboxPhoto.selected ? 'Đã tim chọn Retouch (bấm để bỏ)' : 'Tim chọn Retouch (H)'}
                </button>
              )}
            </div>
          </div>
      )}

      {/* Photo Note & Retouch Tags Modal */}
      {editingPhoto && activeGallery && !activeGallery.selectionLocked && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Ghi chú retouch ${editingPhoto.filename}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => {
            flushPendingDraft();
            setActivePhotoId(null);
          }}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-hairline bg-surface p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-mono-num text-base font-bold text-ink">
              Ghi chú Retouch · {editingPhoto.filename}
            </h3>
            <p className="mt-1 text-xs text-ink-muted">
              File RAW tương ứng: {editingPhoto.rawFilename}
            </p>

            {/* Tier Switch */}
            <div className="mt-4">
              <p className="text-xs font-medium text-ink-secondary">Mức độ Retouch:</p>
              <div className="mt-2 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    updatePhoto(editingPhoto.id, (p) => ({
                      ...p,
                      selected: true,
                      tier: 'basic',
                    }))
                  }
                  className={`rounded-xl border p-3 text-left text-xs ${
                    editingPhoto.tier === 'basic'
                      ? 'border-season bg-season-soft font-semibold text-ink'
                      : 'border-hairline bg-canvas text-ink-secondary'
                  }`}
                >
                  <p>Retouch Cơ bản</p>
                  <p className="mt-0.5 font-mono-num text-[11px] text-ink-muted">
                    Trong gói / +5k ngoài gói
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updatePhoto(editingPhoto.id, (p) => ({
                      ...p,
                      selected: true,
                      tier: 'beauty_pro',
                    }))
                  }
                  className={`rounded-xl border p-3 text-left text-xs ${
                    editingPhoto.tier === 'beauty_pro'
                      ? 'border-season bg-season-soft font-semibold text-ink'
                      : 'border-hairline bg-canvas text-ink-secondary'
                  }`}
                >
                  <p>Beauty Pro</p>
                  <p className="mt-0.5 font-mono-num text-[11px] text-ink-muted">
                    Cà da, chỉnh dáng, xóa vật (+12k)
                  </p>
                </button>
              </div>
            </div>

            {/* Quick Tag Toggles */}
            <div className="mt-4">
              <p className="text-xs font-medium text-ink-secondary">Chọn nhanh yêu cầu:</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {RETOUCH_TAGS.map((tag) => {
                  const active = editingPhoto.tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        updatePhoto(editingPhoto.id, (p) => ({
                          ...p,
                          selected: true,
                          tags: active ? p.tags.filter((t) => t !== tag) : [...p.tags, tag],
                        }))
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-season bg-season'
                          : 'border-hairline bg-canvas text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Note */}
            <div className="mt-4">
              <label
                htmlFor="photo-note-input"
                className="block text-xs font-medium text-ink-secondary"
              >
                Ghi chú riêng cho tấm này
              </label>
              <textarea
                id="photo-note-input"
                rows={3}
                value={editingPhoto.note}
                onChange={(e) =>
                  updatePhoto(editingPhoto.id, (p) => ({
                    ...p,
                    selected: true,
                    note: e.target.value,
                  }))
                }
                placeholder="VD: Xóa người đi phía sau bên trái, giữ màu da ấm tự nhiên..."
                className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink"
              />
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  flushPendingDraft();
                  setActivePhotoId(null);
                }}
                className="rounded-xl bg-season px-5 py-2.5 text-xs font-semibold"
              >
                Lưu &amp; Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {activeGallery && (
        <>
          <GalleryCompareModal
            open={compareOpen}
            onClose={() => setCompareOpen(false)}
            photos={visiblePhotos}
            bookingCode={activeGallery.bookingCode}
            previewCryptoKey={activeGallery.previewCryptoKey}
            balancePaid={activeGallery.balancePaid}
            selectionLocked={activeGallery.selectionLocked}
            watermarkTampered={watermarkTampered}
            onToggleSelect={(photoId) =>
              updatePhoto(photoId, (p) => ({ ...p, selected: !p.selected }))
            }
          />
          <GalleryPhotoboothModal
            open={photoboothOpen}
            onClose={() => setPhotoboothOpen(false)}
            photos={visiblePhotos}
            bookingCode={activeGallery.bookingCode}
            balancePaid={activeGallery.balancePaid}
          />
        </>
      )}
    </section>
  );
}
