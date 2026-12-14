export type AppBuildMode = 'public' | 'admin' | 'hybrid' | 'dev';
export type AppViewRoute = 'home' | 'gallery' | 'chat' | 'admin';

export interface AppModeConfig {
  buildMode: AppBuildMode;
  isPublicLocked: boolean;
  isDesktopAdminShell: boolean;
  adminAllowed: boolean;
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
): AppModeConfig {
  const buildMode = normalizeBuildMode(rawMode, isProd);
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
