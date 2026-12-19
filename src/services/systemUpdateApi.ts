import { auth } from './firebase';

export interface SystemCommitItem {
  sha: string;
  message: string;
  dateIso: string;
}

export interface SystemUpdateStatus {
  ok: boolean;
  supported: boolean;
  reason?: string;
  branch: string;
  remoteUrl: string;
  localSha: string;
  localMessage: string;
  localDateIso: string;
  remoteSha: string;
  remoteMessage: string;
  behindCount: number;
  aheadCount: number;
  localChangedCount: number;
  localChangedFiles: string[];
  isUpToDate: boolean;
  recentCommits: SystemCommitItem[];
  checkedAtIso: string;
}

export interface SystemSyncStep {
  label: string;
  ok: boolean;
  detail: string;
}

export interface SystemUpdateResult {
  ok: boolean;
  updated?: boolean;
  pushedCount?: number;
  pulledCount?: number;
  committedLocalCount?: number;
  depsChanged?: boolean;
  restartRequired?: boolean;
  steps: SystemSyncStep[];
  status?: SystemUpdateStatus;
  message?: string;
  error?: string;
}

async function buildSystemAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'NostaldernWeb',
  };
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Local Desktop Admin loopback works even without Firebase popup login
  }
  return headers;
}

export async function fetchSystemUpdateStatus(): Promise<SystemUpdateStatus | null> {
  const headers = await buildSystemAuthHeaders();
  const res = await fetch('/api/admin/system/update-status', {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || `Không thể kiểm tra cập nhật (HTTP ${res.status}).`);
  }
  return (await res.json()) as SystemUpdateStatus;
}

export async function runSystemSyncAndUpdate(): Promise<SystemUpdateResult> {
  const headers = await buildSystemAuthHeaders();
  const res = await fetch('/api/admin/system/update-now', {
    method: 'POST',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as Partial<SystemUpdateResult>;
  if (!res.ok || !data.ok) {
    return {
      ok: false,
      error: data.error || `Không thể đồng bộ hệ thống (HTTP ${res.status}).`,
      steps: Array.isArray(data.steps) ? data.steps : [],
    };
  }
  return {
    ok: true,
    updated: Boolean(data.updated),
    pushedCount: data.pushedCount ?? 0,
    pulledCount: data.pulledCount ?? 0,
    committedLocalCount: data.committedLocalCount ?? 0,
    depsChanged: Boolean(data.depsChanged),
    restartRequired: Boolean(data.restartRequired),
    steps: Array.isArray(data.steps) ? data.steps : [],
    status: data.status,
    message: data.message,
  };
}
