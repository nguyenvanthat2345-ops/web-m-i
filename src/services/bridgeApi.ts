import { BookingRecord, DrivePhotoKind, GalleryPhoto, GalleryRecord } from '../types/studio';
import { auth, isVerifiedAdminUser } from './firebase';

export interface DriveFolderResult {
  bookingCode: string;
  rootFolderId: string;
  rawFolderId: string;
  retouchFolderId: string;
  driveFolderUrl: string;
}

export interface BookingStatusSnapshot {
  bookingCode: string;
  status: string;
  paidAmount: number;
  depositAmount: number;
  totalAmount: number;
  bankRef: string;
  confirmedAtIso?: string;
  rootFolderId?: string;
  rawFolderId?: string;
  retouchFolderId?: string;
  driveFolderUrl?: string;
}

export interface BridgeConfigState {
  workerUrl: string;
  adminKey: string;
}

const ADMIN_BRIDGE_STORAGE_KEY = 'nostaldern_admin_bridge_v1';

// Runtime overrides in memory; persisted to localStorage only when explicitly saved in Admin mode
let runtimeWorkerUrlOverride = '';
let runtimeAdminKeyOverride = '';

export function normalizeWorkerBaseUrl(rawUrl: string | undefined | null): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || /\s/.test(trimmed)) return '';
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.includes('.') || trimmed.startsWith('localhost')
      ? `https://${trimmed}`
      : '';
  if (!withScheme) return '';
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
      return '';
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function loadSavedAdminBridgeConfig(): BridgeConfigState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ADMIN_BRIDGE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BridgeConfigState>;
    const workerUrl = normalizeWorkerBaseUrl(parsed.workerUrl);
    const adminKey = typeof parsed.adminKey === 'string' ? parsed.adminKey.trim() : '';
    if (!workerUrl && !adminKey) return null;
    return { workerUrl, adminKey };
  } catch {
    return null;
  }
}

export function hydrateAdminBridgeConfig(): BridgeConfigState {
  const saved = loadSavedAdminBridgeConfig();
  if (saved) {
    if (saved.workerUrl) runtimeWorkerUrlOverride = saved.workerUrl;
    if (saved.adminKey) runtimeAdminKeyOverride = saved.adminKey;
  }
  return getBridgeConfig();
}

export function saveAdminBridgeConfig(workerUrl: string, adminKey: string): BridgeConfigState {
  const cleanUrl = normalizeWorkerBaseUrl(workerUrl);
  const cleanKey = adminKey.trim();
  runtimeWorkerUrlOverride = cleanUrl;
  runtimeAdminKeyOverride = cleanKey;
  if (typeof window !== 'undefined') {
    try {
      if (cleanUrl || cleanKey) {
        window.localStorage.setItem(
          ADMIN_BRIDGE_STORAGE_KEY,
          JSON.stringify({ workerUrl: cleanUrl, adminKey: cleanKey }),
        );
      } else {
        window.localStorage.removeItem(ADMIN_BRIDGE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota issues
    }
  }
  return getBridgeConfig();
}

export function clearSavedAdminBridgeConfig(): BridgeConfigState {
  runtimeWorkerUrlOverride = '';
  runtimeAdminKeyOverride = '';
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(ADMIN_BRIDGE_STORAGE_KEY);
    } catch {
      // Ignore storage quota issues
    }
  }
  return getBridgeConfig();
}

export function getBridgeConfig(): BridgeConfigState {
  // Read ONLY the public Worker base URL via static property access so Vite never
  // bundles or exposes secret environment variables into public client assets.
  const rawEnvUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_BRIDGE_WORKER_URL as string | undefined)
      : undefined;
  const envUrl = normalizeWorkerBaseUrl(rawEnvUrl);
  return {
    workerUrl: normalizeWorkerBaseUrl(runtimeWorkerUrlOverride) || envUrl,
    adminKey: runtimeAdminKeyOverride.trim(),
  };
}

export function canAuthenticateAdminWorker(overrideConfig?: BridgeConfigState): boolean {
  const cfg = overrideConfig ?? getBridgeConfig();
  if (!cfg.workerUrl) return false;
  return isVerifiedAdminUser(auth.currentUser) || Boolean(cfg.adminKey);
}

