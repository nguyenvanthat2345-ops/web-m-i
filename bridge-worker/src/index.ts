import { sendAdminPushNotification } from './fcmClient';
import {
  initBookingFolderTree,
  streamFileFromDrive,
  streamPreviewThumbnailFromDrive,
  trashFileInDrive,
  uploadFileToDrive,
} from './driveClient';
import {
  FirestoreConflictError,
  getFirestoreDoc,
  listFirestoreDocs,
  patchFirestoreDoc,
} from './firestoreClient';
import { DriveFolderKind, MediaTokenMode, StoredGalleryPhoto, WorkerEnv } from './types';
import {
  appendProcessedBankRef,
  buildRawFilename,
  buildSignedMediaUrl,
  computeGallerySurchargeAmount,
  computeWebhookPaymentOutcome,
  derivePreviewAesKeyBytes,
  EdgeSecurityLimiter,
  encodeBase64Url,
  encryptPreviewPayload,
  isDuplicateBankRef,
  isValidBookingCode,
  isValidDriveFileId,
  normalizeBookingCode,
  parsePaymentWebhook,
  sanitizeDownloadFilename,
  stripDangerousKeys,
  timingSafeEqualStr,
  validateImageOrRawMagicBytes,
  verifyFirebaseIdToken,
  verifyMediaToken,
  verifyPayOsSignature,
  verifyWebhookSecretHeader,
} from './workerLogic';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB max single file
const DEFAULT_ADMIN_EMAIL = 'nguyenvanthat2345@gmail.com';

const edgeLimiter = new EdgeSecurityLimiter(2000);

const ADMIN_LOCKOUT_TIERS = [
  { attempts: 5, lockMs: 15 * 60_000 },
  { attempts: 10, lockMs: 60 * 60_000 },
];

const GALLERY_PIN_LOCKOUT_TIERS = [
  { attempts: 5, lockMs: 2 * 60_000 },
  { attempts: 8, lockMs: 10 * 60_000 },
  { attempts: 12, lockMs: 30 * 60_000 },
];

const GALLERY_CODE_GLOBAL_LOCKOUT_TIERS = [
  { attempts: 10, lockMs: 10 * 60_000 },
  { attempts: 18, lockMs: 30 * 60_000 },
];

function maskBankRef(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim();
  if (!clean) return '';
  if (clean.length <= 4) return '****';
  return `***${clean.slice(-4)}`;
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim()) return cfIp.trim().slice(0, 64);
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return 'unknown-ip';
}

function getMediaSigningSecret(env: WorkerEnv): string {
  return (env.MEDIA_SIGNING_SECRET || env.ADMIN_UPLOAD_KEY || '').trim();
}

function getOwnerAdminEmail(env: WorkerEnv): string {
  return (env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
}

/**
 * Strict CORS allowlist: ONLY explicit origins in ALLOWED_ORIGINS plus loopback dev hosts.
 * Wildcard third-party hosting suffixes (.pages.dev, .vercel.app, .run.app) are intentionally blocked.
 */
function resolveCorsOrigin(request: Request, env: WorkerEnv): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;

  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (configured.includes(origin)) {
    return origin;
  }

  try {
    const parsed = new URL(origin);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function buildCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const allowedOrigin = resolveCorsOrigin(request, env);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key, X-Webhook-Secret',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}

function jsonResponse(
  request: Request,
  env: WorkerEnv,
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      ...buildCorsHeaders(request, env),
      ...(extraHeaders ?? {}),
    },
  });
}

function verifyAdminKey(request: Request, env: WorkerEnv): boolean {
  const expected = (env.ADMIN_UPLOAD_KEY || '').trim();
  const provided = (request.headers.get('X-Admin-Key') || '').trim();
  if (!expected || !provided) return false;
  return timingSafeEqualStr(provided, expected);
}

/**
 * Verifies Admin identity via either:
 * 1. Verified Firebase Admin Google ID Token (`Authorization: Bearer <idToken>`) — primary, zero leaked client secrets.
 * 2. Optional `X-Admin-Key` header — manual/server-side fallback (never bundled in public JS).
 */
async function verifyAdminRequest(request: Request, env: WorkerEnv): Promise<boolean> {
  const bearer = extractBearerToken(request);
  if (bearer) {
    const projectId = (env.FIREBASE_PROJECT_ID || 'nostaldern-drive').trim();
    const verifiedUser = await verifyFirebaseIdToken(bearer, projectId).catch(() => null);
    if (verifiedUser && verifiedUser.email === getOwnerAdminEmail(env)) {
      return true;
    }
  }
  return verifyAdminKey(request, env);
}

/**
 * Enforces verified Admin authentication (Firebase Admin Bearer or X-Admin-Key)
 * with escalating IP brute-force lockout.
 */
async function requireAdminWithLockout(
  request: Request,
  env: WorkerEnv,
): Promise<Response | null> {
  const ip = getClientIp(request);
  const lockKey = `admin-key:${ip}`;
  const remaining = edgeLimiter.getLockoutRemainingSec(lockKey);
  if (remaining > 0) {
    return jsonResponse(
      request,
      env,
      {
        ok: false,
        error: `Tạm khóa do xác thực Admin thất bại nhiều lần. Thử lại sau ${remaining} giây.`,
        retryAfterSec: remaining,
      },
      429,
      { 'Retry-After': String(remaining) },
    );
  }

  const authorized = await verifyAdminRequest(request, env);
  if (!authorized) {
    const rec = edgeLimiter.recordFailure(lockKey, ADMIN_LOCKOUT_TIERS);
    return jsonResponse(
      request,
      env,
      {
        ok: false,
        error:
          rec.lockedForSec > 0
            ? `Xác thực Admin không hợp lệ. IP bị tạm khóa ${rec.lockedForSec} giây.`
            : 'Unauthorized: yêu cầu đăng nhập Google Admin hợp lệ hoặc X-Admin-Key.',
      },
      rec.lockedForSec > 0 ? 429 : 401,
    );
  }

  edgeLimiter.clearFailures(lockKey);
  return null;
}

function extractBearerToken(request: Request): string {
  const auth = (request.headers.get('Authorization') || '').trim();
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
}

