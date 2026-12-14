import { Download, Monitor, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  label?: string;
}

export function PWAInstallButton({ label = 'Cài vào Windows' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-surface px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
      >
        {isInstallable ? <Download className="h-3.5 w-3.5" /> : <Monitor className="h-3.5 w-3.5" />}
        {label}
      </button>

      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Hướng dẫn cài Nostaldern Admin Studio vào Windows"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setGuideOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-hairline bg-surface p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono-num text-xs text-season">Windows Native &amp; PWA</p>
                <h2 className="mt-1 font-editorial text-xl font-semibold text-ink">
                  Cài Nostaldern Admin vào máy tính Windows
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Đóng hướng dẫn"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline text-ink-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2 text-sm text-ink-secondary">
                <li>1. Bấm nút <strong>Chia sẻ (Share)</strong> ở thanh dưới trình duyệt Safari.</li>
                <li>2. Chọn <strong>Thêm vào màn hình chính (Add to Home Screen)</strong>.</li>
              </ol>
            ) : (
              <div className="mt-4 space-y-4 text-xs leading-relaxed text-ink-secondary">
                <div className="rounded-xl border border-hairline bg-canvas p-4">
                  <p className="font-semibold text-ink">
                    Cách 1 (Khuyên dùng — Ăn sâu vào Windows):
                  </p>
                  <ol className="mt-2 space-y-1.5">
                    <li>
                      1. Mở thư mục dự án trên ổ D → vào thư mục{' '}
                      <code className="font-mono-num font-semibold text-ink">desktop-admin</code>.
                    </li>
                    <li>
                      2. Nhấp đúp file{' '}
                      <code className="font-mono-num font-semibold text-ink">
                        Install-Nostaldern-Admin.bat
                      </code>
                      .
                    </li>
                    <li>
                      3. Bộ cài tự tạo icon logo Nostaldern ngoài <strong>Desktop</strong>, thêm vào{' '}
                      <strong>Windows Start Menu</strong> (ghim được lên Taskbar) và hỏi bật{' '}
                      <strong>tự chạy ngầm cùng Windows</strong>.
                    </li>
                  </ol>
                </div>

                <div className="rounded-xl border border-hairline bg-canvas p-4">
                  <p className="font-semibold text-ink">Cách 2 (Cài nhanh PWA trên Edge / Chrome):</p>
                  <p className="mt-1.5">
                    Bấm biểu tượng cài ứng dụng ở góc phải thanh địa chỉ trình duyệt (hoặc menu ⋮ →{' '}
                    <strong>Apps → Install this site as an app</strong>) để ghim trực tiếp ra màn
                    hình chính.
                  </p>
                </div>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="rounded-xl bg-season px-4 py-2 text-xs font-semibold"
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