async function buildAdminWorkerAuthHeaders(
  adminKey: string,
  extraHeaders?: Record<string, string>,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  const user = auth.currentUser;
  if (user && isVerifiedAdminUser(user)) {
    const idToken = await user.getIdToken().catch(() => '');
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
  }
  const cleanKey = adminKey.trim();
  if (cleanKey) {
    headers['X-Admin-Key'] = cleanKey;
  }
  if (!headers.Authorization && !headers['X-Admin-Key']) {
    throw new Error(
      'Cần đăng nhập Google Admin (hoặc nhập X-Admin-Key tại máy Admin) để thao tác Google Drive 5 TB.',
    );
  }
  return headers;
}

export function setRuntimeBridgeConfig(workerUrl: string, adminKey: string): BridgeConfigState {
  runtimeWorkerUrlOverride = normalizeWorkerBaseUrl(workerUrl);
  runtimeAdminKeyOverride = adminKey.trim();
  return getBridgeConfig();
}

export function isBridgeConfigured(overrideUrl?: string): boolean {
  const base = normalizeWorkerBaseUrl(overrideUrl) || getBridgeConfig().workerUrl;
  return Boolean(base);
}

export function hasReadyDriveFolders(record?: {
  rootFolderId?: string;
  rawFolderId?: string;
  retouchFolderId?: string;
}): boolean {
  return Boolean(record?.rootFolderId && record?.rawFolderId && record?.retouchFolderId);
}

export function buildDriveFileUrl(
  workerBaseUrl: string,
  fileId: string,
  options?: { download?: boolean; name?: string },
): string {
  const base = normalizeWorkerBaseUrl(workerBaseUrl);
  const cleanId = fileId.trim();
  if (!base || !cleanId) return '';
  const url = `${base}/api/drive/file/${encodeURIComponent(cleanId)}`;
  if (!options?.download) return url;
  const params = new URLSearchParams({ download: '1' });
  if (options.name?.trim()) {
    params.set('name', options.name.trim());
  }
  return `${url}?${params.toString()}`;
}

function isSignedWorkerMediaUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.includes('/api/drive/file/') && url.includes('sig=') && url.includes('exp=');
}

export function resolvePhotoPreviewUrl(photo: GalleryPhoto, workerBaseUrl?: string): string {
  // Always prefer short-lived HMAC-signed URLs issued by the Worker
  if (isSignedWorkerMediaUrl(photo.previewUrl)) {
    return photo.previewUrl;
  }
  const base = normalizeWorkerBaseUrl(workerBaseUrl) || getBridgeConfig().workerUrl;
  if (photo.driveFileId && base) {
    return buildDriveFileUrl(base, photo.driveFileId, { download: false });
  }
  return photo.previewUrl;
}

