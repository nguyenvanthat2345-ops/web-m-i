import {
  initBookingFolderTree,
  streamFileFromDrive,
  uploadFileToDrive,
} from './driveClient';
import { getFirestoreDoc, listFirestoreDocs, patchFirestoreDoc } from './firestoreClient';
import { DriveFolderKind, StoredGalleryPhoto, WorkerEnv } from './types';
import {
  buildRawFilename,
  isValidBookingCode,
  isValidDriveFileId,
  normalizeBookingCode,
  parsePaymentWebhook,
  sanitizeDownloadFilename,
  timingSafeEqualStr,
  verifyPayOsSignature,
  verifyWebhookSecretHeader,
} from './workerLogic';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB max single file

const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp|heic|heif|avif|gif|tiff?|cr2|cr3|nef|arw|dng|raf)$/i;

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

  // Allow local development and AI Studio preview origins safely
  try {
    const parsed = new URL(origin);
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.endsWith('.run.app') ||
      parsed.hostname.endsWith('.pages.dev') ||
      parsed.hostname.endsWith('.vercel.app')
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
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...buildCorsHeaders(request, env),
    },
  });
}

function verifyAdminKey(request: Request, env: WorkerEnv): boolean {
  const expected = (env.ADMIN_UPLOAD_KEY || '').trim();
  const provided = (request.headers.get('X-Admin-Key') || '').trim();
  if (!expected || !provided) return false;
  return timingSafeEqualStr(provided, expected);
}

