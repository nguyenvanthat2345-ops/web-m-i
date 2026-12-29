import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADDONS,
  DEFAULT_HERO_SHOWCASE_URL,
  DEFAULT_SCHEDULE_PROFILES,
  DEFAULT_SEASONAL_CAMPAIGNS,
  DEFAULT_STUDIO_SETTINGS,
  PACKAGES,
  PORTFOLIO_ITEMS,
  SEED_BOOKINGS,
  SEED_GALLERIES,
} from '../data/catalog';
import { normalizeWorkerBaseUrl } from '../services/bridgeApi';
import { CustomPromoCode, DateOverride, GalleryPhoto } from '../types/studio';
import { normalizeImageUrl } from './mediaHelper';
import {
  buildVietQrUrl,
  calculateDeposit,
  calculateGallerySelection,
  calculateQuote,
  detectInAppBrowser,
  hasCampaignPromoCodeCollision,
  generateBookingCode,
  generateDppLaunchBat,
  generatePin,
  getCurrentWeekendEndIso,
  generateRawFilterScripts,
  getTodayVnIso,
  getUpcomingDates,
  isValidVietnamesePhone,
  resolveActiveSeason,
  resolveDaySlots,
  resolvePaymentQrUrl,
  requiresCompletedDepositBeforeStatus,
  shouldPreserveConfirmedCloudSlot,
  slotClaimBelongsToOtherActiveBooking,
} from './studioLogic';

test('calculateDeposit applies 20k rule under 120k and 30% rounded to nearest 1k at >= 120k', () => {
  assert.equal(calculateDeposit(49000), 20000);
  assert.equal(calculateDeposit(119000), 20000);
  assert.equal(calculateDeposit(120000), 36000);
  assert.equal(calculateDeposit(129000), 39000); // 38700 -> 39000
  assert.equal(calculateDeposit(525000), 158000); // 157500 -> 158000
  assert.equal(calculateDeposit(0), 0);
});

test('calculateQuote handles Class Yearbook per-student pricing, add-ons, and seasonal percent coupon', () => {
  const yearbookPkg = PACKAGES.find((p) => p.id === 'class-yearbook')!;
  const tetCampaign = DEFAULT_SEASONAL_CAMPAIGNS.find((c) => c.id === 'tet')!;

  const q = calculateQuote({
    pkg: yearbookPkg,
    studentCount: 30, // 30 * 15000 = 450000
    selectedAddonToggles: ['full-color-preset'], // +35000 -> 485000
    addonQuantities: { 'extra-time': 1 }, // +20000 -> 505000
    distanceTier: 'mid', // +20000 -> 525000
    promoCodeInput: 'tet2026', // 10% off -> -53000 -> 472000
    activeCampaign: tetCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
    customPromos: [
      {
        id: 'legacy-collision',
        code: 'TET2026',
        label: 'Legacy custom override',
        discountType: 'fixed',
        discountValue: 400000,
        minOrder: 0,
        enabled: true,
      },
    ],
  });

  assert.equal(q.basePrice, 450000);
  assert.equal(q.addonsTotal, 75000);
  assert.equal(q.subtotal, 525000);
  assert.equal(q.discountAmount, 53000);
  assert.equal(q.totalAmount, 472000);
  assert.equal(q.depositAmount, 142000);
  assert.equal(q.appliedPromoCode, 'TET2026');
});

test('calculateQuote supports Admin custom promo codes (fixed, percent, disabled, minOrder)', () => {
  const soloPlus = PACKAGES.find((p) => p.id === 'solo-plus')!; // 69,000
  const defaultCampaign = DEFAULT_SEASONAL_CAMPAIGNS.find((c) => c.id === 'default')!;

  const customPromos: CustomPromoCode[] = [
    {
      id: 'p1',
      code: 'BANTHAN20',
      label: 'Giảm 20k bạn thân',
      discountType: 'fixed',
      discountValue: 20000,
      minOrder: 60000,
      enabled: true,
    },
    {
      id: 'p2',
      code: 'OFFCODE',
      label: 'Đã tắt',
      discountType: 'percent',
      discountValue: 50,
      minOrder: 0,
      enabled: false,
    },
  ];

  const qValid = calculateQuote({
    pkg: soloPlus,
    studentCount: 1,
    selectedAddonToggles: [],
    addonQuantities: {},
    distanceTier: 'none',
    promoCodeInput: 'banthan20',
    activeCampaign: defaultCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
    customPromos,
  });
  assert.equal(qValid.appliedPromoCode, 'BANTHAN20');
  assert.equal(qValid.discountAmount, 20000);
  assert.equal(qValid.totalAmount, 49000);
  assert.equal(qValid.depositAmount, 20000);

  const qDisabled = calculateQuote({
    pkg: soloPlus,
    studentCount: 1,
    selectedAddonToggles: [],
    addonQuantities: {},
    distanceTier: 'none',
    promoCodeInput: 'OFFCODE',
    activeCampaign: defaultCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
    customPromos,
  });
  assert.equal(qDisabled.appliedPromoCode, null);
  assert.equal(qDisabled.discountAmount, 0);
});

