import { DEFAULT_UI_UX_CONFIG } from '../data/catalog';
import { SeasonThemeTokens, UiUxConfig } from '../types/studio';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(value: string | undefined | null): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value.trim());
}

/**
 * Computes relative luminance (0..1) of a 6-digit hex color.
 */
function hexLuminance(hex: string): number {
  if (!isValidHexColor(hex)) return 0;
  const clean = hex.trim().slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Computes a high-contrast foreground color (#111111 or #FFFFFF) for a given 6-digit hex background.
 */
export function pickContrastText(hex: string): '#111111' | '#FFFFFF' {
  if (!isValidHexColor(hex)) return '#FFFFFF';
  return hexLuminance(hex) > 0.42 ? '#111111' : '#FFFFFF';
}

/**
 * Builds a subtle tinted rgba background from a 6-digit hex color.
 */
export function hexToSoftTint(hex: string, alpha = 0.08): string {
  if (!isValidHexColor(hex)) return 'rgba(17, 17, 17, 0.06)';
  const clean = hex.trim().slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const DARKROOM_SURFACE_TOKENS = {
  bgCanvas: '#09090B',
  bgSurface: '#131317',
  bgSubtle: '#1D1D23',
  inkPrimary: '#F5F4F0',
  inkSecondary: '#C6C4BC',
  inkMuted: '#8F8E87',
  defaultDarkAccent: '#F2B705',
};

/**
 * Resolves the effective surface, ink, and accent CSS tokens for both Light and Darkroom modes
 * while preserving WCAG AA contrast on dark surfaces.
 */
export function resolveActiveThemeTokens(
  campaignTheme: SeasonThemeTokens,
  uiUx: UiUxConfig,
): {
  isDark: boolean;
  bgCanvas: string;
  bgSurface: string;
  bgSubtle: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  accentSeason: string;
  accentSoft: string;
  accentOn: string;
} {
  const isDark = uiUx.themeMode === 'dark';
  const hasOverride = isValidHexColor(uiUx.accentOverride);
  let accentSeason = hasOverride ? uiUx.accentOverride : campaignTheme.accentSeason;

  // On darkroom backgrounds, lift near-black accents to crisp warm darkroom gold for readable contrast
  if (isDark && isValidHexColor(accentSeason) && hexLuminance(accentSeason) < 0.06) {
    accentSeason = DARKROOM_SURFACE_TOKENS.defaultDarkAccent;
  }

  const accentOn = isValidHexColor(accentSeason)
    ? pickContrastText(accentSeason)
    : campaignTheme.accentOn;
  const accentSoft = isValidHexColor(accentSeason)
    ? hexToSoftTint(accentSeason, isDark ? 0.16 : 0.08)
    : campaignTheme.accentSoft;

  if (isDark) {
    return {
      isDark: true,
      bgCanvas: DARKROOM_SURFACE_TOKENS.bgCanvas,
      bgSurface: DARKROOM_SURFACE_TOKENS.bgSurface,
      bgSubtle: DARKROOM_SURFACE_TOKENS.bgSubtle,
      inkPrimary: DARKROOM_SURFACE_TOKENS.inkPrimary,
      inkSecondary: DARKROOM_SURFACE_TOKENS.inkSecondary,
      inkMuted: DARKROOM_SURFACE_TOKENS.inkMuted,
      accentSeason,
      accentSoft,
      accentOn,
    };
  }

  return {
    isDark: false,
    bgCanvas: campaignTheme.bgCanvas,
    bgSurface: campaignTheme.bgSurface,
    bgSubtle: campaignTheme.bgSubtle,
    inkPrimary: campaignTheme.inkPrimary,
    inkSecondary: campaignTheme.inkSecondary,
    inkMuted: campaignTheme.inkMuted,
    accentSeason,
    accentSoft,
    accentOn,
  };
}

export function sanitizeUiUxConfig(raw?: Partial<UiUxConfig> | null): UiUxConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cleanedPrompts = Array.isArray(src.aiQuickPrompts)
    ? src.aiQuickPrompts
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim().slice(0, 90))
        .filter((item) => item.length > 0)
        .slice(0, 6)
    : DEFAULT_UI_UX_CONFIG.aiQuickPrompts;

  return {
    themeMode: src.themeMode === 'dark' || src.themeMode === 'light' ? src.themeMode : DEFAULT_UI_UX_CONFIG.themeMode,
    borderRadius:
      src.borderRadius === 'sharp' || src.borderRadius === 'soft' || src.borderRadius === 'balanced'
        ? src.borderRadius
        : DEFAULT_UI_UX_CONFIG.borderRadius,
    spacingDensity:
      src.spacingDensity === 'compact' ||
      src.spacingDensity === 'airy' ||
      src.spacingDensity === 'comfortable'
        ? src.spacingDensity
        : DEFAULT_UI_UX_CONFIG.spacingDensity,
    heroLayout:
      src.heroLayout === 'reversed' || src.heroLayout === 'centered' || src.heroLayout === 'split'
        ? src.heroLayout
        : DEFAULT_UI_UX_CONFIG.heroLayout,
    buttonStyle:
      src.buttonStyle === 'outline' || src.buttonStyle === 'pill' || src.buttonStyle === 'solid'
        ? src.buttonStyle
        : DEFAULT_UI_UX_CONFIG.buttonStyle,
    fontScale:
      src.fontScale === 'sm' || src.fontScale === 'lg' || src.fontScale === 'md'
        ? src.fontScale
        : DEFAULT_UI_UX_CONFIG.fontScale,
    accentOverride: isValidHexColor(src.accentOverride) ? src.accentOverride.trim().toUpperCase() : '',
    stickyNavbar:
      typeof src.stickyNavbar === 'boolean' ? src.stickyNavbar : DEFAULT_UI_UX_CONFIG.stickyNavbar,
    showHighlightsStrip:
      typeof src.showHighlightsStrip === 'boolean'
        ? src.showHighlightsStrip
        : DEFAULT_UI_UX_CONFIG.showHighlightsStrip,
    showProcessFaq:
      typeof src.showProcessFaq === 'boolean'
        ? src.showProcessFaq
        : DEFAULT_UI_UX_CONFIG.showProcessFaq,
    showMobileQuickBar:
      typeof src.showMobileQuickBar === 'boolean'
        ? src.showMobileQuickBar
        : DEFAULT_UI_UX_CONFIG.showMobileQuickBar,
    showAiWidget:
      typeof src.showAiWidget === 'boolean' ? src.showAiWidget : DEFAULT_UI_UX_CONFIG.showAiWidget,
    aiWidgetPosition:
      src.aiWidgetPosition === 'left' || src.aiWidgetPosition === 'right'
        ? src.aiWidgetPosition
        : DEFAULT_UI_UX_CONFIG.aiWidgetPosition,
    aiGreetingOverride:
      typeof src.aiGreetingOverride === 'string' ? src.aiGreetingOverride.slice(0, 260) : '',
    aiQuickPrompts: cleanedPrompts.length > 0 ? cleanedPrompts : DEFAULT_UI_UX_CONFIG.aiQuickPrompts,
    announcementEnabled:
      typeof src.announcementEnabled === 'boolean'
        ? src.announcementEnabled
        : DEFAULT_UI_UX_CONFIG.announcementEnabled,
    announcementText:
      typeof src.announcementText === 'string'
        ? src.announcementText.slice(0, 180)
        : DEFAULT_UI_UX_CONFIG.announcementText,
    reducedMotion:
      typeof src.reducedMotion === 'boolean'
        ? src.reducedMotion
        : DEFAULT_UI_UX_CONFIG.reducedMotion,
  };
}

export function getUiUxRadiusTokens(borderRadius: UiUxConfig['borderRadius']): {
  card: string;
  control: string;
  button: string;
} {
  if (borderRadius === 'sharp') {
    return { card: '6px', control: '4px', button: '4px' };
  }
  if (borderRadius === 'soft') {
    return { card: '24px', control: '16px', button: '16px' };
  }
  return { card: '16px', control: '12px', button: '12px' };
}

export function getUiUxFontScalePercent(fontScale: UiUxConfig['fontScale']): string {
  if (fontScale === 'sm') return '95%';
  if (fontScale === 'lg') return '106%';
  return '100%';
}

export function isLocalhostHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1' || clean === '[::1]';
}

