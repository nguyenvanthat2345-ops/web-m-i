import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendProcessedBankRef,
  buildRawFilename,
  buildResizedDriveThumbnailUrl,
  buildSignedMediaUrl,
  computeWebhookPaymentOutcome,
  EdgeSecurityLimiter,
  extractBookingFromTransferText,
  formatBookingFolderName,
  fromFirestoreDocument,
  isDuplicateBankRef,
  isValidBookingCode,
  isValidDriveFileId,
  parsePaymentWebhook,
  sanitizeDownloadFilename,
  signMediaToken,
  stripDangerousKeys,
  timingSafeEqualStr,
  toFirestoreValue,
  validateImageOrRawMagicBytes,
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