function buildWorkerOrigin(request: Request): string {
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

async function handleInitFolder(request: Request, env: WorkerEnv): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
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

  // Persist Drive folder metadata into bookings/{bookingCode} (preserving existing payment state)
  const bookingPatch: Record<string, unknown> = {
    bookingCode,
    rootFolderId,
    rawFolderId,
    retouchFolderId,
    driveFolderUrl,
    updatedAt: now,
  };

  if (!existingBooking) {
    // Initialize non-privileged booking fields for unauthenticated guest bookings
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

  // Persist Drive folder metadata into galleries/{bookingCode}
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
  if (!verifyAdminKey(request, env)) {
    return jsonResponse(request, env, { ok: false, error: 'Unauthorized: invalid X-Admin-Key' }, 401);
  }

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
  if (!mimeType.startsWith('image/') && !ALLOWED_EXTENSIONS.test(safeName)) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Only image and RAW camera files are allowed' },
      400,
    );
  }

  // Load gallery doc & auto-initialize Drive folders if missing
  const existingGallery = await getFirestoreDoc(env, 'galleries', bookingCode);
  let rootFolderId = (existingGallery?.rootFolderId as string | undefined) || '';
  let rawFolderId = (existingGallery?.rawFolderId as string | undefined) || '';
  let retouchFolderId = (existingGallery?.retouchFolderId as string | undefined) || '';
  let driveFolderUrl = (existingGallery?.driveFolderUrl as string | undefined) || '';

  if (!rootFolderId || !rawFolderId || !retouchFolderId) {
    const tree = await initBookingFolderTree(env, bookingCode, customerName);
    rootFolderId = tree.rootFolderId;
    rawFolderId = tree.rawFolderId;
    retouchFolderId = tree.retouchFolderId;
    driveFolderUrl = tree.driveFolderUrl;
  }

  const targetFolderId = folderType === 'retouch' ? retouchFolderId : rawFolderId;
  const fileBytes = new Uint8Array(await file.arrayBuffer());
  const uploaded = await uploadFileToDrive(env, targetFolderId, safeName, mimeType, fileBytes);

  const workerOrigin = buildWorkerOrigin(request);
  const previewUrl = `${workerOrigin}/api/drive/file/${encodeURIComponent(uploaded.id)}`;
  const finalUrl = `${previewUrl}?download=1&name=${encodeURIComponent(uploaded.name)}`;
  const now = new Date();
  const nowIso = now.toISOString();

  const newPhoto: StoredGalleryPhoto = {
    id: `drv-${uploaded.id}`,
    filename: uploaded.name,
    rawFilename: buildRawFilename(uploaded.name),
    previewUrl,
    finalUrl,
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

  const existingPhotos = Array.isArray(existingGallery?.photos)
    ? (existingGallery.photos as StoredGalleryPhoto[])
    : [];
  const nextPhotos = [...existingPhotos, newPhoto];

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

  if (!existingGallery) {
    galleryPatch.ownerUid = 'admin-upload';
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

  await Promise.all([
    patchFirestoreDoc(env, 'galleries', bookingCode, galleryPatch),
    patchFirestoreDoc(env, 'bookings', bookingCode, {
      rootFolderId,
      rawFolderId,
      retouchFolderId,
      driveFolderUrl,
      updatedAt: now,
    }),
  ]);

  return jsonResponse(request, env, {
    ok: true,
    photo: newPhoto,
    folders: {
      rootFolderId,
      rawFolderId,
      retouchFolderId,
      driveFolderUrl,
    },
    totalPhotos: nextPhotos.length,
  });
}

async function handleDeleteGalleryPhoto(request: Request, env: WorkerEnv): Promise<Response> {
  if (!verifyAdminKey(request, env)) {
    return jsonResponse(request, env, { ok: false, error: 'Unauthorized: invalid X-Admin-Key' }, 401);
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  const photoId = typeof body.photoId === 'string' ? body.photoId.trim() : '';
  if (!isValidBookingCode(bookingCode) || !photoId) {
    return jsonResponse(request, env, { ok: false, error: 'Missing bookingCode or photoId' }, 400);
  }

  const existingGallery = await getFirestoreDoc(env, 'galleries', bookingCode);
  if (!existingGallery) {
    return jsonResponse(request, env, { ok: false, error: 'Gallery not found' }, 404);
  }

  const existingPhotos = Array.isArray(existingGallery.photos)
    ? (existingGallery.photos as StoredGalleryPhoto[])
    : [];
  const nextPhotos = existingPhotos.filter((p) => p.id !== photoId && p.driveFileId !== photoId);

  await patchFirestoreDoc(env, 'galleries', bookingCode, {
    photos: nextPhotos,
    updatedAtIso: new Date().toISOString(),
    updatedAt: new Date(),
  });

  return jsonResponse(request, env, { ok: true, remainingCount: nextPhotos.length });
}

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

  try {
    const { response: driveRes, name, mimeType } = await streamFileFromDrive(env, fileId);
    const safeFilename = sanitizeDownloadFilename(requestedName || name, `${fileId}.jpg`);

    const headers = new Headers(buildCorsHeaders(request, env));
    headers.set('Content-Type', mimeType);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Cache-Control', 'private, max-age=3600');

    const contentLength = driveRes.headers.get('content-length');
    if (contentLength) {
      headers.set('Content-Length', contentLength);
    }

    if (isDownload) {
      headers.set(
        'Content-Disposition',
        `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`,
      );
    } else {
      headers.set('Content-Disposition', `inline; filename="${safeFilename}"`);
    }

    return new Response(driveRes.body, {
      status: 200,
      headers,
    });
  } catch (err) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: err instanceof Error ? err.message : 'Unable to stream Drive file' },
      502,
    );
  }
}

