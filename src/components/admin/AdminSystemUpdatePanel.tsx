import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  GitBranch,
  History,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { useState } from 'react';
import {
  enableAdminPhonePush,
  getRegisteredPushTokenPreview,
  loadSavedVapidKey,
  saveVapidKey,
  sendTestAdminPushViaWorker,
} from '../../services/pushNotifications';
import {
  SystemSyncStep,
  SystemUpdateStatus,
} from '../../services/systemUpdateApi';
import { sanitizeExternalHref } from '../../utils/mediaHelper';

interface AdminSystemUpdatePanelProps {
  status: SystemUpdateStatus | null;
  checking: boolean;
  updating: boolean;
  autoPullEnabled: boolean;
  syncSteps: SystemSyncStep[];
  updateMessage: string | null;
  updateError: string | null;
  reloadingSoon: boolean;
  onToggleAutoPull: (enabled: boolean) => void;
  onCheckNow: () => void;
  onUpdateNow: () => void;
}

function formatViTime(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export function AdminSystemUpdatePanel({
  status,
  checking,
  updating,
  autoPullEnabled,
  syncSteps,
  updateMessage,
  updateError,
  reloadingSoon,
  onToggleAutoPull,
  onCheckNow,
  onUpdateNow,
}: AdminSystemUpdatePanelProps) {
  const isSupported = Boolean(status?.supported);
  const behindCount = status?.behindCount ?? 0;
  const aheadCount = status?.aheadCount ?? 0;
  const localChangedCount = status?.localChangedCount ?? 0;
  const isUpToDate = Boolean(status?.isUpToDate);
  const needsSync = isSupported && !isUpToDate;
  const safeRepoUrl = sanitizeExternalHref(status?.remoteUrl);

  const [vapidKeyInput, setVapidKeyInput] = useState<string>(() => loadSavedVapidKey());
  const [registeredPreview, setRegisteredPreview] = useState<string>(() =>
    getRegisteredPushTokenPreview(),
  );
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushFeedback(null);
    setPushError(null);
    try {
      const res = await enableAdminPhonePush(vapidKeyInput);
      if (res.ok) {
        setPushFeedback(res.message);
        setRegisteredPreview(getRegisteredPushTokenPreview());
      } else {
        setPushError(res.message);
      }
    } catch (err) {
      setPushError(err instanceof Error ? err.message : 'Không thể bật thông báo đẩy.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    setPushBusy(true);
    setPushFeedback(null);
    setPushError(null);
    try {
      const res = await sendTestAdminPushViaWorker();
      if (res.ok) {
        if (res.sent > 0) {
          setPushFeedback(`Đã gửi thông báo thử tới ${res.sent} thiết bị thành công!`);
        } else {
          setPushError(
            'Chưa có thiết bị nào đăng ký nhận thông báo. Hãy bấm "Bật thông báo trên thiết bị này" trước.',
          );
        }
      } else {
        setPushError(res.error || 'Không thể gửi thông báo thử.');
      }
    } catch {
      setPushError('Lỗi kết nối Cloudflare Worker khi gửi thông báo thử.');
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Main System Update & Two-Way GitHub Sync Status Card */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-num text-xs font-semibold text-season">
                Hệ thống &amp; Cập nhật tự động
              </span>
              {isSupported && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    isUpToDate
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {isUpToDate ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      Đã mới nhất
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3 w-3" />
                      Chưa mới nhất
                    </>
                  )}
                </span>
              )}
            </div>

            <h2 className="mt-1.5 font-editorial text-2xl font-semibold text-ink">
              {!status
                ? 'Đang kiểm tra phiên bản hệ thống...'
                : !isSupported
                  ? 'Chế độ xem thông tin hệ thống'
                  : isUpToDate
                    ? 'Hệ thống đang dùng phiên bản mới nhất'
                    : 'Có dữ liệu hoặc bản cập nhật mới cần đồng bộ'}
            </h2>

            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              {!status
                ? 'Hệ thống đang kết nối GitHub để đối chiếu mã nguồn hiện tại.'
                : !isSupported
                  ? status.reason ||
                    'Tính năng đồng bộ 2 chiều với GitHub hoạt động trên ứng dụng Desktop Admin chạy cục bộ trên máy tính.'
                  : isUpToDate
                    ? 'Mã nguồn trên máy Admin và kho GitHub hoàn toàn trùng khớp. Không có file thay đổi hay bản cập nhật nào đang chờ.'
                    : 'Bấm “Cập nhật & Đồng bộ ngay” để tự động đẩy file mới/chỉnh sửa lên GitHub, tải bản mới nhất về máy, đồng bộ thư viện và tự tải lại giao diện.'}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={checking || updating}
              onClick={onCheckNow}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-xs font-semibold text-ink transition-colors hover:bg-subtle disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-season ${checking ? 'animate-spin' : ''}`} />
              {checking ? 'Đang kiểm tra...' : 'Kiểm tra bản mới'}
            </button>

            {status && !isSupported && (
              <a
                href="http://localhost:3000/?mode=admin"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 py-2.5 text-xs font-semibold text-[var(--accent-on)] shadow-xs transition-opacity hover:opacity-90"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Mở Desktop Admin Local (3000)
              </a>
            )}

            {isSupported && (
              <button
                type="button"
                disabled={updating || checking}
                onClick={onUpdateNow}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-60 ${
                  needsSync
                    ? 'bg-season text-[var(--accent-on)] shadow-xs'
                    : 'border border-strong/20 bg-surface text-ink hover:bg-subtle'
                }`}
              >
                {updating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowDownToLine className="h-3.5 w-3.5" />
                )}
                {updating
                  ? 'Đang đồng bộ 2 chiều...'
                  : needsSync
                    ? 'Cập nhật & Đồng bộ ngay'
                    : 'Đồng bộ lại & Tải lại'}
              </button>
            )}
          </div>
        </div>

        {/* Status Notification Alert when NOT up-to-date */}
        {needsSync && (
          <div
            role="status"
            className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5">
                <p className="font-semibold">
                  Chi tiết chênh lệch giữa máy cục bộ và GitHub:
                </p>
                <ul className="space-y-1 text-amber-900">
                  {behindCount > 0 && (
                    <li className="flex items-center gap-1.5">
                      <ArrowDownToLine className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        <strong>{behindCount} bản cập nhật mới</strong> trên GitHub chưa tải về
                        {status?.remoteMessage ? ` (“${status.remoteMessage}”)` : ''}.
                      </span>
                    </li>
                  )}
                  {(localChangedCount > 0 || aheadCount > 0) && (
                    <li className="flex items-center gap-1.5">
                      <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Có{' '}
                        {localChangedCount > 0 && (
                          <strong>{localChangedCount} file mới/đã chỉnh sửa</strong>
                        )}
                        {localChangedCount > 0 && aheadCount > 0 ? ' và ' : ''}
                        {aheadCount > 0 && (
                          <strong>{aheadCount} bản lưu cục bộ</strong>
                        )}{' '}
                        chưa tải lên GitHub.
                      </span>
                    </li>
                  )}
                </ul>
              </div>
              <button
                type="button"
                disabled={updating}
                onClick={onUpdateNow}
                className="shrink-0 rounded-xl bg-amber-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-950 disabled:opacity-60"
              >
                {updating ? 'Đang xử lý...' : 'Đồng bộ & Cập nhật ngay'}
              </button>
            </div>
          </div>
        )}

        {/* Live Success / Reloading / Error Feedback */}
        {updateMessage && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-950"
          >
            {reloadingSoon ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-700" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            )}
            <span>{updateMessage}</span>
          </div>
        )}

        {updateError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
            <span>{updateError}</span>
          </div>
        )}

        {/* Step-by-step Pipeline Execution Log */}
        {syncSteps.length > 0 && (
          <div className="mt-4 rounded-xl border border-hairline bg-canvas p-4">
            <p className="text-xs font-semibold text-ink">Nhật ký dây chuyền đồng bộ</p>
            <ol className="mt-2.5 space-y-2 text-xs">
              {syncSteps.map((step, idx) => (
                <li key={`${step.label}-${idx}`} className="flex items-start gap-2.5">
                  {step.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">
                      Bước {idx + 1}: {step.label}
                    </p>
                    <p className="text-ink-secondary">{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Summary Metrics Grid */}
        {isSupported && status && (
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-hairline bg-canvas p-3.5">
              <p className="text-[11px] text-ink-muted">Phiên bản trên máy</p>
              <p className="mt-1 font-mono-num text-sm font-bold text-ink">
                {status.localSha || '—'}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-ink-secondary" title={status.localMessage}>
                {status.localMessage || 'Chưa có commit'}
              </p>
            </div>

            <div className="rounded-xl border border-hairline bg-canvas p-3.5">
              <p className="text-[11px] text-ink-muted">Phiên bản trên GitHub</p>
              <p className="mt-1 font-mono-num text-sm font-bold text-season">
                {status.remoteSha || '—'}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-ink-secondary" title={status.remoteMessage}>
                {status.remoteMessage || 'Đã đồng bộ'}
              </p>
            </div>

            <div className="rounded-xl border border-hairline bg-canvas p-3.5">
              <p className="text-[11px] text-ink-muted">Nhánh Git &amp; Kho lưu trữ</p>
              <p className="mt-1 flex items-center gap-1.5 font-mono-num text-sm font-bold text-ink">
                <GitBranch className="h-3.5 w-3.5 text-season" />
                {status.branch}
              </p>
              {safeRepoUrl ? (
                <a
                  href={safeRepoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-season underline underline-offset-2"
                >
                  Mở kho GitHub
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <p className="mt-0.5 text-[11px] text-ink-muted">Chưa gắn remote</p>
              )}
            </div>

            <div className="rounded-xl border border-hairline bg-canvas p-3.5">
              <p className="text-[11px] text-ink-muted">Kiểm tra gần nhất</p>
              <p className="mt-1 flex items-center gap-1.5 font-mono-num text-xs font-bold text-ink">
                <Clock className="h-3.5 w-3.5 text-season" />
                {formatViTime(status.checkedAtIso)}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-secondary">
                Tự kiểm tra lại mỗi 3 phút
              </p>
            </div>
          </div>
        )}

        {/* Auto-Update Preference & Security Guarantee */}
        {isSupported && (
          <div className="mt-5 flex flex-col justify-between gap-3 border-t border-hairline pt-4 sm:flex-row sm:items-center">
            <label className="inline-flex cursor-pointer items-start gap-2.5 text-xs text-ink">
              <input
                type="checkbox"
                checked={autoPullEnabled}
                onChange={(e) => onToggleAutoPull(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-emerald-700"
              />
              <span>
                <strong className="block text-ink">
                  Tự động đồng bộ &amp; cập nhật khi phát hiện phiên bản mới
                </strong>
                <span className="text-ink-secondary">
                  Khi bật, Desktop Admin tự kéo bản mới từ GitHub và tải lại giao diện ngay khi có thay đổi.
                </span>
              </span>
            </label>

            <div className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-canvas px-3 py-1.5 text-[11px] text-ink-secondary">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
              <span>Luôn giữ nguyên .env &amp; khóa API cục bộ</span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom 2-Column Detail: Local Changed Files + Recent Commit History */}
      {isSupported && status && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Local Changed Files Queue */}
          <div className="rounded-2xl border border-hairline bg-surface p-5">
            <div className="flex items-center justify-between gap-2 border-b border-hairline pb-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <FileCode2 className="h-4 w-4 text-season" />
                File mới / đã sửa trên máy ({status.localChangedCount})
              </h3>
              <span className="font-mono-num text-[11px] text-ink-muted">
                Chờ tải lên GitHub
              </span>
            </div>

            {status.localChangedFiles.length === 0 ? (
              <p className="py-6 text-center text-xs text-ink-muted">
                Không có file code nào chưa đồng bộ lên GitHub.
              </p>
            ) : (
              <ul className="mt-3 max-h-60 space-y-1.5 overflow-y-auto text-xs">
                {status.localChangedFiles.map((filePath) => (
                  <li
                    key={filePath}
                    className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2 font-mono-num text-[11px] text-ink"
                  >
                    <span className="truncate">{filePath}</span>
                    <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                      Chờ đẩy
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Recent Commits History */}
          <div className="rounded-2xl border border-hairline bg-surface p-5">
            <div className="flex items-center justify-between gap-2 border-b border-hairline pb-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <History className="h-4 w-4 text-season" />
                Lịch sử phiên bản gần nhất
              </h3>
              <span className="font-mono-num text-[11px] text-ink-muted">
                5 bản gần nhất
              </span>
            </div>

            {status.recentCommits.length === 0 ? (
              <p className="py-6 text-center text-xs text-ink-muted">
                Chưa đọc được lịch sử phiên bản Git.
              </p>
            ) : (
              <ul className="mt-3 space-y-2 text-xs">
                {status.recentCommits.map((commit, idx) => (
                  <li
                    key={`${commit.sha}-${idx}`}
                    className="rounded-lg border border-hairline bg-canvas px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-num text-[11px] font-bold text-season">
                        {commit.sha}
                        {idx === 0 ? ' · Hiện tại' : ''}
                      </span>
                      <span className="font-mono-num text-[10px] text-ink-muted">
                        {formatViTime(commit.dateIso)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-ink">{commit.message}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Mobile PWA Push Notifications Card (NL Admin App on Phone) */}
      <div className="rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <div className="flex items-center gap-2 font-mono-num text-xs font-semibold text-season">
              <Smartphone className="h-4 w-4" />
              <span>Thông báo về Điện thoại (App NL Admin PWA)</span>
            </div>
            <h3 className="mt-1 text-lg font-semibold text-ink">
              Báo ngay về điện thoại khi có đơn mới, tiền cọc về hoặc khách chốt ảnh
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              Mở <code className="font-mono-num rounded bg-canvas px-1.5 py-0.5">?mode=admin</code>{' '}
              trên điện thoại → cài ra màn hình chính thành app riêng <strong>NL Admin</strong> →
              dán Web Push VAPID Key bên dưới và bấm <strong>Bật thông báo trên thiết bị này</strong>.
            </p>
          </div>
          {registeredPreview && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-semibold text-emerald-800">
              <BellRing className="h-3.5 w-3.5" />
              {registeredPreview}
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <label
              htmlFor="admin-fcm-vapid-key"
              className="block text-xs font-medium text-ink-secondary"
            >
              Firebase Web Push VAPID Key (lấy miễn phí trong Firebase Console → Cloud Messaging)
            </label>
            <input
              id="admin-fcm-vapid-key"
              type="text"
              value={vapidKeyInput}
              onChange={(e) => {
                setVapidKeyInput(e.target.value);
                saveVapidKey(e.target.value);
              }}
              placeholder="VD: BPa9x... (chuỗi Web Push certificate public key)"
              className="font-mono-num mt-1 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
            />
          </div>
          <div className="flex flex-wrap items-end gap-2 lg:col-span-5">
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void handleEnablePush()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 py-2.5 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {pushBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bell className="h-3.5 w-3.5" />}
              Bật thông báo thiết bị này
            </button>
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void handleSendTestPush()}
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-xs font-semibold text-ink hover:bg-subtle disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5 text-season" />
              Gửi thử
            </button>
          </div>
        </div>

        {pushFeedback && (
          <p
            role="status"
            className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-950"
          >
            {pushFeedback}
          </p>
        )}
        {pushError && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900"
          >
            {pushError}
          </p>
        )}
      </div>
    </div>
  );
}
