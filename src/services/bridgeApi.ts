import { DrivePhotoKind, GalleryPhoto, GalleryRecord } from '../types/studio';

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

// Keep runtime overrides strictly in memory (never persist private admin keys to localStorage)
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

export function getBridgeConfig(): BridgeConfigState {
  const envObj = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  const envUrl = normalizeWorkerBaseUrl(envObj.VITE_BRIDGE_WORKER_URL);
  const envKey = (envObj.VITE_ADMIN_UPLOAD_KEY || '').trim();
  return {
    workerUrl: normalizeWorkerBaseUrl(runtimeWorkerUrlOverride) || envUrl,
    adminKey: runtimeAdminKeyOverride.trim() || envKey,
  };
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

export function resolvePhotoPreviewUrl(photo: GalleryPhoto, workerBaseUrl?: string): string {
  const base = normalizeWorkerBaseUrl(workerBaseUrl) || getBridgeConfig().workerUrl;
  if (photo.driveFileId && base) {
    return buildDriveFileUrl(base, photo.driveFileId, { download: false });
  }
  return photo.previewUrl;
}

export function resolvePhotoDownloadUrl(photo: GalleryPhoto, workerBaseUrl?: string): string {
  const base = normalizeWorkerBaseUrl(workerBaseUrl) || getBridgeConfig().workerUrl;
  if (photo.driveFileId && base) {
    return buildDriveFileUrl(base, photo.driveFileId, {
      download: true,
      name: photo.filename,
    });
  }
  return photo.finalUrl || photo.previewUrl;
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
  const { workerUrl } = getBridgeConfig();
  if (!workerUrl) {
    throw new Error('Chưa cấu hình VITE_BRIDGE_WORKER_URL cho Cloudflare Worker.');
  }

  const res = await fetch(`${workerUrl}/api/drive/init-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
  if (!adminKey) {
    throw new Error('Chưa nhập X-Admin-Key (VITE_ADMIN_UPLOAD_KEY) để xác thực tải ảnh.');
  }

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
    headers: { 'X-Admin-Key': adminKey },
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
  if (!workerUrl || !adminKey) return;

  const res = await fetch(`${workerUrl}/api/drive/photo`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Key': adminKey,
    },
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

export async function unlockGalleryViaWorker(
  bookingCode: string,
  pin: string,
): Promise<GalleryRecord | null> {
  const { workerUrl } = getBridgeConfig();
  if (!workerUrl) return null;

  const res = await fetch(`${workerUrl}/api/gallery/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingCode: bookingCode.trim().toUpperCase(), pin: pin.trim() }),
  });

  if (res.status === 403) {
    throw new Error('Sai mã PIN 4 số cho đơn hàng này.');
  }
  if (res.status === 404) {
    return null;
  }
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    gallery?: Partial<GalleryRecord>;
  };
  if (!res.ok || !json.ok || !json.gallery) {
    throw new Error(json.error || 'Không thể tải thư viện ảnh từ máy chủ.');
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

  const res = await fetch(`${workerUrl}/api/gallery/selection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
  return res.ok;
}

export async function fetchAdminGalleriesViaWorker(): Promise<GalleryRecord[]> {
  const { workerUrl, adminKey } = getBridgeConfig();
  if (!workerUrl || !adminKey) {
    throw new Error('Cần nhập URL Cloudflare Worker và X-Admin-Key để đồng bộ.');
  }

  const res = await fetch(`${workerUrl}/api/admin/galleries`, {
    headers: { 'X-Admin-Key': adminKey },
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
