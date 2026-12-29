import { ArrowRight, Camera, ChevronLeft, ChevronRight, MessageSquare, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PackageCategory, PortfolioItem, SiteContent } from '../types/studio';
import { normalizeImageUrl, sanitizeImageSrc } from '../utils/mediaHelper';
import { BeforeAfterSlider } from './BeforeAfterSlider';

interface PortfolioSectionProps {
  portfolio: PortfolioItem[];
  siteContent: SiteContent;
  onOpenChat: () => void;
  onBookCategory?: (category: PackageCategory) => void;
}

const FILTER_TABS: { id: 'all' | PackageCategory; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'solo', label: 'Solo & Tết' },
  { id: 'duo_squad', label: 'Duo & Cafe' },
  { id: 'school_yearbook', label: 'Trường lớp' },
  { id: 'sport_action', label: 'Thể thao' },
  { id: 'photo_reels', label: 'Chụp đêm & Reels' },
];

export function PortfolioSection({
  portfolio,
  siteContent,
  onOpenChat,
  onBookCategory,
}: PortfolioSectionProps) {
  const [activeCategory, setActiveCategory] = useState<'all' | PackageCategory>('all');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [brokenIds, setBrokenIds] = useState<Record<string, boolean>>({});

  const filtered =
    activeCategory === 'all'
      ? portfolio
      : portfolio.filter((item) => item.category === activeCategory);

  const lightboxItem =
    lightboxIndex !== null && filtered[lightboxIndex] ? filtered[lightboxIndex] : null;

  const beforeAfterRawUrl = sanitizeImageSrc(
    normalizeImageUrl(siteContent.beforeAfterRawUrl || ''),
  );
  const beforeAfterRetouchUrl = sanitizeImageSrc(
    normalizeImageUrl(siteContent.beforeAfterRetouchUrl || ''),
  );
  const hasBeforeAfter = Boolean(beforeAfterRawUrl && beforeAfterRetouchUrl);

  useEffect(() => {
    setLightboxIndex(null);
  }, [activeCategory]);

  useEffect(() => {
    if (lightboxIndex === null || filtered.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight') {
        setLightboxIndex((prev) => (prev === null ? 0 : (prev + 1) % filtered.length));
      } else if (e.key === 'ArrowLeft') {
        setLightboxIndex((prev) =>
          prev === null ? 0 : (prev - 1 + filtered.length) % filtered.length,
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, filtered.length]);

  return (
    <section id="portfolio" className="border-t border-hairline py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Section Heading + Filter Bar */}
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="max-w-xl">
            <p className="font-mono-num text-xs text-season">01. Selected Works</p>
            <h2 className="mt-2 font-editorial text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              {siteContent.portfolioHeading}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
              {siteContent.portfolioSubheading}
            </p>
          </div>

          {portfolio.length > 0 && (
            <div
              role="tablist"
              aria-label="Lọc ảnh theo thể loại"
              className="flex flex-wrap items-center gap-1 rounded-xl bg-subtle p-1"
            >
              {FILTER_TABS.map((tab) => {
                const active = activeCategory === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveCategory(tab.id)}
                    className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      active ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Media-First Editorial Grid or Clean Real-Photo Ready Empty State */}
        {portfolio.length === 0 ? (
          <div className="ui-card mt-10 flex flex-col items-start justify-between gap-5 border border-hairline bg-surface p-8 sm:flex-row sm:items-center">
            <div className="max-w-xl">
              <p className="font-mono-num text-xs text-season">Bộ sưu tập ảnh chụp thật</p>
              <h3 className="mt-1.5 font-editorial text-2xl font-semibold text-ink">
                Ảnh thực tế của {siteContent.brandName} đang được cập nhật
              </h3>
              <p className="mt-2 text-sm text-ink-secondary">
                Toàn bộ ảnh trưng bày đều là sản phẩm chụp thật từ máy ảnh của studio. Bạn có thể
                nhắn tin trực tiếp để xem thêm ảnh mẫu theo đúng concept mình muốn chụp.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenChat}
              className="ui-btn-primary inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-5 py-3 text-xs font-semibold transition-opacity hover:opacity-90"
            >
              <MessageSquare className="h-4 w-4" />
              Chat xem thêm ảnh mẫu
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="ui-card mt-10 border border-hairline bg-surface p-8 text-center text-sm text-ink-secondary">
            Chưa có ảnh thuộc thể loại này. Chọn “Tất cả” để xem các bộ ảnh khác của studio.
          </div>
        ) : (
          <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((item, idx) => {
              const isTallLead = idx === 0 && activeCategory === 'all' && item.aspect === 'portrait';
              const isBroken = Boolean(brokenIds[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className={`ui-card group flex flex-col overflow-hidden border border-hairline bg-surface text-left transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                    isTallLead ? 'sm:row-span-2' : ''
                  }`}
                >
                  <div
                    data-protected-media="true"
                    className={`relative w-full overflow-hidden bg-subtle select-none ${
                      isTallLead ? 'aspect-[3/4] sm:h-full' : 'aspect-[4/3]'
                    }`}
                  >
                    {!isBroken && sanitizeImageSrc(item.imageUrl) ? (
                      <img
                        src={sanitizeImageSrc(item.imageUrl)}
                        alt={item.title}
                        loading={idx < 2 ? 'eager' : 'lazy'}
                        referrerPolicy="no-referrer"
                        draggable={false}
                        onError={() => setBrokenIds((prev) => ({ ...prev, [item.id]: true }))}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-subtle p-6 text-center text-ink-muted">
                        <Camera className="h-6 w-6 opacity-60" />
                        <span className="font-mono-num text-[11px]">{item.categoryLabel}</span>
                      </div>
                    )}
                  </div>
                  <div className="p-4">
                    <div className="flex items-center gap-2 text-xs text-ink-muted">
                      <span>{item.categoryLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{item.location}</span>
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-ink">{item.title}</h3>
                    <p className="mt-1 font-mono-num text-[11px] text-ink-muted">{item.exif}</p>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Interactive RAW <-> Nostaldern Retouch Comparison (only renders when both URLs are valid) */}
        {hasBeforeAfter && (
          <BeforeAfterSlider
            key={`${beforeAfterRawUrl}|${beforeAfterRetouchUrl}`}
            rawUrl={beforeAfterRawUrl}
            retouchUrl={beforeAfterRetouchUrl}
            title={siteContent.beforeAfterTitle}
            subtitle={siteContent.beforeAfterSubtitle}
            exif={siteContent.beforeAfterExif}
          />
        )}
      </div>

      {/* Fullscreen Lightbox with Keyboard Prev/Next + Direct Book Concept CTA */}
      {lightboxItem && lightboxIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxItem.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/88 p-4 backdrop-blur-xs"
          onClick={() => setLightboxIndex(null)}
        >
          <div
            className="relative max-h-[92vh] w-full max-w-4xl overflow-hidden rounded-2xl border border-hairline bg-surface"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute top-3 left-3 z-10 rounded-lg bg-black/70 px-2.5 py-1 font-mono-num text-xs text-white">
              {lightboxIndex + 1} / {filtered.length}
            </div>
            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              aria-label="Đóng xem ảnh lớn"
              className="absolute top-3 right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/70 text-white transition-colors hover:bg-black"
            >
              <X className="h-5 w-5" />
            </button>

            <div
              data-protected-media="true"
              className="relative flex items-center justify-center bg-black select-none"
            >
              {filtered.length > 1 && (
                <button
                  type="button"
                  aria-label="Ảnh trước"
                  onClick={() =>
                    setLightboxIndex((lightboxIndex - 1 + filtered.length) % filtered.length)
                  }
                  className="absolute left-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/65 text-white transition-colors hover:bg-black"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}

              <img
                src={sanitizeImageSrc(lightboxItem.imageUrl)}
                alt={lightboxItem.title}
                referrerPolicy="no-referrer"
                draggable={false}
                className="max-h-[70vh] w-full bg-black object-contain"
              />

              {filtered.length > 1 && (
                <button
                  type="button"
                  aria-label="Ảnh tiếp theo"
                  onClick={() => setLightboxIndex((lightboxIndex + 1) % filtered.length)}
                  className="absolute right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/65 text-white transition-colors hover:bg-black"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div>
                <h3 className="text-lg font-semibold text-ink">{lightboxItem.title}</h3>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {lightboxItem.categoryLabel} · {lightboxItem.location} ·{' '}
                  <span className="font-mono-num">{lightboxItem.exif}</span>
                </p>
              </div>
              {onBookCategory && (
                <button
                  type="button"
                  onClick={() => {
                    const cat = lightboxItem.category;
                    setLightboxIndex(null);
                    onBookCategory(cat);
                  }}
                  className="ui-btn-primary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
                >
                  Chụp concept này
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
