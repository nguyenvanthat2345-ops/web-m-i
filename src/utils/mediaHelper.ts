/**
 * Converts common Google Drive sharing links into direct embeddable image URLs
 * so the photographer can paste links straight from their 5TB Google Drive.
 * Rejects dangerous URI schemes (javascript:, vbscript:, data:text/html, data:image/svg).
 */
export function normalizeImageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^(?:javascript|vbscript|file):/i.test(trimmed)) return '';
  if (/^data:(?!image\/(?:jpeg|jpg|png|webp|gif);base64,)/i.test(trimmed)) return '';

  // Match https://drive.google.com/file/d/<FILE_ID>/view...
  const fileMatch = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (fileMatch?.[1]) {
    return `https://lh3.googleusercontent.com/d/${fileMatch[1]}`;
  }

  // Match https://drive.google.com/open?id=<FILE_ID> or uc?id=<FILE_ID>
  const queryMatch = trimmed.match(/drive\.google\.com\/(?:open|uc)\?[^#]*\bid=([a-zA-Z0-9_-]+)/i);
  if (queryMatch?.[1]) {
    return `https://lh3.googleusercontent.com/d/${queryMatch[1]}`;
  }

  return trimmed;
}

/**
 * Validates external anchor hrefs to allow ONLY https:// URLs (blocks javascript:, data:, vbscript:).
 */
export function sanitizeExternalHref(raw: string | undefined | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Validates image src URLs for <img> sinks: allows https://, local /assets/, blob:, loopback http://,
 * and safe raster data:image/(jpeg|png|webp|gif);base64 — explicitly blocks SVG/HTML/JS URIs.
 */
export function sanitizeImageSrc(raw: string | undefined | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/assets/')) return trimmed;
  if (trimmed.startsWith('blob:')) return trimmed;
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString();
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function isCloudSyncableUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('data:')) return false;
  if (!/^(?:https:\/\/|\/assets\/)/i.test(trimmed)) return false;
  return trimmed.length <= 500;
}

/**
 * Compresses an uploaded image file cleanly on the client using <canvas>
 * so local uploads stay crisp (~1280px max) without exhausting browser storage.
 */
export function compressImageFile(
  file: File,
  maxDimension = 1280,
  quality = 0.82,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh từ thiết bị.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Định dạng ảnh không hợp lệ.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Trình duyệt không hỗ trợ xử lý ảnh.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const mime = file.type === 'image/png' && width <= 512 ? 'image/png' : 'image/jpeg';
        const dataUrl =
          mime === 'image/png'
            ? canvas.toDataURL('image/png')
            : canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
