import React, { useEffect, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Circle,
  Images,
  Loader2,
  MapPin,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  getBridgeConfig,
  trackBookingViaWorker,
  TrackedBookingSnapshot,
} from '../services/bridgeApi';
import { BookingRecord, GalleryRecord, TimeSlotId } from '../types/studio';
import { downloadCustomerBookingIcs } from '../utils/calendarExport';
import { formatVnd } from '../utils/studioLogic';

interface OrderTrackerModalProps {
  open: boolean;
  onClose: () => void;
  bookings: BookingRecord[];
  galleries?: GalleryRecord[];
  onOpenGallery: (bookingCode: string, pin: string) => void;
}

const PROGRESS_STEPS: Array<{ key: string; label: string; hint: string }> = [
  { key: 'pending', label: 'Chờ cọc', hint: 'Đơn vừa tạo, chờ xác nhận cọc' },
  { key: 'deposited', label: 'Giữ lịch', hint: 'Đã xác nhận cọc & khóa ca chụp' },
  { key: 'shot', label: 'Đã chụp', hint: 'Đã hoàn tất buổi chụp' },
  { key: 'selecting', label: 'Chọn ảnh', hint: 'Ảnh gốc đang mở để bạn chọn' },
  { key: 'retouching', label: 'Retouch', hint: 'Studio đang chỉnh màu & hậu kỳ' },
  { key: 'delivered', label: 'Đã giao', hint: 'Hoàn tất & sẵn sàng tải full HD' },
];

function resolveStepIndex(status: string): number {
  const idx = PROGRESS_STEPS.findIndex((step) => step.key === status);
  return idx >= 0 ? idx : 0;
}

