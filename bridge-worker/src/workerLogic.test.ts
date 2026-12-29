import assert from 'node:assert/strict';
import test from 'node:test';
import {
  streamFileFromDrive,
  streamPreviewThumbnailFromDrive,
  uploadFileToDrive,
} from './driveClient';
import { commitFirestoreWrites } from './firestoreClient';
import {
  appendProcessedBankRef,
  buildRawFilename,
  buildResizedDriveThumbnailUrl,
  buildSignedMediaUrl,
  buildPaymentSlotWrites,
  buildSlotAvailabilityDoc,
  computeAuthoritativeDeposit,
  computeGallerySurchargeAmount,
  computeWebhookPaymentOutcome,
  DEFAULT_PACKAGES_MAP,
  EdgeSecurityLimiter,
  extractBookingFromTransferText,
  formatBookingFolderName,
  fromFirestoreDocument,
  getLimiterShardName,
  getTodayVnIso,
  isDateSlotOpenBySchedule,
  isDuplicateBankRef,
  isReclaimableSlot,
  isSlotEndedTodayVn,
  isUnboundOwnerUid,
  isValidBookingCode,
  isValidCalendarDate,
  isValidDriveFileId,
  normalizeStoredOwnerUid,
  parseNonNegativeInt,
  parsePaymentWebhook,
  sanitizeDownloadFilename,
  signMediaToken,
  shouldTrashDriveFileAfterGalleryWriteFailure,
  stripDangerousKeys,
  timingSafeEqualStr,
  toFirestoreValue,
  toPublicSlotStatus,
  validateImageOrRawMagicBytes,
  validatePublicBookingPricing,
  verifyFirebaseIdToken,
  verifyMediaToken,
  verifyWebhookSecretHeader,
} from './workerLogic';

test('timingSafeEqualStr validates exact matches and rejects empty or differing strings', () => {
  assert.equal(timingSafeEqualStr('secret-123', 'secret-123'), true);
  assert.equal(timingSafeEqualStr('secret-123', 'secret-124'), false);
  assert.equal(timingSafeEqualStr('secret-123', 'secret'), false);
  assert.equal(timingSafeEqualStr('', ''), false);
});

test('stripDangerousKeys removes __proto__, constructor, and prototype recursively', () => {
  const malicious = JSON.parse(
    '{"bookingCode":"NS261201","__proto__":{"isAdmin":true},"nested":{"constructor":{"prototype":{"pwned":1}},"ok":true}}',
  );
  const cleaned = stripDangerousKeys(malicious) as Record<string, unknown>;
  assert.equal(cleaned.bookingCode, 'NS261201');
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
  assert.equal((cleaned as { isAdmin?: boolean }).isAdmin, undefined);
  const nested = cleaned.nested as Record<string, unknown>;
  assert.equal(nested.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(nested, 'constructor'), false);
});

test('HMAC media token signing & verification blocks expired, tampered, and mode-downgraded links', async () => {
  const secret = 'test-media-signing-secret-32-bytes';
  const fileId = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const bookingCode = 'NS261299';
  const nowSec = 1_750_000_000;

  const previewSig = await signMediaToken(secret, {
    fileId,
    bookingCode,
    mode: 'preview',
    exp: nowSec + 3600,
  });

  // Valid preview signature passes
  assert.equal(
    await verifyMediaToken(
      secret,
      { fileId, bookingCode, mode: 'preview', exp: nowSec + 3600, sig: previewSig },
      nowSec,
    ),
    true,
  );

  // Tampering mode from preview -> download MUST FAIL (blocks unpaid full-res download!)
  assert.equal(
    await verifyMediaToken(
      secret,
      { fileId, bookingCode, mode: 'download', exp: nowSec + 3600, sig: previewSig },
      nowSec,
    ),
    false,
  );

  // Expired signature MUST FAIL
  assert.equal(
    await verifyMediaToken(
      secret,
      { fileId, bookingCode, mode: 'preview', exp: nowSec + 3600, sig: previewSig },
      nowSec + 3601,
    ),
    false,
  );

  // Different fileId MUST FAIL
  assert.equal(
    await verifyMediaToken(
      secret,
      {
        fileId: '9ZyXwVuTsRqPoNmLkJiHgFeDcBa987654',
        bookingCode,
        mode: 'preview',
        exp: nowSec + 3600,
        sig: previewSig,
      },
      nowSec,
    ),
    false,
  );

  const url = await buildSignedMediaUrl(
    'https://worker.example.com',
    fileId,
    bookingCode,
    'download',
    secret,
    { filename: 'IMG_001.JPG', nowSec },
  );
  assert.ok(url.includes('mode=download'));
  assert.ok(url.includes('download=1'));
  assert.ok(url.includes('sig='));
});

