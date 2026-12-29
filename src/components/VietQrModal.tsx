import {
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CONTACT_INFO } from '../data/catalog';
import { fetchBookingStatusFromWorker, isBridgeConfigured } from '../services/bridgeApi';
import { subscribeBookingRealtime } from '../services/studioStore';
import { BankConfig, BookingRecord } from '../types/studio';
import { downloadCustomerBookingIcs } from '../utils/calendarExport';
import { sanitizeExternalHref } from '../utils/mediaHelper';
import { downloadAgreementPdf } from '../utils/pdfAgreement';
import { formatDateVi, formatVnd, resolvePaymentQrUrl } from '../utils/studioLogic';

interface VietQrModalProps {
  booking: BookingRecord;
  bank: BankConfig;
  zaloUrl?: string;
  zaloPhone?: string;
  onClose: () => void;
  onConfirmPayment: (bookingCode: string, paidAmount: number, bankRef: string) => void;
  onOpenGallery: (bookingCode: string, pin: string) => void;
}

export function VietQrModal({
  booking,
  bank,
  zaloUrl,
  zaloPhone,
  onClose,
  onConfirmPayment,
  onOpenGallery,
}: VietQrModalProps) {
  const [secondsLeft, setSecondsLeft] = useState(30 * 60);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [qrImgFailed, setQrImgFailed] = useState(false);
  const [qrSaveHint, setQrSaveHint] = useState<string | null>(null);
  const [qrSaveNeedsDirectLink, setQrSaveNeedsDirectLink] = useState(false);

  const safeZaloHref =
    sanitizeExternalHref(zaloUrl) ||
    sanitizeExternalHref(
      zaloPhone ? `https://zalo.me/${zaloPhone.replace(/\D/g, '')}` : CONTACT_INFO.zaloUrl,
    ) ||
    CONTACT_INFO.zaloUrl;

  const remainingDeposit = Math.max(0, booking.depositAmount - booking.paidAmount);
  const isDeposited =
    booking.status === 'deposited' ||
    (booking.paidAmount >= booking.depositAmount && booking.depositAmount > 0);
  const qrAmount = remainingDeposit > 0 ? remainingDeposit : booking.depositAmount;
  const qrUrl = resolvePaymentQrUrl(bank, qrAmount, booking.bookingCode, 'COC');
  const trimmedQrUrl = qrUrl.trim();
  const safeQrHref =
    sanitizeExternalHref(trimmedQrUrl) ||
    (trimmedQrUrl.startsWith('/assets/') && !trimmedQrUrl.includes('..') ? trimmedQrUrl : '');
  const isCustomQrImage = Boolean(bank.qrImageUrl?.trim());
  const transferNote = `COC ${booking.bookingCode}`;

  const bridgeActive = isBridgeConfigured();

  const applyPaymentUpdate = useCallback(
    (paidAmount: number | undefined, bankRef: string | undefined, status?: string) => {
      if (paidAmount === undefined && status !== 'deposited') return;
      const nextPaid = Math.max(booking.paidAmount, paidAmount ?? 0);
      const effectivePaid =
        status === 'deposited' && nextPaid < booking.depositAmount
          ? booking.depositAmount
          : nextPaid;
      if (effectivePaid > booking.paidAmount || (status === 'deposited' && !isDeposited)) {
        onConfirmPayment(booking.bookingCode, effectivePaid, bankRef || 'SEPAY-AUTO');
      }
    },
    [booking.bookingCode, booking.depositAmount, booking.paidAmount, isDeposited, onConfirmPayment],
  );

  // 30-minute hold countdown
  useEffect(() => {
    if (isDeposited) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isDeposited]);

  // Realtime Firestore onSnapshot listener (auto-closes QR immediately when SePay/PayOS webhook fires)
  useEffect(() => {
    if (isDeposited) return;
    const unsub = subscribeBookingRealtime(booking.bookingCode, (patch) => {
      applyPaymentUpdate(patch.paidAmount, patch.bankRef, patch.status);
    });
    return () => unsub();
  }, [booking.bookingCode, isDeposited, applyPaymentUpdate]);

  // Realtime Cloudflare Worker polling fallback for unauthenticated guests + mobile visibilitychange sync
  const checkPaymentNow = useCallback(
    async (manual = false) => {
      if (isDeposited) return;
      setChecking(true);
      if (manual) setCheckNote(null);
      try {
        const snapshot = await fetchBookingStatusFromWorker(booking.bookingCode);
        if (snapshot) {
          applyPaymentUpdate(snapshot.paidAmount, snapshot.bankRef, snapshot.status);
          if (manual && snapshot.paidAmount < booking.depositAmount && snapshot.status === 'pending') {
            setCheckNote(
              'Chưa ghi nhận giao dịch mới. Hệ thống vẫn đang tự động lắng nghe tín hiệu ngân hàng.',
            );
          }
        } else if (manual) {
          setCheckNote(
            bridgeActive
              ? 'Đang chờ ngân hàng gửi tín hiệu xác nhận (thường mất 5–15 giây sau khi chuyển).'
              : 'Chưa gắn URL Cloudflare Worker. Bạn có thể gửi ảnh biên lai qua Zalo để studio duyệt lịch ngay.',
          );
        }
      } finally {
        setChecking(false);
      }
    },
    [applyPaymentUpdate, booking.bookingCode, booking.depositAmount, bridgeActive, isDeposited],
  );

  useEffect(() => {
    if (isDeposited || !bridgeActive) return;
    const interval = window.setInterval(() => {
      void checkPaymentNow(false);
    }, 4500);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkPaymentNow(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [bridgeActive, checkPaymentNow, isDeposited]);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  const handleDownloadPdf = async () => {
    setPdfLoading(true);
    try {
      await downloadAgreementPdf(booking, bank);
    } finally {
      setPdfLoading(false);
    }
  };

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Thanh toán VietQR đơn ${booking.bookingCode}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-hairline bg-surface p-6">
        <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4">
          <div>
            <p className="font-mono-num text-xs text-season">
              Mã đơn: {booking.bookingCode} · PIN Gallery: {booking.galleryPin}
            </p>
            <h3 className="mt-1 text-xl font-bold text-ink">
              {isDeposited
                ? 'Đã xác nhận đặt cọc & khóa lịch thành công'
                : booking.paymentMethod === 'zalo_hold'
                  ? 'Giữ lịch tạm & gửi thông tin chuyển khoản'
                  : 'Quét mã VietQR đặt cọc giữ lịch'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại thanh toán"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-hairline text-ink hover:bg-subtle"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-12">
          {/* Left: QR or Confirmed state */}
          <div className="flex flex-col items-center justify-center rounded-2xl border border-hairline bg-canvas p-4 md:col-span-5">
            {isDeposited ? (
              <div className="py-6 text-center">
                <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-700 dark:text-emerald-400" />
                <p className="mt-3 text-base font-bold text-ink">Lịch đã được khóa!</p>
                <p className="mt-1 text-xs text-ink-secondary">
                  Đã nhận {formatVnd(booking.paidAmount)} · Ref:{' '}
                  <span className="font-mono-num font-bold">{booking.bankRef || 'XÁC NHẬN'}</span>
                </p>
                <p className="mt-2 font-mono-num text-xs text-ink-muted">
                  {formatDateVi(booking.date)} · {booking.slotLabel}
                </p>
              </div>
            ) : (
              <>
                {!qrImgFailed ? (
                  <img
                    src={qrUrl}
                    alt={`Mã VietQR thanh toán ${formatVnd(qrAmount)}`}
                    referrerPolicy="no-referrer"
                    onError={() => setQrImgFailed(true)}
                    className="w-full max-w-[230px] rounded-xl border border-hairline bg-white"
                  />
                ) : (
                  <div className="flex h-48 w-48 flex-col items-center justify-center rounded-xl border border-hairline bg-surface p-4 text-center text-xs text-ink-secondary">
                    <p className="font-mono-num font-bold text-ink">{bank.bankName}</p>
                    <p className="font-mono-num mt-1 text-sm font-bold text-season">
                      {bank.bankAccount}
                    </p>
                    <p className="mt-1">{formatVnd(qrAmount)}</p>
                    <p className="font-mono-num mt-1 font-bold">{transferNote}</p>
                  </div>
                )}

                <div className="mt-3 text-center">
                  {isCustomQrImage && (
                    <p className="mb-1.5 text-[11px] leading-snug text-ink-secondary">
                      Quét bằng mọi app Ngân hàng hoặc ZaloPay · nhập đúng số tiền &amp; nội dung bên
                      cạnh.
                    </p>
                  )}
                  <p className="font-mono-num text-xs text-ink-muted">
                    Giữ lịch trong: <strong className="text-ink">{mins}:{secs}</strong>
                  </p>
                  {!qrImgFailed && (
                    <div className="mt-2.5 flex flex-col items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          setQrSaveHint(null);
                          setQrSaveNeedsDirectLink(false);
                          try {
                            if (!safeQrHref) throw new Error('Invalid QR URL');
                            const res = await fetch(safeQrHref, { mode: 'cors' });
                            if (!res.ok) throw new Error('CORS blocked');
                            const blob = await res.blob();
                            if (blob.size <= 0) throw new Error('Empty blob');
                            const objectUrl = URL.createObjectURL(blob);
                            const link = document.createElement('a');
                            link.href = objectUrl;
                            link.download = `VietQR_${booking.bookingCode}.png`;
                            document.body.appendChild(link);
                            link.click();
                            document.body.removeChild(link);
                            window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
                            setQrSaveHint('Đã tải ảnh QR. Mở app Ngân hàng → Quét từ thư viện ảnh.');
                          } catch {
                            setQrSaveNeedsDirectLink(true);
                            setQrSaveHint(
                              'Nguồn ảnh QR chặn tải trực tiếp trên trình duyệt này. Hãy nhấn giữ trực tiếp vào ảnh QR ở trên hoặc bấm “Mở ảnh QR trực tiếp” bên dưới để lưu về máy.',
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-3 py-1.5 text-[11px] font-semibold text-ink hover:bg-subtle"
                      >
                        <Download className="h-3.5 w-3.5 text-season" />
                        Lưu ảnh QR về máy
                      </button>
                      {safeQrHref && (
                        <a
                          href={safeQrHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={
                            qrSaveNeedsDirectLink
                              ? 'inline-flex items-center gap-1 rounded-lg bg-season px-3 py-1.5 text-[11px] font-semibold text-[var(--accent-on)] hover:opacity-90'
                              : 'inline-flex items-center gap-1 text-[11px] font-medium text-season underline underline-offset-2 hover:opacity-80'
                          }
                        >
                          Mở ảnh QR trực tiếp
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {qrSaveHint && (
                        <p role="status" className="text-[11px] leading-snug text-ink-secondary">
                          {qrSaveHint}
                        </p>
                      )}
                    </div>
                  )}
                  {booking.paidAmount > 0 && remainingDeposit > 0 && (
                    <p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      Đã nhận {formatVnd(booking.paidAmount)} — Số tiền còn thiếu:{' '}
                      {formatVnd(remainingDeposit)}
                    </p>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Right: Bank details & Realtime Webhook listener */}
          <div className="flex flex-col justify-between gap-4 md:col-span-7">
            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-2 rounded-xl bg-canvas px-3.5 py-2.5">
                <div>
                  <p className="text-[11px] text-ink-muted">Ngân hàng &amp; Số tài khoản</p>
                  <p className="font-mono-num font-bold text-ink">
                    {bank.bankName} · {bank.bankAccount}
                  </p>
                  <p className="text-xs text-ink-secondary">{bank.bankAccountName}</p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('stk', bank.bankAccount)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-subtle"
                >
                  {copiedField === 'stk' ? (
                    <Check className="h-3.5 w-3.5 text-season" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedField === 'stk' ? 'Đã chép' : 'Chép STK'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl bg-canvas px-3.5 py-2.5">
                <div>
                  <p className="text-[11px] text-ink-muted">Nội dung chuyển khoản bắt buộc</p>
                  <p className="font-mono-num font-bold text-season">{transferNote}</p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('note', transferNote)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-subtle"
                >
                  {copiedField === 'note' ? (
                    <Check className="h-3.5 w-3.5 text-season" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedField === 'note' ? 'Đã chép' : 'Chép ND'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl bg-subtle p-3">
                  <p className="text-ink-muted">Tổng đơn hàng</p>
                  <p className="font-mono-num mt-0.5 text-sm font-bold text-ink">
                    {formatVnd(booking.totalAmount)}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-xl bg-subtle p-3">
                  <div>
                    <p className="text-ink-muted">Cần cọc giữ lịch</p>
                    <p className="font-mono-num mt-0.5 text-sm font-bold text-season">
                      {formatVnd(qrAmount)}
                    </p>
                  </div>
                  {!isDeposited && (
                    <button
                      type="button"
                      onClick={() => copyText('amount', String(qrAmount))}
                      aria-label="Sao chép số tiền cọc"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-canvas"
                    >
                      {copiedField === 'amount' ? (
                        <Check className="h-3 w-3 text-season" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedField === 'amount' ? 'Đã chép' : 'Chép'}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {!isDeposited && (
              <div className="rounded-xl border border-hairline bg-canvas p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-ink">
                      Tự động xác nhận chuyển khoản (SePay / PayOS)
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-secondary">
                      Giữ nguyên màn hình này sau khi chuyển khoản — mã QR sẽ tự tắt ngay khi tiền
                      về.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void checkPaymentNow(true)}
                    disabled={checking}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-season px-3 py-2 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                    {checking ? 'Đang kiểm tra...' : 'Kiểm tra ngay'}
                  </button>
                </div>
                {checkNote && (
                  <p role="status" className="mt-2 text-[11px] text-ink-muted">
                    {checkNote}
                  </p>
                )}
              </div>
            )}

            {/* PDF Agreement + Zalo + Gallery Actions */}
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={pdfLoading}
                className="inline-flex flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-strong bg-surface px-4 py-2.5 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
              >
                <Download className="h-4 w-4 shrink-0" />
                {pdfLoading ? 'Đang tạo PDF...' : 'Tải Phiếu PDF'}
              </button>

              {isDeposited ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCustomerBookingIcs({
                        bookingCode: booking.bookingCode,
                        packageName: booking.packageName,
                        date: booking.date,
                        slotId: booking.slotId,
                        slotLabel: booking.slotLabel,
                        location: booking.location,
                        studioZaloPhone: zaloPhone,
                      })
                    }
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-xs font-semibold text-ink hover:bg-subtle"
                  >
                    <CalendarPlus className="h-4 w-4 shrink-0 text-season" />
                    Lưu lịch (.ics)
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenGallery(booking.bookingCode, booking.galleryPin)}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 py-2.5 text-xs font-semibold text-[var(--accent-on)]"
                  >
                    Mở Gallery đơn này
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'paidMsg',
                        `Mình đã cọc đơn ${booking.bookingCode} số tiền ${formatVnd(qrAmount)} (ND: ${transferNote}), nhờ Nostaldern kiểm tra giữ lịch giúp nhé!`,
                      )
                    }
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-xs font-semibold text-ink hover:bg-subtle"
                  >
                    {copiedField === 'paidMsg' ? (
                      <Check className="h-3.5 w-3.5 text-season" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-season" />
                    )}
                    {copiedField === 'paidMsg' ? 'Đã chép tin báo cọc' : 'Copy tin báo đã cọc'}
                  </button>
                  <a
                    href={safeZaloHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline px-4 py-2.5 text-xs font-medium text-ink hover:bg-subtle"
                  >
                    Nhắn Zalo duyệt nhanh
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  </a>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
