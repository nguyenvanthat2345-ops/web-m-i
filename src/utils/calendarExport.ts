import { BookingRecord, TimeSlotId } from '../types/studio';
import { formatVnd } from './studioLogic';

const SLOT_UTC7_HOURS: Record<TimeSlotId, { startHour: number; endHour: number }> = {
  morning: { startHour: 7, endHour: 11 },
  afternoon: { startHour: 14, endHour: 17 },
  evening: { startHour: 18, endHour: 21 },
};

function escapeIcsText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatUtcIcsTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/**
 * Builds an RFC 5545 .ics calendar event string for a booking, converted from Vietnam UTC+7
 * with a 90-minute pre-shoot reminder alert.
 */
export function buildBookingIcsContent(booking: BookingRecord): string {
  const parts = (booking.date || '').split('-').map(Number);
  const year = parts[0] || new Date().getFullYear();
  const month = (parts[1] || 1) - 1;
  const day = parts[2] || 1;
  const hours = SLOT_UTC7_HOURS[booking.slotId] ?? SLOT_UTC7_HOURS.afternoon;

  // Convert local Vietnam time (UTC+7) to UTC
  const startUtc = new Date(Date.UTC(year, month, day, hours.startHour - 7, 0, 0));
  const endUtc = new Date(Date.UTC(year, month, day, hours.endHour - 7, 0, 0));
  const nowUtc = new Date();

  const summary = `Chụp ảnh: ${booking.customerName} (${booking.bookingCode})`;
  const descriptionLines = [
    `Mã đơn: ${booking.bookingCode}`,
    `Khách hàng: ${booking.customerName}`,
    `SĐT/Zalo: ${booking.customerPhone}`,
    `Gói chụp: ${booking.packageName}`,
    `Ca: ${booking.slotLabel || booking.slotId}`,
    `Tổng tiền: ${formatVnd(booking.totalAmount)} (Đã trả: ${formatVnd(booking.paidAmount)})`,
    booking.notes ? `Ghi chú: ${booking.notes}` : '',
  ].filter(Boolean);

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Nostaldern Studio//Booking Calendar//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${booking.bookingCode}@nostaldern-studio`,
    `DTSTAMP:${formatUtcIcsTimestamp(nowUtc)}`,
    `DTSTART:${formatUtcIcsTimestamp(startUtc)}`,
    `DTEND:${formatUtcIcsTimestamp(endUtc)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(booking.location || 'Châu Thành / Long Xuyên, An Giang')}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines.join('\n'))}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT90M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Sắp đến giờ chụp: ${booking.customerName} (${booking.bookingCode})`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

export function downloadBookingIcs(booking: BookingRecord): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const content = buildBookingIcsContent(booking);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Nostaldern_LichChup_${booking.bookingCode}.ics`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