test('validateImageOrRawMagicBytes allows real JPEG/PNG/CR2/CR3 and blocks disguised SVG/HTML/EXE', () => {
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  assert.equal(validateImageOrRawMagicBytes(jpegBytes, 'IMG_01.JPG', 'image/jpeg').ok, true);

  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  assert.equal(validateImageOrRawMagicBytes(pngBytes, 'photo.png', 'image/png').ok, true);

  const cr2Bytes = new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0x10, 0, 0, 0, 0x43, 0x52, 0x02, 0x00]);
  const cr2Res = validateImageOrRawMagicBytes(cr2Bytes, 'IMG_5201.CR2', 'application/octet-stream');
  assert.equal(cr2Res.ok, true);

  const cr3Bytes = new Uint8Array([
    0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x63, 0x72, 0x78, 0x20,
  ]);
  const cr3Res = validateImageOrRawMagicBytes(cr3Bytes, 'IMG_9901.CR3', '');
  assert.equal(cr3Res.ok, true);

  // Disguised SVG XSS payload renamed to .jpg MUST FAIL
  const svgDisguised = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
  assert.equal(validateImageOrRawMagicBytes(svgDisguised, 'evil.jpg', 'image/jpeg').ok, false);

  // Disguised Windows EXE renamed to .jpg MUST FAIL
  const exeDisguised = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 3, 0, 0, 0, 4, 0, 0, 0]);
  assert.equal(validateImageOrRawMagicBytes(exeDisguised, 'trojan.jpg', 'image/jpeg').ok, false);

  // Real SVG extension MUST FAIL
  assert.equal(validateImageOrRawMagicBytes(jpegBytes, 'icon.svg', 'image/svg+xml').ok, false);
});

test('verifyFirebaseIdToken validates real RS256 JWTs and rejects unverified emails or forged tokens', async () => {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  const kid = 'test-key-1';
  const projectId = 'nostaldern-drive';
  const nowSec = 1_750_000_000;

  const b64u = (str: string) =>
    Buffer.from(str, 'utf8').toString('base64url');

  const signJwt = async (payloadObj: Record<string, unknown>) => {
    const h = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const p = b64u(JSON.stringify(payloadObj));
    const sig = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keyPair.privateKey,
      new TextEncoder().encode(`${h}.${p}`),
    );
    return `${h}.${p}.${Buffer.from(sig).toString('base64url')}`;
  };

  const validToken = await signJwt({
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: 'uid-customer-1',
    email: 'KhachHang@gmail.com',
    email_verified: true,
    iat: nowSec - 60,
    exp: nowSec + 3600,
  });

  const verified = await verifyFirebaseIdToken(validToken, projectId, {
    jwksOverride: { [kid]: publicJwk },
    nowSec,
  });
  assert.deepEqual(verified, {
    uid: 'uid-customer-1',
    email: 'khachhang@gmail.com',
    emailVerified: true,
  });

  // Unverified email MUST FAIL
  const unverifiedEmailToken = await signJwt({
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: 'uid-spoof',
    email: 'nguyenvanthat2345@gmail.com',
    email_verified: false,
    iat: nowSec - 60,
    exp: nowSec + 3600,
  });
  assert.equal(
    await verifyFirebaseIdToken(unverifiedEmailToken, projectId, {
      jwksOverride: { [kid]: publicJwk },
      nowSec,
    }),
    null,
  );

  // Tampered payload MUST FAIL signature check
  const parts = validToken.split('.');
  const tamperedPayload = b64u(
    JSON.stringify({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-hacker',
      email: 'nguyenvanthat2345@gmail.com',
      email_verified: true,
      iat: nowSec - 60,
      exp: nowSec + 3600,
    }),
  );
  assert.equal(
    await verifyFirebaseIdToken(`${parts[0]}.${tamperedPayload}.${parts[2]}`, projectId, {
      jwksOverride: { [kid]: publicJwk },
      nowSec,
    }),
    null,
  );
});

test('Webhook replay guard detects duplicate bankRef and caps history length', () => {
  assert.equal(isDuplicateBankRef('FT26120001', ['ft26120001'], ''), true);
  assert.equal(isDuplicateBankRef('FT26120001', [], 'FT26120001'), true);
  assert.equal(isDuplicateBankRef('FT26120002', ['FT26120001'], 'FT26120001'), false);

  const list = appendProcessedBankRef('FT26120002', ['FT26120001'], 20);
  assert.deepEqual(list, ['FT26120001', 'FT26120002']);
});

test('buildResizedDriveThumbnailUrl caps Google Drive thumbnail links to low-res proof size and blocks untrusted hosts', () => {
  assert.equal(
    buildResizedDriveThumbnailUrl('https://lh3.googleusercontent.com/drive-storage/ABC123=s220', 720),
    'https://lh3.googleusercontent.com/drive-storage/ABC123=s720',
  );
  // Clamps excessively large requested dimensions to max 900px
  assert.equal(
    buildResizedDriveThumbnailUrl('https://lh3.googleusercontent.com/drive-storage/ABC123=s220', 4000),
    'https://lh3.googleusercontent.com/drive-storage/ABC123=s900',
  );
  // Rejects arbitrary external URLs and insecure HTTP
  assert.equal(buildResizedDriveThumbnailUrl('https://evil.example.com/photo=s220', 720), null);
  assert.equal(buildResizedDriveThumbnailUrl('http://lh3.googleusercontent.com/abc=s220', 720), null);
  assert.equal(buildResizedDriveThumbnailUrl('', 720), null);
});