export function resolvePhotoDownloadUrl(photo: GalleryPhoto, workerBaseUrl?: string): string {
  // Always prefer signed download URLs issued by the Worker after balancePaid verification
  if (isSignedWorkerMediaUrl(photo.finalUrl)) {
    return photo.finalUrl;
  }
  const base = normalizeWorkerBaseUrl(workerBaseUrl) || getBridgeConfig().workerUrl;
  if (photo.driveFileId && base && photo.finalUrl) {
    return buildDriveFileUrl(base, photo.driveFileId, {
      download: true,
      name: photo.filename,
    });
  }
  return photo.finalUrl || '';
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function initDriveFolderViaWorker(payload: {
  bookingCode: string;
  customerName: string;
  customerPhone?: string;
  location?: string;
  date?: string;
  slotId?: string;
  packageId?: string;
  packageName?: string;
  totalAmount?: number;
  depositAmount?: number;
  balanceAmount?: number;
  retouchQuota?: number;
  galleryPin?: string;
  allowPortfolio?: boolean;
  ownerUid?: string;
}): Promise<DriveFolderResult> {
  const { workerUrl, adminKey } = getBridgeConfig();
  if (!workerUrl) {
    throw new Error('Chưa cấu hình VITE_BRIDGE_WORKER_URL cho Cloudflare Worker.');
  }
  const headers = await buildAdminWorkerAuthHeaders(adminKey, {
    'Content-Type': 'application/json',
  });

  const res = await fetch(`${workerUrl}/api/drive/init-folder`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    bookingCode?: string;
    rootFolderId?: string;
    rawFolderId?: string;
    retouchFolderId?: string;
    driveFolderUrl?: string;
  };

  if (!res.ok || !json.ok || !json.rootFolderId || !json.rawFolderId || !json.retouchFolderId) {
    throw new Error(json.error || `Không thể tạo thư mục Drive (HTTP ${res.status})`);
  }

  return {
    bookingCode: json.bookingCode || payload.bookingCode,
    rootFolderId: json.rootFolderId,
    rawFolderId: json.rawFolderId,
    retouchFolderId: json.retouchFolderId,
    driveFolderUrl:
      json.driveFolderUrl || `https://drive.google.com/drive/folders/${json.rootFolderId}`,
  };
}

export async function uploadPhotoToDriveViaWorker(params: {
  bookingCode: string;
  customerName: string;
  packageName?: string;
  galleryPin?: string;
  retouchQuota?: number;
  balanceAmount?: number;
  folderType: DrivePhotoKind;
  file: File;
}): Promise<{
  photo: GalleryPhoto;
  folders: DriveFolderResult;
}> {
  const { workerUrl, adminKey } = getBridgeConfig();
  if (!workerUrl) {
    throw new Error('Chưa cấu hình VITE_BRIDGE_WORKER_URL cho Cloudflare Worker.');
  }
  const headers = await buildAdminWorkerAuthHeaders(adminKey);

  const form = new FormData();
  form.append('bookingCode', params.bookingCode);
  form.append('customerName', params.customerName);
  form.append('folderType', params.folderType);
  if (params.packageName) form.append('packageName', params.packageName);
  if (params.galleryPin) form.append('galleryPin', params.galleryPin);
  if (params.retouchQuota !== undefined) form.append('retouchQuota', String(params.retouchQuota));
  if (params.balanceAmount !== undefined) {
    form.append('balanceAmount', String(params.balanceAmount));
  }
  form.append('file', params.file, params.file.name);

  const res = await fetch(`${workerUrl}/api/drive/upload`, {
    method: 'POST',
    headers,
    body: form,
  });

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    photo?: GalleryPhoto;
    folders?: Omit<DriveFolderResult, 'bookingCode'>;
  };

  if (!res.ok || !json.ok || !json.photo || !json.folders) {
    throw new Error(json.error || `Tải ảnh lên Drive thất bại (HTTP ${res.status})`);
  }

  return {
    photo: json.photo,
    folders: {
      bookingCode: params.bookingCode,
      ...json.folders,
    },
  };
}

export async function deletePhotoFromDriveViaWorker(
  bookingCode: string,
  photoId: string,
): Promise<void> {
  const { workerUrl, adminKey } = getBridgeConfig();
  if (!workerUrl || !canAuthenticateAdminWorker({ workerUrl, adminKey })) return;

  const headers = await buildAdminWorkerAuthHeaders(adminKey, {
    'Content-Type': 'application/json',
  });
  const res = await fetch(`${workerUrl}/api/drive/photo`, {
    method: 'DELETE',
    headers,
    body: JSON.stringify({ bookingCode, photoId }),
  });

  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || `Không thể gỡ ảnh trên Firestore (HTTP ${res.status})`);
  }
}