function buildWorkerOrigin(request: Request): string {
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

async function signGalleryPhotoList(
  workerOrigin: string,
  bookingCode: string,
  photos: StoredGalleryPhoto[],
  secret: string,
  allowDownload: boolean,
  ttlSec = 7200,
  previewExpOverrideSec?: number,
): Promise<StoredGalleryPhoto[]> {
  if (!secret || !Array.isArray(photos) || photos.length === 0) {
    return photos;
  }

  return Promise.all(
    photos.map(async (photo) => {
      const fileId = typeof photo.driveFileId === 'string' ? photo.driveFileId.trim() : '';
      if (!isValidDriveFileId(fileId)) {
        return {
          ...photo,
          finalUrl: allowDownload ? photo.finalUrl : '',
        };
      }
      // Paid customers & Admin receive direct inline full-res previews (mode=download inline);
      // Unpaid customers receive mode=preview which the Worker strictly encrypts as 720px AES-256-GCM NSENC1.
      const signedPreview = allowDownload
        ? await buildSignedMediaUrl(workerOrigin, fileId, bookingCode, 'download', secret, {
            ttlSec,
            inlineDownloadMode: true,
          })
        : await buildSignedMediaUrl(workerOrigin, fileId, bookingCode, 'preview', secret, {
            ttlSec,
            expOverrideSec: previewExpOverrideSec,
          });
      const signedFinal = allowDownload
        ? await buildSignedMediaUrl(workerOrigin, fileId, bookingCode, 'download', secret, {
            ttlSec: Math.min(ttlSec, 3600),
            filename: photo.filename,
          })
        : '';

      return {
        ...photo,
        previewUrl: signedPreview,
        finalUrl: signedFinal,
      };
    }),
  );
}

/**
 * STRICT ADMIN-ONLY: Only Admin with valid X-Admin-Key can create Google Drive 5 TB folder trees.
 * Public customer bookings can NEVER trigger Drive folder creation.
 */
async function handleInitFolder(request: Request, env: WorkerEnv): Promise<Response> {
  const denied = await requireAdminWithLockout(request, env);
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = stripDangerousKeys((await request.json()) as Record<string, unknown>);
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  if (!isValidBookingCode(bookingCode)) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid bookingCode' }, 400);
  }

  const customerName =
    typeof body.customerName === 'string' && body.customerName.trim()
      ? body.customerName.trim().slice(0, 100)
      : 'Khach Hang';

  // Reuse existing folder IDs if already initialized in Firestore
  const existingGallery = await getFirestoreDoc(env, 'galleries', bookingCode);
  const existingBooking = await getFirestoreDoc(env, 'bookings', bookingCode);

  let rootFolderId =
    (existingGallery?.rootFolderId as string | undefined) ||
    (existingBooking?.rootFolderId as string | undefined) ||
    '';
  let rawFolderId =
    (existingGallery?.rawFolderId as string | undefined) ||
    (existingBooking?.rawFolderId as string | undefined) ||
    '';
  let retouchFolderId =
    (existingGallery?.retouchFolderId as string | undefined) ||
    (existingBooking?.retouchFolderId as string | undefined) ||
    '';
  let driveFolderUrl =
    (existingGallery?.driveFolderUrl as string | undefined) ||
    (existingBooking?.driveFolderUrl as string | undefined) ||
    '';

  if (!rootFolderId || !rawFolderId || !retouchFolderId) {
    const tree = await initBookingFolderTree(env, bookingCode, customerName);
    rootFolderId = tree.rootFolderId;
    rawFolderId = tree.rawFolderId;
    retouchFolderId = tree.retouchFolderId;
    driveFolderUrl = tree.driveFolderUrl;
  }

  const now = new Date();
  const nowIso = now.toISOString();

  const bookingPatch: Record<string, unknown> = {
    bookingCode,
    rootFolderId,
    rawFolderId,
    retouchFolderId,
    driveFolderUrl,
    updatedAt: now,
  };

  if (!existingBooking) {
    bookingPatch.ownerUid =
      typeof body.ownerUid === 'string' && body.ownerUid.trim()
        ? body.ownerUid.slice(0, 128)
        : 'guest-web';
    bookingPatch.customerName = customerName;
    if (typeof body.customerPhone === 'string') {
      bookingPatch.customerPhone = body.customerPhone.slice(0, 24);
    }
    if (typeof body.location === 'string') {
      bookingPatch.location = body.location.slice(0, 200);
    }
    if (typeof body.date === 'string') bookingPatch.date = body.date.slice(0, 10);
    if (typeof body.slotId === 'string') bookingPatch.slotId = body.slotId.slice(0, 32);
    if (typeof body.packageId === 'string') bookingPatch.packageId = body.packageId.slice(0, 64);
    if (typeof body.packageName === 'string') {
      bookingPatch.packageName = body.packageName.slice(0, 100);
    }
    if (typeof body.totalAmount === 'number' && Number.isFinite(body.totalAmount)) {
      bookingPatch.totalAmount = Math.max(0, Math.round(body.totalAmount));
    }
    if (typeof body.depositAmount === 'number' && Number.isFinite(body.depositAmount)) {
      bookingPatch.depositAmount = Math.max(0, Math.round(body.depositAmount));
    }
    if (typeof body.retouchQuota === 'number' && Number.isFinite(body.retouchQuota)) {
      bookingPatch.retouchQuota = Math.max(0, Math.round(body.retouchQuota));
    }
    if (typeof body.galleryPin === 'string' && /^[0-9]{4}$/.test(body.galleryPin)) {
      bookingPatch.galleryPin = body.galleryPin;
    }
    bookingPatch.paidAmount = 0;
    bookingPatch.status = 'pending';
    bookingPatch.allowPortfolio = body.allowPortfolio !== false;
    bookingPatch.createdAt = now;
  }

  const galleryPatch: Record<string, unknown> = {
    bookingCode,
    rootFolderId,
    rawFolderId,
    retouchFolderId,
    driveFolderUrl,
    updatedAtIso: nowIso,
    updatedAt: now,
  };

  if (!existingGallery) {
    galleryPatch.ownerUid =
      typeof body.ownerUid === 'string' && body.ownerUid.trim()
        ? body.ownerUid.slice(0, 128)
        : 'guest-web';
    galleryPatch.customerName = customerName;
    galleryPatch.packageName =
      typeof body.packageName === 'string' && body.packageName.trim()
        ? body.packageName.slice(0, 100)
        : 'Gói chụp Nostaldern';
    galleryPatch.pin =
      typeof body.galleryPin === 'string' && /^[0-9]{4}$/.test(body.galleryPin)
        ? body.galleryPin
        : '0000';
    galleryPatch.retouchQuota =
      typeof body.retouchQuota === 'number' && Number.isFinite(body.retouchQuota)
        ? Math.max(0, Math.round(body.retouchQuota))
        : 5;
    galleryPatch.selectionLocked = false;
    galleryPatch.balancePaid = false;
    galleryPatch.balanceAmount =
      typeof body.balanceAmount === 'number' && Number.isFinite(body.balanceAmount)
        ? Math.max(0, Math.round(body.balanceAmount))
        : 0;
    galleryPatch.photos = [];
  }

  await Promise.all([
    patchFirestoreDoc(env, 'bookings', bookingCode, bookingPatch),
    patchFirestoreDoc(env, 'galleries', bookingCode, galleryPatch),
  ]);

  return jsonResponse(request, env, {
    ok: true,
    bookingCode,
    rootFolderId,
    rawFolderId,
    retouchFolderId,
    driveFolderUrl,
  });
}

async function handleDriveUpload(request: Request, env: WorkerEnv): Promise<Response> {
  const denied = await requireAdminWithLockout(request, env);
  if (denied) return denied;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Expected multipart/form-data' }, 400);
  }

  const bookingCode = normalizeBookingCode(formData.get('bookingCode'));
  if (!isValidBookingCode(bookingCode)) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid bookingCode' }, 400);
  }

  const rawFolderType = String(formData.get('folderType') || 'raw').toLowerCase();
  const folderType: DriveFolderKind = rawFolderType === 'retouch' ? 'retouch' : 'raw';
  const customerName = String(formData.get('customerName') || 'Khach Hang').trim().slice(0, 100);
  const fileEntry = formData.get('file');

  if (!fileEntry || typeof fileEntry === 'string') {
    return jsonResponse(request, env, { ok: false, error: 'Missing file in form data' }, 400);
  }

  const file = fileEntry as File;
  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'File size must be between 1 byte and 50 MB' },
      400,
    );
  }

  const safeName = sanitizeDownloadFilename(file.name, `IMG_${Date.now()}.JPG`);
  const mimeType = file.type || 'image/jpeg';
  // Read only the leading 512 bytes for magic-byte inspection so 50 MB RAW uploads never exhaust Worker RAM
  const headerBytes = new Uint8Array(await file.slice(0, 512).arrayBuffer());

  // Inspect actual binary magic bytes before uploading to Google Drive
  const magicCheck = validateImageOrRawMagicBytes(headerBytes, safeName, mimeType);
  if (!magicCheck.ok) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: `Tệp bị từ chối vì lý do bảo mật: ${magicCheck.reason}` },
      400,
    );
  }

  const initialGallery = await getFirestoreDoc(env, 'galleries', bookingCode);
  let rootFolderId = (initialGallery?.rootFolderId as string | undefined) || '';
  let rawFolderId = (initialGallery?.rawFolderId as string | undefined) || '';
  let retouchFolderId = (initialGallery?.retouchFolderId as string | undefined) || '';
  let driveFolderUrl = (initialGallery?.driveFolderUrl as string | undefined) || '';

  if (!rootFolderId || !rawFolderId || !retouchFolderId) {
    const tree = await initBookingFolderTree(env, bookingCode, customerName);
    rootFolderId = tree.rootFolderId;
    rawFolderId = tree.rawFolderId;
    retouchFolderId = tree.retouchFolderId;
    driveFolderUrl = tree.driveFolderUrl;
  }

  const targetFolderId = folderType === 'retouch' ? retouchFolderId : rawFolderId;
  const uploaded = await uploadFileToDrive(env, targetFolderId, safeName, mimeType, file);

  const workerOrigin = buildWorkerOrigin(request);
  const signingSecret = getMediaSigningSecret(env);
  const unsignedPreview = `${workerOrigin}/api/drive/file/${encodeURIComponent(uploaded.id)}`;
  const unsignedFinal = `${unsignedPreview}?download=1&name=${encodeURIComponent(uploaded.name)}`;
  const now = new Date();
  const nowIso = now.toISOString();

  // Persist unsigned canonical URLs in Firestore; always emit short-lived signed URLs on read/response
  const storedPhoto: StoredGalleryPhoto = {
    id: `drv-${uploaded.id}`,
    filename: uploaded.name,
    rawFilename: buildRawFilename(uploaded.name),
    previewUrl: unsignedPreview,
    finalUrl: unsignedFinal,
    selected: false,
    tier: 'basic',
    tags: [],
    note: '',
    driveFileId: uploaded.id,
    folderType,
    mimeType: uploaded.mimeType,
    sizeBytes: uploaded.size,
    uploadedAtIso: nowIso,
  };

  // Fetch existing booking once to copy authoritative ownerUid when creating a new gallery
  const existingBookingForUpload = !initialGallery
    ? await getFirestoreDoc(env, 'bookings', bookingCode).catch(() => null)
    : null;
  const bookingOwnerUid =
    typeof existingBookingForUpload?.ownerUid === 'string' &&
    existingBookingForUpload.ownerUid.trim() &&
    existingBookingForUpload.ownerUid.trim() !== 'guest-local'
      ? existingBookingForUpload.ownerUid.trim()
      : 'admin-upload';

  // Enforce 500-photo cap before uploading to Google Drive (matches firestore.rules)
  const initialPhotos = Array.isArray(initialGallery?.photos)
    ? (initialGallery.photos as StoredGalleryPhoto[])
    : [];
  if (initialPhotos.length >= 500 && !initialPhotos.some((p) => p.id === storedPhoto.id)) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Album đã đạt giới hạn tối đa 500 ảnh/đơn trên Firestore.' },
      400,
    );
  }

  // Optimistic concurrency retry loop so parallel uploads never overwrite each other's photos array
  let totalPhotos = 1;
  let currentGallery = initialGallery;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) {
      currentGallery = await getFirestoreDoc(env, 'galleries', bookingCode);
    }
    const existingPhotos = Array.isArray(currentGallery?.photos)
      ? (currentGallery.photos as StoredGalleryPhoto[])
      : [];
    const deduped = existingPhotos.filter((p) => p.id !== storedPhoto.id);
    const nextPhotos = [...deduped, storedPhoto];
    totalPhotos = nextPhotos.length;

    const galleryPatch: Record<string, unknown> = {
      bookingCode,
      rootFolderId,
      rawFolderId,
      retouchFolderId,
      driveFolderUrl,
      photos: nextPhotos,
      updatedAtIso: nowIso,
      updatedAt: now,
    };

    if (!currentGallery) {
      galleryPatch.ownerUid = bookingOwnerUid;
      galleryPatch.customerName = customerName;
      galleryPatch.packageName = String(formData.get('packageName') || 'Gói chụp Nostaldern').slice(
        0,
        100,
      );
      const pinInput = String(formData.get('galleryPin') || '0000');
      galleryPatch.pin = /^[0-9]{4}$/.test(pinInput) ? pinInput : '0000';
      galleryPatch.retouchQuota = Number(formData.get('retouchQuota') || 5) || 5;
      galleryPatch.selectionLocked = false;
      galleryPatch.balancePaid = false;
      galleryPatch.balanceAmount = Number(formData.get('balanceAmount') || 0) || 0;
    }

    const expectedUpdateTime =
      typeof currentGallery?._updateTime === 'string' ? currentGallery._updateTime : undefined;
    try {
      await patchFirestoreDoc(env, 'galleries', bookingCode, galleryPatch, {
        expectedUpdateTime,
        ...(currentGallery ? {} : { exists: false }),
      });
      break;
    } catch (err) {
      if (err instanceof FirestoreConflictError && attempt < 3) {
        continue;
      }
      throw err;
    }
  }

  await patchFirestoreDoc(
    env,
    'bookings',
    bookingCode,
    {
      rootFolderId,
      rawFolderId,
      retouchFolderId,
      driveFolderUrl,
      updatedAt: now,
    },
    { exists: true },
  ).catch(() => {
    // Non-fatal if gallery was created independently of a booking doc
  });

  const [signedResponsePhoto] = await signGalleryPhotoList(
    workerOrigin,
    bookingCode,
    [storedPhoto],
    signingSecret,
    true,
    4 * 3600,
  );

  return jsonResponse(request, env, {
    ok: true,
    photo: signedResponsePhoto,
    folders: {
      rootFolderId,
      rawFolderId,
      retouchFolderId,
      driveFolderUrl,
    },
    totalPhotos,
  });
}