test('EdgeSecurityLimiter enforces rate limits and escalating lockouts', () => {
  const limiter = new EdgeSecurityLimiter();
  const t0 = 1_000_000;
  assert.equal(limiter.checkRate('ip1', 2, 60_000, t0).allowed, true);
  assert.equal(limiter.checkRate('ip1', 2, 60_000, t0 + 100).allowed, true);
  assert.equal(limiter.checkRate('ip1', 2, 60_000, t0 + 200).allowed, false);

  const tiers = [
    { attempts: 3, lockMs: 120_000 },
    { attempts: 5, lockMs: 600_000 },
  ];
  limiter.recordFailure('pin:ip1', tiers, t0);
  limiter.recordFailure('pin:ip1', tiers, t0 + 1000);
  assert.equal(limiter.getLockoutRemainingSec('pin:ip1', t0 + 2000), 0);
  const third = limiter.recordFailure('pin:ip1', tiers, t0 + 3000);
  assert.equal(third.lockedForSec, 120);
  assert.ok(limiter.getLockoutRemainingSec('pin:ip1', t0 + 4000) > 100);
});

test('Drive IDs, booking codes, folder names, and download filenames are validated and sanitized', () => {
  assert.equal(isValidBookingCode('NS261201'), true);
  assert.equal(isValidBookingCode('../etc'), false);

  assert.equal(isValidDriveFileId('1AbCdEfGhIjKlMnOpQrStUvWxYz012345'), true);
  assert.equal(isValidDriveFileId('../../secrets'), false);
  assert.equal(isValidDriveFileId('short'), false);

  assert.equal(
    formatBookingFolderName('ns261201', 'Nguyễn Minh Anh / 11A3: *test*'),
    'NS261201 - Nguyễn Minh Anh 11A3 test',
  );

  assert.equal(
    sanitizeDownloadFilename('../../evil\r\nIMG_001.JPG'),
    '.._.._evil_IMG_001.JPG'.replace(/^\.+/, ''),
  );
  assert.equal(buildRawFilename('IMG_5201.jpg'), 'IMG_5201.CR2');
});

test('extractBookingFromTransferText parses deposit (COC) and balance (TT) notes', () => {
  assert.deepEqual(extractBookingFromTransferText('MBVCB COC NS261201 Chuyen khoan'), {
    bookingCode: 'NS261201',
    kind: 'deposit',
  });
  assert.deepEqual(extractBookingFromTransferText('TT NS261201 thanh toan anh final'), {
    bookingCode: 'NS261201',
    kind: 'balance',
  });
  assert.deepEqual(extractBookingFromTransferText('Chuyen tien don NS261299'), {
    bookingCode: 'NS261299',
    kind: 'deposit',
  });
  assert.equal(extractBookingFromTransferText('Khong co ma don'), null);
});

test('parsePaymentWebhook normalizes SePay and PayOS webhook payloads', () => {
  const sepay = parsePaymentWebhook({
    id: 9812,
    gateway: 'MBBank',
    transferType: 'in',
    transferAmount: 20000,
    content: 'COC NS261201',
    referenceCode: 'FT26120001',
  });
  assert.deepEqual(sepay, {
    provider: 'sepay',
    bookingCode: 'NS261201',
    amount: 20000,
    bankRef: 'FT26120001',
    kind: 'deposit',
    rawContent: 'COC NS261201',
  });

  assert.equal(
    parsePaymentWebhook({
      gateway: 'MBBank',
      transferType: 'out',
      transferAmount: 50000,
      content: 'COC NS261201',
    }),
    null,
  );

  const payos = parsePaymentWebhook({
    code: '00',
    desc: 'success',
    data: {
      orderCode: 123456,
      amount: 59000,
      description: 'TT NS261201',
      reference: 'PAYOS-REF-77',
    },
  });
  assert.deepEqual(payos, {
    provider: 'payos',
    bookingCode: 'NS261201',
    amount: 59000,
    bankRef: 'PAYOS-REF-77',
    kind: 'balance',
    rawContent: 'TT NS261201',
  });
});

test('verifyWebhookSecretHeader supports SePay Apikey, Bearer, and X-Webhook-Secret', () => {
  assert.equal(
    verifyWebhookSecretHeader({ Authorization: 'Apikey my-secret-999' }, 'my-secret-999'),
    true,
  );
  assert.equal(
    verifyWebhookSecretHeader({ 'x-webhook-secret': 'my-secret-999' }, 'my-secret-999'),
    true,
  );
  assert.equal(
    verifyWebhookSecretHeader({ Authorization: 'Apikey wrong-secret' }, 'my-secret-999'),
    false,
  );
});

