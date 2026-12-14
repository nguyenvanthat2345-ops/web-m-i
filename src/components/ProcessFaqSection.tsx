import { ChevronDown, MessageSquare } from 'lucide-react';
import { useState } from 'react';
import { STUDIO_FAQ_ITEMS, STUDIO_PROCESS_STEPS } from '../data/catalog';
import { SiteContent } from '../types/studio';

interface ProcessFaqSectionProps {
  siteContent: SiteContent;
  onGoBooking: () => void;
  onOpenChat: () => void;
}

export function ProcessFaqSection({
  siteContent,
  onGoBooking,
  onOpenChat,
}: ProcessFaqSectionProps) {
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  return (
    <section
      id="process-faq"
      aria-labelledby="process-faq-heading"
      className="border-t border-hairline bg-surface/50 py-16 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* 3-Step Studio Workflow */}
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div className="max-w-xl">
            <p className="font-mono-num text-xs text-season">03. Quy trình làm việc</p>
            <h2
              id="process-faq-heading"
              className="mt-2 font-editorial text-3xl font-semibold tracking-tight text-ink sm:text-4xl"
            >
              Ba bước đơn giản từ lúc đặt lịch đến khi nhận ảnh
            </h2>
          </div>
          <p className="max-w-md text-xs leading-relaxed text-ink-secondary">
            {siteContent.cameraGear} · Không phí ẩn, minh bạch toàn bộ ảnh gốc và quy trình hậu kỳ.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
          {STUDIO_PROCESS_STEPS.map((item) => (
            <div
              key={item.step}
              className="ui-card flex flex-col justify-between border border-hairline bg-surface p-6"
            >
              <div>
                <span className="font-mono-num text-xs font-bold text-season">
                  Bước {item.step}
                </span>
                <h3 className="mt-2 text-lg font-semibold text-ink">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-secondary">{item.detail}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Studio Transparency + Interactive FAQ Accordion */}
        <div className="mt-12 grid grid-cols-1 gap-8 border-t border-hairline pt-12 lg:grid-cols-12">
          <div className="flex flex-col justify-between gap-6 lg:col-span-5">
            <div>
              <p className="font-mono-num text-xs text-season">{siteContent.aboutKicker}</p>
              <h3 className="mt-2 font-editorial text-2xl font-semibold text-ink">
                {siteContent.aboutTitle}
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-ink-secondary">
                {siteContent.aboutBody}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onGoBooking}
                className="ui-btn-primary inline-flex shrink-0 items-center justify-center whitespace-nowrap px-5 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90"
              >
                Tính báo giá ngay
              </button>
              <button
                type="button"
                onClick={onOpenChat}
                className="ui-btn-secondary inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border border-hairline bg-surface px-4 py-2.5 text-xs font-medium text-ink transition-colors hover:bg-subtle"
              >
                <MessageSquare className="h-3.5 w-3.5 text-season" />
                Hỏi trực tiếp thợ chụp
              </button>
            </div>
          </div>

          <div className="lg:col-span-7">
            <p className="font-mono-num text-xs text-ink-muted">Câu hỏi thường gặp</p>
            <div className="mt-3 divide-y divide-[var(--border-hairline)] border-y border-hairline">
              {STUDIO_FAQ_ITEMS.map((faq, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div key={faq.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 py-4 text-left text-sm font-semibold text-ink transition-colors hover:text-season"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-season' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-4 text-sm leading-relaxed text-ink-secondary">{faq.a}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