async function handleDeleteGalleryPhoto(request: Request, env: WorkerEnv): Promise<Response> {
  const denied = await requireAdminWithLockout(request, env);
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = stripDangerousKeys((await request.json()) as Record<string, unknown>);
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  const photoId = typeof body.photoId === 'string' ? body.photoId.trim() : '';
  if (!isValidBookingCode(bookingCode) || !photoId) {
    return jsonResponse(request, env, { ok: false, error: 'Missing bookingCode or photoId' }, 400);
  }

  let removedPhotos: StoredGalleryPhoto[] = [];
  let remainingCount = 0;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const existingGallery = await getFirestoreDoc(env, 'galleries', bookingCode);
    if (!existingGallery) {
      return jsonResponse(request, env, { ok: false, error: 'Gallery not found' }, 404);
    }
    const existingPhotos = Array.isArray(existingGallery.photos)
      ? (existingGallery.photos as StoredGalleryPhoto[])
      : [];
    removedPhotos = existingPhotos.filter((p) => p.id === photoId || p.driveFileId === photoId);
    const nextPhotos = existingPhotos.filter((p) => p.id !== photoId && p.driveFileId !== photoId);
    remainingCount = nextPhotos.length;
    const expectedUpdateTime =
      typeof existingGallery._updateTime === 'string' ? existingGallery._updateTime : undefined;
    try {
      await patchFirestoreDoc(
        env,
        'galleries',
        bookingCode,
        {
          photos: nextPhotos,
          updatedAtIso: new Date().toISOString(),
          updatedAt: new Date(),
        },
        { expectedUpdateTime },
      );
      break;
    } catch (err) {
      if (err instanceof FirestoreConflictError && attempt < 3) continue;
      throw err;
    }
  }

  // Also move the deleted file(s) to Google Drive Trash so orphaned files do not consume storage
  const driveIdsToTrash = Array.from(
    new Set(
      removedPhotos
        .map((p) => (typeof p.driveFileId === 'string' ? p.driveFileId.trim() : ''))
        .filter((id) => isValidDriveFileId(id)),
    ),
  );
  let trashedInDrive = 0;
  for (const fileId of driveIdsToTrash) {
    const ok = await trashFileInDrive(env, fileId).catch(() => false);
    if (ok) trashedInDrive += 1;
  }

  return jsonResponse(request, env, {
    ok: true,
    remainingCount,
    trashedInDrive,
  });
}

/**
 * SIGNED MEDIA PROXY:
 * Rejects unsigned or expired URLs. Prevents tampering `?download=1` onto a preview-only token.
 */
