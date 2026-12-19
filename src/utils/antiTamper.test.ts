import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADDONS,
  DEFAULT_DATE_OVERRIDES,
  DEFAULT_SCHEDULE_PROFILES,
  DEFAULT_SEASONAL_CAMPAIGNS,
  PACKAGES,
} from '../data/catalog';
import { BookingRecord } from '../types/studio';
import {
  getPinLockRemainingSec,
  PinLockoutState,
  recomputeAuthoritativeBooking,
  recordFailedPinAttempt,
  unwrapSignedCache,
  wrapSignedCache,
} from './antiTamper';

test('wrapSignedCache and unwrapSignedCache roundtrip valid data and reject DevTools tampering', () => {
  const original = { price: 129000, balancePaid: false, bankAccount: '99ZP26308M81220299' };
  const signed = wrapSignedCache(original);

  const ok = unwrapSignedCache<typeof original>(signed);
  assert.equal(ok.tampered, false);
  assert.deepEqual(ok.data, original);

  // Tamper JSON payload inside LocalStorage via DevTools
  const tamperedPrice = signed.replace('129000', '1000');
  const rejectedPrice = unwrapSignedCache<typeof original>(tamperedPrice);
  assert.equal(rejectedPrice.tampered, true);
  assert.equal(rejectedPrice.data, null);

  // Tamper boolean flag balancePaid -> true
  const tamperedPaid = signed.replace('"balancePaid":false', '"balancePaid":true');
  const rejectedPaid = unwrapSignedCache<typeof original>(tamperedPaid);
  assert.equal(rejectedPaid.tampered, true);
  assert.equal(rejectedPaid.data, null);

  // Raw unsigned JSON injection
  const unsigned = unwrapSignedCache<typeof original>(JSON.stringify({ price: 0, balancePaid: true }));
  assert.equal(unsigned.tampered, true);
  assert.equal(unsigned.data, null);

  // Corrupted non-JSON string
  const corrupt = unwrapSignedCache<typeof original>('{not-valid-json');
  assert.equal(corrupt.tampered, true);
  assert.equal(corrupt.data, null);
});

test('recomputeAuthoritativeBooking neutralizes forged price, deposit, paidAmount, status, and bankRef', () => {
  const duoPkg = PACKAGES.find((p) => p.id === 'duo-pack')!; // 79,000 -> deposit 20,000
  const defaultCampaign = DEFAULT_SEASONAL_CAMPAIGNS.find((c) => c.id === 'default')!;
  const schoolProfile = DEFAULT_SCHEDULE_PROFILES[0]; // Sunday morning available

  // Always pick the next upcoming Sunday so the test stays valid on any calendar date
  const nextSunday = new Date(Date.now() + 7 * 60 * 60_000);
  const daysUntilSunday = (7 - nextSunday.getUTCDay()) % 7 || 7;
  nextSunday.setUTCDate(nextSunday.getUTCDate() + daysUntilSunday);
  const nextSundayIso = nextSunday.toISOString().slice(0, 10);

  const forgedDraft: BookingRecord = {
    bookingCode: 'NS261299',
    ownerUid: 'uid-test-cheater',
    createdAtIso: '2026-12-10T08:00:00.000Z',
    customerName: 'Cheater Test',
    customerPhone: '0901234567',
    date: nextSundayIso, // Upcoming Sunday
    slotId: 'morning',
    slotLabel: 'Sáng (07:30 – 10:30)',
    location: 'Châu Thành',
    packageId: duoPkg.id,
    packageName: duoPkg.name,
    peopleCount: 2,
    addonSummary: [],
    promoCode: 'FAKE999',
    discountAmount: 500000,
    seasonId: 'default',
    notes: '',
    paymentMethod: 'vietqr',
    allowPortfolio: false,
    totalAmount: 1000,
    depositAmount: 0,
    paidAmount: 999999,
    status: 'deposited',
    bankRef: 'FORGED_BANK_REF',
    confirmedAtIso: '2026-12-10T08:01:00.000Z',
    galleryPin: '4321',
    retouchQuota: 999,
  };

  const result = recomputeAuthoritativeBooking(forgedDraft, {
    packages: PACKAGES,
    addons: ADDONS,
    customPromos: [],
    activeCampaign: defaultCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
    activeProfile: schoolProfile,
    dateOverrides: DEFAULT_DATE_OVERRIDES,
    bookedSlots: [],
  });

  assert.equal(result.valid, true);
  assert.equal(result.tampered, true);
  assert.ok(result.booking);
  assert.equal(result.booking.totalAmount, duoPkg.price);
  assert.equal(result.booking.depositAmount, 20000);
  assert.equal(result.booking.paidAmount, 0);
  assert.equal(result.booking.status, 'pending');
  assert.equal(result.booking.bankRef, '');
  assert.equal(result.booking.confirmedAtIso, undefined);
  assert.equal(result.booking.discountAmount, 0);
  assert.equal(result.booking.promoCode, '');
  assert.equal(result.booking.retouchQuota, duoPkg.retouchCount);
});

