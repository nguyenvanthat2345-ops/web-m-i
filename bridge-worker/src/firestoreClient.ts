import { getFirestoreAccessToken } from './googleAuth';
import { WorkerEnv } from './types';
import { FirestoreValue, fromFirestoreDocument, toFirestoreValue } from './workerLogic';

function firestoreBaseUrl(projectId: string): string {
  // Uses the default Firestore database `(default)` on the nostaldern-drive project
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
}

export async function getFirestoreDoc(
  env: WorkerEnv,
  collection: string,
  docId: string,
): Promise<Record<string, unknown> | null> {
  const token = await getFirestoreAccessToken(env);
  const url = `${firestoreBaseUrl(env.FIREBASE_PROJECT_ID)}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore GET ${collection}/${docId} failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const doc = (await res.json()) as { name?: string; fields?: Record<string, FirestoreValue> };
  return fromFirestoreDocument(doc);
}

export async function listFirestoreDocs(
  env: WorkerEnv,
  collection: string,
  pageSize = 100,
): Promise<Record<string, unknown>[]> {
  const token = await getFirestoreAccessToken(env);
  const url = `${firestoreBaseUrl(env.FIREBASE_PROJECT_ID)}/${encodeURIComponent(collection)}?pageSize=${pageSize}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore LIST ${collection} failed (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    documents?: { name?: string; fields?: Record<string, FirestoreValue> }[];
  };
  return (data.documents ?? []).map((doc) => fromFirestoreDocument(doc));
}

/**
 * Patches specific fields on a Firestore document (creates the document if it does not exist yet).
 */
export async function patchFirestoreDoc(
  env: WorkerEnv,
  collection: string,
  docId: string,
  data: Record<string, unknown>,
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

  const url = `${firestoreBaseUrl(env.FIREBASE_PROJECT_ID)}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}?${maskParams.toString()}`;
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
    throw new Error(`Firestore PATCH ${collection}/${docId} failed (${res.status}): ${text.slice(0, 200)}`);
  }
}
