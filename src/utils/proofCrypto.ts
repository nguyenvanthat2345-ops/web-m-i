/**
 * Browser-side Web Crypto AES-256-GCM decryptor for Nostaldern encrypted proof envelopes ("NSENC1").
 * Decrypts strictly into an ephemeral Uint8Array so callers can decode to ImageBitmap,
 * paint watermarked pixels onto <canvas>, and immediately zero out the plaintext buffer.
 */

const NSENC_MAGIC = new Uint8Array([0x4e, 0x53, 0x45, 0x4e, 0x43, 0x31]); // "NSENC1"

export function isNsEncEnvelope(bytes: Uint8Array): boolean {
  if (bytes.length <= NSENC_MAGIC.length + 12 + 16) return false;
  for (let i = 0; i < NSENC_MAGIC.length; i += 1) {
    if (bytes[i] !== NSENC_MAGIC[i]) return false;
  }
  return true;
}

export function decodeBase64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function decryptNsEncPreview(
  envelopeBytes: Uint8Array,
  base64UrlKey: string,
  bookingCode: string,
  fileId: string,
): Promise<Uint8Array> {
  if (!isNsEncEnvelope(envelopeBytes)) {
    throw new Error('Dữ liệu ảnh mã hóa không hợp lệ.');
  }
  const keyBytes = decodeBase64UrlToBytes(base64UrlKey.trim());
  if (keyBytes.length !== 32) {
    throw new Error('Khóa giải mã phiên Gallery không hợp lệ.');
  }
  const iv = envelopeBytes.subarray(NSENC_MAGIC.length, NSENC_MAGIC.length + 12);
  const cipher = envelopeBytes.subarray(NSENC_MAGIC.length + 12);
  const aad = new TextEncoder().encode(`${bookingCode.trim().toUpperCase()}:${fileId.trim()}`);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['decrypt'],
  );
  try {
    const plainBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: aad as BufferSource,
      },
      cryptoKey,
      cipher as BufferSource,
    );
    return new Uint8Array(plainBuf);
  } finally {
    // Scrub raw key material from temporary typed array
    keyBytes.fill(0);
  }
}