async function handlePaymentWebhook(request: Request, env: WorkerEnv): Promise<Response> {
  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const headerVerified = verifyWebhookSecretHeader(request.headers, env.WEBHOOK_SECRET || '');
  const payosSigVerified = env.PAYOS_CHECKSUM_KEY
    ? await verifyPayOsSignature(payload, env.PAYOS_CHECKSUM_KEY)
    : false;

  if (!headerVerified && !payosSigVerified) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid webhook secret' }, 401);
  }

  // Handle PayOS webhook URL verification ping gracefully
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

  const booking = await getFirestoreDoc(env, 'bookings', parsed.bookingCode);
  const gallery = await getFirestoreDoc(env, 'galleries', parsed.bookingCode);

  if (!booking && !gallery) {
    return jsonResponse(request, env, {
      ok: true,
      ignored: true,
      bookingCode: parsed.bookingCode,
      reason: 'Booking document not found in Firestore',
    });
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const prevPaid = Number(booking?.paidAmount ?? 0) || 0;
  const depositAmount = Number(booking?.depositAmount ?? 0) || 0;
  const totalAmount = Number(booking?.totalAmount ?? 0) || 0;
  const nextPaid = prevPaid + parsed.amount;

  const isDepositMet = depositAmount > 0 ? nextPaid >= depositAmount : nextPaid > 0;
  const isFullyPaid =
    parsed.kind === 'balance' || (totalAmount > 0 && nextPaid >= totalAmount);

  const currentStatus = String(booking?.status ?? 'pending');
  const nextStatus =
    isDepositMet && currentStatus === 'pending' ? 'deposited' : currentStatus || 'deposited';

  const writes: Promise<void>[] = [];

  if (booking) {
    writes.push(
      patchFirestoreDoc(env, 'bookings', parsed.bookingCode, {
        paidAmount: nextPaid,
        bankRef: parsed.bankRef,
        status: nextStatus,
        confirmedAtIso: isDepositMet ? nowIso : (booking.confirmedAtIso as string | undefined) || nowIso,
        updatedAt: now,
      }),
    );
    writes.push(
      patchFirestoreDoc(env, 'booked_slots', parsed.bookingCode, {
        status: nextStatus,
      }).catch(() => {
        // Ignore if booked_slot doc wasn't created for a manual order
      }),
    );
  }

  if (gallery && isFullyPaid) {
    writes.push(
      patchFirestoreDoc(env, 'galleries', parsed.bookingCode, {
        balancePaid: true,
        updatedAtIso: nowIso,
        updatedAt: now,
      }),
    );
  }

  await Promise.all(writes);

  return jsonResponse(request, env, {
    ok: true,
    provider: parsed.provider,
    bookingCode: parsed.bookingCode,
    kind: parsed.kind,
    receivedAmount: parsed.amount,
    paidAmount: nextPaid,
    status: nextStatus,
    balancePaid: isFullyPaid,
    bankRef: parsed.bankRef,
  });
}

async function handleBookingStatus(
  request: Request,
  env: WorkerEnv,
  rawCode: string,
): Promise<Response> {
  const bookingCode = normalizeBookingCode(rawCode);
  if (!isValidBookingCode(bookingCode)) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid bookingCode' }, 400);
  }

  const booking = await getFirestoreDoc(env, 'bookings', bookingCode);
  if (!booking) {
    return jsonResponse(request, env, { ok: false, error: 'Booking not found' }, 404);
  }

  // Return strictly non-PII payment & Drive folder confirmation status
  return jsonResponse(request, env, {
    ok: true,
    bookingCode,
    status: booking.status ?? 'pending',
    paidAmount: Number(booking.paidAmount ?? 0) || 0,
    depositAmount: Number(booking.depositAmount ?? 0) || 0,
    totalAmount: Number(booking.totalAmount ?? 0) || 0,
    bankRef: typeof booking.bankRef === 'string' ? booking.bankRef : '',
    confirmedAtIso: typeof booking.confirmedAtIso === 'string' ? booking.confirmedAtIso : undefined,
    rootFolderId: typeof booking.rootFolderId === 'string' ? booking.rootFolderId : undefined,
    rawFolderId: typeof booking.rawFolderId === 'string' ? booking.rawFolderId : undefined,
    retouchFolderId:
      typeof booking.retouchFolderId === 'string' ? booking.retouchFolderId : undefined,
    driveFolderUrl:
      typeof booking.driveFolderUrl === 'string' ? booking.driveFolderUrl : undefined,
  });
}

async function handleGalleryUnlock(request: Request, env: WorkerEnv): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  if (!isValidBookingCode(bookingCode) || !/^[0-9]{4}$/.test(pin)) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid bookingCode or 4-digit PIN' }, 400);
  }

  const gallery = await getFirestoreDoc(env, 'galleries', bookingCode);
  if (!gallery) {
    return jsonResponse(request, env, { ok: false, error: 'Gallery not found' }, 404);
  }

  const storedPin = typeof gallery.pin === 'string' ? gallery.pin.trim() : '';
  if (!timingSafeEqualStr(pin, storedPin)) {
    return jsonResponse(request, env, { ok: false, error: 'Incorrect PIN' }, 403);
  }

  return jsonResponse(request, env, { ok: true, gallery });
}

