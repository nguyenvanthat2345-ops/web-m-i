import assert from 'node:assert/strict';
import test from 'node:test';
import { BookingRecord } from '../types/studio';
import { buildBookingIcsContent, buildCustomerBookingIcsContent } from './calendarExport';

test('buildBookingIcsContent generates valid RFC 5545 event in UTC from Vietnam UTC+7', () => {
  const sample: BookingRecord = {
    bookingCode: 'NS261201',
    ownerUid: 'u1',
    customerName: 'Nguyễn An',
    customerPhone: '0901234567',
    location: 'Bờ hồ Nguyễn Du, Long Xuyên',
    date: '2026-12-25',
    slotId: 'morning',
    slotLabel: 'Sáng · 07:00–11:00',
    packageId: 'solo-plus',
    packageName: 'Solo Plus',
    addonSummary: [],
    promoCode: '',
    discountAmount: 0,
    seasonId: 'christmas',
    peopleCount: 1,
    notes: 'Áo dài trắng, có hoa',
    paymentMethod: 'vietqr',
    bankRef: '',
    totalAmount: 109000,
    depositAmount: 20000,
    paidAmount: 20000,
    status: 'deposited',
    allowPortfolio: true,
    galleryPin: '1234',
    retouchQuota: 8,
    createdAtIso: '2026-12-19T00:00:00.000Z',
  };

  const ics = buildBookingIcsContent(sample);
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('END:VCALENDAR'));
  assert.ok(ics.includes('UID:NS261201@nostaldern-studio'));
  // 07:00 UTC+7 = 00:00 UTC; 11:00 UTC+7 = 04:00 UTC
  assert.ok(ics.includes('DTSTART:20261225T000000Z'));
  assert.ok(ics.includes('DTEND:20261225T040000Z'));
  assert.ok(ics.includes('LOCATION:Bờ hồ Nguyễn Du\\, Long Xuyên'));
  assert.ok(ics.includes('TRIGGER:-PT90M'));
});

test('buildCustomerBookingIcsContent omits phone/notes and escapes RFC 5545 punctuation', () => {
  const ics = buildCustomerBookingIcsContent({
    bookingCode: 'NS261202',
    packageName: 'Solo Plus; Đêm',
    date: '2026-12-26',
    slotId: 'afternoon',
    slotLabel: 'Chiều · 14:00–17:00',
    location: 'Quán cafe, Long Xuyên; AG\nCổng 2',
    studioZaloPhone: '0912345678',
  });
  assert.ok(ics.includes('UID:NS261202-customer@nostaldern-studio'));
  assert.ok(ics.includes('DTSTART:20261226T070000Z'));
  assert.ok(ics.includes('DTEND:20261226T100000Z'));
  assert.ok(ics.includes('LOCATION:Quán cafe\\, Long Xuyên\\; AG\\nCổng 2'));
  assert.ok(ics.includes('Solo Plus\\; Đêm'));
  assert.ok(ics.includes('Liên hệ Zalo Studio: 0912345678'));
  assert.ok(!ics.includes('Ghi chú:'));
  assert.ok(!ics.includes('SĐT/Zalo:'));
});

test('buildCustomerBookingIcsContent escapes LF, CRLF, and bare CR in customer-controlled text', () => {
  const ics = buildCustomerBookingIcsContent({
    bookingCode: 'NS261203',
    packageName: 'Solo\rURL:https://example.invalid/package',
    date: '2026-12-27',
    slotId: 'morning',
    location: 'Studio\nDoor 1\r\nDoor 2\rX-ALARM:DISPLAY',
  });

  assert.ok(
    ics.includes(
      'SUMMARY:Lịch chụp Nostaldern · Solo\\nURL:https://example.invalid/package (NS261203)',
    ),
  );
  assert.ok(ics.includes('LOCATION:Studio\\nDoor 1\\nDoor 2\\nX-ALARM:DISPLAY'));
  assert.equal(ics.includes('\rURL:'), false);
  assert.equal(ics.includes('\rX-ALARM:'), false);
});
