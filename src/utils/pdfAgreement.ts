import { BRAND_LOGO_URL, CONTACT_INFO } from '../data/catalog';
import { BankConfig, BookingRecord } from '../types/studio';
import { formatDateVi, formatVnd } from './studioLogic';

const PAGE_WIDTH = 1240;
const PAGE_HEIGHT = 1754; // A4 ratio at ~150 DPI
const FOOTER_Y = PAGE_HEIGHT - 150; // 1604
const FOOTER_DIVIDER_Y = FOOTER_Y - 26; // 1578
const SAFE_CONTENT_BOTTOM_Y = FOOTER_DIVIDER_Y - 24; // 1554

interface LayoutSpacing {
  infoLineHeight: number;
  infoRowGap: number;
  moneyLineHeight: number;
  moneyRowGap: number;
  dividerBeforeGap: number;
  dividerAfterGap: number;
  sectionTitleGap: number;
  termFontPx: number;
  termLineHeight: number;
  termGap: number;
}

const NORMAL_LAYOUT: LayoutSpacing = {
  infoLineHeight: 32,
  infoRowGap: 10,
  moneyLineHeight: 30,
  moneyRowGap: 10,
  dividerBeforeGap: 18,
  dividerAfterGap: 44,
  sectionTitleGap: 38,
  termFontPx: 18,
  termLineHeight: 28,
  termGap: 10,
};

const COMPACT_LAYOUT: LayoutSpacing = {
  infoLineHeight: 27,
  infoRowGap: 6,
  moneyLineHeight: 25,
  moneyRowGap: 6,
  dividerBeforeGap: 12,
  dividerAfterGap: 34,
  sectionTitleGap: 30,
  termFontPx: 16,
  termLineHeight: 23,
  termGap: 6,
};

const AGREEMENT_TERMS = [
  '• Trả file: Ảnh gốc JPEG đã lọc ảnh lỗi (nhắm mắt, out nét) giao trong ngày qua hệ thống Gallery Nostaldern (Google Drive). Ảnh retouch cơ bản trả sau 1–2 ngày; video Reels/Vlog trả sau 2–4 ngày.',
  '• Đặt cọc & Giữ lịch: Đơn dưới 120.000đ cọc cố định 20.000đ; đơn từ 120.000đ trở lên cọc 30% (làm tròn nghìn). Đơn chưa xác nhận cọc tự động nhả lịch sau 30 phút (hoặc theo thỏa thuận Zalo).',
  '• Dời & Hủy lịch: Hỗ trợ dời lịch miễn phí 01 lần khi báo trước tối thiểu 12 giờ hoặc do thời tiết mưa. Không hoàn cọc nếu khách tự ý hủy ngang.',
  '• Chi phí ngoài gói: Bảng giá chưa bao gồm vé vào cổng địa điểm chụp, trang phục và trang điểm cá nhân.',
  '• Xác nhận điện tử: Phiếu này đóng băng thông tin đặt lịch và có giá trị xác nhận giữa khách hàng và Nostaldern kể từ thời điểm xác nhận trên hệ thống.',
];

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function measureWrappedLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    const testLine = line ? `${line} ${word}` : word;
    if (ctx.measureText(testLine).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = testLine;
    }
    // Gracefully break very long unbroken tokens (e.g. URLs or long IDs)
    while (ctx.measureText(line).width > maxWidth && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxWidth) {
        cut -= 1;
      }
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) {
    lines.push(line);
  }
  return lines.length > 0 ? lines : [''];
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): number {
  const lines = measureWrappedLines(ctx, text, maxWidth);
  let currentY = y;
  for (const line of lines) {
    ctx.fillText(line, x, currentY);
    currentY += lineHeight;
  }
  return currentY;
}

function createAgreementPageCanvas(): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
} {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_WIDTH;
  canvas.height = PAGE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Warm cream editorial paper background
    ctx.fillStyle = '#FAF9F6';
    ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);

    // Outer crisp hairline frame
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 3;
    ctx.strokeRect(48, 48, PAGE_WIDTH - 96, PAGE_HEIGHT - 96);
  }
  return { canvas, ctx };
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  booking: BookingRecord,
  createdTime: string,
  pageLabel?: string,
): void {
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(92, FOOTER_DIVIDER_Y);
  ctx.lineTo(PAGE_WIDTH - 92, FOOTER_DIVIDER_Y);
  ctx.stroke();

  ctx.fillStyle = '#111111';
  ctx.font = '700 18px "Space Mono", monospace';
  ctx.fillText(
    `XÁC NHẬN ĐIỆN TỬ · ${booking.status.toUpperCase()} · ${booking.confirmedAtIso ? new Date(booking.confirmedAtIso).toLocaleString('vi-VN') : createdTime}`,
    92,
    FOOTER_Y + 10,
  );
  if (pageLabel) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#6E6D67';
    ctx.font = '500 17px "Space Mono", monospace';
    ctx.fillText(pageLabel, PAGE_WIDTH - 92, FOOTER_Y + 10);
    ctx.textAlign = 'left';
  }
  ctx.fillStyle = '#6E6D67';
  ctx.font = '400 17px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(
    'Nostaldern — Minimalist · Student-Friendly · Fast Drive Delivery (Châu Thành & Long Xuyên, An Giang)',
    92,
    FOOTER_Y + 46,
  );
}