export const CURATED_ACCENT_SWATCHES: { label: string; hex: string }[] = [
  { label: 'Theo mùa lễ', hex: '' },
  { label: 'Đen tối giản', hex: '#111111' },
  { label: 'Vàng Darkroom', hex: '#F2B705' },
  { label: 'Đỏ rượu vang', hex: '#8F1D2C' },
  { label: 'Xanh rêu film', hex: '#1F4E3D' },
  { label: 'Xanh mực cổ điển', hex: '#1E3A5F' },
  { label: 'Nâu cà phê', hex: '#5C3A21' },
  { label: 'Cam đất Kodak', hex: '#B44B1E' },
];

export interface UiUxVisualPreset {
  id: string;
  name: string;
  subtitle: string;
  swatchBg: string;
  swatchAccent: string;
  heroHeadingFont: 'editorial' | 'sans';
  patch: Partial<UiUxConfig>;
}

export const UI_UX_VISUAL_PRESETS: UiUxVisualPreset[] = [
  {
    id: 'editorial-paper',
    name: 'Giấy Ấm Editorial',
    subtitle: 'Sáng tối giản · Serif · Nút đậm đặc',
    swatchBg: '#F5F4F0',
    swatchAccent: '#111111',
    heroHeadingFont: 'editorial',
    patch: {
      themeMode: 'light',
      borderRadius: 'balanced',
      spacingDensity: 'comfortable',
      heroLayout: 'split',
      buttonStyle: 'solid',
      accentOverride: '',
    },
  },
  {
    id: 'darkroom-monochrome',
    name: 'Phòng Tối Darkroom',
    subtitle: 'Nền đen sâu · Điểm nhấn vàng Leica · Vuông nét',
    swatchBg: '#09090B',
    swatchAccent: '#F2B705',
    heroHeadingFont: 'editorial',
    patch: {
      themeMode: 'dark',
      borderRadius: 'sharp',
      spacingDensity: 'comfortable',
      heroLayout: 'split',
      buttonStyle: 'solid',
      accentOverride: '#F2B705',
    },
  },
  {
    id: 'youth-daylight',
    name: 'Sáng Sạch Thanh Xuân',
    subtitle: 'Chữ hiện đại · Bo mềm · Xanh mực cổ điển',
    swatchBg: '#FAF9F6',
    swatchAccent: '#1E3A5F',
    heroHeadingFont: 'sans',
    patch: {
      themeMode: 'light',
      borderRadius: 'soft',
      spacingDensity: 'airy',
      heroLayout: 'split',
      buttonStyle: 'pill',
      accentOverride: '#1E3A5F',
    },
  },
  {
    id: 'kodak-film',
    name: 'Phim Nhựa Cổ Điển',
    subtitle: 'Ảnh trái · Chữ phải · Cam đất Kodak viền nét',
    swatchBg: '#F5F4F0',
    swatchAccent: '#B44B1E',
    heroHeadingFont: 'editorial',
    patch: {
      themeMode: 'light',
      borderRadius: 'balanced',
      spacingDensity: 'comfortable',
      heroLayout: 'reversed',
      buttonStyle: 'outline',
      accentOverride: '#B44B1E',
    },
  },
];
