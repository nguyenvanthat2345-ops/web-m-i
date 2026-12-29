import { Menu, Search, X } from 'lucide-react';
import { useState } from 'react';
import { BRAND_LOGO_URL } from '../data/catalog';
import { AppViewRoute } from '../utils/appMode';

export type AppRoute = AppViewRoute;

interface NavbarProps {
  activeRoute: AppRoute;
  brandName?: string;
  logoUrl?: string;
  chatUnreadCount?: number;
  sticky?: boolean;
  buttonStyle?: 'solid' | 'outline' | 'pill';
  onNavigate: (route: AppRoute, sectionId?: string) => void;
  onOpenTracker?: () => void;
}

export function Navbar({
  activeRoute,
  brandName = 'Nostaldern',
  logoUrl = BRAND_LOGO_URL,
  chatUnreadCount = 0,
  sticky = true,
  buttonStyle = 'solid',
  onNavigate,
  onOpenTracker,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNav = (route: AppRoute, sectionId?: string) => {
    setMobileOpen(false);
    onNavigate(route, sectionId);
  };

  const chatLabel = chatUnreadCount > 0 ? `Chat trực tiếp (${chatUnreadCount})` : 'Chat trực tiếp';

  return (
    <header
      className={`${
        sticky ? 'sticky top-0 z-40' : 'relative z-20'
      } border-b border-hairline bg-canvas/95 backdrop-blur-sm`}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleNav('home', 'top')}
          className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-left focus-visible:outline-2 focus-visible:outline-offset-4"
          aria-label={`${brandName} Trang chủ`}
        >
          <img
            src={logoUrl || BRAND_LOGO_URL}
            alt={`Logo ${brandName}`}
            referrerPolicy="no-referrer"
            className="h-8 w-8 rounded-full border border-hairline bg-white object-cover"
          />
          <span className="font-mono-num text-base font-bold tracking-tight text-ink">
            {brandName}
          </span>
        </button>

        {/* Zone 2: 5 Concise Single-Line Customer Nav Links */}
        <nav
          aria-label="Điều hướng chính"
          className="hidden items-center gap-7 text-sm font-medium text-ink-secondary md:flex"
        >
          <button
            type="button"
            onClick={() => handleNav('home', 'portfolio')}
            className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors hover:text-ink ${
              activeRoute === 'home' ? 'hover:underline hover:underline-offset-4' : ''
            }`}
          >
            Portfolio
          </button>
          <button
            type="button"
            onClick={() => handleNav('home', 'pricing')}
            className="shrink-0 whitespace-nowrap pb-0.5 transition-colors hover:text-ink hover:underline hover:underline-offset-4"
          >
            Bảng giá
          </button>
          <button
            type="button"
            onClick={() => handleNav('home', 'booking')}
            className="shrink-0 whitespace-nowrap pb-0.5 transition-colors hover:text-ink hover:underline hover:underline-offset-4"
          >
            Đặt lịch
          </button>
          <button
            type="button"
            onClick={() => handleNav('gallery')}
            className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors hover:text-ink ${
              activeRoute === 'gallery'
                ? 'border-b-2 border-season font-semibold text-ink'
                : 'hover:underline hover:underline-offset-4'
            }`}
          >
            Gallery
          </button>
          <button
            type="button"
            onClick={() => handleNav('chat')}
            className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors hover:text-ink ${
              activeRoute === 'chat'
                ? 'border-b-2 border-season font-semibold text-ink'
                : 'hover:underline hover:underline-offset-4'
            }`}
          >
            {chatLabel}
          </button>
        </nav>

        {/* Zone 3: Tracker + Primary CTA */}
        <div className="flex shrink-0 items-center gap-2">
          {onOpenTracker && (
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onOpenTracker();
              }}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-hairline bg-surface px-3 py-2 text-xs font-medium text-ink transition-colors hover:border-ink/40 hover:bg-subtle"
            >
              <Search className="h-3.5 w-3.5 text-season" />
              <span className="hidden sm:inline">Tra cứu đơn</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => handleNav('home', 'booking')}
            data-btn-style={buttonStyle}
            className="ui-btn-primary hidden shrink-0 whitespace-nowrap px-4 py-2 text-xs font-semibold tracking-wide transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 sm:inline-flex"
          >
            Đặt lịch ngay
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-hairline text-ink md:hidden"
            aria-label={mobileOpen ? 'Đóng menu' : 'Mở menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Dropdown Navigation */}
      {mobileOpen && (
        <div className="border-t border-hairline bg-surface px-4 py-4 md:hidden">
          <div className="flex flex-col gap-3 text-sm font-medium text-ink">
            <button
              type="button"
              onClick={() => handleNav('home', 'portfolio')}
              className="py-1.5 text-left"
            >
              Portfolio
            </button>
            <button
              type="button"
              onClick={() => handleNav('home', 'pricing')}
              className="py-1.5 text-left"
            >
              Bảng giá
            </button>
            <button
              type="button"
              onClick={() => handleNav('home', 'booking')}
              className="py-1.5 text-left"
            >
              Đặt lịch
            </button>
            <button
              type="button"
              onClick={() => handleNav('gallery')}
              className="py-1.5 text-left"
            >
              Gallery trả ảnh
            </button>
            <button
              type="button"
              onClick={() => handleNav('chat')}
              className="py-1.5 text-left"
            >
              {chatLabel}
            </button>
            {onOpenTracker && (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onOpenTracker();
                }}
                className="flex items-center gap-2 py-1.5 text-left text-season"
              >
                <Search className="h-4 w-4" />
                Tra cứu tiến độ đơn
              </button>
            )}
            <button
              type="button"
              onClick={() => handleNav('home', 'booking')}
              className="mt-1 rounded-lg bg-season px-4 py-2.5 text-center text-xs font-semibold"
            >
              Đặt lịch ngay
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

