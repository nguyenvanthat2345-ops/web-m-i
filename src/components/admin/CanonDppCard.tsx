import {
  Camera,
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  Play,
  Settings2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DppStatusResponse, fetchDppStatus, launchCanonDpp } from '../../services/dppApi';
import type { GalleryPhoto } from '../../types/studio';
import { DEFAULT_DPP_EXE_PATH, loadAdminPrefs, saveAdminPrefs } from '../../utils/adminPrefs';
import { calculateGallerySelection, generateDppLaunchBat } from '../../utils/studioLogic';

interface CanonDppCardProps {
  bookingCode: string;
  customerName: string;
  photos: GalleryPhoto[];
  retouchQuota: number;
}

export function CanonDppCard({
  bookingCode,
  customerName,
  photos,
  retouchQuota,
}: CanonDppCardProps) {
  const initialPrefs = useMemo(() => loadAdminPrefs(), []);
  const [dppExePath, setDppExePath] = useState(initialPrefs.dppExePath);
  const [rawRootFolder, setRawRootFolder] = useState(initialPrefs.rawRootFolder);
  const [showPathConfig, setShowPathConfig] = useState(false);
  const [status, setStatus] = useState<DppStatusResponse | null>(null);
  const [launching, setLaunching] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectionSummary = useMemo(
    () => calculateGallerySelection(photos, retouchQuota),
    [photos, retouchQuota],
  );
  const selectedPhotos = useMemo(() => photos.filter((p) => p.selected), [photos]);

  useEffect(() => {
    let active = true;
    void fetchDppStatus().then((res) => {
      if (!active || !res) return;
      setStatus(res);
      if (res.detectedExePath) {
        setDppExePath((prev) => {
          const trimmed = prev.trim();
          const isDefaultOrEmpty =
            !trimmed || trimmed.toLowerCase() === DEFAULT_DPP_EXE_PATH.toLowerCase();
          const next = isDefaultOrEmpty ? res.detectedExePath : prev;
          saveAdminPrefs({ dppExePath: next });
          return next;
        });
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSavePaths = (nextExe: string, nextRaw: string) => {
    setDppExePath(nextExe);
    setRawRootFolder(nextRaw);
    saveAdminPrefs({ dppExePath: nextExe, rawRootFolder: nextRaw });
  };

  const handleDownloadBat = () => {
    setErrorMsg(null);
    const script = generateDppLaunchBat(bookingCode, photos, {
      customDppPath: dppExePath || DEFAULT_DPP_EXE_PATH,
      rawRootFolder: rawRootFolder.trim() || undefined,
      customerName,
    });
    const blob = new Blob([script], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Mo_DPP4_${bookingCode}.bat`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFeedback(
      rawRootFolder.trim()
        ? `Đã tải Mo_DPP4_${bookingCode}.bat — nháy đúp file để lọc RAW từ thư mục đã lưu và mở ngay Canon DPP 4.`
        : `Đã tải Mo_DPP4_${bookingCode}.bat — chép vào thư mục chứa file .CR2/.CR3 của đơn rồi nháy đúp để mở ngay trong Canon DPP 4.`,
    );
  };

  const handleLaunchDirect = async () => {
    setErrorMsg(null);
    setFeedback(null);
    if (!rawRootFolder.trim()) {
      setShowPathConfig(true);
      setErrorMsg(
        'Hãy dán đường dẫn thư mục chứa ảnh RAW (.CR2/.CR3) trên máy (VD: D:\\Anh_Goc\\2026-12) trước khi bấm Mở trực tiếp.',
      );
      return;
    }

    setLaunching(true);
    try {
      const targetFiles = (selectedPhotos.length > 0 ? selectedPhotos : photos).map(
        (p) => p.rawFilename || p.filename,
      );
      const res = await launchCanonDpp({
        bookingCode,
        exePath: dppExePath.trim() || undefined,
        rawFolderPath: rawRootFolder.trim(),
        selectedFiles: targetFiles,
        retouchBrief: selectionSummary.retouchBriefText,
      });
      const missingNote =
        res.missingFiles.length > 0
          ? ` (${res.missingFiles.length} file chưa thấy trong thư mục gốc)`
          : '';
      setFeedback(`${res.message}${missingNote}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể mở Canon DPP 4.');
    } finally {
      setLaunching(false);
    }
  };

  const canDirectLaunch = Boolean(status?.isLocalLoopback && status?.isWindows);

  return (
    <div className="rounded-2xl border border-hairline bg-surface p-5">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono-num text-xs font-bold text-season">
              <Camera className="h-3.5 w-3.5" />
              Canon DPP 4 · Chỉnh RAW (.CR2 / .CR3)
            </span>
            <span className="font-mono-num text-[11px] text-ink-muted">
              · {selectedPhotos.length > 0 ? `${selectedPhotos.length} tấm khách chọn` : `${photos.length} tấm trong đơn`}
            </span>
          </div>
          <h3 className="mt-1 text-base font-semibold text-ink">
            Lọc file RAW &amp; Mở nhanh trong Digital Photo Professional 4
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
            Tự động gom đúng các file <span className="font-mono-num">.CR2/.CR3</span> khách đã
            thả tim vào thư mục <span className="font-mono-num">02_Can_Retouch_{bookingCode}</span>,
            kèm phiếu <span className="font-mono-num">YEU_CAU_RETOUCH.txt</span> rồi mở thẳng vào
            Canon DPP 4.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowPathConfig((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-semibold text-ink hover:bg-subtle"
        >
          <Settings2 className="h-3.5 w-3.5 text-season" />
          {showPathConfig ? 'Ẩn đường dẫn máy' : 'Đường dẫn máy'}
        </button>
      </div>

      {/* Saved PC Paths Configuration */}
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <label
            htmlFor="dpp-raw-folder"
            className="flex items-center justify-between text-xs font-medium text-ink-secondary"
          >
            <span>Thư mục chứa ảnh RAW (.CR2/.CR3) trên máy</span>
            <span className="font-mono-num text-[10px] text-emerald-700 dark:text-emerald-400">
              Tự lưu trên máy
            </span>
          </label>
          <div className="relative mt-1">
            <FolderOpen className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              id="dpp-raw-folder"
              type="text"
              value={rawRootFolder}
              onChange={(e) => handleSavePaths(dppExePath, e.target.value)}
              placeholder="VD: D:\Nostaldern_RAW\2026-12-14 (để trống nếu đặt .bat cùng thư mục RAW)"
              className="font-mono-num w-full rounded-xl border border-hairline bg-canvas py-2 pr-3 pl-8 text-xs text-ink"
            />
          </div>
        </div>

        {(showPathConfig || canDirectLaunch) && (
          <div>
            <label
              htmlFor="dpp-exe-path"
              className="flex items-center justify-between text-xs font-medium text-ink-secondary"
            >
              <span>Đường dẫn Canon DPP4.exe</span>
              {status?.detectedExePath && (
                <span className="font-mono-num text-[10px] text-emerald-700 dark:text-emerald-400">
                  Đã nhận tự động
                </span>
              )}
            </label>
            <input
              id="dpp-exe-path"
              type="text"
              value={dppExePath}
              onChange={(e) => handleSavePaths(e.target.value, rawRootFolder)}
              placeholder={DEFAULT_DPP_EXE_PATH}
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
            />
          </div>
        )}
      </div>

      {/* Action Buttons */}
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        {canDirectLaunch && (
          <button
            type="button"
            disabled={launching}
            onClick={() => void handleLaunchDirect()}
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-season px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {launching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {launching ? 'Đang lọc RAW & mở DPP 4...' : 'Lọc RAW & Mở ngay trong DPP 4'}
          </button>
        )}

        <button
          type="button"
          onClick={handleDownloadBat}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors ${
            canDirectLaunch
              ? 'border border-hairline bg-canvas text-ink hover:bg-subtle'
              : 'bg-season hover:opacity-90'
          }`}
        >
          <Download className="h-3.5 w-3.5" />
          Tải Mo_DPP4_{bookingCode}.bat (1-Click Windows)
        </button>

        <span className="text-[11px] text-ink-muted">
          {canDirectLaunch
            ? 'Đang chạy trên Windows Local — mở DPP 4 trực tiếp 1 chạm.'
            : 'Chạy được mọi nơi: tải file .bat về máy Windows rồi nháy đúp để tự lọc RAW và mở DPP 4.'}
        </span>
      </div>

      {feedback && (
        <div
          role="status"
          className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="shrink-0 font-semibold underline"
          >
            Ẩn
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="shrink-0 font-semibold underline"
          >
            Đóng
          </button>
        </div>
      )}
    </div>
  );
}
