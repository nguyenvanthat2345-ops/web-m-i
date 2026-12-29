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
 * Uploads an uncompressed original image or RAW file directly to Google Drive via
 * Resumable Upload (`uploadType=resumable`), streaming `file.stream()` with zero full-file
 * buffering so DSLR JPEGs (>5 MB) and RAW (.CR2/.CR3 up to 50 MB) upload reliably within
 * Cloudflare Workers memory limits.
 */
export async function uploadFileToDrive(
  env: WorkerEnv,
  folderId: string,
  filename: string,
  mimeType: string,
  fileData: Blob | Uint8Array,
): Promise<UploadedDriveFile> {
  const token = await getDriveAccessToken(env);
  const safeMime = (mimeType || 'application/octet-stream').replace(/[\r\n]/g, '');
  const totalBytes = fileData instanceof Uint8Array ? fileData.byteLength : fileData.size;

  const initRes = await fetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=id,name,mimeType,size&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': safeMime,
        'X-Upload-Content-Length': String(totalBytes),
      },
      body: JSON.stringify({
        name: filename,
        parents: [folderId],
      }),
    },
  );

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`Drive resumable init failed (${initRes.status}): ${errText.slice(0, 200)}`);
  }

  const uploadUrl = (initRes.headers.get('Location') || '').trim();
  await initRes.body?.cancel().catch(() => {});
  if (!uploadUrl || !uploadUrl.startsWith('https://')) {
    throw new Error('Drive resumable init succeeded without a valid HTTPS Location header');
  }

  const uploadBody: BodyInit =
    fileData instanceof Uint8Array ? (fileData as BodyInit) : fileData.stream();

  const uploadRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': safeMime,
      'Content-Length': String(totalBytes),
    },
    body: uploadBody,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Drive upload failed (${uploadRes.status}): ${errText.slice(0, 200)}`);
  }

  const uploaded = (await uploadRes.json()) as {
    id: string;
    name: string;
    mimeType?: string;
    size?: string | number;
  };
  return {
    id: uploaded.id,
    name: uploaded.name,
    mimeType: uploaded.mimeType || mimeType || 'image/jpeg',
    size: Number(uploaded.size ?? totalBytes) || totalBytes,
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
        `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=name,mimeType,size,trashed&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

  const [metaRes, mediaRes] = await Promise.all([metaPromise, mediaPromise]);

  let name = options?.fallbackName || `${fileId}.jpg`;
  let mimeType = mediaRes.headers.get('content-type') || 'application/octet-stream';
  if (metaRes) {
    if (metaRes.status === 404) {
      await mediaRes.body?.cancel().catch(() => {});
      await metaRes.body?.cancel().catch(() => {});
      throw new Error('FILE_TRASHED');
    }
    if (!metaRes.ok) {
      await mediaRes.body?.cancel().catch(() => {});
      await metaRes.body?.cancel().catch(() => {});
      throw new Error(`Drive metadata fetch failed (${metaRes.status})`);
    }
    const meta = (await metaRes.json()) as {
      name?: string;
      mimeType?: string;
      trashed?: boolean;
    };
    if (meta.trashed === true) {
      await mediaRes.body?.cancel().catch(() => {});
      throw new Error('FILE_TRASHED');
    }
    if (meta.name) name = meta.name;
    if (meta.mimeType) mimeType = meta.mimeType;
  }

  if (!mediaRes.ok && mediaRes.status !== 206) {
    await mediaRes.body?.cancel().catch(() => {});
    if (mediaRes.status === 404) {
      throw new Error('FILE_TRASHED');
    }
    throw new Error(`Drive file fetch failed (${mediaRes.status})`);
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
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=name,mimeType,thumbnailLink,trashed&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (metaRes.status === 404) {
    await metaRes.body?.cancel().catch(() => {});
    throw new Error('FILE_TRASHED');
  }
  if (!metaRes.ok) {
    throw new Error(`Drive metadata fetch failed (${metaRes.status})`);
  }

  const meta = (await metaRes.json()) as {
    name?: string;
    mimeType?: string;
    thumbnailLink?: string;
    trashed?: boolean;
  };
  if (meta.trashed === true) {
    throw new Error('FILE_TRASHED');
  }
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
