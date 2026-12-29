import { isLocalhostHostname } from './uiUxHelpers';

export const DEFAULT_PUBLIC_WEB_ORIGIN = 'https://nostaldern-studio.onrender.com';

export type AppBuildMode = 'public' | 'admin' | 'hybrid' | 'dev';
export type AppViewRoute = 'home' | 'gallery' | 'chat' | 'admin';

function normalizeOriginUrl(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Resolves the customer-facing public website origin for QR codes and share links.
 * Priority: explicit `VITE_PUBLIC_WEB_URL` env -> current non-localhost/non-admin-platform origin -> `DEFAULT_PUBLIC_WEB_ORIGIN`.
 */
export function resolvePublicWebOrigin(
  envPublicUrl?: string,
  runtimeOrigin?: string,
  runtimeHostname?: string,
): string {
  const configured = normalizeOriginUrl(envPublicUrl);
  if (configured) return configured;

  const currentOrigin = normalizeOriginUrl(runtimeOrigin);
  if (currentOrigin) {
    let host = (runtimeHostname || '').trim();
    if (!host) {
      try {
        host = new URL(currentOrigin).hostname;
      } catch {
        host = '';
      }
    }
    if (host && !isLocalhostHostname(host) && !isGoogleAdminPlatformHost(host)) {
      return currentOrigin;
    }
  }

  return DEFAULT_PUBLIC_WEB_ORIGIN;
}

export function getPublicWebOrigin(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_PUBLIC_WEB_URL as string | undefined)
      : undefined;
  const runtimeOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
  const runtimeHostname = typeof window !== 'undefined' ? window.location.hostname : undefined;
  return resolvePublicWebOrigin(envUrl, runtimeOrigin, runtimeHostname);
}

export interface AppModeConfig {
  buildMode: AppBuildMode;
  isPublicLocked: boolean;
  isDesktopAdminShell: boolean;
  adminAllowed: boolean;
}

/**
 * Returns true when running on Google's hosted platform for this studio
 * (Google AI Studio / Cloud Run preview & shared URLs, or Firebase Hosting).
 * Those origins boot straight into Nostaldern Admin Studio (still gated by verified owner Gmail),
 * while Render (`nostaldern-studio.onrender.com`) remains the public customer website.
 */
export function isGoogleAdminPlatformHost(hostname?: string): boolean {
  const host = (hostname || '').trim().toLowerCase();
  if (!host) return false;
  return (
    host === 'nostaldern-drive.web.app' ||
    host === 'nostaldern-drive.firebaseapp.com' ||
    /^ais-(?:dev|pre)-[a-z0-9.-]+\.run\.app$/i.test(host) ||
    host.endsWith('.aistudio.google.com')
  );
}

/**
 * Normalizes build mode from Vite env. Production builds default strictly to 'public'
 * unless explicitly built/run with `--mode admin` (VITE_APP_MODE='admin') or
 * unified cloud hosting (`VITE_APP_MODE='hybrid'`, where Admin is hidden from customer UI
 * and gated behind verified Google Admin authentication at /?mode=admin or /admin-studio).
 */
export function normalizeBuildMode(rawMode: string | undefined, isProd: boolean): AppBuildMode {
  const cleaned = (rawMode || '').trim().toLowerCase();
  if (cleaned === 'admin') return 'admin';
  if (cleaned === 'hybrid') return 'hybrid';
  if (cleaned === 'public') return 'public';
  if (cleaned === 'dev') return 'dev';
  return isProd ? 'public' : 'dev';
}

function isAdminPortalRequested(searchParams?: URLSearchParams, pathname?: string): boolean {
  const queryMode = (searchParams?.get('mode') || '').trim().toLowerCase();
  const queryView = (searchParams?.get('view') || '').trim().toLowerCase();
  const normalizedPath = (pathname || '').trim().toLowerCase().replace(/\/+$/, '');
  return (
    queryMode === 'admin' ||
    queryView === 'admin' ||
    normalizedPath === '/admin-studio' ||
    normalizedPath === '/admin'
  );
}

export function resolveAppModeConfig(
  rawMode: string | undefined,
  isProd: boolean,
  searchParams?: URLSearchParams,
  pathname?: string,
  hostname?: string,
): AppModeConfig {
  const buildMode = normalizeBuildMode(rawMode, isProd);

  // On Google's platform (AI Studio / Cloud Run / Firebase Hosting), always open Admin Studio by default
  // unless explicitly overridden to a locked public build with ?mode=public.
  const forcePublicParam = (searchParams?.get('mode') || '').trim().toLowerCase() === 'public';
  if (isGoogleAdminPlatformHost(hostname) && !forcePublicParam) {
    return {
      buildMode: buildMode === 'public' ? 'hybrid' : buildMode,
      isPublicLocked: false,
      isDesktopAdminShell: true,
      adminAllowed: true,
    };
  }

  if (buildMode === 'public') {
    return {
      buildMode: 'public',
      isPublicLocked: true,
      isDesktopAdminShell: false,
      adminAllowed: false,
    };
  }

  if (buildMode === 'admin') {
    return {
      buildMode: 'admin',
      isPublicLocked: false,
      isDesktopAdminShell: true,
      adminAllowed: true,
    };
  }

  const requestedAdminPortal = isAdminPortalRequested(searchParams, pathname);

  return {
    buildMode,
    isPublicLocked: false,
    isDesktopAdminShell: requestedAdminPortal,
    adminAllowed: true,
  };
}

export function sanitizeRouteForMode(route: AppViewRoute, config: AppModeConfig): AppViewRoute {
  if (route === 'admin' && !config.adminAllowed) {
    return 'home';
  }
  return route;
}

export function resolveInitialRoute(
  config: AppModeConfig,
  searchParams?: URLSearchParams,
  pathname?: string,
): AppViewRoute {
  const view = (searchParams?.get('view') || '').trim().toLowerCase();

  if (config.isDesktopAdminShell && view !== 'home' && view !== 'gallery' && view !== 'chat') {
    return 'admin';
  }

  if (view === 'gallery') return 'gallery';
  if (view === 'chat') return 'chat';
  if (isAdminPortalRequested(searchParams, pathname) && config.adminAllowed) {
    return 'admin';
  }
  return 'home';
}