async function handleStreamDriveFile(
  request: Request,
  env: WorkerEnv,
  fileId: string,
): Promise<Response> {
  if (!isValidDriveFileId(fileId)) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid Drive fileId' }, 400);
  }

  const url = new URL(request.url);
  const isDownload = url.searchParams.get('download') === '1';
  const requestedName = url.searchParams.get('name');

  let isLowResPreviewOnly = false;
  let verifiedPreviewBookingCode = '';
  let verifiedPreviewExp = 0;
  const ip = getClientIp(request);
  const hasAdminCreds = Boolean(
    request.headers.get('X-Admin-Key') || request.headers.get('Authorization'),
  );
  let isAdminCaller = false;
  if (hasAdminCreds) {
    const adminLockKey = `admin-key:${ip}`;
    if (edgeLimiter.getLockoutRemainingSec(adminLockKey) === 0) {
      isAdminCaller = await verifyAdminRequest(request, env);
      if (isAdminCaller) {
        edgeLimiter.clearFailures(adminLockKey);
      } else {
        edgeLimiter.recordFailure(adminLockKey, ADMIN_LOCKOUT_TIERS);
      }
    }
  }
  if (!isAdminCaller) {
    const signingSecret = getMediaSigningSecret(env);
    const bookingCode = normalizeBookingCode(url.searchParams.get('bc'));
    const modeParam = url.searchParams.get('mode') as MediaTokenMode | null;
    const exp = Number(url.searchParams.get('exp') || 0);
    const sig = url.searchParams.get('sig') || '';

    if (modeParam !== 'preview' && modeParam !== 'download') {
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'Liên kết ảnh thiếu chữ ký bảo mật hợp lệ.' },
        403,
      );
    }

    // Strict payment gate: cannot force ?download=1 with a preview-only signature!
    if (isDownload && modeParam !== 'download') {
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'Liên kết này chỉ cho phép xem trước, chưa được phép tải tệp gốc.' },
        403,
      );
    }

    const tokenValid = await verifyMediaToken(signingSecret, {
      fileId,
      bookingCode,
      mode: modeParam,
      exp,
      sig,
    });
    if (!tokenValid) {
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'Liên kết ảnh đã hết hạn hoặc chữ ký không hợp lệ. Vui lòng mở lại Gallery.' },
        403,
      );
    }

    // Unpaid preview tokens ONLY ever receive a capped 720px Drive proof thumbnail
    // encrypted end-to-end with AES-256-GCM (NSENC1) — zero downgrade possible!
    isLowResPreviewOnly = modeParam === 'preview';
    verifiedPreviewBookingCode = bookingCode;
    verifiedPreviewExp = Math.floor(exp);
  }

  try {
    const rangeHeader = request.headers.get('Range');
    const { response: driveRes, name, mimeType } = isLowResPreviewOnly
      ? await streamPreviewThumbnailFromDrive(env, fileId, 720)
      : await streamFileFromDrive(env, fileId, {
          rangeHeader: isDownload ? rangeHeader : null,
          skipMeta: Boolean(requestedName),
          fallbackName: requestedName || `${fileId}.jpg`,
        });
    const safeFilename = sanitizeDownloadFilename(requestedName || name, `${fileId}.jpg`);
    const asciiFilename = safeFilename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\;]/g, '_');

    // END-TO-END AES-256-GCM ENCRYPTED PROOF STREAM FOR UNPAID PREVIEWS:
    // F12 -> Network shows unreadable binary (application/octet-stream) instead of a JPEG.
    if (isLowResPreviewOnly) {
      const signingSecret = getMediaSigningSecret(env);
      const declaredLen = Number(driveRes.headers.get('content-length') || 0);
      if (declaredLen > 8 * 1024 * 1024) {
        return jsonResponse(request, env, { ok: false, error: 'Ảnh xem trước quá lớn.' }, 413);
      }
      const plainBytes = new Uint8Array(await driveRes.arrayBuffer());
      if (plainBytes.byteLength > 8 * 1024 * 1024) {
        return jsonResponse(request, env, { ok: false, error: 'Ảnh xem trước quá lớn.' }, 413);
      }
      const aesKeyBytes = await derivePreviewAesKeyBytes(
        signingSecret,
        verifiedPreviewBookingCode,
        verifiedPreviewExp,
      );
      const aadLabel = `${verifiedPreviewBookingCode}:${fileId}`;
      const encryptedEnvelope = await encryptPreviewPayload(plainBytes, aesKeyBytes, aadLabel);

      const encHeaders = new Headers(buildCorsHeaders(request, env));
      encHeaders.set('Content-Type', 'application/octet-stream');
      encHeaders.set('X-NS-Media-Cipher', 'AES-256-GCM');
      encHeaders.set('Access-Control-Expose-Headers', 'X-NS-Media-Cipher');
      encHeaders.set('X-Content-Type-Options', 'nosniff');
      encHeaders.set('Referrer-Policy', 'no-referrer');
      encHeaders.set('Cache-Control', 'private, max-age=1800');
      encHeaders.set('Content-Security-Policy', "default-src 'none'; sandbox");
      encHeaders.set('Content-Length', String(encryptedEnvelope.byteLength));
      encHeaders.set('Content-Disposition', 'attachment; filename="proof.nsenc"');

      return new Response(encryptedEnvelope as BodyInit, {
        status: 200,
        headers: encHeaders,
      });
    }

    // Never serve SVG/HTML inline from Drive proxy even if an old file exists in Drive
    const safeMime = /(svg|html|xml|javascript)/i.test(mimeType)
      ? 'application/octet-stream'
      : mimeType;
    const forceAttachment = isDownload || safeMime === 'application/octet-stream';

    const headers = new Headers(buildCorsHeaders(request, env));
    headers.set('Content-Type', safeMime);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Cache-Control', 'private, max-age=1800, no-transform');
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    headers.set('Accept-Ranges', 'bytes');
    headers.set(
      'Access-Control-Expose-Headers',
      'Content-Disposition, Content-Length, Accept-Ranges, Content-Range',
    );

    const contentLength = driveRes.headers.get('content-length');
    if (contentLength) {
      headers.set('Content-Length', contentLength);
    }
    const contentRange = driveRes.headers.get('content-range');
    if (contentRange) {
      headers.set('Content-Range', contentRange);
    }

    if (forceAttachment) {
      headers.set(
        'Content-Disposition',
        `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`,
      );
    } else {
      headers.set(
        'Content-Disposition',
        `inline; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`,
      );
    }

    return new Response(driveRes.body, {
      status: driveRes.status === 206 ? 206 : 200,
      headers,
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'THUMBNAIL_PENDING') {
      return jsonResponse(
        request,
        env,
        {
          ok: false,
          error: 'Ảnh xem trước dung lượng nhẹ đang được Google Drive khởi tạo, vui lòng tải lại sau vài giây.',
        },
        503,
      );
    }
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Unable to stream Drive file' },
      502,
    );
  }
}

async function handlePaymentWebhook(request: Request, env: WorkerEnv): Promise<Response> {
  const ip = getClientIp(request);
  const webhookLockKey = `webhook-auth:${ip}`;
  const webhookLockedSec = edgeLimiter.getLockoutRemainingSec(webhookLockKey);
  if (webhookLockedSec > 0) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Too many invalid webhook attempts' },
      429,
      { 'Retry-After': String(webhookLockedSec) },
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = stripDangerousKeys((await request.json()) as Record<string, unknown>);
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const headerVerified = verifyWebhookSecretHeader(request.headers, env.WEBHOOK_SECRET || '');
  const payosSigVerified = env.PAYOS_CHECKSUM_KEY
    ? await verifyPayOsSignature(payload, env.PAYOS_CHECKSUM_KEY)
    : false;

  if (!headerVerified && !payosSigVerified) {
    const rec = edgeLimiter.recordFailure(webhookLockKey, ADMIN_LOCKOUT_TIERS);
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Invalid webhook secret' },
      rec.lockedForSec > 0 ? 429 : 401,
    );
  }
  edgeLimiter.clearFailures(webhookLockKey);

  if (payload.code === '00' && payload.desc === 'success' && !payload.data) {
    return jsonResponse(request, env, { ok: true, message: 'Webhook ping verified' });
  }

  const parsed = parsePaymentWebhook(payload);
  if (!parsed) {
    return jsonResponse(request, env, {
      ok: true,
      ignored: true,
      reason: 'No matching Nostaldern booking code in transfer note',
    });
  }

  const now = new Date();
  const nowIso = now.toISOString();

  // Optimistic concurrency loop prevents simultaneous duplicate webhooks from double-crediting paidAmount
  let finalPaid = 0;
  let finalStatus = 'deposited';
  let finalFullyPaid = false;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const [booking, gallery] = await Promise.all([
      getFirestoreDoc(env, 'bookings', parsed.bookingCode),
      getFirestoreDoc(env, 'galleries', parsed.bookingCode),
    ]);

    if (!booking && !gallery) {
      return jsonResponse(request, env, {
        ok: true,
        ignored: true,
        bookingCode: parsed.bookingCode,
        reason: 'Booking document not found in Firestore',
      });
    }

    // Anti-replay idempotency check (covers both booking orders and gallery-only records)
    const isDupBooking =
      booking && isDuplicateBankRef(parsed.bankRef, booking.processedBankRefs, booking.bankRef);
    const isDupGallery =
      !booking && gallery && isDuplicateBankRef(parsed.bankRef, gallery.processedBankRefs, gallery.bankRef);
    if (isDupBooking || isDupGallery) {
      return jsonResponse(request, env, {
        ok: true,
        duplicate: true,
        ignored: true,
        bookingCode: parsed.bookingCode,
        bankRef: parsed.bankRef,
        reason: 'Transaction reference already processed',
      });
    }

    const prevPaid = booking
      ? Number(booking.paidAmount ?? 0) || 0
      : Number(gallery?.paidAmount ?? 0) || 0;
    const outcome = computeWebhookPaymentOutcome({
      prevPaid,
      incomingAmount: parsed.amount,
      depositAmount: Number(booking?.depositAmount ?? 0) || 0,
      totalAmount: Number(booking?.totalAmount ?? 0) || 0,
      galleryBalanceAmount: Number(gallery?.balanceAmount ?? 0) || 0,
      surchargeAmount: Number(gallery?.surchargeAmount ?? 0) || 0,
      currentStatus: String(booking?.status ?? 'pending'),
      paymentKind: parsed.kind,
    });
    const nextProcessedRefs = appendProcessedBankRef(
      parsed.bankRef,
      booking ? booking.processedBankRefs : gallery?.processedBankRefs,
    );

    if (booking) {
      const expectedUpdateTime =
        typeof booking._updateTime === 'string' ? booking._updateTime : undefined;
      const confirmedAtPatch = booking.confirmedAtIso
        ? { confirmedAtIso: booking.confirmedAtIso }
        : outcome.isDepositMet
          ? { confirmedAtIso: nowIso }
          : {};
      try {
        await patchFirestoreDoc(
          env,
          'bookings',
          parsed.bookingCode,
          {
            paidAmount: outcome.nextPaid,
            bankRef: parsed.bankRef,
            processedBankRefs: nextProcessedRefs,
            status: outcome.nextStatus,
            ...confirmedAtPatch,
            updatedAt: now,
          },
          { expectedUpdateTime },
        );
      } catch (err) {
        if (err instanceof FirestoreConflictError && attempt < 2) {
          continue;
        }
        throw err;
      }

      // Only update booked_slots if booking is not cancelled and the slot still belongs to this bookingCode
      if (booking.status !== 'cancelled') {
        const slotKey =
          typeof booking.date === 'string' && typeof booking.slotId === 'string'
            ? `${booking.date}_${booking.slotId}`
            : '';
        if (slotKey) {
          const slotDoc = await getFirestoreDoc(env, 'booked_slots', slotKey).catch(() => null);
          if (slotDoc && slotDoc.bookingCode === parsed.bookingCode) {
            await patchFirestoreDoc(
              env,
              'booked_slots',
              slotKey,
              { status: outcome.nextStatus },
              { exists: true },
            ).catch(() => {});
          }
        }
      }
    }

    if (gallery) {
      await patchFirestoreDoc(
        env,
        'galleries',
        parsed.bookingCode,
        {
          ...(outcome.isFullyPaid ? { balancePaid: true } : {}),
          ...(!booking
            ? {
                paidAmount: outcome.nextPaid,
                bankRef: parsed.bankRef,
                processedBankRefs: nextProcessedRefs,
              }
            : {}),
          updatedAtIso: nowIso,
          updatedAt: now,
        },
        { exists: true },
      ).catch(() => {});
    }

    finalPaid = outcome.nextPaid;
    finalStatus = outcome.nextStatus;
    finalFullyPaid = outcome.isFullyPaid;
    break;
  }

  // Send instant push notification to Studio Admin's phone
  const amountFormatted = parsed.amount.toLocaleString('vi-VN');
  const pushTitle = finalFullyPaid
    ? `Thanh toán đủ đơn ${parsed.bookingCode}`
    : `Đã nhận cọc đơn ${parsed.bookingCode}`;
  const pushBody = `+${amountFormatted}đ qua ${parsed.provider.toUpperCase()} (${parsed.bankRef}) · Tổng đã thu: ${finalPaid.toLocaleString('vi-VN')}đ`;
  await sendAdminPushNotification(env, {
    title: pushTitle,
    body: pushBody,
    url: '/?mode=admin',
    tag: `payment-${parsed.bookingCode}`,
  }).catch(() => {});

  return jsonResponse(request, env, {
    ok: true,
    provider: parsed.provider,
    bookingCode: parsed.bookingCode,
    kind: parsed.kind,
    receivedAmount: parsed.amount,
    paidAmount: finalPaid,
    status: finalStatus,
    balancePaid: finalFullyPaid,
    bankRef: parsed.bankRef,
  });
}