test('Firestore REST value codec round-trips nested gallery photos and metadata', () => {
  const original = {
    bookingCode: 'NS261201',
    paidAmount: 79000,
    balancePaid: true,
    photos: [
      {
        id: 'drv-1234567890',
        filename: 'IMG_6001.JPG',
        selected: true,
        tags: ['Xóa mụn nhẹ', 'Sáng da'],
        sizeBytes: 4201920,
      },
    ],
  };

  const encoded = toFirestoreValue(original);
  assert.ok('mapValue' in encoded);
  const decoded = fromFirestoreDocument({
    name: 'projects/nostaldern-drive/databases/(default)/documents/galleries/NS261201',
    fields: encoded.mapValue.fields,
    updateTime: '2026-12-18T09:00:00.123456Z',
  });

  assert.equal(decoded._docId, 'NS261201');
  assert.equal(decoded._updateTime, '2026-12-18T09:00:00.123456Z');
  assert.equal(decoded.bookingCode, 'NS261201');
  assert.equal(decoded.paidAmount, 79000);
  assert.equal(decoded.balancePaid, true);
  assert.deepEqual(decoded.photos, original.photos);
});

test('computeWebhookPaymentOutcome enforces deposit, full payment, and gallery-only balance thresholds', () => {
  // Normal deposit meeting threshold
  const dep = computeWebhookPaymentOutcome({
    prevPaid: 0,
    incomingAmount: 20000,
    depositAmount: 20000,
    totalAmount: 79000,
    galleryBalanceAmount: 59000,
    currentStatus: 'pending',
    paymentKind: 'deposit',
  });
  assert.equal(dep.nextPaid, 20000);
  assert.equal(dep.isDepositMet, true);
  assert.equal(dep.isFullyPaid, false);
  assert.equal(dep.nextStatus, 'deposited');

  // Gallery-only (booking missing => totalAmount=0): underpayment MUST NOT unlock balancePaid
  const underpaidGallery = computeWebhookPaymentOutcome({
    prevPaid: 0,
    incomingAmount: 1000,
    depositAmount: 0,
    totalAmount: 0,
    galleryBalanceAmount: 59000,
    currentStatus: 'pending',
    paymentKind: 'balance',
  });
  assert.equal(underpaidGallery.isFullyPaid, false);

  // Gallery-only full balance payment unlocks balancePaid
  const paidGallery = computeWebhookPaymentOutcome({
    prevPaid: 0,
    incomingAmount: 59000,
    depositAmount: 0,
    totalAmount: 0,
    galleryBalanceAmount: 59000,
    currentStatus: 'pending',
    paymentKind: 'balance',
  });
  assert.equal(paidGallery.isFullyPaid, true);
});

test('slot availability helpers strip identifiers and reclaim only cancelled or expired pending holds', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  assert.equal(toPublicSlotStatus('cancelled'), 'cancelled');
  assert.equal(toPublicSlotStatus('pending'), 'pending');
  assert.equal(toPublicSlotStatus('deposited'), 'booked');
  assert.equal(toPublicSlotStatus('retouching'), 'booked');
  assert.equal(toPublicSlotStatus('delivered'), 'booked');

  const pubDoc = buildSlotAvailabilityDoc('2026-12-30', 'afternoon', 'deposited', new Date(now));
  assert.deepEqual(Object.keys(pubDoc).sort(), ['date', 'slotId', 'status', 'updatedAt']);
  assert.equal(pubDoc.status, 'booked');

  assert.equal(isReclaimableSlot({ status: 'cancelled' }, now), true);
  assert.equal(
    isReclaimableSlot({ status: 'pending', createdAt: '2026-12-28T11:45:00Z' }, now),
    false,
  );
  assert.equal(
    isReclaimableSlot({ status: 'pending', createdAt: '2026-12-28T11:20:00Z' }, now),
    true,
  );
  assert.equal(
    isReclaimableSlot({ status: 'pending' }, now),
    false,
  );
  assert.equal(
    isReclaimableSlot({ status: 'deposited', createdAt: '2026-12-20T00:00:00Z' }, now),
    false,
  );
});

test('payment settlement atomically upgrades an owned pending claim and public availability', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const writes = buildPaymentSlotWrites({
    bookingCode: 'NS261201',
    date: '2026-12-30',
    slotId: 'afternoon',
    nextStatus: 'deposited',
    wasCancelled: false,
    ownerUid: 'user-1',
    createdAt: '2026-12-28T11:50:00Z',
    slotDoc: {
      bookingCode: 'NS261201',
      status: 'pending',
      _updateTime: '2026-12-28T11:50:00.000000Z',
    },
    now,
  });

  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], {
    collection: 'booked_slots',
    docId: '2026-12-30_afternoon',
    data: { status: 'deposited' },
    mergeFields: true,
    precondition: { updateTime: '2026-12-28T11:50:00.000000Z' },
  });
  assert.equal(writes[1].collection, 'slot_availability');
  assert.equal(writes[1].data?.status, 'booked');
});

