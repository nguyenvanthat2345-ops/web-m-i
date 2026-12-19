import { deleteFirestoreDoc, listFirestoreDocs } from './firestoreClient';
import { getFcmAccessToken } from './googleAuth';
import { WorkerEnv } from './types';

export interface AdminPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/**
 * Sends a Web Push notification via Firebase Cloud Messaging HTTP v1 API
 * to all registered Admin devices stored in `admin_push_tokens`.
 */
export async function sendAdminPushNotification(
  env: WorkerEnv,
  payload: AdminPushPayload,
): Promise<{ sent: number; failed: number }> {
  const projectId = (env.FIREBASE_PROJECT_ID || 'nostaldern-drive').trim();
  const docs = await listFirestoreDocs(env, 'admin_push_tokens', 100, 100).catch(() => []);
  const targets = docs
    .map((d) => ({
      docId: typeof d._docId === 'string' ? d._docId : '',
      token: typeof d.token === 'string' ? d.token.trim() : '',
    }))
    .filter((item) => item.token.length >= 20);

  if (targets.length === 0) {
    return { sent: 0, failed: 0 };
  }

  const accessToken = await getFcmAccessToken(env);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;

  let sent = 0;
  let failed = 0;
  const targetUrl = payload.url || '/?mode=admin';

  await Promise.all(
    targets.map(async ({ docId, token }) => {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              notification: {
                title: payload.title.slice(0, 100),
                body: payload.body.slice(0, 240),
              },
              webpush: {
                fcm_options: {
                  link: targetUrl,
                },
                notification: {
                  icon: '/pwa-192x192.png',
                  badge: '/pwa-192x192.png',
                  tag: payload.tag || 'nostaldern-admin',
                  renotify: true,
                },
              },
              data: {
                url: targetUrl,
              },
            },
          }),
        });
        if (res.ok) {
          sent += 1;
        } else {
          failed += 1;
          const errText = await res.text().catch(() => '');
          if (docId && (res.status === 404 || /UNREGISTERED|NotRegistered/i.test(errText))) {
            await deleteFirestoreDoc(env, 'admin_push_tokens', docId).catch(() => {});
          }
        }
      } catch {
        failed += 1;
      }
    }),
  );

  return { sent, failed };
}