async function handleBookingStatus(
  request: Request,
  env: WorkerEnv,
  rawCode: string,
): Promise<Response> {
  const ip = getClientIp(request);
  const rate = edgeLimiter.checkRate(`booking-status:${ip}`, 30, 5 * 60_000);
  if (!rate.allowed) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Quá nhiều lượt kiểm tra trạng thái. Vui lòng thử lại sau ít phút.' },
      429,
      { 'Retry-After': String(rate.retryAfterSec) },
    );
  }

  const bookingCode = normalizeBookingCode(rawCode);
  if (!isValidBookingCode(bookingCode)) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid bookingCode' }, 400);
  }

  const booking = await getFirestoreDoc(env, 'bookings', bookingCode);
  if (!booking) {
    return jsonResponse(request, env, { ok: false, error: 'Booking not found' }, 404);
  }

  // Return strictly non-PII payment confirmation status (mask raw bankRef & never leak Drive URLs)
  return jsonResponse(request, env, {
    ok: true,
    bookingCode,
    status: booking.status ?? 'pending',
    paidAmount: Number(booking.paidAmount ?? 0) || 0,
    depositAmount: Number(booking.depositAmount ?? 0) || 0,
    totalAmount: Number(booking.totalAmount ?? 0) || 0,
    bankRef: maskBankRef(booking.bankRef),
    confirmedAtIso: typeof booking.confirmedAtIso === 'string' ? booking.confirmedAtIso : undefined,
    hasDriveFolder: Boolean(booking.rootFolderId && booking.rawFolderId),
  });
}

/**
 * TWO-LAYER GALLERY UNLOCK:
 * 1. Mandatory verified Firebase Google ID Token (RS256 verified against Google JWKs)
 * 2. Constant-time 4-digit PIN verification + escalating edge lockout against brute-force
 * 3. Account owner binding + HMAC-SHA256 signed expiring preview/download media URLs
 */