test('calculateQuote grants free Fast Delivery addon with NOEL2026 code', () => {
  const duoPkg = PACKAGES.find((p) => p.id === 'duo-pack')!;
  const xmasCampaign = DEFAULT_SEASONAL_CAMPAIGNS.find((c) => c.id === 'christmas')!;

  const q = calculateQuote({
    pkg: duoPkg, // 79000
    studentCount: 2,
    selectedAddonToggles: ['fast-delivery'], // +25000 -> 104000
    addonQuantities: {},
    distanceTier: 'none',
    promoCodeInput: 'NOEL2026',
    activeCampaign: xmasCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
  });

  assert.equal(q.subtotal, 104000);
  assert.equal(q.discountAmount, 25000);
  assert.equal(q.totalAmount, 79000);
  assert.equal(q.depositAmount, 20000);
});

test('calculateQuote rejects out-of-season campaign promo codes and enforces free_addon rules', () => {
  const schoolEvent = PACKAGES.find((p) => p.id === 'school-event')!; // 180,000
  const soloPlus = PACKAGES.find((p) => p.id === 'solo-plus')!; // 69,000
  const duoPkg = PACKAGES.find((p) => p.id === 'duo-pack')!; // 79,000
  const defaultCampaign = DEFAULT_SEASONAL_CAMPAIGNS.find((c) => c.id === 'default')!;
  const xmasCampaign = DEFAULT_SEASONAL_CAMPAIGNS.find((c) => c.id === 'christmas')!;

  // Out-of-season TRIAN2011 & LOVE1402 must be rejected when activeCampaign is default
  const outOfSeasonTeachers = calculateQuote({
    pkg: schoolEvent,
    studentCount: 1,
    selectedAddonToggles: [],
    addonQuantities: {},
    distanceTier: 'none',
    promoCodeInput: 'TRIAN2011',
    activeCampaign: defaultCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
  });
  assert.equal(outOfSeasonTeachers.appliedPromoCode, null);
  assert.equal(outOfSeasonTeachers.discountAmount, 0);

  const outOfSeasonLove = calculateQuote({
    pkg: duoPkg,
    studentCount: 2,
    selectedAddonToggles: [],
    addonQuantities: {},
    distanceTier: 'none',
    promoCodeInput: 'LOVE1402',
    activeCampaign: defaultCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
  });
  assert.equal(outOfSeasonLove.appliedPromoCode, null);
  assert.equal(outOfSeasonLove.discountAmount, 0);

  // free_addon must check subtotalWithoutFreeAddon >= minOrder (69k < 79k even with +25k fast-delivery)
  const belowMinOrder = calculateQuote({
    pkg: soloPlus,
    studentCount: 1,
    selectedAddonToggles: ['fast-delivery'],
    addonQuantities: {},
    distanceTier: 'none',
    promoCodeInput: 'NOEL2026',
    activeCampaign: xmasCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
  });
  assert.equal(belowMinOrder.appliedPromoCode, null);
  assert.equal(belowMinOrder.discountAmount, 0);
  assert.equal(belowMinOrder.totalAmount, 94000);

  // free_addon must reject disabled target addon (cannot discount base package price)
  const disabledAddon = calculateQuote({
    pkg: duoPkg,
    studentCount: 2,
    selectedAddonToggles: ['fast-delivery'],
    addonQuantities: {},
    distanceTier: 'none',
    promoCodeInput: 'NOEL2026',
    activeCampaign: xmasCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
    addons: ADDONS.map((a) => (a.id === 'fast-delivery' ? { ...a, enabled: false } : a)),
  });
  assert.equal(disabledAddon.appliedPromoCode, null);
  assert.equal(disabledAddon.discountAmount, 0);
  assert.equal(disabledAddon.totalAmount, 79000);

  // free_addon uses actual targetAddon.price rather than stale promo discountValue
  const updatedAddonPrice = calculateQuote({
    pkg: duoPkg,
    studentCount: 2,
    selectedAddonToggles: ['fast-delivery'],
    addonQuantities: {},
    distanceTier: 'none',
    promoCodeInput: 'NOEL2026',
    activeCampaign: xmasCampaign,
    allCampaigns: DEFAULT_SEASONAL_CAMPAIGNS,
    addons: ADDONS.map((a) => (a.id === 'fast-delivery' ? { ...a, price: 15000 } : a)),
  });
  assert.equal(updatedAddonPrice.appliedPromoCode, 'NOEL2026');
  assert.equal(updatedAddonPrice.discountAmount, 15000);
  assert.equal(updatedAddonPrice.totalAmount, 79000);
});

