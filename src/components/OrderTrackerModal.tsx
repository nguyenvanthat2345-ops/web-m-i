import React, { useEffect, useState } from 'react';
import {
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
import { BookingRecord, GalleryRecord } from '../types/studio';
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
        className="w-full max-w-2xl rounded-3xl bg-[#FAF8F5] border border-[#1E1C1A]/15 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 bg-white border-b border-[#1E1C1A]/10">
          <div>
            <p className="text-[11px] uppercase tracking-[0.2em] text-[#B86E4B] font-semibold">
              Tra cứu tiến độ đơn chụp
            </p>
            <h3 id="order-tracker-title" className="font-serif text-2xl font-semibold text-[#1E1C1A]">
              Theo dõi đơn & Mở Gallery nhanh
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ tra cứu"
            className="w-9 h-9 rounded-full border border-[#1E1C1A]/15 flex items-center justify-center text-[#1E1C1A]/70 hover:bg-[#1E1C1A]/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <form onSubmit={handleSearch} className="grid sm:grid-cols-[1fr_170px_auto] gap-3">
            <div>
              <label className="block text-xs font-medium text-[#1E1C1A]/75 mb-1">
                Mã đơn chụp
              </label>
              <input
                type="text"
                value={bookingCode}
                onChange={(e) => setBookingCode(e.target.value.toUpperCase())}
                placeholder="VD: NS-2026-8842"
                className="w-full rounded-xl border border-[#1E1C1A]/20 bg-white px-3.5 py-2.5 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#B86E4B]/40"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#1E1C1A]/75 mb-1">
                4 số cuối SĐT
              </label>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={4}
                value={last4Phone}
                onChange={(e) => setLast4Phone(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="VD: 6789"
                className="w-full rounded-xl border border-[#1E1C1A]/20 bg-white px-3.5 py-2.5 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-[#B86E4B]/40"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={loading}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E1C1A] text-white px-5 py-2.5 text-sm font-semibold hover:bg-[#B86E4B] transition disabled:opacity-60"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Tra cứu
              </button>
            </div>
          </form>

          <div className="flex items-center gap-2 text-xs text-[#1E1C1A]/65 bg-white rounded-xl px-3.5 py-2.5 border border-[#1E1C1A]/10">
            <ShieldCheck className="w-4 h-4 text-[#4A6B5D] shrink-0" />
            <span>
              Xác thực 2 lớp bằng Mã đơn + 4 số cuối SĐT để bảo vệ thông tin buổi chụp và mã PIN Gallery.
            </span>
          </div>

          {error && (
            <div className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-4 rounded-2xl bg-white border border-[#1E1C1A]/12 p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E1C1A]/10 pb-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#B86E4B] bg-[#B86E4B]/10 px-2.5 py-1 rounded-full">
                    {result.bookingCode}
                  </span>
                  <h4 className="font-serif text-xl font-semibold text-[#1E1C1A] mt-2">
                    {result.customerName || 'Khách hàng Nostaldern'} · {result.packageName}
                  </h4>
                  <p className="text-xs text-[#1E1C1A]/70 mt-1 flex flex-wrap items-center gap-2">
                    <span>Ngày chụp: {result.date || 'Chưa chốt'}</span>
                    <span>•</span>
                    <span>{result.slotLabel || result.slotId}</span>
                  </p>
                  {result.location && (
                    <p className="text-xs text-[#4A6B5D] mt-1 inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" />
                      {result.location}
                    </p>
                  )}
                </div>

                {result.galleryPin && (
                  <div className="rounded-xl bg-[#FAF8F5] border border-[#1E1C1A]/12 px-3.5 py-2 text-right">
                    <p className="text-[11px] uppercase tracking-wider text-[#1E1C1A]/55">
                      PIN Gallery
                    </p>
                    <p className="font-mono text-lg font-bold text-[#1E1C1A] tracking-widest">
                      {result.galleryPin}
                    </p>
                  </div>
                )}
              </div>

              {isCancelled ? (
                <div className="flex items-center gap-2.5 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                  <XCircle className="w-5 h-5 shrink-0" />
                  <span>Đơn chụp này đã được hủy. Liên hệ Zalo studio nếu bạn cần đặt lại lịch mới.</span>
                </div>
              ) : (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#1E1C1A]/60 mb-3">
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
                              ? 'border-[#B86E4B] bg-[#B86E4B]/10'
                              : done
                                ? 'border-[#4A6B5D]/35 bg-[#4A6B5D]/8'
                                : 'border-[#1E1C1A]/10 bg-[#FAF8F5]'
                          }`}
                          title={step.hint}
                        >
                          <div className="flex justify-center mb-1">
                            {done ? (
                              <CheckCircle2
                                className={`w-4 h-4 ${current ? 'text-[#B86E4B]' : 'text-[#4A6B5D]'}`}
                              />
                            ) : (
                              <Circle className="w-4 h-4 text-[#1E1C1A]/25" />
                            )}
                          </div>
                          <p
                            className={`text-xs font-semibold ${
                              done ? 'text-[#1E1C1A]' : 'text-[#1E1C1A]/45'
                            }`}
                          >
                            {step.label}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-xs text-[#1E1C1A]/65 mt-2">
                    Trạng thái hiện tại: <strong className="text-[#1E1C1A]">{PROGRESS_STEPS[activeStepIdx]?.hint}</strong>
                  </p>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3 rounded-xl bg-[#FAF8F5] border border-[#1E1C1A]/10 p-3.5 text-center">
                <div>
                  <p className="text-[11px] text-[#1E1C1A]/60">Tổng chi phí</p>
                  <p className="font-semibold text-sm text-[#1E1C1A]">{formatVnd(result.totalAmount)}</p>
                </div>
                <div>
                  <p className="text-[11px] text-[#1E1C1A]/60">Đã thanh toán</p>
                  <p className="font-semibold text-sm text-[#4A6B5D]">{formatVnd(result.paidAmount)}</p>
                </div>
                <div>
                  <p className="text-[11px] text-[#1E1C1A]/60">Còn lại</p>
                  <p className="font-semibold text-sm text-[#B86E4B]">
                    {result.balancePaid ? 'Đã tất toán' : formatVnd(remainingAmount)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-[#1E1C1A]/65">
                  {result.hasDriveFolder
                    ? 'Kho ảnh Drive đã sẵn sàng — bấm nút bên cạnh để vào chọn & tải ảnh.'
                    : 'Ảnh sẽ xuất hiện trong Gallery ngay sau khi buổi chụp hoàn tất.'}
                </p>

                <button
                  type="button"
                  onClick={() => {
                    onOpenGallery(result.bookingCode, result.galleryPin || '');
                    onClose();
                  }}
                  className="inline-flex items-center gap-2 rounded-full bg-[#B86E4B] text-white px-5 py-2.5 text-xs font-semibold hover:bg-[#1E1C1A] transition"
                >
                  <Images className="w-4 h-4" />
                  Mở Gallery nhận ảnh
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
