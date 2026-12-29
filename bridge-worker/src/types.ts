export interface WorkerEnv {
  // Google Drive 5 TB OAuth credentials (set via `wrangler secret put`)
  GOOGLE_OAUTH_CLIENT_ID: string;
  GOOGLE_OAUTH_CLIENT_SECRET: string;
  GOOGLE_OAUTH_REFRESH_TOKEN: string;

  // Firebase Service Account credentials (set via `wrangler secret put`)
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DATABASE_ID?: string;
  FIREBASE_CLIENT_EMAIL: string;
  FIREBASE_PRIVATE_KEY: string;

  // Security secrets (set via `wrangler secret put`)
  ADMIN_UPLOAD_KEY: string;
  WEBHOOK_SECRET: string;
  PAYOS_CHECKSUM_KEY?: string;
  MEDIA_SIGNING_SECRET?: string;

  // Non-secret config vars (defined in wrangler.toml)
  ALLOWED_ORIGINS?: string;
  DRIVE_ROOT_FOLDER_NAME?: string;
  ADMIN_EMAIL?: string;
  KEEPALIVE_HEALTH_URL?: string;

  // Durable Object binding for globally shared rate limits & lockouts (defined in wrangler.toml)
  SECURITY_LIMITER?: {
    idFromName(name: string): unknown;
    get(id: unknown): {
      checkRate(
        key: string,
        maxHits: number,
        windowMs: number,
        nowMs?: number,
      ): Promise<{ allowed: boolean; retryAfterSec: number }>;
      getLockoutRemainingSec(key: string, nowMs?: number): Promise<number>;
      recordFailure(
        key: string,
        thresholds: Array<{ attempts: number; lockMs: number }>,
        nowMs?: number,
      ): Promise<{ failures: number; lockedForSec: number }>;
      clearFailures(key: string): Promise<void>;
    };
  };
}

export type DriveFolderKind = 'raw' | 'retouch';

export type MediaTokenMode = 'preview' | 'download';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface DriveFolderTree {
  rootFolderId: string;
  rawFolderId: string;
  retouchFolderId: string;
  driveFolderUrl: string;
  folderName: string;
}

export interface StoredGalleryPhoto {
  id: string;
  filename: string;
  rawFilename: string;
  previewUrl: string;
  finalUrl: string;
  selected: boolean;
  tier: 'basic' | 'beauty_pro';
  tags: string[];
  note: string;
  driveFileId: string;
  folderType: DriveFolderKind;
  mimeType: string;
  sizeBytes: number;
  uploadedAtIso: string;
}

export interface ParsedPaymentWebhook {
  provider: 'sepay' | 'payos' | 'generic';
  bookingCode: string;
  amount: number;
  bankRef: string;
  kind: 'deposit' | 'balance';
  rawContent: string;
}