test('resolveActiveSeason auto-detects seasonal campaigns by date and respects manual override', () => {
  const dec12 = new Date(2026, 11, 12); // Dec 12 -> Christmas
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'auto', 'default', dec12).id, 'christmas');

  // UTC+7 rollover: 2026-12-04T18:00:00Z is already 2026-12-05 01:00 in Vietnam -> Christmas starts
  const vnDec05Start = new Date('2026-12-04T18:00:00Z');
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'auto', 'default', vnDec05Start).id, 'christmas');

  const jan20 = new Date(2026, 0, 20); // Jan 20 -> Tet
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'auto', 'default', jan20).id, 'tet');

  const feb14 = new Date(2026, 1, 14); // Feb 14 -> Valentine (narrower window than Tet!)
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'auto', 'default', feb14).id, 'valentine');

  const mar08 = new Date(2026, 2, 8); // Mar 8 -> 8/3
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'auto', 'default', mar08).id, 'womens_day');

  const may10 = new Date(2026, 4, 10); // May 10 -> Yearbook
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'auto', 'default', may10).id, 'yearbook');

  const nov20 = new Date(2026, 10, 20); // Nov 20 -> 20/11
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'auto', 'default', nov20).id, 'teachers_day');

  const aug15 = new Date(2026, 7, 15); // Aug 15 -> Default
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'auto', 'default', aug15).id, 'default');

  // Manual override
  assert.equal(resolveActiveSeason(DEFAULT_SEASONAL_CAMPAIGNS, 'manual', 'tet', dec12).id, 'tet');
});

test('getUpcomingDates respects Vietnam UTC+7 date rollover', () => {
  const dates = getUpcomingDates(new Date('2026-12-18T18:30:00Z'), 3);
  assert.deepEqual(dates, ['2026-12-19', '2026-12-20', '2026-12-21']);
});

test('resolveDaySlots applies active school-year weekly profile, date overrides, booked collisions, and blocks past dates', () => {
  const schoolProfile = DEFAULT_SCHEDULE_PROFILES[0]; // Sat/Sun all day, Mon-Thu afternoon only
  const upcoming = getUpcomingDates(new Date(), 15).slice(1); // Strictly future dates
  const findWeekday = (dow: number) =>
    upcoming.find((iso) => {
      const [y, m, d] = iso.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === dow;
    })!;

  const monday = findWeekday(1);
  const sunday = findWeekday(0);
  const examFriday = findWeekday(5);
  const pastDate = '2020-01-05'; // Sunday in the past

  const overrides: DateOverride[] = [
    {
      date: examFriday,
      mode: 'closed',
      reason: 'Lịch thi học kỳ trên trường',
      enabledSlots: [],
    },
  ];

  const booked = [
    { bookingCode: 'NS1', date: sunday, slotId: 'evening' as const, status: 'deposited' as const, ownerUid: 'u1' },
  ];

  const mondaySlots = resolveDaySlots(monday, schoolProfile, overrides, booked);
  assert.equal(mondaySlots.find((s) => s.slotId === 'morning')?.state, 'closed');
  assert.equal(mondaySlots.find((s) => s.slotId === 'afternoon')?.state, 'available');
  assert.equal(mondaySlots.find((s) => s.slotId === 'evening')?.state, 'closed');

  const sundaySlots = resolveDaySlots(sunday, schoolProfile, overrides, booked);
  assert.equal(sundaySlots.find((s) => s.slotId === 'morning')?.state, 'available');
  assert.equal(sundaySlots.find((s) => s.slotId === 'evening')?.state, 'booked');

  const examSlots = resolveDaySlots(examFriday, schoolProfile, overrides, booked);
  assert.equal(examSlots.every((s) => s.state === 'closed'), true);

  const pastSlots = resolveDaySlots(pastDate, schoolProfile, overrides, booked);
  assert.equal(pastSlots.every((s) => s.state === 'closed'), true);
});