async function handleGalleryUnlock(request: Request, env: WorkerEnv): Promise<Response> {
  const ip = getClientIp(request);
  const rate = edgeLimiter.checkRate(`gallery-unlock:${ip}`, 25, 10 * 60_000);
  if (!rate.allowed) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Thao tác quá nhanh. Vui lòng thử lại sau ít phút.' },
      429,
      { 'Retry-After': String(rate.retryAfterSec) },
    );
  }

  const bearer = extractBearerToken(request);
  const projectId = (env.FIREBASE_PROJECT_ID || 'nostaldern-drive').trim();
  const verifiedUser = await verifyFirebaseIdToken(bearer, projectId).catch(() => null);
  if (!verifiedUser) {
    return jsonResponse(
      request,
      env,
      {
        ok: false,
        error: 'Vui lòng đăng nhập tài khoản Google đã xác minh email để mở Gallery riêng tư.',
        code: 'AUTH_REQUIRED',
      },
      401,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = stripDangerousKeys((await request.json()) as Record<string, unknown>);
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  if (!isValidBookingCode(bookingCode) || !/^[0-9]{4}$/.test(pin)) {
    return jsonResponse(request, env, { ok: false, error: 'Mã đơn hoặc mã PIN 4 số không hợp lệ.' }, 400);
  }

  const pinLockKey = `gallery-pin:${ip}:${bookingCode}`;
  const codeGlobalLockKey = `gallery-pin-code:${bookingCode}`;
  const lockRemaining = Math.max(
    edgeLimiter.getLockoutRemainingSec(pinLockKey),
    edgeLimiter.getLockoutRemainingSec(codeGlobalLockKey),
  );
  if (lockRemaining > 0) {
    return jsonResponse(
      request,
      env,
      {
        ok: false,
        error: `Đã tạm khóa mở Gallery do nhập sai PIN nhiều lần. Thử lại sau ${lockRemaining} giây.`,
        retryAfterSec: lockRemaining,
      },
      429,
      { 'Retry-After': String(lockRemaining) },
    );
  }

  const gallery = await getFirestoreDoc(env, 'galleries', bookingCode);
  if (!gallery) {
    edgeLimiter.recordFailure(pinLockKey, GALLERY_PIN_LOCKOUT_TIERS);
    return jsonResponse(request, env, { ok: false, error: 'Không tìm thấy Gallery cho mã đơn này.' }, 404);
  }

  const storedPin = typeof gallery.pin === 'string' ? gallery.pin.trim() : '';
  if (!timingSafeEqualStr(pin, storedPin)) {
    const recIp = edgeLimiter.recordFailure(pinLockKey, GALLERY_PIN_LOCKOUT_TIERS);
    const recCode = edgeLimiter.recordFailure(codeGlobalLockKey, GALLERY_CODE_GLOBAL_LOCKOUT_TIERS);
    const lockedSec = Math.max(recIp.lockedForSec, recCode.lockedForSec);
    return jsonResponse(
      request,
      env,
      {
        ok: false,
        error:
          lockedSec > 0
            ? `Sai mã PIN quá nhiều lần. Đã tạm khóa ${lockedSec} giây.`
            : 'Mã PIN không đúng. Vui lòng kiểm tra lại.',
      },
      lockedSec > 0 ? 429 : 403,
    );
  }

  const isOwnerAdmin = verifiedUser.email === getOwnerAdminEmail(env);
  const existingOwnerUid = typeof gallery.ownerUid === 'string' ? gallery.ownerUid.trim() : '';
  const isUnbound =
    !existingOwnerUid ||
    existingOwnerUid === 'guest-web' ||
    existingOwnerUid === 'admin-upload' ||
    existingOwnerUid === 'admin-manual';

  if (!isUnbound && existingOwnerUid !== verifiedUser.uid && !isOwnerAdmin) {
    return jsonResponse(
      request,
      env,
      {
        ok: false,
        error: 'Bộ ảnh này đã được gắn chặt với một tài khoản Google khác để bảo vệ quyền riêng tư.',
        code: 'OWNER_MISMATCH',
      },
      403,
    );
  }

  // Bind first verified customer Google account to this gallery so leaked PINs cannot be reused by strangers
  if (isUnbound && !isOwnerAdmin) {
    await patchFirestoreDoc(env, 'galleries', bookingCode, {
      ownerUid: verifiedUser.uid,
      updatedAtIso: new Date().toISOString(),
      updatedAt: new Date(),
    }).catch(() => {
      // Non-fatal if concurrent patch occurs
    });
    gallery.ownerUid = verifiedUser.uid;
  }

  edgeLimiter.clearFailures(pinLockKey);
  edgeLimiter.clearFailures(codeGlobalLockKey);

  const workerOrigin = buildWorkerOrigin(request);
  const signingSecret = getMediaSigningSecret(env);
  const allowDownload = gallery.balancePaid === true || isOwnerAdmin;
  const rawPhotos = Array.isArray(gallery.photos)
    ? (gallery.photos as StoredGalleryPhoto[])
    : [];

  // Derive ephemeral AES-256-GCM session key for unpaid preview decryption in browser RAM
  const previewExpSec = Math.floor(Date.now() / 1000) + 2 * 3600;
  const previewCryptoKey =
    !allowDownload && signingSecret
      ? encodeBase64Url(await derivePreviewAesKeyBytes(signingSecret, bookingCode, previewExpSec))
      : undefined;

  const signedPhotos = await signGalleryPhotoList(
    workerOrigin,
    bookingCode,
    rawPhotos,
    signingSecret,
    allowDownload,
    2 * 3600,
    !allowDownload ? previewExpSec : undefined,
  );

  // Strip raw Drive folder IDs/URLs from customer gallery response to prevent scraping
  // (preserve them when the verified Studio Admin unlocks a gallery so Admin state is never truncated)
  const safeGallery = {
    bookingCode: gallery.bookingCode ?? bookingCode,
    ownerUid: gallery.ownerUid,
    customerName: gallery.customerName ?? '',
    packageName: gallery.packageName ?? '',
    retouchQuota: Number(gallery.retouchQuota ?? 5) || 5,
    selectionLocked: gallery.selectionLocked === true,
    balancePaid: gallery.balancePaid === true,
    balanceAmount: Number(gallery.balanceAmount ?? 0) || 0,
    updatedAtIso: gallery.updatedAtIso,
    photos: signedPhotos,
    ...(previewCryptoKey ? { previewCryptoKey } : {}),
    ...(isOwnerAdmin
      ? {
          pin: typeof gallery.pin === 'string' ? gallery.pin : '',
          driveFolderUrl: typeof gallery.driveFolderUrl === 'string' ? gallery.driveFolderUrl : '',
          rootFolderId: typeof gallery.rootFolderId === 'string' ? gallery.rootFolderId : undefined,
          rawFolderId: typeof gallery.rawFolderId === 'string' ? gallery.rawFolderId : undefined,
          retouchFolderId:
            typeof gallery.retouchFolderId === 'string' ? gallery.retouchFolderId : undefined,
        }
      : {}),
  };

  return jsonResponse(request, env, { ok: true, gallery: safeGallery });
}

async function handleGallerySelection(request: Request, env: WorkerEnv): Promise<Response> {
  const ip = getClientIp(request);
  const bearer = extractBearerToken(request);
  const projectId = (env.FIREBASE_PROJECT_ID || 'nostaldern-drive').trim();
  const verifiedUser = await verifyFirebaseIdToken(bearer, projectId).catch(() => null);
  if (!verifiedUser) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Phiên đăng nhập Google không hợp lệ. Vui lòng đăng nhập lại.' },
      401,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = stripDangerousKeys((await request.json()) as Record<string, unknown>);
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  if (!isValidBookingCode(bookingCode) || !/^[0-9]{4}$/.test(pin)) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid bookingCode or PIN' }, 400);
  }

  const pinLockKey = `gallery-pin:${ip}:${bookingCode}`;
  const codeGlobalLockKey = `gallery-pin-code:${bookingCode}`;
  const lockRemaining = Math.max(
    edgeLimiter.getLockoutRemainingSec(pinLockKey),
    edgeLimiter.getLockoutRemainingSec(codeGlobalLockKey),
  );
  if (lockRemaining > 0) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: `Đang tạm khóa. Thử lại sau ${lockRemaining} giây.` },
      429,
      { 'Retry-After': String(lockRemaining) },
    );
  }

  const gallery = await getFirestoreDoc(env, 'galleries', bookingCode);
  if (!gallery) {
    return jsonResponse(request, env, { ok: false, error: 'Gallery not found' }, 404);
  }

  const storedPin = typeof gallery.pin === 'string' ? gallery.pin.trim() : '';
  if (!timingSafeEqualStr(pin, storedPin)) {
    edgeLimiter.recordFailure(pinLockKey, GALLERY_PIN_LOCKOUT_TIERS);
    edgeLimiter.recordFailure(codeGlobalLockKey, GALLERY_CODE_GLOBAL_LOCKOUT_TIERS);
    return jsonResponse(request, env, { ok: false, error: 'Incorrect PIN' }, 403);
  }

  const isOwnerAdmin = verifiedUser.email === getOwnerAdminEmail(env);
  const existingOwnerUid = typeof gallery.ownerUid === 'string' ? gallery.ownerUid.trim() : '';
  const isUnbound =
    !existingOwnerUid ||
    existingOwnerUid === 'guest-web' ||
    existingOwnerUid === 'admin-upload' ||
    existingOwnerUid === 'admin-manual';
  if (!isUnbound && existingOwnerUid !== verifiedUser.uid && !isOwnerAdmin) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Tài khoản Google này không khớp chủ sở hữu bộ ảnh.' },
      403,
    );
  }

  const incomingPhotos = Array.isArray(body.photos)
    ? (body.photos as Record<string, unknown>[])
    : [];
  const updatesById = new Map<string, Record<string, unknown>>();
  for (const item of incomingPhotos) {
    if (item && typeof item.id === 'string') {
      updatesById.set(item.id, item);
    }
  }

  const lockNow = body.selectionLocked === true;
  let mergedPhotos: StoredGalleryPhoto[] = [];
  let savedSurcharge = 0;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const currentGallery =
      attempt === 0 ? gallery : await getFirestoreDoc(env, 'galleries', bookingCode);
    if (!currentGallery) {
      return jsonResponse(request, env, { ok: false, error: 'Gallery not found' }, 404);
    }
    if (currentGallery.selectionLocked === true) {
      return jsonResponse(request, env, { ok: false, error: 'Selection already locked' }, 409);
    }
    const existingPhotos = Array.isArray(currentGallery.photos)
      ? (currentGallery.photos as StoredGalleryPhoto[])
      : [];

    // Only allow mutating customer selection fields (selected, tier, tags, note) on existing photos
    mergedPhotos = existingPhotos.map((photo) => {
      const patch = updatesById.get(photo.id);
      if (!patch) return photo;
      const nextTier: StoredGalleryPhoto['tier'] =
        patch.tier === 'beauty_pro' ? 'beauty_pro' : 'basic';
      return {
        ...photo,
        selected: Boolean(patch.selected),
        tier: nextTier,
        tags: Array.isArray(patch.tags)
          ? patch.tags
              .filter((t): t is string => typeof t === 'string')
              .map((t) => t.slice(0, 40))
              .slice(0, 10)
          : photo.tags,
        note: typeof patch.note === 'string' ? patch.note.slice(0, 300) : photo.note,
      };
    });

    const quota = Number(currentGallery.retouchQuota ?? 5) || 5;
    savedSurcharge = computeGallerySurchargeAmount(mergedPhotos, quota);

    const now = new Date();
    const selectionPatch: Record<string, unknown> = {
      photos: mergedPhotos,
      surchargeAmount: savedSurcharge,
      selectionLocked: lockNow,
      updatedAtIso: now.toISOString(),
      updatedAt: now,
    };
    if (isUnbound && !isOwnerAdmin) {
      selectionPatch.ownerUid = verifiedUser.uid;
    }
    const expectedUpdateTime =
      typeof currentGallery._updateTime === 'string' ? currentGallery._updateTime : undefined;
    try {
      await patchFirestoreDoc(env, 'galleries', bookingCode, selectionPatch, {
        expectedUpdateTime,
      });
      break;
    } catch (err) {
      if (err instanceof FirestoreConflictError && attempt < 3) continue;
      throw err;
    }
  }

  if (lockNow) {
    const selectedCount = mergedPhotos.filter((p) => p.selected).length;
    await sendAdminPushNotification(env, {
      title: `Khách đã chốt ảnh đơn ${bookingCode}`,
      body: `Đã chọn ${selectedCount} tấm để Retouch. Mở Admin để lọc file RAW & chỉnh màu!`,
      url: '/?mode=admin',
      tag: `gallery-lock-${bookingCode}`,
    }).catch(() => {});
  }

  const workerOrigin = buildWorkerOrigin(request);
  const signingSecret = getMediaSigningSecret(env);
  const allowDownload = gallery.balancePaid === true || isOwnerAdmin;
  const previewExpSec = Math.floor(Date.now() / 1000) + 2 * 3600;
  const previewCryptoKey =
    !allowDownload && signingSecret
      ? encodeBase64Url(await derivePreviewAesKeyBytes(signingSecret, bookingCode, previewExpSec))
      : undefined;
  const signedPhotos = await signGalleryPhotoList(
    workerOrigin,
    bookingCode,
    mergedPhotos,
    signingSecret,
    allowDownload,
    2 * 3600,
    !allowDownload ? previewExpSec : undefined,
  );

  return jsonResponse(request, env, {
    ok: true,
    selectionLocked: lockNow,
    photos: signedPhotos,
    ...(previewCryptoKey ? { previewCryptoKey } : {}),
  });
}

