import { Check, Copy, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PACKAGES } from '../data/catalog';
import { BookingRecord, SeasonalCampaign } from '../types/studio';
import { renderBrandedQrCanvas } from '../utils/qrCanvas';

interface QrStudioPanelProps {
  bookings: BookingRecord[];
  activeCampaign: SeasonalCampaign;
}

type QrMode = 'home' | 'package' | 'gallery';

export function QrStudioPanel({ bookings, activeCampaign }: QrStudioPanelProps) {
  const [mode, setMode] = useState<QrMode>('home');
  const [selectedPkgId, setSelectedPkgId] = useState(PACKAGES[0].id);
  const [selectedBookingCode, setSelectedBookingCode] = useState(
    bookings[0]?.bookingCode || 'NS261201',
  );
  const [copied, setCopied] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://nostaldern.pages.dev';

  const selectedBooking = bookings.find((b) => b.bookingCode === selectedBookingCode);
  const selectedPkg = PACKAGES.find((p) => p.id === selectedPkgId) ?? PACKAGES[0];

  const qrConfig = (() => {
    if (mode === 'package') {
      return {
        url: `${origin}/?pkg=${selectedPkg.id}`,
        title: `Đặt nhanh · ${selectedPkg.name}`,
        subtitle: `GÓI ${selectedPkg.name.toUpperCase()}`,
        filename: `Nostaldern_QR_${selectedPkg.id}.png`,
      };
    }
    if (mode === 'gallery' && selectedBooking) {
      return {
        url: `${origin}/?view=gallery&id=${selectedBooking.bookingCode}`,
        title: `Gallery · ${selectedBooking.customerName}`,
        subtitle: `MÃ ĐƠN: ${selectedBooking.bookingCode} · PIN: ${selectedBooking.galleryPin}`,
        filename: `Nostaldern_Gallery_${selectedBooking.bookingCode}.png`,
      };
    }
    return {
      url: origin,
      title: `Bảng giá · ${activeCampaign.shortName}`,
      subtitle: 'QUÉT ĐỂ XEM BẢNG GIÁ & ĐẶT LỊCH',
      filename: `Nostaldern_QR_TrangChu.png`,
    };
  })();

  useEffect(() => {
    if (!canvasRef.current) return;
    renderBrandedQrCanvas(canvasRef.current, {
      url: qrConfig.url,
      title: qrConfig.title,
      subtitle: qrConfig.subtitle,
      bgColor: activeCampaign.theme.bgCanvas,
      accentColor: activeCampaign.theme.accentSeason,
      size: 1000,
    });
  }, [qrConfig.url, qrConfig.title, qrConfig.subtitle, activeCampaign]);

  const handleDownload = () => {
    if (!canvasRef.current) return;
    const link = document.createElement('a');
    link.download = qrConfig.filename;
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(qrConfig.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="space-y-5 rounded-2xl border border-hairline bg-surface p-6 lg:col-span-6">
        <div>
          <h3 className="text-lg font-semibold text-ink">
            QR Studio In Ấn (1000×1000px · Logo NL)
          </h3>
          <p className="mt-1 text-xs text-ink-secondary">
            Xuất ảnh PNG độ phân giải cao kèm khung tên Nostaldern để in danh thiếp, dán hộp máy ảnh
            hoặc gửi link Gallery kèm PIN cho khách.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-xl bg-subtle p-1">
          {(
            [
              { id: 'home', label: 'Trang chủ' },
              { id: 'package', label: 'Chọn sẵn gói chụp' },
              { id: 'gallery', label: 'Gallery khách + PIN' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                mode === tab.id ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {mode === 'package' && (
          <div>
            <label htmlFor="qr-pkg-select" className="block text-xs font-medium text-ink-secondary">
              Chọn gói sẽ tự động tích sẵn khi khách quét QR
            </label>
            <select
              id="qr-pkg-select"
              value={selectedPkgId}
              onChange={(e) => setSelectedPkgId(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink"
            >
              {PACKAGES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.categoryLabel})
                </option>
              ))}
            </select>
          </div>
        )}

        {mode === 'gallery' && (
          <div>
            <label
              htmlFor="qr-booking-select"
              className="block text-xs font-medium text-ink-secondary"
            >
              Chọn đơn khách hàng (tự in Mã đơn &amp; Mã PIN bên dưới QR)
            </label>
            <select
              id="qr-booking-select"
              value={selectedBookingCode}
              onChange={(e) => setSelectedBookingCode(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink"
            >
              {bookings.map((b) => (
                <option key={b.bookingCode} value={b.bookingCode}>
                  {b.bookingCode} — {b.customerName} (PIN: {b.galleryPin})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="rounded-xl bg-canvas p-3.5">
          <p className="text-[11px] text-ink-muted">Đường dẫn đích</p>
          <p className="mt-1 break-all font-mono-num text-xs font-bold text-ink">{qrConfig.url}</p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-season px-4 py-3 text-xs font-semibold transition-opacity hover:opacity-90"
          >
            <Download className="h-4 w-4" />
            Tải PNG in ấn (1000×1000px)
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas px-4 py-3 text-xs font-semibold text-ink hover:bg-subtle"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-700" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Đã chép link' : 'Chép link'}
          </button>
        </div>
      </div>

      <div className="flex flex-col items-center justify-center rounded-2xl border border-hairline bg-surface p-6 lg:col-span-6">
        <canvas
          ref={canvasRef}
          data-testid="admin-qr-canvas"
          className="aspect-square w-full max-w-[360px] rounded-xl border border-hairline"
        />
        <p className="mt-3 font-mono-num text-xs text-ink-muted">
          Mức sửa lỗi H (30%) · Khung nền kem theo mùa {activeCampaign.shortName}
        </p>
      </div>
    </div>
  );
}