test('calculateGallerySelection computes extra retouch surcharge and generates RAW .CR2 scripts', () => {
  const demoPhotos: GalleryPhoto[] = [
    { id: '1', filename: 'IMG_6041.JPG', rawFilename: 'IMG_6041.CR2', previewUrl: '', finalUrl: '', selected: true, tier: 'basic', tags: ['Mịn da nhẹ'], note: '' },
    { id: '2', filename: 'IMG_6054.JPG', rawFilename: 'IMG_6054.CR2', previewUrl: '', finalUrl: '', selected: true, tier: 'basic', tags: [], note: '' },
    { id: '3', filename: 'IMG_6068.JPG', rawFilename: 'IMG_6068.CR2', previewUrl: '', finalUrl: '', selected: true, tier: 'basic', tags: [], note: '' },
    { id: '4', filename: 'IMG_6082.JPG', rawFilename: 'IMG_6082.CR2', previewUrl: '', finalUrl: '', selected: true, tier: 'beauty_pro', tags: ['Xóa vật thừa'], note: '' },
  ];
  const summary = calculateGallerySelection(demoPhotos, 3);
  assert.equal(summary.selectedCount, 4);
  assert.equal(summary.includedCount, 3);
  assert.equal(summary.extraBeautyProCount, 1);
  assert.equal(summary.surchargeTotal, 12000);
  assert.ok(summary.retouchBriefText.includes('IMG_6082.CR2'));

  const scripts = generateRawFilterScripts('NS261201', demoPhotos);
  assert.ok(scripts.powershell.includes('IMG_6041.CR2'));
  assert.ok(scripts.python.includes('IMG_6082.CR2'));
});

test('normalizeImageUrl converts Google Drive share links into direct embeddable image URLs', () => {
  assert.equal(
    normalizeImageUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'),
    'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(
    normalizeImageUrl('https://drive.google.com/open?id=9876543210_abc'),
    'https://lh3.googleusercontent.com/d/9876543210_abc',
  );
  assert.equal(
    normalizeImageUrl('https://example.com/photo.jpg'),
    'https://example.com/photo.jpg',
  );
});

test('buildVietQrUrl, resolvePaymentQrUrl and detectInAppBrowser produce valid outputs', () => {
  const url = buildVietQrUrl(DEFAULT_STUDIO_SETTINGS.bank, 39000, 'NS261209', 'COC');
  assert.ok(url.includes('img.vietqr.io/image/970454-99ZP26308M81220299-compact2.png'));
  assert.ok(url.includes('amount=39000'));
  assert.ok(url.includes('COC%20NS261209'));

  const resolvedCustom = resolvePaymentQrUrl(DEFAULT_STUDIO_SETTINGS.bank, 39000, 'NS261209', 'COC');
  assert.equal(resolvedCustom, '/assets/aistudio/tknh_4643ae47.jpg');

  const resolvedFallback = resolvePaymentQrUrl(
    { ...DEFAULT_STUDIO_SETTINGS.bank, qrImageUrl: '' },
    39000,
    'NS261209',
    'COC',
  );
  assert.equal(resolvedFallback, url);

  assert.equal(detectInAppBrowser('Mozilla/5.0 Zalo/24.0'), 'Zalo');
  assert.equal(detectInAppBrowser('Mozilla/5.0 Chrome/120.0'), null);
});

test('generateDppLaunchBat creates safe Windows .bat for .CR2/.CR3 and strips shell metacharacters', () => {
  const photos: GalleryPhoto[] = [
    {
      id: 'p1',
      filename: 'IMG_7001.JPG',
      rawFilename: '..\\..\\IMG_7001.CR3',
      previewUrl: '',
      finalUrl: '',
      selected: true,
      tier: 'beauty_pro',
      tags: ['Mịn da'],
      note: 'Chỉnh sáng & xóa dây điện | test',
    },
  ];

  const bat = generateDppLaunchBat('NS261299', photos, {
    rawRootFolder: 'D:\\RAW\\2026-12',
    customerName: 'Nguyen Van A & Co',
  });

  assert.ok(bat.includes('02_Can_Retouch_NS261299'));
  assert.ok(bat.includes('IMG_7001.CR2'));
  assert.ok(bat.includes('IMG_7001.CR3'));
  assert.ok(bat.includes('DPP4.exe'));
  assert.ok(bat.includes('YEU_CAU_RETOUCH.txt'));
  assert.equal(bat.includes('..\\..'), false);
  assert.equal(bat.includes('& Co'), false);
  assert.equal(bat.includes('| test'), false);
});

