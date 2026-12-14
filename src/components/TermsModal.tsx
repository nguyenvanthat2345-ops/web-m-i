import { ExternalLink, FileCheck2, ShieldCheck, X } from 'lucide-react';
import { useEffect } from 'react';
import { SiteContent } from '../types/studio';
import { sanitizeExternalHref } from '../utils/mediaHelper';

interface TermsModalProps {
  siteContent: SiteContent;
  onClose: () => void;
}

export function TermsModal({ siteContent, onClose }: TermsModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Điều khoản đặt lịch và thông tin minh bạch"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-hairline bg-surface p-6 sm:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4">
          <div>
            <p className="font-mono-num text-xs text-season">
              {siteContent.brandName} · Điều khoản &amp; Minh bạch
            </p>
            <h2 className="mt-1 font-editorial text-2xl font-semibold text-ink">
              Quy định đặt lịch &amp; Thông tin thợ chụp
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng điều khoản"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink hover:bg-subtle"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-6 space-y-6 text-sm text-ink-secondary">
          {/* 1. Photographer Transparency (moved from Homepage into Terms) */}
          <div className="rounded-xl border border-hairline bg-canvas p-5">
            <div className="flex items-center gap-2 font-mono-num text-xs text-season">
              <ShieldCheck className="h-4 w-4" />
              <span>01. {siteContent.aboutKicker}</span>
            </div>
            <h3 className="mt-2 font-editorial text-xl font-semibold text-ink">
              {siteContent.aboutTitle}
            </h3>
            <p className="mt-2.5 leading-relaxed">{siteContent.aboutBody}</p>

            <dl className="mt-4 space-y-2.5 border-t border-hairline pt-4 text-xs">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-ink-muted">Thiết bị chính</dt>
                <dd className="font-mono-num text-right font-bold text-ink">
                  {siteContent.cameraGear}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-ink-muted">Khu vực hoạt động</dt>
                <dd className="text-right font-medium text-ink">{siteContent.region}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-ink-muted">Trả ảnh gốc lọc lỗi</dt>
                <dd className="text-right font-medium text-ink">Trong ngày qua Gallery Drive</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-ink-muted">Zalo hỗ trợ trực tiếp</dt>
                <dd className="text-right">
                  <a
                    href={sanitizeExternalHref(siteContent.zaloUrl) || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono-num font-bold text-season hover:underline"
                  >
                    {siteContent.zaloPhone}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </dd>
              </div>
            </dl>
          </div>

          {/* 2. Deposit, Reschedule & Delivery Terms */}
          <div>
            <div className="flex items-center gap-2 font-mono-num text-xs text-season">
              <FileCheck2 className="h-4 w-4" />
              <span>02. Quy định đặt cọc, dời lịch &amp; chi phí</span>
            </div>
            <p className="mt-2 leading-relaxed text-ink">{siteContent.bookingTermsNote}</p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs leading-relaxed">
              <li>
                Khách đặt lịch qua web được tạo mã đơn và mã PIN riêng để theo dõi, chọn ảnh Retouch
                và tải file gốc sắc nét không nén mờ.
              </li>
              <li>
                Hỗ trợ dời lịch miễn phí 1 lần nếu báo trước tối thiểu 12 giờ hoặc gặp thời tiết xấu
                (mưa lớn).
              </li>
              <li>
                Quyền riêng tư hình ảnh: Nếu bạn bỏ tích mục cho phép đăng Portfolio khi đặt lịch,
                toàn bộ hình ảnh sẽ được giữ riêng tư tuyệt đối.
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-6 flex justify-end border-t border-hairline pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-season px-5 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90"
          >
            Đã hiểu &amp; Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