export async function fetchBookingStatusFromWorker(
  bookingCode: string,
): Promise<BookingStatusSnapshot | null> {
  const { workerUrl } = getBridgeConfig();
  if (!workerUrl) return null;

  try {
    const res = await fetch(
      `${workerUrl}/api/booking/status/${encodeURIComponent(bookingCode.trim().toUpperCase())}`,
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { ok?: boolean } & Partial<BookingStatusSnapshot>;
    if (!json.ok || !json.bookingCode) return null;
    return {
      bookingCode: json.bookingCode,
      status: json.status || 'pending',
      paidAmount: Number(json.paidAmount ?? 0) || 0,
      depositAmount: Number(json.depositAmount ?? 0) || 0,
      totalAmount: Number(json.totalAmount ?? 0) || 0,
      bankRef: json.bankRef || '',
      confirmedAtIso: json.confirmedAtIso,
      rootFolderId: json.rootFolderId,
      rawFolderId: json.rawFolderId,
      retouchFolderId: json.retouchFolderId,
      driveFolderUrl: json.driveFolderUrl,
    };
  } catch {
    return null;
  }
}

export interface TrackedBookingSnapshot {
  bookingCode: string;
  customerName: string;
  packageName: string;
  date: string;
  slotId: string;
  slotLabel: string;
  location: string;
  status: string;
  totalAmount: number;
  depositAmount: number;
  paidAmount: number;
  galleryPin: string;
  hasDriveFolder: boolean;
  selectionLocked: boolean;
  balancePaid: boolean;
}

export async function trackBookingViaWorker(
  bookingCode: string,
  last4Phone: string,
): Promise<TrackedBookingSnapshot> {
  const { workerUrl } = getBridgeConfig();
  if (!workerUrl) {
    throw new Error('Chưa cấu hình Cloudflare Worker URL để tra cứu đơn trực tuyến.');
  }

  const res = await fetch(`${workerUrl}/api/booking/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bookingCode: bookingCode.trim().toUpperCase(),
      last4Phone: last4Phone.replace(/\D/g, '').slice(-4),
    }),
  });

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    booking?: TrackedBookingSnapshot;
  };
  if (!res.ok || !json.ok || !json.booking) {
    throw new Error(json.error || `Không thể tra cứu đơn hàng (HTTP ${res.status})`);
  }
  return json.booking;
}

export class GalleryUnlockError extends Error {
  readonly kind: 'auth' | 'invalid_pin' | 'owner_mismatch' | 'rate_limit' | 'network' | 'server';

  constructor(
    kind: 'auth' | 'invalid_pin' | 'owner_mismatch' | 'rate_limit' | 'network' | 'server',
    message: string,
  ) {
    super(message);
    this.name = 'GalleryUnlockError';
    this.kind = kind;
  }
}

export async function unlockGalleryViaWorker(
  bookingCode: string,
  pin: string,
): Promise<GalleryRecord | null> {
  const { workerUrl } = getBridgeConfig();
  if (!workerUrl) return null;

  const idToken = await auth.currentUser?.getIdToken().catch(() => '');
  if (!idToken) {
    throw new GalleryUnlockError(
      'auth',
      'Vui lòng đăng nhập tài khoản Google trước khi mở khóa Gallery.',
    );
  }

  let res: Response;
  try {
    res = await fetch(`${workerUrl}/api/gallery/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ bookingCode: bookingCode.trim().toUpperCase(), pin: pin.trim() }),
    });
  } catch {
    throw new GalleryUnlockError(
      'network',
      'Không thể kết nối máy chủ Gallery. Vui lòng kiểm tra mạng và thử lại.',
    );
  }

  if (res.status === 404) {
    return null;
  }
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    code?: string;
    gallery?: Partial<GalleryRecord>;
  };
  if (res.status === 401) {
    throw new GalleryUnlockError(
      'auth',
      json.error || 'Vui lòng đăng nhập tài khoản Google đã xác minh email.',
    );
  }
  if (res.status === 403) {
    if (json.code === 'OWNER_MISMATCH') {
      throw new GalleryUnlockError(
        'owner_mismatch',
        json.error || 'Tài khoản Google này không khớp chủ sở hữu bộ ảnh.',
      );
    }
    throw new GalleryUnlockError(
      'invalid_pin',
      json.error || 'Sai mã PIN 4 số hoặc mã đơn không khớp.',
    );
  }
  if (res.status === 429) {
    throw new GalleryUnlockError(
      'rate_limit',
      json.error || 'Thao tác quá nhanh hoặc tạm khóa chống dò PIN.',
    );
  }
  if (!res.ok || !json.ok || !json.gallery) {
    throw new GalleryUnlockError(
      'server',
      json.error || 'Không thể tải thư viện ảnh từ máy chủ. Vui lòng thử lại sau.',
    );
  }

  const g = json.gallery;
  return {
    bookingCode: g.bookingCode || bookingCode.trim().toUpperCase(),
    ownerUid: g.ownerUid || '',
    customerName: g.customerName || 'Khách hàng',
    packageName: g.packageName || 'Gói chụp Nostaldern',
    pin: g.pin || pin.trim(),
    driveFolderUrl: g.driveFolderUrl || '',
    rootFolderId: g.rootFolderId,
    rawFolderId: g.rawFolderId,
    retouchFolderId: g.retouchFolderId,
    retouchQuota: typeof g.retouchQuota === 'number' ? g.retouchQuota : 5,
    selectionLocked: Boolean(g.selectionLocked),
    balancePaid: Boolean(g.balancePaid),
    balanceAmount: typeof g.balanceAmount === 'number' ? g.balanceAmount : 0,
    photos: Array.isArray(g.photos) ? g.photos : [],
    updatedAtIso: g.updatedAtIso || new Date().toISOString(),
    previewCryptoKey: typeof g.previewCryptoKey === 'string' ? g.previewCryptoKey : undefined,
  };
}

