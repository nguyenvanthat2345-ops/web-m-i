import assert from 'node:assert/strict';
import test from 'node:test';
import {
  derivePreviewAesKeyBytes,
  encodeBase64Url,
  encryptPreviewPayload,
} from '../../bridge-worker/src/workerLogic.ts';
import { decryptNsEncPreview, isNsEncEnvelope } from './proofCrypto.ts';

test('NSENC1 AES-256-GCM end-to-end encryption round-trip succeeds between Worker and Browser and rejects tampering', async () => {
  const secret = 'super-secret-media-signing-key-32bytes';
  const bookingCode = 'NS261209';
  const fileId = '1AbCdEfGhIjKlMnOpQrStUvWxYz';
  const expSec = 1_900_000_000;

  const keyBytes = await derivePreviewAesKeyBytes(secret, bookingCode, expSec);
  const keyB64 = encodeBase64Url(keyBytes);

  // Sample fake JPEG payload
  const originalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x99, 0x88]);
  const envelope = await encryptPreviewPayload(originalJpeg, keyBytes, `${bookingCode}:${fileId}`);

  // Wire format starts with NSENC1 (NOT JPEG magic FF D8 FF!) so F12 Network cannot preview/save it as an image
  assert.equal(isNsEncEnvelope(envelope), true);
  assert.notEqual(envelope[0], 0xff);

  // Browser decrypts cleanly with matching key + AAD
  const decrypted = await decryptNsEncPreview(envelope, keyB64, bookingCode, fileId);
  assert.deepEqual(decrypted, originalJpeg);

  // Wrong fileId (swapping encrypted file onto another photo) MUST fail AES-GCM authentication tag!
  await assert.rejects(() =>
    decryptNsEncPreview(envelope, keyB64, bookingCode, '9DifferentDriveFileId999'),
  );

  // Tampering a single ciphertext byte MUST fail AES-GCM authentication tag!
  const corrupted = new Uint8Array(envelope);
  corrupted[corrupted.length - 1] ^= 0x01;
  await assert.rejects(() => decryptNsEncPreview(corrupted, keyB64, bookingCode, fileId));
});
