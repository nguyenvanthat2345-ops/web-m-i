import { WorkerEnv } from './types';

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedDriveToken: CachedToken | null = null;
let cachedFirestoreToken: CachedToken | null = null;
let cachedFcmToken: CachedToken | null = null;

function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Exchanges the Google Drive 5 TB OAuth Refresh Token for a short-lived access token.
 */
export async function getDriveAccessToken(env: WorkerEnv): Promise<string> {
  const now = Date.now();
  if (cachedDriveToken && cachedDriveToken.expiresAtMs - 60_000 > now) {
    return cachedDriveToken.accessToken;
  }

  if (
    !env.GOOGLE_OAUTH_CLIENT_ID ||
    !env.GOOGLE_OAUTH_CLIENT_SECRET ||
    !env.GOOGLE_OAUTH_REFRESH_TOKEN
  ) {
    throw new Error('Missing Google Drive OAuth secrets in Cloudflare Worker.');
  }

  const body = new URLSearchParams({
    client_id: env.GOOGLE_OAUTH_CLIENT_ID,
    client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    refresh_token: env.GOOGLE_OAUTH_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Drive OAuth refresh failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const json = (await res.json()) as { access_token: string; expires_in?: number };
  cachedDriveToken = {
    accessToken: json.access_token,
    expiresAtMs: now + (json.expires_in ?? 3500) * 1000,
  };
  return cachedDriveToken.accessToken;
}

/**
 * Signs an RS256 Service Account JWT using Web Crypto API and exchanges it for a Firestore REST access token.
 */
export async function getFirestoreAccessToken(env: WorkerEnv): Promise<string> {
  const now = Date.now();
  if (cachedFirestoreToken && cachedFirestoreToken.expiresAtMs - 60_000 > now) {
    return cachedFirestoreToken.accessToken;
  }
  const token = await signServiceAccountJwtToken(
    env,
    'https://www.googleapis.com/auth/datastore',
  );
  cachedFirestoreToken = token;
  return token.accessToken;
}

/**
 * Signs an RS256 Service Account JWT for Firebase Cloud Messaging HTTP v1 Push Notifications.
 */
export async function getFcmAccessToken(env: WorkerEnv): Promise<string> {
  const now = Date.now();
  if (cachedFcmToken && cachedFcmToken.expiresAtMs - 60_000 > now) {
    return cachedFcmToken.accessToken;
  }
  const token = await signServiceAccountJwtToken(
    env,
    'https://www.googleapis.com/auth/firebase.messaging',
  );
  cachedFcmToken = token;
  return token.accessToken;
}

async function signServiceAccountJwtToken(env: WorkerEnv, scope: string): Promise<CachedToken> {
  const now = Date.now();
  if (!env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY || !env.FIREBASE_PROJECT_ID) {
    throw new Error('Missing Firebase Service Account secrets in Cloudflare Worker.');
  }

  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: env.FIREBASE_CLIENT_EMAIL,
      scope,
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp,
    }),
  );

  const signingInput = `${header}.${claimSet}`;
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(env.FIREBASE_PRIVATE_KEY),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signatureBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(signatureBuffer))}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }).toString(),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firebase Service Account auth failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const json = (await res.json()) as { access_token: string; expires_in?: number };
  return {
    accessToken: json.access_token,
    expiresAtMs: now + (json.expires_in ?? 3500) * 1000,
  };
}