async function handleGallerySelection(request: Request, env: WorkerEnv): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(request, env, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const bookingCode = normalizeBookingCode(body.bookingCode);
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  if (!isValidBookingCode(bookingCode) || !/^[0-9]{4}$/.test(pin)) {
    return jsonResponse(request, env, { ok: false, error: 'Invalid bookingCode or PIN' }, 400);
  }

  const gallery = await getFirestoreDoc(env, 'galleries', bookingCode);
  if (!gallery) {
    return jsonResponse(request, env, { ok: false, error: 'Gallery not found' }, 404);
  }

  const storedPin = typeof gallery.pin === 'string' ? gallery.pin.trim() : '';
  if (!timingSafeEqualStr(pin, storedPin)) {
    return jsonResponse(request, env, { ok: false, error: 'Incorrect PIN' }, 403);
  }

  if (gallery.selectionLocked === true) {
    return jsonResponse(request, env, { ok: false, error: 'Selection already locked' }, 409);
  }

  const incomingPhotos = Array.isArray(body.photos)
    ? (body.photos as Record<string, unknown>[])
    : [];
  const existingPhotos = Array.isArray(gallery.photos)
    ? (gallery.photos as StoredGalleryPhoto[])
    : [];

  const updatesById = new Map<string, Record<string, unknown>>();
  for (const item of incomingPhotos) {
    if (item && typeof item.id === 'string') {
      updatesById.set(item.id, item);
    }
  }

  // Only allow mutating customer selection fields (selected, tier, tags, note) on existing photos
  const mergedPhotos = existingPhotos.map((photo) => {
    const patch = updatesById.get(photo.id);
    if (!patch) return photo;
    return {
      ...photo,
      selected: Boolean(patch.selected),
      tier: patch.tier === 'beauty_pro' ? 'beauty_pro' : 'basic',
      tags: Array.isArray(patch.tags)
        ? patch.tags.filter((t): t is string => typeof t === 'string').slice(0, 10)
        : photo.tags,
      note: typeof patch.note === 'string' ? patch.note.slice(0, 300) : photo.note,
    };
  });

  const lockNow = body.selectionLocked === true;
  const now = new Date();
  await patchFirestoreDoc(env, 'galleries', bookingCode, {
    photos: mergedPhotos,
    selectionLocked: lockNow,
    updatedAtIso: now.toISOString(),
    updatedAt: now,
  });

  return jsonResponse(request, env, {
    ok: true,
    selectionLocked: lockNow,
    photos: mergedPhotos,
  });
}

async function handleAdminListGalleries(request: Request, env: WorkerEnv): Promise<Response> {
  if (!verifyAdminKey(request, env)) {
    return jsonResponse(request, env, { ok: false, error: 'Unauthorized: invalid X-Admin-Key' }, 401);
  }
  const galleries = await listFirestoreDocs(env, 'galleries', 100);
  return jsonResponse(request, env, { ok: true, galleries });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildCorsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (request.method === 'GET' && path === '/api/health') {
        return jsonResponse(request, env, {
          ok: true,
          project: env.FIREBASE_PROJECT_ID || 'nostaldern-drive',
          database: '(default)',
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
        const fileId = decodeURIComponent(path.slice('/api/drive/file/'.length));
        return await handleStreamDriveFile(request, env, fileId);
      }

      if (request.method === 'POST' && path === '/api/payment/webhook') {
        return await handlePaymentWebhook(request, env);
      }

      if (request.method === 'GET' && path.startsWith('/api/booking/status/')) {
        const code = decodeURIComponent(path.slice('/api/booking/status/'.length));
        return await handleBookingStatus(request, env, code);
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

      return jsonResponse(request, env, { ok: false, error: 'Route not found' }, 404);
    } catch (err) {
      return jsonResponse(
        request,
        env,
        { ok: false, error: err instanceof Error ? err.message : 'Internal Worker Error' },
        500,
      );
    }
  },
};