test('recomputeAuthoritativeBooking blocks double-booked or closed slots and disabled packages', () => {
  const soloPkg = PACKAGES.find((p) => p.id === 'solo-basic')!;
  const defaultCampaign = DEFAULT_SEASONAL_CAMPAIGNS.find((c) => c.id === 'default')!;
  const schoolProfile = DEFAULT_SCHEDULE_PROFILES[0];

  const baseDraft: BookingRecord = {
    bookingCode: 'NS261298',
    ownerUid: 'uid-test-user',
    createdAtIso: '2026-12-10T08:00:00.000Z',
    customerName: 'Valid User',
    customerPhone: '0901234567',
    date: '2026-12-13',
    slotId: 'morning',
    slotLabel: 'Sáng (07:30 – 10:30)',
    location: 'Long Xuyên',
    packageId: soloPkg.id,
    packageName: soloPkg.name,
    peopleCount: 1,
    addonSummary: [],
    promoCode: '',
    discountAmount: 0,
    seasonId: 'default',
    notes: '',
    paymentMethod: 'vietqr',
    allowPortfolio: true,
    totalAmount: soloPkg.price,
    depositAmount: 20000,
    paidAmount: 0,
    status: 'pending',
    bankRef: '',
    galleryPin: '1111',
    retouchQuota: soloPkg.retouchCount,
  };

  // Already booked slot must fail
  const blockedSlot = recomputeAuthoritativeBooking(baseDraft, {
    packages: PACKAGES,
    addons: ADDONS,
    customPromos: [],
    activeCampaign: defaultCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
    activeProfile: schoolProfile,
    dateOverrides: DEFAULT_DATE_OVERRIDES,
    bookedSlots: [
      {
        bookingCode: 'NS_EXISTING',
        date: '2026-12-13',
        slotId: 'morning',
        status: 'deposited',
        ownerUid: 'uid-other',
      },
    ],
  });
  assert.equal(blockedSlot.valid, false);
  assert.equal(blockedSlot.tampered, true);

  // Disabled package must fail
  const disabledPkg = recomputeAuthoritativeBooking(baseDraft, {
    packages: PACKAGES.map((p) => (p.id === soloPkg.id ? { ...p, enabled: false } : p)),
    addons: ADDONS,
    customPromos: [],
    activeCampaign: defaultCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
    activeProfile: schoolProfile,
    dateOverrides: DEFAULT_DATE_OVERRIDES,
    bookedSlots: [],
  });
  assert.equal(disabledPkg.valid, false);
  assert.equal(disabledPkg.tampered, true);
});

test('recordFailedPinAttempt escalates brute-force cooldowns at 5, 8, and 12 wrong attempts', () => {
  const t0 = 1_700_000_000_000;
  let state: PinLockoutState = { failedAttempts: 0, lockedUntilMs: 0 };

  for (let i = 0; i < 4; i += 1) {
    state = recordFailedPinAttempt(state, t0);
  }
  assert.equal(state.failedAttempts, 4);
  assert.equal(getPinLockRemainingSec(state, t0), 0);

  // 5th failure -> 30s lock
  state = recordFailedPinAttempt(state, t0);
  assert.equal(state.failedAttempts, 5);
  assert.equal(getPinLockRemainingSec(state, t0), 30);
  assert.equal(getPinLockRemainingSec(state, t0 + 30_000), 0);

  // 8th failure -> 120s lock
  for (let i = 0; i < 3; i += 1) {
    state = recordFailedPinAttempt(state, t0 + 40_000);
  }
  assert.equal(state.failedAttempts, 8);
  assert.equal(getPinLockRemainingSec(state, t0 + 40_000), 120);

  // 12th failure -> 300s lock
  for (let i = 0; i < 4; i += 1) {
    state = recordFailedPinAttempt(state, t0 + 200_000);
  }
  assert.equal(state.failedAttempts, 12);
  assert.equal(getPinLockRemainingSec(state, t0 + 200_000), 300);
});