async function handleAdminListGalleries(request: Request, env: WorkerEnv): Promise<Response> {
  const denied = await requireAdminWithLockout(request, env);
  if (denied) return denied;

  const workerOrigin = buildWorkerOrigin(request);
  const signingSecret = getMediaSigningSecret(env);
  const galleries = await listFirestoreDocs(env, 'galleries', 100);

  const signedGalleries = await Promise.all(
    galleries.map(async (g) => {
      const code = normalizeBookingCode(g.bookingCode ?? g._docId ?? '');
      const photos = Array.isArray(g.photos) ? (g.photos as StoredGalleryPhoto[]) : [];
      if (!isValidBookingCode(code) || photos.length === 0) {
        return g;
      }
      return {
        ...g,
        photos: await signGalleryPhotoList(workerOrigin, code, photos, signingSecret, true, 4 * 3600),
      };
    }),
  );

  return jsonResponse(request, env, { ok: true, galleries: signedGalleries });
}

async function handlePublicAdminNotifyEvent(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  const ip = getClientIp(request);
  const globalRate = edgeLimiter.checkRate('notify-event:global', 40, 10 * 60_000);
  const rate = edgeLimiter.checkRate(`notify-event:${ip}`, 10, 10 * 60_000);
  if (!rate.allowed || !globalRate.allowed) {
    return jsonResponse(request, env, { ok: true, throttled: true });
  }

  let body: Record<string, unknown>;
  try {
    body = stripDangerousKeys((await request.json()) as Record<string, unknown>);
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON' }, 400);
  }

  const eventType = body.type === 'new_chat' ? 'new_chat' : body.type === 'new_booking' ? 'new_booking' : '';
  if (!eventType) {
    return jsonResponse(request, env, { ok: false, error: 'Unsupported event type' }, 400);
  }

  if (eventType === 'new_booking') {
    const code = normalizeBookingCode(body.bookingCode);
    if (!isValidBookingCode(code)) {
      return jsonResponse(request, env, { ok: true, ignored: true });
    }
    const booking = await getFirestoreDoc(env, 'bookings', code).catch(() => null);
    if (!booking || booking.adminNotified === true) {
      return jsonResponse(request, env, { ok: true, ignored: true });
    }
    await patchFirestoreDoc(env, 'bookings', code, { adminNotified: true }, { exists: true }).catch(() => {});
    const safeName = typeof booking.customerName === 'string' ? booking.customerName.slice(0, 60) : 'Khách hàng';
    const pkgName = typeof booking.packageName === 'string' ? booking.packageName.slice(0, 80) : '';
    const dateStr = typeof booking.date === 'string' ? booking.date.slice(0, 16) : '';
    await sendAdminPushNotification(env, {
      title: `Đơn đặt lịch mới ${code}`,
      body: `${safeName}${pkgName ? ` · ${pkgName}` : ''}${dateStr ? ` · Ngày ${dateStr}` : ''}`,
      url: '/?mode=admin',
      tag: `booking-${code}`,
    }).catch(() => {});
  } else {
    const threadId = typeof body.threadId === 'string' ? body.threadId.trim() : '';
    if (!/^chat_[a-f0-9]{16,36}$/.test(threadId)) {
      return jsonResponse(request, env, { ok: true, ignored: true });
    }
    const thread = await getFirestoreDoc(env, 'chat_threads', threadId).catch(() => null);
    if (!thread || Number(thread.unreadByAdmin ?? 0) <= 0) {
      return jsonResponse(request, env, { ok: true, ignored: true });
    }
    const safeName = typeof thread.customerName === 'string' ? thread.customerName.slice(0, 60) : 'Khách hàng';
    const preview = typeof thread.lastMessage === 'string' ? thread.lastMessage.slice(0, 120) : 'Có tin nhắn mới';
    await sendAdminPushNotification(env, {
      title: `Tin nhắn mới từ ${safeName}`,
      body: preview,
      url: '/?mode=admin',
      tag: `live-chat-${threadId}`,
    }).catch(() => {});
  }

  return jsonResponse(request, env, { ok: true });
}

async function handleAdminTestPush(request: Request, env: WorkerEnv): Promise<Response> {
  const denied = await requireAdminWithLockout(request, env);
  if (denied) return denied;

  const result = await sendAdminPushNotification(env, {
    title: 'Nostaldern Admin · Test thông báo',
    body: 'Tuyệt vời! Điện thoại của bạn đã kết nối nhận thông báo đơn mới & tiền cọc thành công.',
    url: '/?mode=admin',
    tag: 'nostaldern-test-push',
  });
  return jsonResponse(request, env, { ok: true, ...result });
}

async function handleTrackBooking(request: Request, env: WorkerEnv): Promise<Response> {
  const ip = getClientIp(request);
  const rate = edgeLimiter.checkRate(`booking-track:${ip}`, 25, 10 * 60_000);
  if (!rate.allowed) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Thao tác quá nhanh. Vui lòng thử lại sau ít phút.' },
      429,
      { 'Retry-After': String(rate.retryAfterSec) },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = stripDangerousKeys((await request.json()) as Record<string, unknown>);
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  const last4Phone = typeof body.last4Phone === 'string' ? body.last4Phone.replace(/\D/g, '') : '';
  if (!isValidBookingCode(bookingCode) || !/^\d{4}$/.test(last4Phone)) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Vui lòng nhập đúng mã đơn và 4 số cuối số điện thoại đặt lịch.' },
      400,
    );
  }

  const trackLockKey = `booking-track:${ip}:${bookingCode}`;
  const trackGlobalLockKey = `booking-track-code:${bookingCode}`;
  const lockRemaining = Math.max(
    edgeLimiter.getLockoutRemainingSec(trackLockKey),
    edgeLimiter.getLockoutRemainingSec(trackGlobalLockKey),
  );
  if (lockRemaining > 0) {
    return jsonResponse(
      request,
      env,
      {
        ok: false,
        error: `Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau ${lockRemaining} giây.`,
        retryAfterSec: lockRemaining,
      },
      429,
      { 'Retry-After': String(lockRemaining) },
    );
  }

  const booking = await getFirestoreDoc(env, 'bookings', bookingCode);
  const storedPhoneDigits =
    typeof booking?.customerPhone === 'string' ? booking.customerPhone.replace(/\D/g, '') : '';
  const storedLast4 = storedPhoneDigits.slice(-4);
  if (!booking || storedLast4.length !== 4 || !timingSafeEqualStr(last4Phone, storedLast4)) {
    edgeLimiter.recordFailure(trackLockKey, GALLERY_PIN_LOCKOUT_TIERS);
    edgeLimiter.recordFailure(trackGlobalLockKey, GALLERY_CODE_GLOBAL_LOCKOUT_TIERS);
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Không tìm thấy đơn hàng hoặc 4 số cuối SĐT chưa khớp.' },
      403,
    );
  }

  edgeLimiter.clearFailures(trackLockKey);
  edgeLimiter.clearFailures(trackGlobalLockKey);
  const gallery = await getFirestoreDoc(env, 'galleries', bookingCode);

  // Mask customerName slightly to avoid exposing full PII on unauthenticated tracker lookups
  const rawName = typeof booking.customerName === 'string' ? booking.customerName.trim() : '';
  const nameParts = rawName.split(/\s+/).filter(Boolean);
  const maskedName =
    nameParts.length > 1 ? `${nameParts[0]} *** ${nameParts[nameParts.length - 1]}` : rawName;

  return jsonResponse(request, env, {
    ok: true,
    booking: {
      bookingCode,
      customerName: maskedName,
      packageName: typeof booking.packageName === 'string' ? booking.packageName : '',
      date: typeof booking.date === 'string' ? booking.date : '',
      slotId: typeof booking.slotId === 'string' ? booking.slotId : '',
      slotLabel: typeof booking.slotLabel === 'string' ? booking.slotLabel : '',
      location: typeof booking.location === 'string' ? booking.location : '',
      status: typeof booking.status === 'string' ? booking.status : 'pending',
      totalAmount: Number(booking.totalAmount) || 0,
      depositAmount: Number(booking.depositAmount) || 0,
      paidAmount: Number(booking.paidAmount) || 0,
      // Never expose plaintext gallery PIN on unauthenticated track endpoint
      galleryPin: '',
      hasDriveFolder: Boolean(
        booking.rootFolderId ||
          booking.driveFolderUrl ||
          gallery?.rootFolderId ||
          gallery?.driveFolderUrl ||
          (Array.isArray(gallery?.photos) && gallery.photos.length > 0),
      ),
      selectionLocked: Boolean(gallery?.selectionLocked),
      balancePaid: Boolean(gallery?.balancePaid),
    },
  });
}

