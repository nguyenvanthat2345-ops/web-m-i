import { BRAND_LOGO_URL, CONTACT_INFO } from '../data/catalog';
import { BankConfig, BookingRecord } from '../types/studio';
import { formatDateVi, formatVnd } from './studioLogic';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): number {
  const words = text.split(' ');
  let line = '';
  let currentY = y;
  for (const word of words) {
    const testLine = line ? `${line} ${word}` : word;
    if (ctx.measureText(testLine).width > maxWidth && line) {
      ctx.fillText(line, x, currentY);
      line = word;
      currentY += lineHeight;
    } else {
      line = testLine;
    }
  }
  if (line) {
    ctx.fillText(line, x, currentY);
    currentY += lineHeight;
  }
  return currentY;
}

/**
 * Generates a crisp A4 PDF Confirmation & Agreement ("Phiếu Xác Nhận & Thỏa Thuận")
 * rendered via high-DPI canvas so all Vietnamese diacritics and the circular NL logo render perfectly.
 */
export async function downloadAgreementPdf(
  booking: BookingRecord,
  bank: BankConfig,
): Promise<void> {
  const width = 1240;
  const height = 1754; // A4 ratio at ~150 DPI
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Warm cream editorial paper background
  ctx.fillStyle = '#FAF9F6';
  ctx.fillRect(0, 0, width, height);

  // Outer crisp hairline frame
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 3;
  ctx.strokeRect(48, 48, width - 96, height - 96);

  // Header band
  const logo = await loadImage(BRAND_LOGO_URL);
  if (logo) {
    ctx.drawImage(logo, 92, 86, 118, 118);
  }

  ctx.fillStyle = '#111111';
  ctx.font = '700 40px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('NOSTALDERN', 234, 134);

  ctx.fillStyle = '#4B4A45';
  ctx.font = '500 20px "Space Mono", monospace';
  ctx.fillText('STUDENT PHOTOGRAPHY & MEDIA · AN GIANG', 234, 166);
  ctx.fillText(`Zalo ${CONTACT_INFO.zaloPhone} · TikTok ${CONTACT_INFO.tiktokHandle}`, 234, 196);

  // Document title
  ctx.textAlign = 'right';
  ctx.fillStyle = '#111111';
  ctx.font = '700 26px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('PHIẾU XÁC NHẬN & THỎA THUẬN', width - 92, 132);
  ctx.font = '700 24px "Space Mono", monospace';
  ctx.fillText(`MÃ ĐƠN: ${booking.bookingCode}`, width - 92, 170);
  ctx.font = '400 18px "Space Mono", monospace';
  ctx.fillStyle = '#6E6D67';
  const createdTime = new Date(booking.createdAtIso).toLocaleString('vi-VN');
  ctx.fillText(`Tạo lúc: ${createdTime}`, width - 92, 198);
  ctx.textAlign = 'left';

  // Divider
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(92, 236);
  ctx.lineTo(width - 92, 236);
  ctx.stroke();

  let y = 290;

  // Section 1: Customer & Schedule
  ctx.fillStyle = '#111111';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('01. THÔNG TIN KHÁCH HÀNG & LỊCH CHỤP', 92, y);
  y += 38;

  const infoRows: [string, string][] = [
    ['Khách hàng:', booking.customerName],
    ['Số điện thoại / Zalo:', booking.customerPhone],
    ['Ngày & Ca chụp:', `${formatDateVi(booking.date)} — ${booking.slotLabel}`],
    ['Địa điểm dự kiến:', booking.location],
    ['Số lượng người:', `${booking.peopleCount} bạn`],
    [
      'Quyền riêng tư hình ảnh:',
      booking.allowPortfolio
        ? 'Đồng ý cho Nostaldern đăng tải ảnh làm Portfolio.'
        : 'Giữ riêng tư tuyệt đối — Không đăng công khai.',
    ],
  ];

  ctx.font = '500 21px "Plus Jakarta Sans", sans-serif';
  for (const [label, value] of infoRows) {
    ctx.fillStyle = '#6E6D67';
    ctx.fillText(label, 92, y);
    ctx.fillStyle = '#111111';
    y = drawWrappedText(ctx, value, 370, y, width - 470, 32);
    y += 10;
  }

  y += 18;
  ctx.strokeStyle = 'rgba(17,17,17,0.18)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(92, y);
  ctx.lineTo(width - 92, y);
  ctx.stroke();
  y += 46;

  // Section 2: Package & Payment Breakdown
  ctx.fillStyle = '#111111';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('02. CHI TIẾT GÓI CHỤP & THANH TOÁN', 92, y);
  y += 40;

  const moneyRows: [string, string][] = [
    ['Gói chụp chính:', booking.packageName],
    ['Định mức Retouch:', `${booking.retouchQuota} tấm (Full ảnh gốc lọc lỗi)`],
    [
      'Dịch vụ thêm (Add-ons):',
      booking.addonSummary.length > 0 ? booking.addonSummary.join(', ') : 'Không chọn thêm',
    ],
    [
      'Ưu đãi / Mã giảm giá:',
      booking.promoCode
        ? `${booking.promoCode} (-${formatVnd(booking.discountAmount)})`
        : 'Không áp dụng',
    ],
    ['Tổng giá trị đơn hàng:', formatVnd(booking.totalAmount)],
    ['Tiền cọc giữ lịch:', formatVnd(booking.depositAmount)],
    ['Đã thanh toán:', formatVnd(booking.paidAmount)],
    ['Còn lại khi nhận ảnh:', formatVnd(Math.max(0, booking.totalAmount - booking.paidAmount))],
    [
      'Thông tin VietQR / Mã GD:',
      `${bank.bankName} · STK ${bank.bankAccount} (${bank.bankAccountName})${booking.bankRef ? ` · Ref: ${booking.bankRef}` : ''}`,
    ],
    ['Mã PIN vào Gallery:', `${booking.bookingCode} / PIN: ${booking.galleryPin}`],
  ];

  for (const [label, value] of moneyRows) {
    ctx.fillStyle = '#6E6D67';
    ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(label, 92, y);
    ctx.fillStyle = '#111111';
    ctx.font =
      label.includes('Tổng') || label.includes('cọc') || label.includes('PIN')
        ? '700 21px "Space Mono", monospace'
        : '500 20px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, value, 370, y, width - 470, 30);
    y += 10;
  }

  y += 22;
  ctx.strokeStyle = 'rgba(17,17,17,0.18)';
  ctx.beginPath();
  ctx.moveTo(92, y);
  ctx.lineTo(width - 92, y);
  ctx.stroke();
  y += 44;

  // Section 3: Terms & Conditions
  ctx.fillStyle = '#111111';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('03. ĐIỀU KHOẢN THỎA THUẬN CHÍNH THỨC', 92, y);
  y += 36;

  const terms = [
    '• Trả file: Ảnh gốc JPEG đã lọc ảnh lỗi (nhắm mắt, out nét) giao trong ngày qua hệ thống Gallery Nostaldern (Google Drive). Ảnh retouch cơ bản trả sau 1–2 ngày; video Reels/Vlog trả sau 2–4 ngày.',
    '• Đặt cọc & Giữ lịch: Đơn dưới 120.000đ cọc cố định 20.000đ; đơn từ 120.000đ trở lên cọc 30% (làm tròn nghìn). Đơn chưa xác nhận cọc tự động nhả lịch sau 30 phút (hoặc theo thỏa thuận Zalo).',
    '• Dời & Hủy lịch: Hỗ trợ dời lịch miễn phí 01 lần khi báo trước tối thiểu 12 giờ hoặc do thời tiết mưa. Không hoàn cọc nếu khách tự ý hủy ngang.',
    '• Chi phí ngoài gói: Bảng giá chưa bao gồm vé vào cổng địa điểm chụp, trang phục và trang điểm cá nhân.',
    '• Xác nhận điện tử: Phiếu này đóng băng thông tin đặt lịch và có giá trị xác nhận giữa khách hàng và Nostaldern kể từ thời điểm xác nhận trên hệ thống.',
  ];

  ctx.fillStyle = '#33322E';
  ctx.font = '400 18px "Plus Jakarta Sans", sans-serif';
  for (const term of terms) {
    y = drawWrappedText(ctx, term, 92, y, width - 184, 28);
    y += 10;
  }

  // Footer verification block
  const footerY = height - 150;
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(92, footerY - 26);
  ctx.lineTo(width - 92, footerY - 26);
  ctx.stroke();

  ctx.fillStyle = '#111111';
  ctx.font = '700 18px "Space Mono", monospace';
  ctx.fillText(
    `XÁC NHẬN ĐIỆN TỬ · ${booking.status.toUpperCase()} · ${booking.confirmedAtIso ? new Date(booking.confirmedAtIso).toLocaleString('vi-VN') : createdTime}`,
    92,
    footerY + 10,
  );
  ctx.fillStyle = '#6E6D67';
  ctx.font = '400 17px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(
    'Nostaldern — Minimalist · Student-Friendly · Fast Drive Delivery (Châu Thành & Long Xuyên, An Giang)',
    92,
    footerY + 46,
  );

  const { jsPDF } = await import('jspdf');
  const imgData = canvas.toDataURL('image/jpeg', 0.94);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
  pdf.save(`Nostaldern_ThoaThuan_${booking.bookingCode}.pdf`);
}
