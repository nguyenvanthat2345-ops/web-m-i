import assert from 'node:assert/strict';
import test from 'node:test';
import { SeasonThemeTokens } from '../types/studio';
import {
  DARKROOM_SURFACE_TOKENS,
  getUiUxFontScalePercent,
  getUiUxRadiusTokens,
  isLocalhostHostname,
  pickContrastText,
  resolveActiveThemeTokens,
  sanitizeUiUxConfig,
  UI_UX_VISUAL_PRESETS,
} from './uiUxHelpers';

const BASE_LIGHT_THEME: SeasonThemeTokens = {
  bgCanvas: '#F5F4F0',
  bgSurface: '#FFFFFF',
  bgSubtle: '#ECEAE3',
  inkPrimary: '#111111',
  inkSecondary: '#4B4A45',
  inkMuted: '#78766E',
  accentSeason: '#111111',
  accentSoft: 'rgba(17, 17, 17, 0.06)',
  accentOn: '#FFFFFF',
  motifLabel: 'Default Editorial',
};

test('sanitizeUiUxConfig falls back cleanly for invalid values and enforces string/list limits', () => {
  const cleaned = sanitizeUiUxConfig({
    themeMode: 'neon' as never,
    borderRadius: 'invalid' as never,
    accentOverride: 'not-a-hex',
    announcementText: 'A'.repeat(300),
    stickyNavbar: false,
    showProcessFaq: false,
    aiWidgetPosition: 'left',
    aiQuickPrompts: [
      '  Hỏi giá gói cá nhân  ',
      '',
      'X'.repeat(140),
      'Câu 3',
      'Câu 4',
      'Câu 5',
      'Câu 6',
      'Câu 7 vượt giới hạn',
    ],
  });

  assert.equal(cleaned.themeMode, 'light');
  assert.equal(cleaned.borderRadius, 'balanced');
  assert.equal(cleaned.accentOverride, '');
  assert.equal(cleaned.announcementText.length, 180);
  assert.equal(cleaned.stickyNavbar, false);
  assert.equal(cleaned.showProcessFaq, false);
  assert.equal(cleaned.aiWidgetPosition, 'left');
  assert.equal(cleaned.aiQuickPrompts.length, 6);
  assert.equal(cleaned.aiQuickPrompts[0], 'Hỏi giá gói cá nhân');
  assert.equal(cleaned.aiQuickPrompts[1].length, 90);
});

test('resolveActiveThemeTokens lifts near-black accent in Darkroom mode for readable contrast', () => {
  const darkUiUx = sanitizeUiUxConfig({
    themeMode: 'dark',
    accentOverride: '#111111',
  });

  const resolved = resolveActiveThemeTokens(BASE_LIGHT_THEME, darkUiUx);
  assert.equal(resolved.isDark, true);
  assert.equal(resolved.bgCanvas, DARKROOM_SURFACE_TOKENS.bgCanvas);
  assert.equal(resolved.inkPrimary, DARKROOM_SURFACE_TOKENS.inkPrimary);
  assert.equal(resolved.accentSeason, DARKROOM_SURFACE_TOKENS.defaultDarkAccent);
  assert.equal(resolved.accentOn, '#111111');

  const lightUiUx = sanitizeUiUxConfig({
    themeMode: 'light',
    accentOverride: '#1E3A5F',
  });
  const lightResolved = resolveActiveThemeTokens(BASE_LIGHT_THEME, lightUiUx);
  assert.equal(lightResolved.isDark, false);
  assert.equal(lightResolved.accentSeason, '#1E3A5F');
  assert.equal(lightResolved.accentOn, '#FFFFFF');
});

test('UI_UX_VISUAL_PRESETS provides 4 curated presets including Darkroom', () => {
  assert.equal(UI_UX_VISUAL_PRESETS.length, 4);
  assert.ok(UI_UX_VISUAL_PRESETS.some((preset) => preset.patch.themeMode === 'dark'));
});

test('pickContrastText selects crisp ink for bright accents and white for dark accents', () => {
  assert.equal(pickContrastText('#111111'), '#FFFFFF');
  assert.equal(pickContrastText('#8F1D2C'), '#FFFFFF');
  assert.equal(pickContrastText('#FACC15'), '#111111');
  assert.equal(pickContrastText('#F5F4F0'), '#111111');
});

test('getUiUxRadiusTokens and fontScale return distinct design presets', () => {
  assert.equal(getUiUxRadiusTokens('sharp').card, '6px');
  assert.equal(getUiUxRadiusTokens('soft').card, '24px');
  assert.equal(getUiUxFontScalePercent('sm'), '95%');
  assert.equal(getUiUxFontScalePercent('lg'), '106%');
});

test('isLocalhostHostname allows only local loopbacks and blocks remote production domains', () => {
  assert.equal(isLocalhostHostname('localhost'), true);
  assert.equal(isLocalhostHostname('127.0.0.1'), true);
  assert.equal(isLocalhostHostname('nostaldern-studio.onrender.com'), false);
  assert.equal(isLocalhostHostname('nostaldern.web.app'), false);
});