async function handlePublicCreateBooking(request: Request, env: WorkerEnv): Promise<Response> {
  const ip = getClientIp(request);
  const rate = edgeLimiter.checkRate(`booking-create:${ip}`, 10, 10 * 60_000);
  if (!rate.allowed) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Bạn thao tác đặt lịch quá nhanh. Vui lòng thử lại sau ít phút.' },
      429,
      { 'Retry-After': String(rate.retryAfterSec) },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = stripDangerousKeys((await request.json()) as Record<string, unknown>);
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  const customerName = typeof body.customerName === 'string' ? body.customerName.trim().slice(0, 100) : '';
  const customerPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 24) : '';
  const location = typeof body.location === 'string' ? body.location.trim().slice(0, 200) : '';
  const date = typeof body.date === 'string' ? body.date.trim() : '';
  const slotId =
    body.slotId === 'morning' || body.slotId === 'afternoon' || body.slotId === 'evening'
      ? body.slotId
      : '';
  const packageId = typeof body.packageId === 'string' ? body.packageId.trim().slice(0, 64) : '';
  const packageName = typeof body.packageName === 'string' ? body.packageName.trim().slice(0, 100) : '';
  const galleryPin = typeof body.galleryPin === 'string' ? body.galleryPin.trim() : '';
  const totalAmount = Math.round(Number(body.totalAmount) || 0);
  const depositAmount = Math.round(Number(body.depositAmount) || 0);
  const discountAmount = Math.max(0, Math.round(Number(body.discountAmount) || 0));
  const retouchQuota = Math.max(0, Math.min(200, Math.round(Number(body.retouchQuota) || 5)));
  const peopleCount = Math.max(1, Math.min(100, Math.round(Number(body.peopleCount) || 1)));

  if (
    !isValidBookingCode(bookingCode) ||
    customerName.length < 2 ||
    customerPhone.replace(/\D/g, '').length < 8 ||
    location.length < 2 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !slotId ||
    !packageId ||
    !packageName ||
    !/^\d{4}$/.test(galleryPin) ||
    totalAmount < 30000 ||
    depositAmount < 20000 ||
    depositAmount > totalAmount
  ) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Thông tin đơn đặt lịch không hợp lệ hoặc chưa đầy đủ.' },
      400,
    );
  }

  // Prevent overwriting an already-existing booking code
  const existingBooking = await getFirestoreDoc(env, 'bookings', bookingCode).catch(() => null);
  if (existingBooking) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Mã đơn này đã tồn tại trên hệ thống, vui lòng gửi lại đơn mới.' },
      409,
    );
  }

  // Check slot availability: block confirmed bookings and fresh (<30 min) pending holds
  const slotKey = `${date}_${slotId}`;
  const existingSlot = await getFirestoreDoc(env, 'booked_slots', slotKey).catch(() => null);
  if (existingSlot && existingSlot.status !== 'cancelled') {
    const isPending = existingSlot.status === 'pending';
    const createdMs =
      typeof existingSlot.createdAt === 'string' ? Date.parse(existingSlot.createdAt) : NaN;
    const isExpiredPending =
      isPending && Number.isFinite(createdMs) && Date.now() - createdMs > 30 * 60_000;
    if (!isExpiredPending) {
      return jsonResponse(
        request,
        env,
        {
          ok: false,
          error: 'Ca chụp này vừa có bạn khác giữ lịch. Vui lòng chọn ca hoặc ngày khác.',
        },
        409,
      );
    }
  }

  const now = new Date();
  const ownerUid =
    typeof body.ownerUid === 'string' && body.ownerUid.trim().length > 0
      ? body.ownerUid.trim().slice(0, 128)
      : 'guest-web';

  await patchFirestoreDoc(
    env,
    'bookings',
    bookingCode,
    {
      bookingCode,
      ownerUid,
      customerName,
      customerPhone,
      location,
      date,
      slotId,
      packageId,
      packageName,
      addonIds: Array.isArray(body.addonIds)
        ? body.addonIds.filter((s): s is string => typeof s === 'string').slice(0, 20)
        : [],
      promoCode: typeof body.promoCode === 'string' ? body.promoCode.trim().slice(0, 32) : '',
      discountAmount,
      seasonId: typeof body.seasonId === 'string' ? body.seasonId.trim().slice(0, 40) : 'default',
      peopleCount,
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '',
      paymentMethod: 'vietqr',
      bankRef: '',
      totalAmount,
      depositAmount,
      paidAmount: 0,
      status: 'pending',
      allowPortfolio: Boolean(body.allowPortfolio),
      galleryPin,
      retouchQuota,
      adminNotified: false,
      createdAt: now,
      updatedAt: now,
    },
    { exists: false },
  );

  await patchFirestoreDoc(env, 'booked_slots', slotKey, {
    bookingCode,
    date,
    slotId,
    status: 'pending',
    ownerUid,
    createdAt: now,
  }).catch(() => {});

  return jsonResponse(request, env, {
    ok: true,
    bookingCode,
    status: 'pending',
    slotKey,
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildCorsHeaders(request, env) });
    }

    const url = new URL(request.url);
    if (url.pathname.length > 1024 || url.pathname.includes('\0') || url.pathname.includes('..')) {
      return jsonResponse(request, env, { ok: false, error: 'Malformed request path' }, 400);
    }

    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (request.method === 'GET' && path === '/api/health') {
        return jsonResponse(request, env, {
          ok: true,
          service: 'nostaldern-bridge',
        });
      }

      if (request.method === 'POST' && path === '/api/drive/init-folder') {
        return await handleInitFolder(request, env);
      }

      if (request.method === 'POST' && path === '/api/drive/upload') {
        return await handleDriveUpload(request, env);
      }

      if (request.method === 'DELETE' && path === '/api/drive/photo') {
        return await handleDeleteGalleryPhoto(request, env);
      }

      if (request.method === 'GET' && path.startsWith('/api/drive/file/')) {
        let fileId = '';
        try {
          fileId = decodeURIComponent(path.slice('/api/drive/file/'.length));
        } catch {
          return jsonResponse(request, env, { ok: false, error: 'Malformed fileId' }, 400);
        }
        return await handleStreamDriveFile(request, env, fileId);
      }

      if (request.method === 'POST' && path === '/api/payment/webhook') {
        return await handlePaymentWebhook(request, env);
      }

      if (request.method === 'GET' && path.startsWith('/api/booking/status/')) {
        let code = '';
        try {
          code = decodeURIComponent(path.slice('/api/booking/status/'.length));
        } catch {
          return jsonResponse(request, env, { ok: false, error: 'Malformed bookingCode' }, 400);
        }
        return await handleBookingStatus(request, env, code);
      }

      if (request.method === 'POST' && path === '/api/booking/create') {
        return await handlePublicCreateBooking(request, env);
      }

      if (request.method === 'POST' && path === '/api/booking/track') {
        return await handleTrackBooking(request, env);
      }

      if (request.method === 'POST' && path === '/api/gallery/unlock') {
        return await handleGalleryUnlock(request, env);
      }

      if (request.method === 'POST' && path === '/api/gallery/selection') {
        return await handleGallerySelection(request, env);
      }

      if (request.method === 'GET' && path === '/api/admin/galleries') {
        return await handleAdminListGalleries(request, env);
      }

      if (request.method === 'POST' && path === '/api/notify/admin-event') {
        return await handlePublicAdminNotifyEvent(request, env);
      }

      if (request.method === 'POST' && path === '/api/admin/push/test') {
        return await handleAdminTestPush(request, env);
      }

      return jsonResponse(request, env, { ok: false, error: 'Route not found' }, 404);
    } catch (err) {
      console.error('Worker unhandled error:', err instanceof Error ? err.message : 'Unknown error');
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'Internal Worker Error' },
        500,
      );
    }
  },

  async scheduled(
    _controller: { scheduledTime?: number; cron?: string },
    env: WorkerEnv,
    ctx: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<void> {
    const rawTarget = (env.KEEPALIVE_HEALTH_URL || 'https://nostaldern-studio.onrender.com/api/health').trim();
    let safeUrl = '';
    try {
      const parsed = new URL(rawTarget);
      if (parsed.protocol === 'https:') {
        safeUrl = parsed.toString();
      }
    } catch {
      return;
    }
    if (!safeUrl) return;

    ctx.waitUntil(
      fetch(safeUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'nostaldern-keepalive/1.0',
          'Cache-Control': 'no-cache',
        },
        signal: AbortSignal.timeout(28_000),
      }).catch(() => undefined),
    );
  },
};