export const OrderTrackerModal: React.FC<OrderTrackerModalProps> = ({
  open,
  onClose,
  bookings,
  galleries = [],
  onOpenGallery,
}) => {
  const [bookingCode, setBookingCode] = useState('');
  const [last4Phone, setLast4Phone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TrackedBookingSnapshot | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const lookupLocalFallback = (code: string, last4: string): TrackedBookingSnapshot | null => {
    const matched = bookings.find(
      (item) =>
        item.bookingCode.trim().toUpperCase() === code &&
        item.customerPhone.replace(/\D/g, '').slice(-4) === last4,
    );
    if (!matched) return null;
    const matchedGallery = galleries.find((g) => g.bookingCode === matched.bookingCode);
    return {
      bookingCode: matched.bookingCode,
      customerName: matched.customerName,
      packageName: matched.packageName,
      date: matched.date,
      slotId: matched.slotId,
      slotLabel: matched.slotLabel,
      location: matched.location,
      status: matched.status,
      totalAmount: matched.totalAmount,
      depositAmount: matched.depositAmount,
      paidAmount: matched.paidAmount,
      galleryPin: matched.galleryPin || matchedGallery?.pin || '',
      hasDriveFolder: Boolean(
        matched.driveFolderUrl ||
          matched.rootFolderId ||
          matchedGallery?.driveFolderUrl ||
          matchedGallery?.rootFolderId,
      ),
      selectionLocked: Boolean(matchedGallery?.selectionLocked),
      balancePaid: Boolean(matchedGallery?.balancePaid),
    };
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = bookingCode.trim().toUpperCase();
    const cleanLast4 = last4Phone.replace(/\D/g, '').slice(-4);

    if (!cleanCode || cleanLast4.length !== 4) {
      setError('Vui lòng nhập đầy đủ mã đơn và 4 số cuối SĐT đặt lịch.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const { workerUrl } = getBridgeConfig();
      if (workerUrl) {
        const snapshot = await trackBookingViaWorker(cleanCode, cleanLast4);
        setResult(snapshot);
      } else {
        const local = lookupLocalFallback(cleanCode, cleanLast4);
        if (!local) {
          throw new Error('Không tìm thấy đơn hàng hoặc 4 số cuối SĐT chưa khớp.');
        }
        setResult(local);
      }
    } catch (err) {
      const local = lookupLocalFallback(cleanCode, cleanLast4);
      if (local) {
        setResult(local);
      } else {
        setResult(null);
        setError(err instanceof Error ? err.message : 'Không thể tra cứu đơn hàng.');
      }
    } finally {
      setLoading(false);
    }
  };

  const remainingAmount = result ? Math.max(0, result.totalAmount - result.paidAmount) : 0;
  const activeStepIdx = result ? resolveStepIndex(result.status) : 0;
  const isCancelled = result?.status === 'cancelled';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-tracker-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-3xl bg-canvas border border-hairline shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 bg-surface border-b border-hairline">
          <div>
            <p className="text-[11px] uppercase tracking-[0.2em] text-season font-semibold">
              Tra cứu tiến độ đơn chụp
            </p>
            <h3 id="order-tracker-title" className="font-editorial text-2xl font-semibold text-ink">
              Theo dõi đơn &amp; Mở Gallery nhanh
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ tra cứu"
            className="w-9 h-9 rounded-full border border-hairline flex items-center justify-center text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <form onSubmit={handleSearch} className="grid sm:grid-cols-[1fr_170px_auto] gap-3">
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1">
                Mã đơn chụp
              </label>
              <input
                type="text"
                value={bookingCode}
                onChange={(e) => setBookingCode(e.target.value.toUpperCase())}
                placeholder="VD: NS-2026-8842"
                className="w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-sm font-mono-num uppercase text-ink focus:outline-none focus:border-season"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1">
                4 số cuối SĐT
              </label>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={4}
                value={last4Phone}
                onChange={(e) => setLast4Phone(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="VD: 6789"
                className="w-full rounded-xl border border-hairline bg-surface px-3.5 py-2.5 text-sm font-mono-num tracking-widest text-ink focus:outline-none focus:border-season"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={loading}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-season text-[var(--accent-on)] px-5 py-2.5 text-sm font-semibold hover:opacity-90 transition disabled:opacity-60"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Tra cứu
              </button>
            </div>
          </form>

          <div className="flex items-center gap-2 text-xs text-ink-secondary bg-surface rounded-xl px-3.5 py-2.5 border border-hairline">
            <ShieldCheck className="w-4 h-4 text-season shrink-0" />
            <span>
              Xác thực 2 lớp bằng Mã đơn + 4 số cuối SĐT để bảo vệ thông tin buổi chụp và mã PIN Gallery.
            </span>
          </div>

          {error && (
            <div className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:border-red-900/60 dark:text-red-300">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-4 rounded-2xl bg-surface border border-hairline p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono-num font-semibold text-season bg-season-soft px-2.5 py-1 rounded-full">
                    {result.bookingCode}
                  </span>
                  <h4 className="font-editorial text-xl font-semibold text-ink mt-2">
                    {result.customerName || 'Khách hàng Nostaldern'} · {result.packageName}
                  </h4>
                  <p className="text-xs text-ink-secondary mt-1 flex flex-wrap items-center gap-2">
                    <span>Ngày chụp: {result.date || 'Chưa chốt'}</span>
                    <span>•</span>
                    <span>{result.slotLabel || result.slotId}</span>
                  </p>
                  {result.location && (
                    <p className="text-xs text-season mt-1 inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" />
                      {result.location}
                    </p>
                  )}
                </div>

                {result.galleryPin && (
                  <div className="rounded-xl bg-canvas border border-hairline px-3.5 py-2 text-right">
                    <p className="text-[11px] uppercase tracking-wider text-ink-muted">
                      PIN Gallery
                    </p>
                    <p className="font-mono-num text-lg font-bold text-ink tracking-widest">
                      {result.galleryPin}
                    </p>
                  </div>
                )}
              </div>

              {isCancelled ? (
                <div className="flex items-center gap-2.5 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:border-red-900/60 dark:text-red-300">
                  <XCircle className="w-5 h-5 shrink-0" />
                  <span>Đơn chụp này đã được hủy. Liên hệ Zalo studio nếu bạn cần đặt lại lịch mới.</span>
                </div>
              ) : (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-3">
                    Tiến độ 6 bước
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                    {PROGRESS_STEPS.map((step, idx) => {
                      const done = idx <= activeStepIdx;
                      const current = idx === activeStepIdx;
                      return (
                        <div
                          key={step.key}
                          className={`rounded-xl border px-2.5 py-2.5 text-center transition ${
                            current
                              ? 'border-season bg-season-soft'
                              : done
                                ? 'border-season/40 bg-subtle'
                                : 'border-hairline bg-canvas'
                          }`}
                          title={step.hint}
                        >
                          <div className="flex justify-center mb-1">
                            {done ? (
                              <CheckCircle2
                                className={`w-4 h-4 ${current ? 'text-season' : 'text-emerald-600 dark:text-emerald-400'}`}
                              />
                            ) : (
                              <Circle className="w-4 h-4 text-ink-muted/50" />
                            )}
                          </div>
                          <p
                            className={`text-xs font-semibold ${
                              done ? 'text-ink' : 'text-ink-muted'
                            }`}
                          >
                            {step.label}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-xs text-ink-secondary mt-2">
                    Trạng thái hiện tại: <strong className="text-ink">{PROGRESS_STEPS[activeStepIdx]?.hint}</strong>
                  </p>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3 rounded-xl bg-canvas border border-hairline p-3.5 text-center">
                <div>
                  <p className="text-[11px] text-ink-muted">Tổng chi phí</p>
                  <p className="font-mono-num font-semibold text-sm text-ink">{formatVnd(result.totalAmount)}</p>
                </div>
                <div>
                  <p className="text-[11px] text-ink-muted">Đã thanh toán</p>
                  <p className="font-mono-num font-semibold text-sm text-emerald-700 dark:text-emerald-400">{formatVnd(result.paidAmount)}</p>
                </div>
                <div>
                  <p className="text-[11px] text-ink-muted">Còn lại</p>
                  <p className="font-mono-num font-semibold text-sm text-season">
                    {result.balancePaid ? 'Đã tất toán' : formatVnd(remainingAmount)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-ink-secondary">
                  {result.hasDriveFolder
                    ? 'Kho ảnh Drive đã sẵn sàng — bấm nút bên cạnh để vào chọn & tải ảnh.'
                    : 'Ảnh sẽ xuất hiện trong Gallery ngay sau khi buổi chụp hoàn tất.'}
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  {!isCancelled && result.date && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadCustomerBookingIcs({
                          bookingCode: result.bookingCode,
                          packageName: result.packageName,
                          date: result.date,
                          slotId:
                            result.slotId === 'morning' ||
                            result.slotId === 'afternoon' ||
                            result.slotId === 'evening'
                              ? (result.slotId as TimeSlotId)
                              : 'afternoon',
                          slotLabel: result.slotLabel,
                          location: result.location,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas px-4 py-2.5 text-xs font-semibold text-ink hover:bg-subtle transition"
                    >
                      <CalendarPlus className="w-3.5 h-3.5 text-season" />
                      Lưu lịch (.ics)
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onOpenGallery(result.bookingCode, result.galleryPin || '');
                      onClose();
                    }}
                    className="inline-flex items-center gap-2 rounded-full bg-season text-[var(--accent-on)] px-5 py-2.5 text-xs font-semibold hover:opacity-90 transition"
                  >
                    <Images className="w-4 h-4" />
                    Mở Gallery nhận ảnh
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
