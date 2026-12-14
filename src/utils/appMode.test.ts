import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeBuildMode,
  resolveAppModeConfig,
  resolveInitialRoute,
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