function measureSectionsHeight(
  ctx: CanvasRenderingContext2D,
  infoRows: [string, string][],
  moneyRows: [string, string][],
  layout: LayoutSpacing,
): { afterSection2Y: number; afterSection3Y: number } {
  let y = 290 + layout.sectionTitleGap;

  ctx.font = '500 21px "Plus Jakarta Sans", sans-serif';
  for (const [, value] of infoRows) {
    const lines = measureWrappedLines(ctx, value, PAGE_WIDTH - 470);
    y += lines.length * layout.infoLineHeight + layout.infoRowGap;
  }

  y += layout.dividerBeforeGap + layout.dividerAfterGap + layout.sectionTitleGap;

  for (const [label, value] of moneyRows) {
    ctx.font =
      label.includes('Tổng') || label.includes('cọc') || label.includes('PIN')
        ? '700 21px "Space Mono", monospace'
        : '500 20px "Plus Jakarta Sans", sans-serif';
    const lines = measureWrappedLines(ctx, value, PAGE_WIDTH - 470);
    y += lines.length * layout.moneyLineHeight + layout.moneyRowGap;
  }

  const afterSection2Y = y;

  y += layout.dividerBeforeGap + layout.dividerAfterGap + layout.sectionTitleGap;
  ctx.font = `400 ${layout.termFontPx}px "Plus Jakarta Sans", sans-serif`;
  for (const term of AGREEMENT_TERMS) {
    const lines = measureWrappedLines(ctx, term, PAGE_WIDTH - 184);
    y += lines.length * layout.termLineHeight + layout.termGap;
  }

  return { afterSection2Y, afterSection3Y: y };
}

function drawTermsSection(
  ctx: CanvasRenderingContext2D,
  startY: number,
  layout: LayoutSpacing,
): void {
  let y = startY;
  ctx.fillStyle = '#111111';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('03. ĐIỀU KHOẢN THỎA THUẬN CHÍNH THỨC', 92, y);
  y += layout.sectionTitleGap;

  ctx.fillStyle = '#33322E';
  ctx.font = `400 ${layout.termFontPx}px "Plus Jakarta Sans", sans-serif`;
  for (const term of AGREEMENT_TERMS) {
    y = drawWrappedText(ctx, term, 92, y, PAGE_WIDTH - 184, layout.termLineHeight);
    y += layout.termGap;
  }
}

/**
 * Generates a crisp A4 PDF Confirmation & Agreement ("Phiếu Xác Nhận & Thỏa Thuận")
 * rendered via high-DPI canvas so all Vietnamese diacritics and the circular NL logo render perfectly.
 */
