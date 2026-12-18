import { getFirestoreAccessToken } from './googleAuth';
import { WorkerEnv } from './types';
import { FirestoreValue, fromFirestoreDocument, toFirestoreValue } from './workerLogic';

export class FirestoreConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FirestoreConflictError';
  }
}

function firestoreBaseUrl(env: WorkerEnv): string {
  const databaseId = (env.FIREBASE_DATABASE_ID || 'ai-studio-4cc93ca5-2afe-497e-89a4-9adb10aaf7fe').trim();
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(databaseId)}/documents`;
}

export async function getFirestoreDoc(
  env: WorkerEnv,
  collection: string,
  docId: string,
): Promise<Record<string, unknown> | null> {
  const token = await getFirestoreAccessToken(env);
  const url = `${firestoreBaseUrl(env)}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore GET ${collection}/${docId} failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const doc = (await res.json()) as {
    name?: string;
    fields?: Record<string, FirestoreValue>;
    updateTime?: string;
  };
  return fromFirestoreDocument(doc);
}

export async function listFirestoreDocs(
  env: WorkerEnv,
  collection: string,
  pageSize = 100,
): Promise<Record<string, unknown>[]> {
  const token = await getFirestoreAccessToken(env);
  const url = `${firestoreBaseUrl(env)}/${encodeURIComponent(collection)}?pageSize=${pageSize}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore LIST ${collection} failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    documents?: { name?: string; fields?: Record<string, FirestoreValue>; updateTime?: string }[];
  };
  return (data.documents ?? []).map((doc) => fromFirestoreDocument(doc));
}

/**
 * Patches specific fields on a Firestore document (creates the document if it does not exist yet).
 * When `options.expectedUpdateTime` is passed, Firestore enforces optimistic concurrency control
 * and throws `FirestoreConflictError` if another request modified the document concurrently.
 */
export async function patchFirestoreDoc(
  env: WorkerEnv,
  collection: string,
  docId: string,
  data: Record<string, unknown>,
  options?: { expectedUpdateTime?: string },
): Promise<void> {
  const token = await getFirestoreAccessToken(env);
  const fields: Record<string, FirestoreValue> = {};
  const maskParams = new URLSearchParams();

  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) {
      fields[key] = toFirestoreValue(value);
      maskParams.append('updateMask.fieldPaths', key);
    }
  }
  if (options?.expectedUpdateTime) {
    maskParams.set('currentDocument.updateTime', options.expectedUpdateTime);
  }

  const url = `${firestoreBaseUrl(env)}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}?${maskParams.toString()}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });

  if (!res.ok) {
    const text = await res.text();
    if (
      options?.expectedUpdateTime &&
      (res.status === 400 || res.status === 409 || res.status === 412) &&
      /FAILED_PRECONDITION|ABORTED|update_time|precondition/i.test(text)
    ) {
      throw new FirestoreConflictError(
        `Firestore concurrent modification on ${collection}/${docId}`,
      );
    }
    throw new Error(`Firestore PATCH ${collection}/${docId} failed (${res.status}): ${text.slice(0, 200)}`);
  }
}