test('payment settlement repairs a missing claim but does not overwrite another booking', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const missing = buildPaymentSlotWrites({
    bookingCode: 'NS261201',
    date: '2026-12-30',
    slotId: 'afternoon',
    nextStatus: 'deposited',
    wasCancelled: false,
    ownerUid: 'user-1',
    createdAt: '2026-12-28T11:50:00Z',
    slotDoc: null,
    now,
  });
  assert.equal(missing.length, 2);
  assert.equal(missing[0].data?.status, 'deposited');
  assert.deepEqual(missing[0].precondition, { exists: false });

  assert.deepEqual(
    buildPaymentSlotWrites({
      bookingCode: 'NS261201',
      date: '2026-12-30',
      slotId: 'afternoon',
      nextStatus: 'deposited',
      wasCancelled: false,
      slotDoc: { bookingCode: 'NS261202', status: 'deposited', _updateTime: 't1' },
      now,
    }),
    [],
  );
  assert.throws(
    () =>
      buildPaymentSlotWrites({
        bookingCode: 'NS261201',
        date: '2026-12-30',
        slotId: 'afternoon',
        nextStatus: 'deposited',
        wasCancelled: false,
        slotDoc: { bookingCode: 'NS261201', status: 'pending' },
        now,
      }),
    /no updateTime/,
  );
});

test('failed gallery write only permits Drive cleanup after a successful read proves no reference', () => {
  assert.equal(
    shouldTrashDriveFileAfterGalleryWriteFailure(false, true, null, 'drive-1'),
    false,
  );
  assert.equal(
    shouldTrashDriveFileAfterGalleryWriteFailure(true, false, null, 'drive-1'),
    false,
  );
  assert.equal(
    shouldTrashDriveFileAfterGalleryWriteFailure(true, true, null, 'drive-1'),
    true,
  );
  assert.equal(
    shouldTrashDriveFileAfterGalleryWriteFailure(
      true,
      true,
      { photos: [{ id: 'drv-drive-1', driveFileId: 'drive-1' }] },
      'drive-1',
    ),
    false,
  );
});

