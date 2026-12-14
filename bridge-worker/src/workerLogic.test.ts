import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRawFilename,
  extractBookingFromTransferText,
  formatBookingFolderName,
  fromFirestoreDocument,
  isValidBookingCode,
  isValidDriveFileId,
  parsePaymentWebhook,
  sanitizeDownloadFilename,
  timingSafeEqualStr,
  toFirestoreValue,
  verifyWebhookSecretHeader,
} from './workerLogic';

test('timingSafeEqualStr validates exact matches and rejects empty or differing strings', () => {
  assert.equal(timingSafeEqualStr('secret-123', 'secret-123'), true);
  assert.equal(timingSafeEqualStr('secret-123', 'secret-124'), false);
  assert.equal(timingSafeEqualStr('secret-123', 'secret'), false);
  assert.equal(timingSafeEqualStr('', ''), false);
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

  // Outgoing transfers must be ignored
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
  });

  assert.equal(decoded._docId, 'NS261201');
  assert.equal(decoded.bookingCode, 'NS261201');
  assert.equal(decoded.paidAmount, 79000);
  assert.equal(decoded.balancePaid, true);
  assert.deepEqual(decoded.photos, original.photos);
});
