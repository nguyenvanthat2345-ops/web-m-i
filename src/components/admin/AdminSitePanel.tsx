import {
  Bot,
  LayoutGrid,
  Megaphone,
  Moon,
  PauseCircle,
  RotateCcw,
  Sliders,
  Sparkles,
  Sun,
  Type,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  BRAND_LOGO_URL,
  DEFAULT_NOSTA_QUICK_PROMPTS,
  DEFAULT_SITE_CONTENT,
  DEFAULT_UI_UX_CONFIG,
} from '../../data/catalog';
import { SeasonalCampaign, SiteContent, UiUxConfig } from '../../types/studio';
import { compressImageFile } from '../../utils/mediaHelper';
import {
  CURATED_ACCENT_SWATCHES,
  getUiUxRadiusTokens,
  resolveActiveThemeTokens,
  sanitizeUiUxConfig,
  UI_UX_VISUAL_PRESETS,
} from '../../utils/uiUxHelpers';

interface AdminSitePanelProps {
  siteContent: SiteContent;
  activeCampaign: SeasonalCampaign;
  onUpdateSiteContent: (next: SiteContent) => void;
  onUpdateCampaign: (next: SeasonalCampaign) => void;
}

export function AdminSitePanel({
  siteContent,
  activeCampaign,
  onUpdateSiteContent,
  onUpdateCampaign,
}: AdminSitePanelProps) {
  const uiUx = sanitizeUiUxConfig(siteContent.uiUx);

  const updateField = <K extends keyof SiteContent>(key: K, value: SiteContent[K]) => {
    onUpdateSiteContent({ ...siteContent, [key]: value });
  };

  const updateUiUx = <K extends keyof UiUxConfig>(key: K, value: UiUxConfig[K]) => {
    onUpdateSiteContent({
      ...siteContent,
      uiUx: {
        ...uiUx,
        [key]: value,
      },
    });
  };

  const handleLogoUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 512, 0.9);
      updateField('logoUrl', compressed);
    } catch {
      // Ignore invalid image file
    }
  };

  const headingFont = siteContent.heroHeadingFont ?? 'editorial';
  const headingSize = siteContent.heroHeadingSize ?? 'default';
  const previewTheme = resolveActiveThemeTokens(activeCampaign.theme, uiUx);
  const previewAccent = previewTheme.accentSeason;
  const previewAccentText = previewTheme.accentOn;
  const previewBorderColor = previewTheme.isDark
    ? 'rgba(255, 255, 255, 0.14)'
    : 'rgba(17, 17, 17, 0.12)';
  const previewRadius = getUiUxRadiusTokens(uiUx.borderRadius);

  const applyVisualPreset = (presetId: string) => {
    const preset = UI_UX_VISUAL_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    onUpdateSiteContent({
      ...siteContent,
      heroHeadingFont: preset.heroHeadingFont,
      uiUx: {
        ...uiUx,
        ...preset.patch,
      },
    });
  };

  const promptsSerialized = uiUx.aiQuickPrompts.join('\n');
  const [promptsDraft, setPromptsDraft] = useState(promptsSerialized);

  useEffect(() => {
    setPromptsDraft(promptsSerialized);
  }, [promptsSerialized]);

  return (
    <div className="space-y-8">
      {/* 0. Comprehensive UI & UX Studio Customizer */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <p className="font-mono-num text-[11px] font-semibold text-season">
              Quyền chỉnh Giao diện (UI) &amp; Trải nghiệm người dùng (UX) · Áp dụng tức thì
            </p>
            <h2 className="mt-1 flex items-center gap-2 text-lg font-semibold text-ink">
              <Sliders className="h-4 w-4 text-season" />
              0. Bảng điều khiển UI &amp; UX toàn trang
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              Đổi 1 chạm giữa giao diện Sáng / Phòng tối Darkroom, 4 bộ phong cách sẵn có, bố cục
              Hero, bo góc thẻ, màu nhấn thương hiệu và câu gợi ý cho Trợ lý AI Nosta.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setPromptsDraft(DEFAULT_UI_UX_CONFIG.aiQuickPrompts.join('\n'));
              updateField('uiUx', { ...DEFAULT_UI_UX_CONFIG });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs font-semibold text-ink hover:bg-subtle"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Đặt lại UI/UX mặc định
          </button>
        </div>

        {/* 1-Click Curated Visual Presets */}
        <div className="mt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
              <Sparkles className="h-3.5 w-3.5 text-season" />
              Bộ phong cách 1 chạm (Visual Presets)
            </p>
            <span className="text-[11px] text-ink-muted">
              Áp dụng đồng bộ nền Sáng/Tối, font chữ, bo góc và màu nhấn
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {UI_UX_VISUAL_PRESETS.map((preset) => {
              const isSelected =
                uiUx.themeMode === preset.patch.themeMode &&
                uiUx.borderRadius === preset.patch.borderRadius &&
                uiUx.heroLayout === preset.patch.heroLayout &&
                uiUx.buttonStyle === preset.patch.buttonStyle &&
                uiUx.accentOverride.toUpperCase() === (preset.patch.accentOverride ?? '').toUpperCase();
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyVisualPreset(preset.id)}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition-colors ${
                    isSelected
                      ? 'border-season bg-season-soft'
                      : 'border-hairline bg-canvas hover:border-season/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">{preset.name}</span>
                    <span className="flex items-center gap-1" aria-hidden="true">
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-hairline"
                        style={{ backgroundColor: preset.swatchBg }}
                      />
                      <span
                        className="h-3.5 w-3.5 rounded-full border border-hairline"
                        style={{ backgroundColor: preset.swatchAccent }}
                      />
                    </span>
                  </div>
                  <span className="mt-1 text-[11px] leading-snug text-ink-muted">
                    {preset.subtitle}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Interactive Mini UI/UX Preview */}
        <div className="mt-5 rounded-xl border border-hairline bg-canvas p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
            <span className="font-mono-num text-[11px] font-semibold text-ink-muted">
              XEM TRƯỚC · {previewTheme.isDark ? 'DARKROOM' : 'SÁNG'} ·{' '}
              {uiUx.heroLayout.toUpperCase()} · {uiUx.borderRadius.toUpperCase()} ·{' '}
              {uiUx.buttonStyle.toUpperCase()}
            </span>
            <span className="font-mono-num text-[11px] text-ink-muted">
              Màu nhấn hiệu lực: {previewAccent}
            </span>
          </div>

          <div
            className="overflow-hidden border"
            style={{
              borderRadius: previewRadius.card,
              backgroundColor: previewTheme.bgSurface,
              borderColor: previewBorderColor,
              color: previewTheme.inkPrimary,
            }}
          >
            {uiUx.announcementEnabled && uiUx.announcementText.trim() && (
              <div
                className="px-3 py-1.5 text-center text-[11px] font-medium"
                style={{ backgroundColor: previewAccent, color: previewAccentText }}
              >
                {uiUx.announcementText}
              </div>
            )}
            <div
              className="flex items-center justify-between border-b px-3.5 py-2 text-[11px]"
              style={{ borderColor: previewBorderColor }}
            >
              <span className="font-mono-num font-bold" style={{ color: previewTheme.inkPrimary }}>
                {siteContent.brandName}
              </span>
              <span style={{ color: previewTheme.inkMuted }}>
                Menu: {uiUx.stickyNavbar ? 'Ghim cố định' : 'Cuộn theo trang'}
              </span>
            </div>
            <div
              className={`grid gap-3 p-4 ${
                uiUx.heroLayout === 'centered'
                  ? 'grid-cols-1 text-center'
                  : 'grid-cols-1 sm:grid-cols-12'
              }`}
              style={{ backgroundColor: previewTheme.bgCanvas }}
            >
              <div
                className={`${
                  uiUx.heroLayout === 'centered'
                    ? 'mx-auto max-w-md'
                    : uiUx.heroLayout === 'reversed'
                      ? 'sm:order-2 sm:col-span-7'
                      : 'sm:col-span-7'
                }`}
              >
                <p className="font-mono-num text-[10px]" style={{ color: previewAccent }}>
                  {activeCampaign.shortName}
                </p>
                <p
                  className={`mt-1 text-sm font-semibold ${
                    headingFont === 'sans' ? 'font-sans' : 'font-editorial'
                  }`}
                  style={{ color: previewTheme.inkPrimary }}
                >
                  {activeCampaign.headline}
                </p>
                <div
                  className={`mt-3 flex flex-wrap gap-2 ${
                    uiUx.heroLayout === 'centered' ? 'justify-center' : ''
                  }`}
                >
                  <span
                    className="inline-flex items-center px-3 py-1.5 text-[11px] font-semibold"
                    style={{
                      borderRadius: uiUx.buttonStyle === 'pill' ? '9999px' : previewRadius.button,
                      backgroundColor:
                        uiUx.buttonStyle === 'outline' ? 'transparent' : previewAccent,
                      color: uiUx.buttonStyle === 'outline' ? previewAccent : previewAccentText,
                      border: `1.5px solid ${previewAccent}`,
                    }}
                  >
                    {siteContent.heroPrimaryCta?.trim() || 'Đặt lịch & Tính báo giá'}
                  </span>
                  <span
                    className="inline-flex items-center border px-3 py-1.5 text-[11px] font-medium"
                    style={{
                      borderRadius: uiUx.buttonStyle === 'pill' ? '9999px' : previewRadius.button,
                      borderColor: previewBorderColor,
                      backgroundColor: previewTheme.bgSurface,
                      color: previewTheme.inkPrimary,
                    }}
                  >
                    {siteContent.heroSecondaryCta?.trim() || 'Vào Gallery nhận ảnh'}
                  </span>
                </div>
              </div>
              {uiUx.heroLayout !== 'centered' && (
                <div
                  className={`flex min-h-[76px] items-center justify-center border text-[11px] ${
                    uiUx.heroLayout === 'reversed' ? 'sm:order-1 sm:col-span-5' : 'sm:col-span-5'
                  }`}
                  style={{
                    borderRadius: previewRadius.control,
                    borderColor: previewBorderColor,
                    backgroundColor: previewTheme.bgSubtle,
                    color: previewTheme.inkMuted,
                  }}
                >
                  Khung ảnh Hero ({uiUx.spacingDensity})
                </div>
              )}
            </div>
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-t px-3.5 py-2 text-[10px]"
              style={{
                borderColor: previewBorderColor,
                backgroundColor: previewTheme.bgSurface,
                color: previewTheme.inkMuted,
              }}
            >
              <span>
                4 ô nổi bật: {uiUx.showHighlightsStrip ? 'Hiện' : 'Ẩn'} · Quy trình &amp; FAQ:{' '}
                {uiUx.showProcessFaq ? 'Hiện' : 'Ẩn'} · Portfolio:{' '}
                {siteContent.showPortfolio !== false ? 'Hiện' : 'Ẩn'}
              </span>
              <span>
                AI Nosta:{' '}
                {uiUx.showAiWidget
                  ? uiUx.aiWidgetPosition === 'left'
                    ? 'Góc trái'
                    : 'Góc phải'
                  : 'Đang ẩn'}
              </span>
            </div>
          </div>
        </div>

        {/* Group A: Layout, Shape, Typography & Accent Color (UI) */}
        <div className="mt-6 space-y-5">
          <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
            <LayoutGrid className="h-3.5 w-3.5 text-season" />
            A. Chế độ nền, bố cục, hình khối &amp; màu nhấn (UI)
          </p>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Light / Darkroom Surface Theme Toggle */}
            <div className="md:col-span-2">
              <p className="text-xs font-medium text-ink-secondary">
                Chế độ màu nền tổng thể (áp dụng toàn trang khách &amp; tự nâng độ tương phản chữ)
              </p>
              <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => updateUiUx('themeMode', 'light')}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors ${
                    uiUx.themeMode === 'light'
                      ? 'border-season bg-season'
                      : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                  }`}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    <Sun className="h-4 w-4" />
                    Giấy Ấm Sáng (Light Editorial)
                  </span>
                  <span className="font-mono-num text-[10px] opacity-80">#F5F4F0</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateUiUx('themeMode', 'dark')}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors ${
                    uiUx.themeMode === 'dark'
                      ? 'border-season bg-season'
                      : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                  }`}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    <Moon className="h-4 w-4" />
                    Phòng Tối Darkroom (Dark Studio)
                  </span>
                  <span className="font-mono-num text-[10px] opacity-80">#09090B</span>
                </button>
              </div>
            </div>
            {/* Hero Layout */}
            <div>
              <p className="text-xs font-medium text-ink-secondary">Bố cục phần mở đầu (Hero)</p>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'split', label: 'Chữ · Ảnh' },
                    { id: 'reversed', label: 'Ảnh · Chữ' },
                    { id: 'centered', label: 'Căn giữa' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateUiUx('heroLayout', opt.id)}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      uiUx.heroLayout === opt.id
                        ? 'border-season bg-season'
                        : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Border Radius */}
            <div>
              <p className="text-xs font-medium text-ink-secondary">Độ bo góc thẻ &amp; khung ảnh</p>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'sharp', label: 'Vuông nét' },
                    { id: 'balanced', label: 'Cân bằng' },
                    { id: 'soft', label: 'Bo mềm' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateUiUx('borderRadius', opt.id)}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      uiUx.borderRadius === opt.id
                        ? 'border-season bg-season'
                        : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Button Style */}
            <div>
              <p className="text-xs font-medium text-ink-secondary">Phong cách nút bấm chính (CTA)</p>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'solid', label: 'Đậm đặc' },
                    { id: 'outline', label: 'Viền nét' },
                    { id: 'pill', label: 'Bo tròn' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateUiUx('buttonStyle', opt.id)}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      uiUx.buttonStyle === opt.id
                        ? 'border-season bg-season'
                        : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Spacing Density */}
            <div>
              <p className="text-xs font-medium text-ink-secondary">Khoảng thoáng &amp; mật độ trang</p>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'compact', label: 'Gọn gàng' },
                    { id: 'comfortable', label: 'Cân đối' },
                    { id: 'airy', label: 'Thoáng rộng' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateUiUx('spacingDensity', opt.id)}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      uiUx.spacingDensity === opt.id
                        ? 'border-season bg-season'
                        : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Global Font Scale */}
            <div>
              <p className="text-xs font-medium text-ink-secondary">Cỡ chữ toàn website</p>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'sm', label: 'Gọn (95%)' },
                    { id: 'md', label: 'Chuẩn (100%)' },
                    { id: 'lg', label: 'Lớn (106%)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateUiUx('fontScale', opt.id)}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      uiUx.fontScale === opt.id
                        ? 'border-season bg-season'
                        : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Brand Accent Color Override */}
            <div>
              <p className="text-xs font-medium text-ink-secondary">
                Màu nhấn chủ đạo (tự tính tương phản chữ sáng/tối)
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                {CURATED_ACCENT_SWATCHES.map((swatch) => {
                  const selected = uiUx.accentOverride.toUpperCase() === swatch.hex.toUpperCase();
                  return (
                    <button
                      key={swatch.label}
                      type="button"
                      title={swatch.label}
                      onClick={() => updateUiUx('accentOverride', swatch.hex)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'border-strong bg-subtle font-semibold text-ink'
                          : 'border-hairline bg-canvas text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {swatch.hex ? (
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-black/20"
                          style={{ backgroundColor: swatch.hex }}
                          aria-hidden="true"
                        />
                      ) : (
                        <Sparkles className="h-3 w-3 text-season" />
                      )}
                      <span>{swatch.label}</span>
                    </button>
                  );
                })}
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] font-medium text-ink">
                  <input
                    type="color"
                    aria-label="Chọn mã màu nhấn tùy ý"
                    value={previewAccent}
                    onChange={(e) => updateUiUx('accentOverride', e.target.value.toUpperCase())}
                    className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span>Tự chọn</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Group B: Navigation, Announcement & Section Toggles (UX) */}
        <div className="mt-6 space-y-4 border-t border-hairline pt-5">
          <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
            <Megaphone className="h-3.5 w-3.5 text-season" />
            B. Điều hướng, thông báo &amp; bật/tắt khối nội dung (UX)
          </p>

          <div className="rounded-xl border border-hairline bg-canvas p-4">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-ink">
                  Bật thanh thông báo nổi trên cùng (Announcement Bar)
                </p>
                <p className="text-[11px] text-ink-muted">
                  Dùng để thông báo ưu đãi mới, mở lịch cuối tuần hoặc lưu ý nhanh cho khách.
                </p>
              </div>
              <input
                type="checkbox"
                checked={uiUx.announcementEnabled}
                onChange={(e) => updateUiUx('announcementEnabled', e.target.checked)}
                className="h-4 w-4 accent-[var(--accent-season)]"
              />
            </label>
            {uiUx.announcementEnabled && (
              <input
                type="text"
                value={uiUx.announcementText}
                onChange={(e) => updateUiUx('announcementText', e.target.value)}
                placeholder="VD: Mở lịch chụp cuối tuần T7–CN · Đặt sớm giữ giờ đẹp!"
                className="mt-3 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2 text-xs text-ink"
              />
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs">
              <input
                type="checkbox"
                checked={uiUx.stickyNavbar}
                onChange={(e) => updateUiUx('stickyNavbar', e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-season)]"
              />
              <span>
                <strong className="text-ink">Ghim thanh menu trên cùng</strong>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  Giữ nút Đặt lịch &amp; menu luôn hiện khi khách cuộn trang.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs">
              <input
                type="checkbox"
                checked={uiUx.showMobileQuickBar}
                onChange={(e) => updateUiUx('showMobileQuickBar', e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-season)]"
              />
              <span>
                <strong className="text-ink">Thanh thao tác nhanh trên điện thoại</strong>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  Hiện thanh Đặt lịch / Chat / Zalo ở cạnh dưới khi xem bằng mobile.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs">
              <input
                type="checkbox"
                checked={siteContent.showSeasonalBanner !== false}
                onChange={(e) => updateField('showSeasonalBanner', e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-season)]"
              />
              <span>
                <strong className="text-ink">Hiển thị dải ưu đãi mùa lễ</strong>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  Bật/tắt thanh giới thiệu chương trình ưu đãi của mùa hiện tại.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs">
              <input
                type="checkbox"
                checked={uiUx.showHighlightsStrip}
                onChange={(e) => updateUiUx('showHighlightsStrip', e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-season)]"
              />
              <span>
                <strong className="text-ink">Hiển thị 4 ô điểm nổi bật dưới Hero</strong>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  Tắt nếu bạn muốn trang chủ gọn hơn, đi thẳng xuống Portfolio &amp; Bảng giá.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs">
              <input
                type="checkbox"
                checked={siteContent.showPortfolio !== false}
                onChange={(e) => updateField('showPortfolio', e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-season)]"
              />
              <span>
                <strong className="text-ink">Hiển thị mục Portfolio ảnh mẫu</strong>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  Ẩn tạm khi đang dọn hoặc thay mới toàn bộ bộ ảnh mẫu.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs">
              <input
                type="checkbox"
                checked={uiUx.showProcessFaq}
                onChange={(e) => updateUiUx('showProcessFaq', e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-season)]"
              />
              <span>
                <strong className="text-ink">Hiển thị Quy trình 3 bước &amp; Hỏi đáp (FAQ)</strong>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  Giúp khách mới hiểu rõ cách đặt cọc, chọn ảnh và thời gian trả ảnh ngay tại trang
                  chủ.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs">
              <input
                type="checkbox"
                checked={uiUx.reducedMotion}
                onChange={(e) => updateUiUx('reducedMotion', e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent-season)]"
              />
              <span>
                <strong className="text-ink">Chế độ siêu mượt (Giảm chuyển động)</strong>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  Tắt hiệu ứng chuyển cảnh thừa, tối ưu tốc độ trên máy cấu hình nhẹ.
                </span>
              </span>
            </label>
          </div>

          {/* Booking Pause Toggle */}
          <div className="rounded-xl border border-hairline bg-canvas p-4">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <PauseCircle className="mt-0.5 h-4 w-4 shrink-0 text-season" />
                <div>
                  <p className="text-xs font-semibold text-ink">
                    Tạm ngưng nhận đặt lịch online (VD: Tuần thi học kỳ)
                  </p>
                  <p className="text-[11px] text-ink-muted">
                    Khách vẫn xem được Portfolio &amp; Bảng giá nhưng sẽ thấy thông báo tạm nghỉ ở
                    form đặt chụp.
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(siteContent.bookingPaused)}
                onChange={(e) => updateField('bookingPaused', e.target.checked)}
                className="h-4 w-4 accent-[var(--accent-season)]"
              />
            </label>
            {siteContent.bookingPaused && (
              <textarea
                rows={2}
                value={siteContent.bookingPausedMessage ?? ''}
                onChange={(e) => updateField('bookingPausedMessage', e.target.value)}
                placeholder="Nhập lời nhắn tạm ngưng đặt lịch cho khách..."
                className="mt-3 w-full rounded-xl border border-hairline bg-surface px-3.5 py-2 text-xs text-ink"
              />
            )}
          </div>
        </div>

        {/* Group C: AI Nosta Customer Widget UX */}
        <div className="mt-6 space-y-4 border-t border-hairline pt-5">
          <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
            <Bot className="h-3.5 w-3.5 text-season" />
            C. Hiển thị &amp; trải nghiệm Trợ lý AI Nosta ngoài trang khách
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-hairline bg-canvas p-3.5 text-xs">
              <span>
                <strong className="text-ink">Hiển thị nút Trợ lý AI Nosta</strong>
                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  Tắt nếu bạn chỉ muốn khách nhắn qua Chat trực tiếp hoặc Zalo.
                </span>
              </span>
              <input
                type="checkbox"
                checked={uiUx.showAiWidget}
                onChange={(e) => updateUiUx('showAiWidget', e.target.checked)}
                className="h-4 w-4 accent-[var(--accent-season)]"
              />
            </label>

            <div>
              <p className="text-xs font-medium text-ink-secondary">Vị trí nút nổi AI Nosta</p>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => updateUiUx('aiWidgetPosition', 'right')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    uiUx.aiWidgetPosition === 'right'
                      ? 'border-season bg-season'
                      : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                  }`}
                >
                  Góc phải dưới
                </button>
                <button
                  type="button"
                  onClick={() => updateUiUx('aiWidgetPosition', 'left')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    uiUx.aiWidgetPosition === 'left'
                      ? 'border-season bg-season'
                      : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                  }`}
                >
                  Góc trái dưới
                </button>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="ai-greeting-override"
                className="block text-xs font-medium text-ink-secondary"
              >
                Câu chào mở đầu riêng của Nosta (để trống để dùng câu mặc định)
              </label>
              <input
                id="ai-greeting-override"
                type="text"
                value={uiUx.aiGreetingOverride}
                onChange={(e) => updateUiUx('aiGreetingOverride', e.target.value)}
                placeholder="VD: Chào bạn! Mình là Nosta — bạn đang muốn chụp ngoại cảnh, kỷ yếu hay chụp tối?"
                className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs text-ink"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="ai-quick-prompts"
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Câu hỏi gợi ý nhanh trong khung chat Nosta (mỗi dòng 1 câu, tối đa 6 câu)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const next = [...DEFAULT_NOSTA_QUICK_PROMPTS];
                    setPromptsDraft(next.join('\n'));
                    updateUiUx('aiQuickPrompts', next);
                  }}
                  className="text-[11px] font-semibold text-season hover:underline"
                >
                  Khôi phục gợi ý mặc định
                </button>
              </div>
              <textarea
                id="ai-quick-prompts"
                rows={4}
                value={promptsDraft}
                onChange={(e) => setPromptsDraft(e.target.value)}
                onBlur={() => {
                  const lines = promptsDraft
                    .split('\n')
                    .map((line) => line.trim().slice(0, 90))
                    .filter((line) => line.length > 0)
                    .slice(0, 6);
                  const next = lines.length > 0 ? lines : [...DEFAULT_NOSTA_QUICK_PROMPTS];
                  setPromptsDraft(next.join('\n'));
                  updateUiUx('aiQuickPrompts', next);
                }}
                placeholder="Mỗi dòng 1 câu hỏi gợi ý cho khách bấm nhanh..."
                className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs leading-relaxed text-ink"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 1. Direct Hero & Typography Customizer */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <p className="font-mono-num text-[11px] font-semibold text-season">
              Đang áp dụng cho mùa hiện tại: {activeCampaign.name}
            </p>
            <h2 className="mt-1 flex items-center gap-2 text-lg font-semibold text-ink">
              <Type className="h-4 w-4 text-season" />
              1. Tùy chỉnh Phần mở đầu (Hero), Tiêu đề H1 &amp; Nút bấm
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              Chỉnh trực tiếp tiêu đề lớn ngoài Trang chủ, đổi kiểu chữ/cỡ chữ, nhãn nút bấm và chú
              thích trên khung ảnh Hero.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const defaultPrompts =
                DEFAULT_SITE_CONTENT.uiUx?.aiQuickPrompts ?? DEFAULT_UI_UX_CONFIG.aiQuickPrompts;
              setPromptsDraft(defaultPrompts.join('\n'));
              onUpdateSiteContent(DEFAULT_SITE_CONTENT);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs font-semibold text-ink hover:bg-subtle"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Khôi phục nội dung gốc
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="hero-kicker" className="block text-xs font-medium text-ink-secondary">
              Dòng nhãn nhỏ phía trên tiêu đề chính
            </label>
            <input
              id="hero-kicker"
              type="text"
              value={activeCampaign.kicker}
              onChange={(e) => onUpdateCampaign({ ...activeCampaign, kicker: e.target.value })}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs text-ink"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="hero-headline" className="block text-xs font-medium text-ink-secondary">
              Tiêu đề lớn đầu trang (H1)
            </label>
            <input
              id="hero-headline"
              type="text"
              value={activeCampaign.headline}
              onChange={(e) => onUpdateCampaign({ ...activeCampaign, headline: e.target.value })}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm font-semibold text-ink"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="hero-subheadline" className="block text-xs font-medium text-ink-secondary">
              Đoạn mô tả ngay dưới tiêu đề chính
            </label>
            <textarea
              id="hero-subheadline"
              rows={2}
              value={activeCampaign.subheadline}
              onChange={(e) => onUpdateCampaign({ ...activeCampaign, subheadline: e.target.value })}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          {/* H1 Font Style & Size Pickers */}
          <div>
            <p className="text-xs font-medium text-ink-secondary">Kiểu chữ tiêu đề chính (H1)</p>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => updateField('heroHeadingFont', 'editorial')}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  headingFont === 'editorial'
                    ? 'border-season bg-season'
                    : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                }`}
              >
                Serif nghệ thuật
              </button>
              <button
                type="button"
                onClick={() => updateField('heroHeadingFont', 'sans')}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  headingFont === 'sans'
                    ? 'border-season bg-season'
                    : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                }`}
              >
                Sans hiện đại
              </button>
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-ink-secondary">Cỡ chữ tiêu đề chính (H1)</p>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'compact', label: 'Gọn' },
                  { id: 'default', label: 'Chuẩn' },
                  { id: 'large', label: 'Lớn' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateField('heroHeadingSize', opt.id)}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    headingSize === opt.id
                      ? 'border-season bg-season'
                      : 'border-hairline bg-canvas text-ink hover:bg-subtle'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="hero-cta-primary" className="block text-xs font-medium text-ink-secondary">
              Chữ trên nút hành động chính
            </label>
            <input
              id="hero-cta-primary"
              type="text"
              value={siteContent.heroPrimaryCta ?? 'Đặt lịch & Tính báo giá'}
              onChange={(e) => updateField('heroPrimaryCta', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div>
            <label htmlFor="hero-cta-secondary" className="block text-xs font-medium text-ink-secondary">
              Chữ trên nút hành động phụ
            </label>
            <input
              id="hero-cta-secondary"
              type="text"
              value={siteContent.heroSecondaryCta ?? 'Vào Gallery nhận ảnh'}
              onChange={(e) => updateField('heroSecondaryCta', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div>
            <label htmlFor="hero-plate-top" className="block text-xs font-medium text-ink-secondary">
              Nhãn góc trên phải khung Hero
            </label>
            <input
              id="hero-plate-top"
              type="text"
              value={siteContent.heroPlateTopRight ?? 'MINIMALIST · RAW'}
              onChange={(e) => updateField('heroPlateTopRight', e.target.value)}
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs text-ink"
            />
          </div>

          <div>
            <label htmlFor="hero-plate-bottom" className="block text-xs font-medium text-ink-secondary">
              Nhãn góc dưới trái khung Hero
            </label>
            <input
              id="hero-plate-bottom"
              type="text"
              value={siteContent.heroPlateBottomLeft ?? 'Hậu kỳ thủ công · RAW'}
              onChange={(e) => updateField('heroPlateBottomLeft', e.target.value)}
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs text-ink"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="hero-bonus-note" className="block text-xs font-medium text-ink-secondary">
              Ghi chú nhỏ phía dưới nút Hero (mùa hiện tại)
            </label>
            <input
              id="hero-bonus-note"
              type="text"
              value={activeCampaign.seasonalBonusNote}
              onChange={(e) =>
                onUpdateCampaign({ ...activeCampaign, seasonalBonusNote: e.target.value })
              }
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
        </div>
      </div>

      {/* 2. Brand Identity & Contacts */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="border-b border-hairline pb-4">
          <h2 className="text-lg font-semibold text-ink">
            2. Thương hiệu, Logo &amp; Liên hệ Studio
          </h2>
          <p className="mt-1 text-xs text-ink-secondary">
            Mọi thay đổi ở đây sẽ cập nhật ngay trên Thanh điều hướng, Hero và Chân trang Web.
          </p>
        </div>

        {/* Logo Picker */}
        <div className="mt-5 flex flex-wrap items-center gap-4 rounded-xl border border-hairline bg-canvas p-4">
          <img
            src={siteContent.logoUrl || BRAND_LOGO_URL}
            alt="Logo hiện tại"
            referrerPolicy="no-referrer"
            className="h-14 w-14 rounded-full border border-hairline bg-white object-cover"
          />
          <div className="min-w-[200px] flex-1">
            <p className="text-sm font-semibold text-ink">Logo thương hiệu</p>
            <p className="text-xs text-ink-muted">
              Đang dùng logo tròn NL gốc. Bạn có thể giữ nguyên hoặc tải logo mới nếu muốn.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-season px-3.5 py-2 text-xs font-semibold">
              <Upload className="h-3.5 w-3.5" />
              Đổi Logo
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => void handleLogoUpload(e.target.files?.[0])}
              />
            </label>
            {siteContent.logoUrl !== BRAND_LOGO_URL && (
              <button
                type="button"
                onClick={() => updateField('logoUrl', BRAND_LOGO_URL)}
                className="rounded-xl border border-hairline bg-surface px-3 py-2 text-xs font-semibold text-ink"
              >
                Dùng lại Logo NL gốc
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="site-brand" className="block text-xs font-medium text-ink-secondary">
              Tên thương hiệu (Navbar &amp; Footer)
            </label>
            <input
              id="site-brand"
              type="text"
              value={siteContent.brandName}
              onChange={(e) => updateField('brandName', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm font-semibold text-ink"
            />
          </div>
          <div>
            <label htmlFor="site-sub" className="block text-xs font-medium text-ink-secondary">
              Dòng phụ thương hiệu
            </label>
            <input
              id="site-sub"
              type="text"
              value={siteContent.brandSubtitle}
              onChange={(e) => updateField('brandSubtitle', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="site-zalo" className="block text-xs font-medium text-ink-secondary">
              Số điện thoại / Zalo
            </label>
            <input
              id="site-zalo"
              type="text"
              value={siteContent.zaloPhone}
              onChange={(e) => {
                const phone = e.target.value;
                onUpdateSiteContent({
                  ...siteContent,
                  zaloPhone: phone,
                  zaloUrl: `https://zalo.me/${phone.replace(/\D/g, '')}`,
                });
              }}
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="site-tiktok" className="block text-xs font-medium text-ink-secondary">
              Kênh TikTok (VD: @nostaldern)
            </label>
            <input
              id="site-tiktok"
              type="text"
              value={siteContent.tiktokHandle}
              onChange={(e) => {
                const handle = e.target.value.trim();
                const isFullUrl = /^https?:\/\//i.test(handle);
                const clean = handle.startsWith('@') ? handle : `@${handle.replace(/^@+/, '')}`;
                onUpdateSiteContent({
                  ...siteContent,
                  tiktokHandle: handle,
                  tiktokUrl: isFullUrl ? handle : `https://www.tiktok.com/${clean}`,
                });
              }}
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="site-region" className="block text-xs font-medium text-ink-secondary">
              Khu vực nhận chụp
            </label>
            <input
              id="site-region"
              type="text"
              value={siteContent.region}
              onChange={(e) => updateField('region', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="site-gear" className="block text-xs font-medium text-ink-secondary">
              Thiết bị / Quy trình chụp (hiện trong Điều khoản)
            </label>
            <input
              id="site-gear"
              type="text"
              value={siteContent.cameraGear}
              onChange={(e) => updateField('cameraGear', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
        </div>
      </div>

      {/* 3. Portfolio, Pricing Headings & Terms/Transparency Policy */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <h2 className="text-lg font-semibold text-ink">
          3. Nội dung Portfolio, Bảng giá, Điều khoản &amp; Minh bạch
        </h2>
        <p className="mt-1 text-xs text-ink-secondary">
          Thông tin minh bạch về thợ chụp &amp; quy định đặt cọc sẽ hiển thị trong mục{' '}
          <strong className="text-ink">Điều khoản &amp; Minh bạch</strong> (khi khách đặt lịch hoặc
          bấm ở chân trang).
        </p>
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="site-hero-cap" className="block text-xs font-medium text-ink-secondary">
              Chú thích nhỏ trên khung ảnh Hero
            </label>
            <input
              id="site-hero-cap"
              type="text"
              value={siteContent.heroCaption}
              onChange={(e) => updateField('heroCaption', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="site-pf-heading" className="block text-xs font-medium text-ink-secondary">
              Tiêu đề mục Portfolio
            </label>
            <input
              id="site-pf-heading"
              type="text"
              value={siteContent.portfolioHeading}
              onChange={(e) => updateField('portfolioHeading', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="site-pf-sub" className="block text-xs font-medium text-ink-secondary">
              Mô tả mục Portfolio
            </label>
            <input
              id="site-pf-sub"
              type="text"
              value={siteContent.portfolioSubheading}
              onChange={(e) => updateField('portfolioSubheading', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="site-pricing-heading"
              className="block text-xs font-medium text-ink-secondary"
            >
              Tiêu đề mục Bảng giá (để trống để tự đếm số gói chụp)
            </label>
            <input
              id="site-pricing-heading"
              type="text"
              value={siteContent.pricingHeading ?? ''}
              onChange={(e) => updateField('pricingHeading', e.target.value)}
              placeholder="VD: Bảng giá chụp ảnh học sinh – sinh viên"
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>

          <div className="border-t border-hairline pt-4 sm:col-span-2">
            <label htmlFor="site-about-title" className="block text-xs font-medium text-ink-secondary">
              Tiêu đề mục Minh bạch về thợ chụp (trong Điều khoản)
            </label>
            <input
              id="site-about-title"
              type="text"
              value={siteContent.aboutTitle}
              onChange={(e) => updateField('aboutTitle', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="site-about-body" className="block text-xs font-medium text-ink-secondary">
              Nội dung Minh bạch về thợ chụp (trong Điều khoản)
            </label>
            <textarea
              id="site-about-body"
              rows={3}
              value={siteContent.aboutBody}
              onChange={(e) => updateField('aboutBody', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="site-terms" className="block text-xs font-medium text-ink-secondary">
              Quy định đặt cọc, dời lịch &amp; trả ảnh (hiển thị trong Form đặt chụp &amp; Điều khoản)
            </label>
            <textarea
              id="site-terms"
              rows={2}
              value={siteContent.bookingTermsNote}
              onChange={(e) => updateField('bookingTermsNote', e.target.value)}
              className="mt-1 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink"
            />
          </div>
        </div>
      </div>

      {/* 4. 4 Highlight Columns Below Hero */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <h2 className="text-lg font-semibold text-ink">
          4. 4 ô thông tin nổi bật ngay dưới phần mở đầu
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {siteContent.highlights.map((hl, idx) => (
            <div
              key={idx}
              className="space-y-2.5 rounded-xl border border-hairline bg-canvas p-4"
            >
              <p className="font-mono-num text-[11px] font-bold text-season">Ô số {idx + 1}</p>
              <input
                type="text"
                aria-label={`Nhãn nhỏ ô ${idx + 1}`}
                value={hl.kicker}
                onChange={(e) => {
                  const next = siteContent.highlights.map((item, i) =>
                    i === idx ? { ...item, kicker: e.target.value } : item,
                  );
                  updateField('highlights', next);
                }}
                className="w-full rounded-lg border border-hairline bg-surface px-3 py-1.5 text-xs text-ink"
              />
              <input
                type="text"
                aria-label={`Tiêu đề chính ô ${idx + 1}`}
                value={hl.title}
                onChange={(e) => {
                  const next = siteContent.highlights.map((item, i) =>
                    i === idx ? { ...item, title: e.target.value } : item,
                  );
                  updateField('highlights', next);
                }}
                className="w-full rounded-lg border border-hairline bg-surface px-3 py-1.5 text-sm font-semibold text-ink"
              />
              <input
                type="text"
                aria-label={`Dòng phụ ô ${idx + 1}`}
                value={hl.subtitle}
                onChange={(e) => {
                  const next = siteContent.highlights.map((item, i) =>
                    i === idx ? { ...item, subtitle: e.target.value } : item,
                  );
                  updateField('highlights', next);
                }}
                className="w-full rounded-lg border border-hairline bg-surface px-3 py-1.5 text-xs text-ink-secondary"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