test('Firestore payment settlement uses one atomic commit for booking and slot writes', async () => {
  const originalFetch = globalThis.fetch;
  let commitBody: Record<string, unknown> | null = null;
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: Uint8Array.from([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const privateKeyBytes = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  let privateKeyBase64 = '';
  for (const byte of privateKeyBytes) privateKeyBase64 += String.fromCharCode(byte);
  const privateKeyPem =
    '-----BEGIN PRIVATE KEY-----\\n' +
    btoa(privateKeyBase64) +
    '\\n-----END PRIVATE KEY-----';
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'test-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/documents:commit')) {
      commitBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ writeResults: [], commitTime: '2026-12-28T12:00:00Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected mocked fetch URL: ${url}`);
  };

  try {
    await commitFirestoreWrites(
      {
        FIREBASE_PROJECT_ID: 'nostaldern-drive',
        FIREBASE_CLIENT_EMAIL: 'worker-test@example.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: privateKeyPem,
      } as never,
      [
        {
          collection: 'bookings',
          docId: 'NS261201',
          data: { status: 'deposited', paidAmount: 50000 },
          mergeFields: true,
          precondition: { updateTime: '2026-12-28T11:59:00Z' },
        },
        {
          collection: 'booked_slots',
          docId: '2026-12-30_afternoon',
          data: { status: 'deposited' },
          mergeFields: true,
          precondition: { updateTime: '2026-12-28T11:50:00Z' },
        },
        {
          collection: 'slot_availability',
          docId: '2026-12-30_afternoon',
          data: { date: '2026-12-30', slotId: 'afternoon', status: 'booked' },
        },
      ],
    );
    const commitSnapshot = commitBody as Record<string, unknown> | null;
    assert.ok(commitSnapshot);
    const writes = commitSnapshot.writes as Array<Record<string, unknown>>;
    assert.equal(writes.length, 3);
    assert.equal(
      (writes[0].currentDocument as Record<string, unknown>).updateTime,
      '2026-12-28T11:59:00Z',
    );
    assert.equal(
      (writes[1].currentDocument as Record<string, unknown>).updateTime,
      '2026-12-28T11:50:00Z',
    );
    assert.ok(writes.every((write) => 'update' in write));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('parsePaymentWebhook never uses SePay body.code as bankRef so deposit and balance get distinct refs', () => {
  const deposit = parsePaymentWebhook({
    id: 100451,
    gateway: 'MBBank',
    transferType: 'in',
    transferAmount: 20000,
    code: 'NS261201',
    referenceCode: '',
    content: 'COC NS261201',
    transactionDate: '2026-12-20 09:00:00',
  });
  const balance = parsePaymentWebhook({
    id: 100892,
    gateway: 'MBBank',
    transferType: 'in',
    transferAmount: 59000,
    code: 'NS261201',
    referenceCode: '',
    content: 'TT NS261201',
    transactionDate: '2026-12-22 18:10:00',
  });

  assert.ok(deposit);
  assert.ok(balance);
  assert.equal(deposit.bankRef, 'SEPAY-100451');
  assert.equal(balance.bankRef, 'SEPAY-100892');
  assert.notEqual(deposit.bankRef, balance.bankRef);
  assert.notEqual(deposit.bankRef, 'NS261201');
  assert.equal(isDuplicateBankRef(balance.bankRef, [deposit.bankRef], deposit.bankRef), false);

  // Zero/invalid id falls back to deterministic hash instead of body.code
  const fallback = parsePaymentWebhook({
    id: 0,
    gateway: 'MBBank',
    transferType: 'in',
    transferAmount: 20000,
    code: 'NS261201',
    content: 'COC NS261201',
    transactionDate: '2026-12-20 09:00:00',
  });
  assert.ok(fallback);
  assert.ok(fallback.bankRef.startsWith('SEPAY-'));
  assert.notEqual(fallback.bankRef, 'NS261201');
  assert.notEqual(fallback.bankRef, 'SEPAY-0');
});

test('guest-local is treated as unbound and normalized to guest-web, and parseNonNegativeInt preserves 0', () => {
  assert.equal(isUnboundOwnerUid('guest-local'), true);
  assert.equal(isUnboundOwnerUid('guest-web'), true);
  assert.equal(isUnboundOwnerUid('admin-upload'), true);
  assert.equal(isUnboundOwnerUid('uid-customer-1'), false);

  assert.equal(normalizeStoredOwnerUid('guest-local'), 'guest-web');
  assert.equal(normalizeStoredOwnerUid(''), 'guest-web');
  assert.equal(normalizeStoredOwnerUid('uid-customer-1'), 'uid-customer-1');

  assert.equal(parseNonNegativeInt(0, 5, 200), 0);
  assert.equal(parseNonNegativeInt('0', 5, 200), 0);
  assert.equal(parseNonNegativeInt(undefined, 5, 200), 5);
  assert.equal(parseNonNegativeInt('', 5, 200), 5);
  assert.equal(parseNonNegativeInt(-3, 5, 200), 5);
  assert.equal(parseNonNegativeInt(NaN, 5, 200), 5);
  assert.equal(parseNonNegativeInt(250, 5, 200), 200);

  // Quota = 0 charges surcharge from the 1st selected photo
  assert.equal(
    computeGallerySurchargeAmount([{ selected: true, tier: 'basic' }], 0),
    5000,
  );
});

test('Vietnam date/slot validation, schedule checks, and authoritative deposit policy', () => {
  assert.equal(isValidCalendarDate('2026-12-28'), true);
  assert.equal(isValidCalendarDate('2024-02-29'), true);
  assert.equal(isValidCalendarDate('2026-02-29'), false);
  assert.equal(isValidCalendarDate('2026-02-30'), false);
  assert.equal(isValidCalendarDate('2026-13-01'), false);

  // 2026-12-28T17:30:00Z is 2026-12-29 00:30 VN (UTC+7)
  const lateUtcMs = Date.parse('2026-12-28T17:30:00Z');
  assert.equal(getTodayVnIso(lateUtcMs), '2026-12-29');

  // Morning ends at 10:30 VN (03:30 UTC), afternoon at 17:00 VN (10:00 UTC), evening at 20:30 VN (13:30 UTC)
  assert.equal(isSlotEndedTodayVn('2026-12-29', 'morning', Date.parse('2026-12-29T03:29:00Z')), false);
  assert.equal(isSlotEndedTodayVn('2026-12-29', 'morning', Date.parse('2026-12-29T03:30:00Z')), true);
  assert.equal(isSlotEndedTodayVn('2026-12-29', 'afternoon', Date.parse('2026-12-29T09:59:00Z')), false);
  assert.equal(isSlotEndedTodayVn('2026-12-29', 'afternoon', Date.parse('2026-12-29T10:00:00Z')), true);
  assert.equal(isSlotEndedTodayVn('2026-12-29', 'evening', Date.parse('2026-12-29T13:30:00Z')), true);
  assert.equal(isSlotEndedTodayVn('2026-12-30', 'morning', Date.parse('2026-12-29T13:30:00Z')), false);

  assert.equal(computeAuthoritativeDeposit(49_000), 20_000);
  assert.equal(computeAuthoritativeDeposit(119_000), 20_000);
  assert.equal(computeAuthoritativeDeposit(120_000), 36_000);
  assert.equal(computeAuthoritativeDeposit(675_000), 203_000);

  // Schedule check: 2026-12-28 is Monday (day 1) -> default profile allows only afternoon
  assert.equal(isDateSlotOpenBySchedule('2026-12-28', 'morning', null, null).open, false);
  assert.equal(isDateSlotOpenBySchedule('2026-12-28', 'afternoon', null, null).open, true);
  assert.equal(
    isDateSlotOpenBySchedule('2026-12-28', 'afternoon', null, {
      mode: 'closed',
      reason: 'Nghỉ lễ',
      enabledSlots: [],
    }).open,
    false,
  );
  assert.equal(
    isDateSlotOpenBySchedule('2026-12-28', 'morning', null, {
      mode: 'open_all',
      enabledSlots: [],
    }).open,
    true,
  );
  assert.equal(
    isDateSlotOpenBySchedule(
      '2026-12-28',
      'afternoon',
      {
        activeProfileId: 'exam',
        scheduleProfiles: [{ id: 'exam', weeklySlots: { '1': [] } }],
      },
      null,
    ).open,
    false,
  );
});

test('validatePublicBookingPricing blocks spoofed prices, deposits, retouch quotas, and disabled packages', () => {
  assert.equal(Object.keys(DEFAULT_PACKAGES_MAP).length, 13);

  // Valid solo-basic booking
  const okSolo = validatePublicBookingPricing({
    packageId: 'solo-basic',
    pkgDoc: null,
    peopleCount: 1,
    totalAmount: 49_000,
    depositAmount: 20_000,
    discountAmount: 0,
    promoCode: '',
    retouchQuota: 5,
  });
  assert.equal(okSolo.ok, true);

  // Valid class-yearbook (45 students = 675k, deposit 203k)
  const okYearbook = validatePublicBookingPricing({
    packageId: 'class-yearbook',
    pkgDoc: null,
    peopleCount: 45,
    totalAmount: 675_000,
    depositAmount: 203_000,
    discountAmount: 0,
    promoCode: '',
    retouchQuota: 35,
  });
  assert.equal(okYearbook.ok, true);

  // Valid solo-basic + 10 extra retouch (+50k) with 10% seasonal promo (-10k)
  const okPromoExtra = validatePublicBookingPricing({
    packageId: 'solo-basic',
    pkgDoc: null,
    peopleCount: 1,
    totalAmount: 89_000,
    depositAmount: 20_000,
    discountAmount: 10_000,
    promoCode: 'TET2026',
    retouchQuota: 15,
  });
  assert.equal(okPromoExtra.ok, true);

  // Spoof attack: 675k class-yearbook submitted as 30k total / 20k deposit / 200 retouch
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'class-yearbook',
      pkgDoc: null,
      peopleCount: 45,
      totalAmount: 30_000,
      depositAmount: 20_000,
      discountAmount: 0,
      promoCode: '',
      retouchQuota: 200,
    }).ok,
    false,
  );

  // Spoof attack: valid base price but inflated retouchQuota (200 photos for 49k)
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'solo-basic',
      pkgDoc: null,
      peopleCount: 1,
      totalAmount: 49_000,
      depositAmount: 20_000,
      discountAmount: 0,
      promoCode: '',
      retouchQuota: 200,
    }).ok,
    false,
  );

  // Spoof attack: underpaid deposit on 300k order (min deposit is 90k)
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'class-yearbook',
      pkgDoc: null,
      peopleCount: 20,
      totalAmount: 300_000,
      depositAmount: 20_000,
      discountAmount: 0,
      promoCode: '',
      retouchQuota: 35,
    }).ok,
    false,
  );

  // Disabled package in Firestore MUST be rejected
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'solo-basic',
      pkgDoc: { id: 'solo-basic', price: 49_000, retouchCount: 5, enabled: false },
      peopleCount: 1,
      totalAmount: 49_000,
      depositAmount: 20_000,
      discountAmount: 0,
      promoCode: '',
      retouchQuota: 5,
    }).ok,
    false,
  );
});

