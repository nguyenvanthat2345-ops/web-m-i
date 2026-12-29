import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PUBLIC_WEB_ORIGIN,
  isGoogleAdminPlatformHost,
  normalizeBuildMode,
  resolveAppModeConfig,
  resolveInitialRoute,
  resolvePublicWebOrigin,
  sanitizeRouteForMode,
} from './appMode';

test('normalizeBuildMode defaults production builds to public and dev to dev', () => {
  assert.equal(normalizeBuildMode(undefined, true), 'public');
  assert.equal(normalizeBuildMode('', true), 'public');
  assert.equal(normalizeBuildMode(undefined, false), 'dev');
  assert.equal(normalizeBuildMode('admin', true), 'admin');
  assert.equal(normalizeBuildMode('PUBLIC', false), 'public');
});

test('public build strictly blocks Admin even with ?mode=admin or ?view=admin query params', () => {
  const params = new URLSearchParams('mode=admin&view=admin');
  const config = resolveAppModeConfig('public', true, params);

  assert.equal(config.isPublicLocked, true);
  assert.equal(config.adminAllowed, false);
  assert.equal(config.isDesktopAdminShell, false);
  assert.equal(resolveInitialRoute(config, params), 'home');
  assert.equal(sanitizeRouteForMode('admin', config), 'home');
  assert.equal(sanitizeRouteForMode('chat', config), 'chat');
});

test('admin desktop build boots straight into Desktop Admin shell', () => {
  const config = resolveAppModeConfig('admin', true, new URLSearchParams());
  assert.equal(config.isPublicLocked, false);
  assert.equal(config.isDesktopAdminShell, true);
  assert.equal(config.adminAllowed, true);
  assert.equal(resolveInitialRoute(config, new URLSearchParams()), 'admin');
});

test('dev preview defaults to customer web with chat route and supports ?mode=admin preview', () => {
  const normal = resolveAppModeConfig('dev', false, new URLSearchParams('view=chat'));
  assert.equal(normal.isDesktopAdminShell, false);
  assert.equal(resolveInitialRoute(normal, new URLSearchParams('view=chat')), 'chat');

  const adminPreview = resolveAppModeConfig('dev', false, new URLSearchParams('mode=admin'));
  assert.equal(adminPreview.isDesktopAdminShell, true);
  assert.equal(resolveInitialRoute(adminPreview, new URLSearchParams('mode=admin')), 'admin');
});

test('hybrid cloud build serves public home by default and unlocks hidden Admin portal at /?mode=admin or /admin-studio', () => {
  const publicHome = resolveAppModeConfig('hybrid', true, new URLSearchParams(), '/');
  assert.equal(publicHome.buildMode, 'hybrid');
  assert.equal(publicHome.isDesktopAdminShell, false);
  assert.equal(resolveInitialRoute(publicHome, new URLSearchParams(), '/'), 'home');

  const viaQuery = resolveAppModeConfig('hybrid', true, new URLSearchParams('mode=admin'), '/');
  assert.equal(viaQuery.isDesktopAdminShell, true);
  assert.equal(resolveInitialRoute(viaQuery, new URLSearchParams('mode=admin'), '/'), 'admin');

  const viaPath = resolveAppModeConfig('hybrid', true, new URLSearchParams(), '/admin-studio');
  assert.equal(viaPath.isDesktopAdminShell, true);
  assert.equal(resolveInitialRoute(viaPath, new URLSearchParams(), '/admin-studio'), 'admin');
});

test('Google platform hosts always boot straight into Admin Studio while Render stays public customer web', () => {
  const googleDevHost = 'ais-dev-kystg4c7zdg76sjxdwej65-1025333949761.asia-southeast1.run.app';
  const googlePreHost = 'ais-pre-kystg4c7zdg76sjxdwej65-1025333949761.asia-southeast1.run.app';
  const firebaseHost = 'nostaldern-drive.web.app';
  const renderHost = 'nostaldern-studio.onrender.com';

  assert.equal(isGoogleAdminPlatformHost(googleDevHost), true);
  assert.equal(isGoogleAdminPlatformHost(googlePreHost), true);
  assert.equal(isGoogleAdminPlatformHost(firebaseHost), true);
  assert.equal(isGoogleAdminPlatformHost(renderHost), false);

  const googleCfg = resolveAppModeConfig('public', true, new URLSearchParams(), '/', googlePreHost);
  assert.equal(googleCfg.isDesktopAdminShell, true);
  assert.equal(googleCfg.adminAllowed, true);
  assert.equal(resolveInitialRoute(googleCfg, new URLSearchParams(), '/'), 'admin');

  const renderCfg = resolveAppModeConfig('hybrid', true, new URLSearchParams(), '/', renderHost);
  assert.equal(renderCfg.isDesktopAdminShell, false);
  assert.equal(resolveInitialRoute(renderCfg, new URLSearchParams(), '/'), 'home');
});

test('resolvePublicWebOrigin prefers env config, skips localhost/admin hosts, and falls back cleanly', () => {
  assert.equal(
    resolvePublicWebOrigin('https://custom.nostaldern.vn/', 'http://localhost:3000', 'localhost'),
    'https://custom.nostaldern.vn',
  );
  assert.equal(
    resolvePublicWebOrigin(undefined, 'http://localhost:3000', 'localhost'),
    DEFAULT_PUBLIC_WEB_ORIGIN,
  );
  assert.equal(
    resolvePublicWebOrigin(undefined, 'https://nostaldern-drive.web.app', 'nostaldern-drive.web.app'),
    DEFAULT_PUBLIC_WEB_ORIGIN,
  );
  assert.equal(
    resolvePublicWebOrigin(
      undefined,
      'https://nostaldern-studio.onrender.com',
      'nostaldern-studio.onrender.com',
    ),
    'https://nostaldern-studio.onrender.com',
  );
  assert.equal(
    resolvePublicWebOrigin('javascript:alert(1)', 'http://127.0.0.1:3100', '127.0.0.1'),
    DEFAULT_PUBLIC_WEB_ORIGIN,
  );
});
