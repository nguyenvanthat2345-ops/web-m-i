import { auth } from './firebase';

export interface DppStatusResponse {
  ok: boolean;
  isWindows: boolean;
  isLocalLoopback: boolean;
  detectedExePath: string;
  checkedPaths: string[];
}

export interface DppLaunchPayload {
  bookingCode: string;
  exePath?: string;
  rawFolderPath: string;
  selectedFiles?: string[];
  retouchBrief?: string;
}

export interface DppLaunchResponse {
  ok: boolean;
  launchedPath: string;
  exePath: string;
  copiedCount: number;
  missingFiles: string[];
  briefSaved: boolean;
  message: string;
}

async function buildAdminHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'NostaldernWeb',
  };
  try {
    const user = auth.currentUser;
    if (user) {
      const token = await user.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
  } catch {
    // Local Desktop Admin loopback requests may proceed without Firebase popup token
  }
  return headers;
}

export async function fetchDppStatus(): Promise<DppStatusResponse | null> {
  try {
    const headers = await buildAdminHeaders();
    const res = await fetch('/api/admin/dpp/status', {
      method: 'GET',
      headers,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<DppStatusResponse>;
    return {
      ok: Boolean(data.ok),
      isWindows: Boolean(data.isWindows),
      isLocalLoopback: Boolean(data.isLocalLoopback),
      detectedExePath: typeof data.detectedExePath === 'string' ? data.detectedExePath : '',
      checkedPaths: Array.isArray(data.checkedPaths) ? data.checkedPaths : [],
    };
  } catch {
    return null;
  }
}

export async function launchCanonDpp(payload: DppLaunchPayload): Promise<DppLaunchResponse> {
  const headers = await buildAdminHeaders();
  const res = await fetch('/api/admin/dpp/launch', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<DppLaunchResponse> & {
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Không thể mở Canon DPP 4 (HTTP ${res.status}).`);
  }
  return {
    ok: true,
    launchedPath: data.launchedPath || payload.rawFolderPath,
    exePath: data.exePath || payload.exePath || '',
    copiedCount: Number(data.copiedCount ?? 0),
    missingFiles: Array.isArray(data.missingFiles) ? data.missingFiles : [],
    briefSaved: Boolean(data.briefSaved),
    message: data.message || 'Đã mở thư mục RAW trong Canon DPP 4.',
  };
}