export async function downloadAgreementPdf(
  booking: BookingRecord,
  bank: BankConfig,
): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const page1 = createAgreementPageCanvas();
  const ctx = page1.ctx;
  if (!ctx) return;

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
  ctx.fillText('PHIẾU XÁC NHẬN & THỎA THUẬN', PAGE_WIDTH - 92, 132);
  ctx.font = '700 24px "Space Mono", monospace';
  ctx.fillText(`MÃ ĐƠN: ${booking.bookingCode}`, PAGE_WIDTH - 92, 170);
  ctx.font = '400 18px "Space Mono", monospace';
  ctx.fillStyle = '#6E6D67';
  const createdTime = new Date(booking.createdAtIso).toLocaleString('vi-VN');
  ctx.fillText(`Tạo lúc: ${createdTime}`, PAGE_WIDTH - 92, 198);
  ctx.textAlign = 'left';

  // Divider
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(92, 236);
  ctx.lineTo(PAGE_WIDTH - 92, 236);
  ctx.stroke();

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

  // Auto-select spacing or overflow Section 03 to Page 2 so content never collides with Footer (y = 1578)
  const normalMetrics = measureSectionsHeight(ctx, infoRows, moneyRows, NORMAL_LAYOUT);
  const compactMetrics = measureSectionsHeight(ctx, infoRows, moneyRows, COMPACT_LAYOUT);

  const singlePageNormal = normalMetrics.afterSection3Y <= SAFE_CONTENT_BOTTOM_Y;
  const singlePageCompact = !singlePageNormal && compactMetrics.afterSection3Y <= SAFE_CONTENT_BOTTOM_Y;
  const moveTermsToPage2 = !singlePageNormal && !singlePageCompact;

  const page1Layout =
    singlePageNormal || (moveTermsToPage2 && normalMetrics.afterSection2Y <= SAFE_CONTENT_BOTTOM_Y)
      ? NORMAL_LAYOUT
      : COMPACT_LAYOUT;

  let y = 290;

  // Section 1: Customer & Schedule
  ctx.fillStyle = '#111111';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('01. THÔNG TIN KHÁCH HÀNG & LỊCH CHỤP', 92, y);
  y += page1Layout.sectionTitleGap;

  ctx.font = '500 21px "Plus Jakarta Sans", sans-serif';
  for (const [label, value] of infoRows) {
    ctx.fillStyle = '#6E6D67';
    ctx.fillText(label, 92, y);
    ctx.fillStyle = '#111111';
    y = drawWrappedText(ctx, value, 370, y, PAGE_WIDTH - 470, page1Layout.infoLineHeight);
    y += page1Layout.infoRowGap;
  }

  y += page1Layout.dividerBeforeGap;
  ctx.strokeStyle = 'rgba(17,17,17,0.18)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(92, y);
  ctx.lineTo(PAGE_WIDTH - 92, y);
  ctx.stroke();
  y += page1Layout.dividerAfterGap;

  // Section 2: Package & Payment Breakdown
  ctx.fillStyle = '#111111';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('02. CHI TIẾT GÓI CHỤP & THANH TOÁN', 92, y);
  y += page1Layout.sectionTitleGap;

  for (const [label, value] of moneyRows) {
    ctx.fillStyle = '#6E6D67';
    ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(label, 92, y);
    ctx.fillStyle = '#111111';
    ctx.font =
      label.includes('Tổng') || label.includes('cọc') || label.includes('PIN')
        ? '700 21px "Space Mono", monospace'
        : '500 20px "Plus Jakarta Sans", sans-serif';
    y = drawWrappedText(ctx, value, 370, y, PAGE_WIDTH - 470, page1Layout.moneyLineHeight);
    y += page1Layout.moneyRowGap;
  }

  let page2Canvas: HTMLCanvasElement | null = null;

  if (!moveTermsToPage2) {
    y += page1Layout.dividerBeforeGap;
    ctx.strokeStyle = 'rgba(17,17,17,0.18)';
    ctx.beginPath();
    ctx.moveTo(92, y);
    ctx.lineTo(PAGE_WIDTH - 92, y);
    ctx.stroke();
    y += page1Layout.dividerAfterGap;

    drawTermsSection(ctx, y, page1Layout);
    drawFooter(ctx, booking, createdTime);
  } else {
    drawFooter(ctx, booking, createdTime, 'TRANG 1/2');

    const page2 = createAgreementPageCanvas();
    if (page2.ctx) {
      const ctx2 = page2.ctx;
      ctx2.fillStyle = '#111111';
      ctx2.font = '700 28px "Plus Jakarta Sans", sans-serif';
      ctx2.fillText('NOSTALDERN · ĐIỀU KHOẢN ĐÍNH KÈM', 92, 132);
      ctx2.textAlign = 'right';
      ctx2.font = '700 22px "Space Mono", monospace';
      ctx2.fillText(`MÃ ĐƠN: ${booking.bookingCode}`, PAGE_WIDTH - 92, 132);
      ctx2.textAlign = 'left';

      ctx2.strokeStyle = '#111111';
      ctx2.lineWidth = 2;
      ctx2.beginPath();
      ctx2.moveTo(92, 164);
      ctx2.lineTo(PAGE_WIDTH - 92, 164);
      ctx2.stroke();

      drawTermsSection(ctx2, 224, NORMAL_LAYOUT);
      drawFooter(ctx2, booking, createdTime, 'TRANG 2/2');
      page2Canvas = page2.canvas;
    }
  }

  const { jsPDF } = await import('jspdf');
  const imgData = page1.canvas.toDataURL('image/jpeg', 0.94);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
  if (page2Canvas) {
    pdf.addPage();
    pdf.addImage(page2Canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, 210, 297);
  }
  pdf.save(`Nostaldern_ThoaThuan_${booking.bookingCode}.pdf`);
}