export async function saveGallerySelectionViaWorker(
  bookingCode: string,
  pin: string,
  photos: GalleryPhoto[],
  selectionLocked: boolean,
): Promise<boolean> {
  const { workerUrl } = getBridgeConfig();
  if (!workerUrl) return false;

  const idToken = await auth.currentUser?.getIdToken().catch(() => '');
  if (!idToken) {
    throw new Error('Phiên đăng nhập Google đã hết hạn. Vui lòng đăng nhập lại để lưu lựa chọn.');
  }

  const res = await fetch(`${workerUrl}/api/gallery/selection`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      bookingCode: bookingCode.trim().toUpperCase(),
      pin: pin.trim(),
      selectionLocked,
      photos: photos.map((p) => ({
        id: p.id,
        selected: p.selected,
        tier: p.tier,
        tags: p.tags,
        note: p.note,
      })),
    }),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || `Không thể lưu danh sách ảnh lên máy chủ (HTTP ${res.status}).`);
  }
  return true;
}

export async function fetchAdminGalleriesViaWorker(): Promise<GalleryRecord[]> {
  const { workerUrl, adminKey } = getBridgeConfig();
  if (!workerUrl) {
    throw new Error('Chưa nhập URL Cloudflare Worker để đồng bộ.');
  }
  const headers = await buildAdminWorkerAuthHeaders(adminKey);

  const res = await fetch(`${workerUrl}/api/admin/galleries`, {
    headers,
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    galleries?: Partial<GalleryRecord>[];
  };
  if (!res.ok || !json.ok || !Array.isArray(json.galleries)) {
    throw new Error(json.error || `Không thể đọc danh sách thư viện (HTTP ${res.status})`);
  }

  return json.galleries
    .filter((g) => Boolean(g.bookingCode))
    .map((g) => ({
      bookingCode: String(g.bookingCode),
      ownerUid: g.ownerUid || '',
      customerName: g.customerName || 'Khách hàng',
      packageName: g.packageName || 'Gói chụp Nostaldern',
      pin: g.pin || '0000',
      driveFolderUrl: g.driveFolderUrl || '',
      rootFolderId: g.rootFolderId,
      rawFolderId: g.rawFolderId,
      retouchFolderId: g.retouchFolderId,
      retouchQuota: typeof g.retouchQuota === 'number' ? g.retouchQuota : 5,
      selectionLocked: Boolean(g.selectionLocked),
      balancePaid: Boolean(g.balancePaid),
      balanceAmount: typeof g.balanceAmount === 'number' ? g.balanceAmount : 0,
      photos: Array.isArray(g.photos) ? g.photos : [],
      updatedAtIso: g.updatedAtIso || new Date().toISOString(),
    }));
}

export async function createBookingViaWorker(
  booking: BookingRecord,
  addonIds: string[] = (booking.addonSummary ?? []).slice(0, 20),
): Promise<{ ok: boolean; error?: string }> {
  const { workerUrl } = getBridgeConfig();
  if (!workerUrl) {
    return { ok: false, error: 'Chưa cấu hình Cloudflare Worker URL.' };
  }
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const idToken = await auth.currentUser?.getIdToken().catch(() => '');
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
    const res = await fetch(`${workerUrl}/api/booking/create`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        bookingCode: booking.bookingCode,
        ownerUid: booking.ownerUid,
        customerName: booking.customerName,
        customerPhone: booking.customerPhone,
        location: booking.location,
        date: booking.date,
        slotId: booking.slotId,
        packageId: booking.packageId,
        packageName: booking.packageName,
        addonIds,
        promoCode: booking.promoCode,
        discountAmount: booking.discountAmount,
        seasonId: booking.seasonId,
        peopleCount: booking.peopleCount,
        notes: booking.notes,
        totalAmount: booking.totalAmount,
        depositAmount: booking.depositAmount,
        allowPortfolio: booking.allowPortfolio,
        galleryPin: booking.galleryPin,
        retouchQuota: booking.retouchQuota,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `Không thể lưu đơn đặt lịch (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Không thể kết nối máy chủ đặt lịch. Vui lòng kiểm tra mạng và thử lại.' };
  }
}
