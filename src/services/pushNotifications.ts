import { getApp } from 'firebase/app';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import { getBridgeConfig } from './bridgeApi';
import { auth, db, isVerifiedAdminUser } from './firebase';

const VAPID_KEY_STORAGE = 'nostaldern_fcm_vapid_key_v1';
const TOKEN_SAVED_STORAGE = 'nostaldern_fcm_token_registered_v1';

export function loadSavedVapidKey(): string {
  const envKey =
    typeof import.meta !== 'undefined' && import.meta.env
      ? ((import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined) || '').trim()
      : '';
  if (typeof window === 'undefined') return envKey;
  try {
    return window.localStorage.getItem(VAPID_KEY_STORAGE)?.trim() || envKey;
  } catch {
    return envKey;
  }
}

export function saveVapidKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = key.trim();
    if (clean) {
      window.localStorage.setItem(VAPID_KEY_STORAGE, clean);
    } else {
      window.localStorage.removeItem(VAPID_KEY_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
}

export function getRegisteredPushTokenPreview(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(TOKEN_SAVED_STORAGE) || '';
  } catch {
    return '';
  }
}

function buildSafeTokenDocId(token: string): string {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = token.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return `dev_${(hash >>> 0).toString(16)}_${suffix}`;
}

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Admin Device';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Điện thoại Android (NL Admin)';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone / iPad (NL Admin)';
  if (/Windows/i.test(ua)) return 'Máy tính Windows (Admin)';
  return 'Trình duyệt Admin';
}

export async function enableAdminPhonePush(vapidKeyInput: string): Promise<{
  ok: boolean;
  message: string;
  token?: string;
}> {
  const user = auth.currentUser;
  if (!user || !isVerifiedAdminUser(user)) {
    return {
      ok: false,
      message: 'Hãy bấm "Đăng nhập Google Admin" trước để liên kết thiết bị nhận thông báo.',
    };
  }

  const vapidKey = vapidKeyInput.trim();
  if (!vapidKey || vapidKey.length < 30) {
    return {
      ok: false,
      message:
        'Chưa có Web Push VAPID Key. Lấy miễn phí trong Firebase Console -> Project Settings -> Cloud Messaging -> Web Push certificates.',
    };
  }

  const supported = await isSupported().catch(() => false);
  if (!supported || typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
    return {
      ok: false,
      message:
        'Trình duyệt này chưa hỗ trợ Web Push (trên iPhone hãy cài web ra Màn hình chính rồi mở lại từ icon NL Admin).',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message: 'Bạn chưa cho phép quyền Thông báo. Hãy bật Notification cho trang web trong cài đặt trình duyệt.',
    };
  }

  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
    scope: '/firebase-cloud-messaging-push-scope',
  });

  const messaging = getMessaging(getApp());
  const token = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: registration,
  });

  if (!token) {
    return {
      ok: false,
      message: 'Không lấy được mã thiết bị từ Firebase Cloud Messaging.',
    };
  }

  saveVapidKey(vapidKey);
  const docId = buildSafeTokenDocId(token);
  await setDoc(doc(db, 'admin_push_tokens', docId), {
    token,
    deviceLabel: detectDeviceLabel(),
    ownerUid: user.uid,
    updatedAt: serverTimestamp(),
  });

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TOKEN_SAVED_STORAGE, `${detectDeviceLabel()} (${token.slice(0, 10)}...)`);
    } catch {
      // ignore
    }
  }

  return {
    ok: true,
    token,
    message: 'Đã bật thông báo về thiết bị này! Từ giờ có đơn mới, tiền về hoặc tin nhắn là máy sẽ báo ngay.',
  };
}

export async function sendTestAdminPushViaWorker(): Promise<{
  ok: boolean;
  sent: number;
  failed: number;
  error?: string;
}> {
  const { workerUrl, adminKey } = getBridgeConfig();
  if (!workerUrl) {
    return {
      ok: false,
      sent: 0,
      failed: 0,
      error: 'Chưa cấu hình URL Cloudflare Worker (VITE_BRIDGE_WORKER_URL).',
    };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  if (user && isVerifiedAdminUser(user)) {
    const token = await user.getIdToken().catch(() => '');
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  if (adminKey) {
    headers['X-Admin-Key'] = adminKey;
  }

  const res = await fetch(`${workerUrl}/api/admin/push/test`, {
    method: 'POST',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    sent?: number;
    failed?: number;
    error?: string;
  };

  if (!res.ok || !data.ok) {
    return {
      ok: false,
      sent: 0,
      failed: 0,
      error: data.error || `Không thể gửi thông báo thử (HTTP ${res.status}).`,
    };
  }

  return {
    ok: true,
    sent: data.sent ?? 0,
    failed: data.failed ?? 0,
  };
}

export function notifyAdminEventFireAndForget(
  payload:
    | { type: 'new_booking'; bookingCode: string; customerName: string; packageName: string; date: string }
    | { type: 'new_chat'; threadId?: string; customerName: string; preview: string },
): void {
  const { workerUrl } = getBridgeConfig();
  if (!workerUrl) return;
  void fetch(`${workerUrl}/api/notify/admin-event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}