test('normalizeWorkerBaseUrl auto-prepends https for bare worker hostnames and rejects unsafe schemes', () => {
  assert.equal(
    normalizeWorkerBaseUrl('nostaldern-bridge.example.workers.dev/'),
    'https://nostaldern-bridge.example.workers.dev',
  );
  assert.equal(
    normalizeWorkerBaseUrl('https://nostaldern-bridge.example.workers.dev///'),
    'https://nostaldern-bridge.example.workers.dev',
  );
  assert.equal(normalizeWorkerBaseUrl('javascript:alert(1)'), '');
  assert.equal(normalizeWorkerBaseUrl('not a url'), '');
});

test('default catalog ships cleanly without AI showcase images or seeded demo orders', () => {
  assert.equal(DEFAULT_HERO_SHOWCASE_URL, '');
  assert.equal(PORTFOLIO_ITEMS.length, 0);
  assert.equal(SEED_BOOKINGS.length, 0);
  assert.equal(SEED_GALLERIES.length, 0);
});

test('getTodayVnIso respects UTC+7 Vietnam timezone rollover', () => {
  // 2026-12-18T18:30:00Z is 2026-12-19 01:30:00 in Vietnam (UTC+7)
  assert.equal(getTodayVnIso(new Date('2026-12-18T18:30:00Z')), '2026-12-19');
  // 2026-12-18T16:59:59Z is 2026-12-18 23:59:59 in Vietnam (UTC+7)
  assert.equal(getTodayVnIso(new Date('2026-12-18T16:59:59Z')), '2026-12-18');
});

test('getCurrentWeekendEndIso stays within the current Sunday', () => {
  assert.equal(getCurrentWeekendEndIso('2026-12-28'), '2027-01-03');
  assert.equal(getCurrentWeekendEndIso('2027-01-02'), '2027-01-03');
  assert.equal(getCurrentWeekendEndIso('2027-01-03'), '2027-01-03');
});

test('confirmed cloud availability wins over stale local pending or cancelled booking', () => {
  assert.equal(shouldPreserveConfirmedCloudSlot('booked', 'pending'), true);
  assert.equal(shouldPreserveConfirmedCloudSlot('deposited', 'cancelled'), true);
  assert.equal(shouldPreserveConfirmedCloudSlot('pending', 'deposited'), false);
});

test('slot claim conflict guard preserves another active booking', () => {
  assert.equal(slotClaimBelongsToOtherActiveBooking('NS261201', 'NS261202', 'deposited'), true);
  assert.equal(slotClaimBelongsToOtherActiveBooking('NS261201', 'NS261201', 'deposited'), false);
  assert.equal(slotClaimBelongsToOtherActiveBooking('NS261201', 'NS261202', 'cancelled'), false);
});

test('custom campaign promo codes are detectable as collisions', () => {
  assert.equal(hasCampaignPromoCodeCollision('tet2026', DEFAULT_SEASONAL_CAMPAIGNS), true);
  assert.equal(hasCampaignPromoCodeCollision('custom-only', DEFAULT_SEASONAL_CAMPAIGNS), false);
});

test('admin status transitions require the full deposit when paid amount is partial', () => {
  assert.equal(requiresCompletedDepositBeforeStatus('deposited', 50000, 200000), true);
  assert.equal(requiresCompletedDepositBeforeStatus('shot', 200000, 200000), false);
  assert.equal(requiresCompletedDepositBeforeStatus('pending', 0, 200000), false);
  assert.equal(requiresCompletedDepositBeforeStatus('cancelled', 0, 200000), false);
});

test('isValidVietnamesePhone validates VN mobile/landline formats and rejects garbage', () => {
  assert.equal(isValidVietnamesePhone('0942 035 977'), true);
  assert.equal(isValidVietnamesePhone('+84942035977'), true);
  assert.equal(isValidVietnamesePhone('035-123-4567'), true);
  assert.equal(isValidVietnamesePhone('0296 385 1234'), true);
  assert.equal(isValidVietnamesePhone('123456789'), false);
  assert.equal(isValidVietnamesePhone('094203'), false);
  assert.equal(isValidVietnamesePhone('094203597799'), false);
});

test('generateBookingCode and generatePin produce high-entropy valid identifiers', () => {
  const fixedDate = new Date('2026-12-18T18:00:00Z'); // 2026-12-19 VN
  const codes = new Set<string>();
  for (let i = 0; i < 40; i += 1) {
    const code = generateBookingCode(fixedDate);
    assert.match(code, /^NS261219[A-Z0-9]{4}$/);
    codes.add(code);
  }
  assert.ok(codes.size >= 38);

  for (let i = 0; i < 20; i += 1) {
    assert.match(generatePin(), /^[0-9]{4}$/);
  }
});