test('toFirestoreValue encodes safe integers, unsafe large numbers, and non-finite numbers safely', () => {
  assert.deepEqual(toFirestoreValue(42), { integerValue: '42' });
  assert.deepEqual(toFirestoreValue(12.5), { doubleValue: 12.5 });
  assert.deepEqual(toFirestoreValue(NaN), { nullValue: null });
  assert.deepEqual(toFirestoreValue(Infinity), { nullValue: null });
  assert.deepEqual(toFirestoreValue(-Infinity), { nullValue: null });
  assert.deepEqual(toFirestoreValue(1e21), { doubleValue: 1e21 });
});

test('getLimiterShardName hashes keys deterministically into fixed 32 shards', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i += 1) {
    const shard = getLimiterShardName(`gallery-pin:192.0.2.${i}:NS261201`, 32);
    assert.match(shard, /^shard-(?:[0-9]|[12][0-9]|3[01])$/);
    assert.equal(shard, getLimiterShardName(`gallery-pin:192.0.2.${i}:NS261201`, 32));
    seen.add(shard);
  }
  assert.ok(seen.size > 16);
});

test('driveClient uses resumable upload for large files and rejects trashed files on stream', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const hdrs: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        hdrs[k.toLowerCase()] = v;
      });
    }
    calls.push({ url, method, headers: hdrs });

    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'drive-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('uploadType=resumable') && method === 'POST') {
      return new Response(null, {
        status: 200,
        headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc123' },
      });
    }
    if (url.includes('upload_id=abc123') && method === 'PUT') {
      return new Response(
        JSON.stringify({ id: '1DriveFileIdABCDEF123456', name: 'RAW_001.CR3', mimeType: 'image/x-canon-cr3', size: '12582912' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('fields=name,mimeType,size,trashed') || url.includes('fields=name,mimeType,thumbnailLink,trashed')) {
      return new Response(
        JSON.stringify({ name: 'deleted.jpg', mimeType: 'image/jpeg', trashed: true, thumbnailLink: 'https://lh3.googleusercontent.com/x=s220' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('alt=media')) {
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const mockEnv = {
    GOOGLE_OAUTH_CLIENT_ID: 'cid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'csec',
    GOOGLE_OAUTH_REFRESH_TOKEN: 'rtok',
  } as never;

  try {
    const blob = new Blob([new Uint8Array(64)], { type: 'image/x-canon-cr3' });
    const uploaded = await uploadFileToDrive(mockEnv, 'folder-1234567890', 'RAW_001.CR3', 'image/x-canon-cr3', blob);
    assert.equal(uploaded.id, '1DriveFileIdABCDEF123456');
    assert.equal(uploaded.size, 12582912);
    assert.ok(calls.some((c) => c.method === 'POST' && c.url.includes('uploadType=resumable')));
    const putCall = calls.find((c) => c.method === 'PUT' && c.url.includes('upload_id=abc123'));
    assert.ok(putCall);
    assert.equal(putCall.headers['content-type'], 'image/x-canon-cr3');
    assert.equal(putCall.headers['content-length'], '64');

    await assert.rejects(
      () => streamFileFromDrive(mockEnv, '1TrashedFileId1234567890'),
      /FILE_TRASHED/,
    );
    await assert.rejects(
      () => streamPreviewThumbnailFromDrive(mockEnv, '1TrashedFileId1234567890', 720),
      /FILE_TRASHED/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('validatePublicBookingPricing enforces Firestore promo_codes & active seasonal rules (allows real >35% Admin promos, blocks fake/out-of-season codes)', () => {
  const dec20VnMs = Date.parse('2026-12-20T05:00:00Z'); // 12:00 VN Dec 20 (Christmas season)
  const customPromos = [
    {
      code: 'VIP50',
      discountType: 'percent',
      discountValue: 50,
      minOrder: 100_000,
      enabled: true,
    },
    {
      code: 'OLD20',
      discountType: 'percent',
      discountValue: 20,
      minOrder: 0,
      enabled: false,
    },
  ];

  // Legitimate 50% Admin promo on 199k school-sport-recap -> 100k off, 99k total, 20k deposit
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'school-sport-recap',
      pkgDoc: null,
      peopleCount: 1,
      totalAmount: 99_000,
      depositAmount: 20_000,
      discountAmount: 100_000,
      promoCode: 'VIP50',
      retouchQuota: 12,
      promoDocs: customPromos,
      campaignDocs: [],
      addonDocs: [],
      nowMs: dec20VnMs,
    }).ok,
    true,
  );

  // Bogus fake promo code claiming 20% off is blocked
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'school-sport-recap',
      pkgDoc: null,
      peopleCount: 1,
      totalAmount: 159_000,
      depositAmount: 48_000,
      discountAmount: 40_000,
      promoCode: 'FAKE_HACK',
      retouchQuota: 12,
      promoDocs: customPromos,
      campaignDocs: [],
      addonDocs: [],
      nowMs: dec20VnMs,
    }).ok,
    false,
  );

  // Disabled custom promo is blocked
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'school-sport-recap',
      pkgDoc: null,
      peopleCount: 1,
      totalAmount: 159_000,
      depositAmount: 48_000,
      discountAmount: 40_000,
      promoCode: 'OLD20',
      retouchQuota: 12,
      promoDocs: customPromos,
      campaignDocs: [],
      addonDocs: [],
      nowMs: dec20VnMs,
    }).ok,
    false,
  );

  // Out-of-season TET2026 in December is blocked
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'school-sport-recap',
      pkgDoc: null,
      peopleCount: 1,
      totalAmount: 179_000,
      depositAmount: 54_000,
      discountAmount: 20_000,
      promoCode: 'TET2026',
      retouchQuota: 12,
      promoDocs: customPromos,
      campaignDocs: [],
      addonDocs: [],
      nowMs: dec20VnMs,
    }).ok,
    false,
  );

  // Active Christmas free_addon NOEL2026 in December allows 25k discount (when fast-delivery selected) or 0đ gift
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'solo-night',
      pkgDoc: null,
      peopleCount: 1,
      totalAmount: 79_000,
      depositAmount: 20_000,
      discountAmount: 25_000,
      promoCode: 'NOEL2026',
      retouchQuota: 6,
      promoDocs: customPromos,
      campaignDocs: [],
      addonDocs: [],
      nowMs: dec20VnMs,
    }).ok,
    true,
  );
  assert.equal(
    validatePublicBookingPricing({
      packageId: 'solo-night',
      pkgDoc: null,
      peopleCount: 1,
      totalAmount: 79_000,
      depositAmount: 20_000,
      discountAmount: 0,
      promoCode: 'NOEL2026',
      retouchQuota: 6,
      promoDocs: customPromos,
      campaignDocs: [],
      addonDocs: [],
      nowMs: dec20VnMs,
    }).ok,
    true,
  );
});
