import { getDriveAccessToken } from './googleAuth';
import { DriveFolderTree, WorkerEnv } from './types';
import {
  buildResizedDriveThumbnailUrl,
  formatBookingFolderName,
  isValidDriveFileId,
} from './workerLogic';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findFolderByName(
  token: string,
  name: string,
  parentId?: string,
): Promise<string | null> {
  const parts = [
    `mimeType = '${FOLDER_MIME}'`,
    `name = '${escapeDriveQueryValue(name)}'`,
    'trashed = false',
  ];
  if (parentId) {
    parts.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  } else {
    parts.push(`'root' in parents`);
  }

  const params = new URLSearchParams({
    q: parts.join(' and '),
    fields: 'files(id, name)',
    pageSize: '1',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await fetch(`${DRIVE_API}/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Drive folder search failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as { files?: { id: string; name: string }[] };
  return data.files?.[0]?.id ?? null;
}

async function createFolder(token: string, name: string, parentId?: string): Promise<string> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: FOLDER_MIME,
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const res = await fetch(`${DRIVE_API}/files?fields=id&supportsAllDrives=true`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Drive folder creation failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const created = (await res.json()) as { id: string };
  return created.id;
}

async function ensureFolder(token: string, name: string, parentId?: string): Promise<string> {
  const existing = await findFolderByName(token, name, parentId);
  if (existing) return existing;
  return createFolder(token, name, parentId);
}

/**
 * Ensures `Studio_Bookings/<BookingCode> - <CustomerName>` with `01_Anh_Goc` & `02_Retouch`.
 */
export async function initBookingFolderTree(
  env: WorkerEnv,
  bookingCode: string,
  customerName: string,
): Promise<DriveFolderTree> {
  const token = await getDriveAccessToken(env);
  const studioRootName = (env.DRIVE_ROOT_FOLDER_NAME || 'Studio_Bookings').trim();
  const folderName = formatBookingFolderName(bookingCode, customerName);

  const studioRootId = await ensureFolder(token, studioRootName);
  const rootFolderId = await ensureFolder(token, folderName, studioRootId);

  const [rawFolderId, retouchFolderId] = await Promise.all([
    ensureFolder(token, '01_Anh_Goc', rootFolderId),
    ensureFolder(token, '02_Retouch', rootFolderId),
  ]);

  return {
    rootFolderId,
    rawFolderId,
    retouchFolderId,
    driveFolderUrl: `https://drive.google.com/drive/folders/${rootFolderId}`,
    folderName,
  };
}

export interface UploadedDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

/**
 * Uploads an uncompressed original image file directly to a target Drive folder via multipart upload.
 * Uses Blob composition instead of allocating a duplicate Uint8Array copy so large RAW files stay
 * comfortably inside Cloudflare Workers' 128 MB isolate memory limit.
 */
export async function uploadFileToDrive(
  env: WorkerEnv,
  folderId: string,
  filename: string,
  mimeType: string,
  fileData: Blob | Uint8Array,
): Promise<UploadedDriveFile> {
  const token = await getDriveAccessToken(env);
  const boundary = `nostaldern_${crypto.randomUUID().replace(/-/g, '')}`;
  const metadataJson = JSON.stringify({
    name: filename,
    parents: [folderId],
  });

  const safeMime = (mimeType || 'application/octet-stream').replace(/[\r\n]/g, '');
  const part1 =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n` +
    `--${boundary}\r\nContent-Type: ${safeMime}\r\n\r\n`;
  const part3 = `\r\n--${boundary}--`;

  const filePayload: BlobPart =
    fileData instanceof Uint8Array
      ? (fileData as unknown as BlobPart)
      : fileData;
  const fallbackSize = fileData instanceof Uint8Array ? fileData.byteLength : fileData.size;
  const multipartBlob = new Blob([part1, filePayload, part3], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await fetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,size&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBlob,
    },
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Drive upload failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const uploaded = (await res.json()) as {
    id: string;
    name: string;
    mimeType?: string;
    size?: string | number;
  };
  return {
    id: uploaded.id,
    name: uploaded.name,
    mimeType: uploaded.mimeType || mimeType || 'image/jpeg',
    size: Number(uploaded.size ?? fallbackSize) || fallbackSize,
  };
}

/**
 * Moves a deleted gallery file to Google Drive Trash (reversible recovery, prevents orphan bloat).
 */
export async function trashFileInDrive(env: WorkerEnv, fileId: string): Promise<boolean> {
  if (!isValidDriveFileId(fileId)) return false;
  const token = await getDriveAccessToken(env);
  const res = await fetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed: true }),
    },
  );
  if (res.status === 404) return false;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Drive trash failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  return true;
}

/**
 * Streams an uncompressed file straight from Google Drive v3.
 */
export async function streamFileFromDrive(
  env: WorkerEnv,
  fileId: string,
  options?: { rangeHeader?: string | null; skipMeta?: boolean; fallbackName?: string },
): Promise<{
  response: Response;
  name: string;
  mimeType: string;
}> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('Invalid Drive file ID');
  }
  const token = await getDriveAccessToken(env);
  const mediaHeaders: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (options?.rangeHeader && /^bytes=/i.test(options.rangeHeader.trim())) {
    mediaHeaders.Range = options.rangeHeader.trim();
  }

  const mediaPromise = fetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: mediaHeaders },
  );
  const metaPromise = options?.skipMeta
    ? Promise.resolve(null)
    : fetch(
        `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=name,mimeType,size&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

  const [metaRes, mediaRes] = await Promise.all([metaPromise, mediaPromise]);

  if (!mediaRes.ok && mediaRes.status !== 206) {
    throw new Error(`Drive file fetch failed (${mediaRes.status})`);
  }

  let name = options?.fallbackName || `${fileId}.jpg`;
  let mimeType = mediaRes.headers.get('content-type') || 'application/octet-stream';
  if (metaRes && metaRes.ok) {
    const meta = (await metaRes.json()) as { name?: string; mimeType?: string };
    if (meta.name) name = meta.name;
    if (meta.mimeType) mimeType = meta.mimeType;
  }

  return { response: mediaRes, name, mimeType };
}

/**
 * Streams a Google-generated low-resolution proof thumbnail (max 720px) for unpaid Gallery previews.
 * Never falls back to `alt=media` so F12 / Network inspection cannot steal full-res originals before payment.
 */
export async function streamPreviewThumbnailFromDrive(
  env: WorkerEnv,
  fileId: string,
  maxDimension = 720,
): Promise<{
  response: Response;
  name: string;
  mimeType: string;
}> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('Invalid Drive file ID');
  }
  const token = await getDriveAccessToken(env);

  const metaRes = await fetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=name,mimeType,thumbnailLink&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!metaRes.ok) {
    throw new Error(`Drive metadata fetch failed (${metaRes.status})`);
  }

  const meta = (await metaRes.json()) as {
    name?: string;
    mimeType?: string;
    thumbnailLink?: string;
  };
  const resizedThumbUrl = buildResizedDriveThumbnailUrl(meta.thumbnailLink, maxDimension);
  if (!resizedThumbUrl) {
    throw new Error('THUMBNAIL_PENDING');
  }

  // Signed googleusercontent.com thumbnail URLs reject Authorization headers, so try unsigned first
  let isGoogleUserContent = false;
  try {
    isGoogleUserContent = new URL(resizedThumbUrl).hostname.toLowerCase().endsWith('.googleusercontent.com');
  } catch {
    isGoogleUserContent = false;
  }
  let thumbRes = isGoogleUserContent
    ? await fetch(resizedThumbUrl)
    : await fetch(resizedThumbUrl, { headers: { Authorization: `Bearer ${token}` } });
  if (thumbRes.status === 401 || thumbRes.status === 403) {
    thumbRes = isGoogleUserContent
      ? await fetch(resizedThumbUrl, { headers: { Authorization: `Bearer ${token}` } })
      : await fetch(resizedThumbUrl);
  }
  if (!thumbRes.ok) {
    throw new Error(`Drive thumbnail fetch failed (${thumbRes.status})`);
  }

  const baseName = (meta.name || `${fileId}.jpg`).replace(/\.[^.]+$/, '');
  const mimeType = thumbRes.headers.get('content-type') || 'image/jpeg';
  return {
    response: thumbRes,
    name: `${baseName}_preview.jpg`,
    mimeType,
  };
}
