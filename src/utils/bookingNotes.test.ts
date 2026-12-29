import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composeBookingNotes,
  countUnicodeCodePoints,
  formatBookingNotesOverflowError,
  MAX_BOOKING_NOTES_CODEPOINTS,
  PHOTO_TONE_PRESETS,
  sliceUnicodeCodePoints,
} from './bookingNotes';
import {
  buildShootPlanShareText,
  calculateSplitPerPerson,
  resolveShootPlanTip,
} from './shootPlanCanvas';
import { DEFAULT_SEASONAL_CAMPAIGNS } from '../data/catalog';

test('PHOTO_TONE_PRESETS exposes all 5 editorial tones with 4 valid hex swatches each', () => {
  assert.equal(PHOTO_TONE_PRESETS.length, 5);
  const labels = PHOTO_TONE_PRESETS.map((t) => t.label);
  assert.deepEqual(labels, [
    'Film Kodak ấm',
    'Nhật trong trẻo',
    'Học đường dịu nắng',
    'Bokeh Đêm',
    'Trắng Đen Leica',
  ]);
  for (const preset of PHOTO_TONE_PRESETS) {
    assert.ok(preset.id.length > 0);
    assert.ok(preset.shortDesc.length > 0);
    assert.ok(preset.bestFor.length > 0);
    assert.equal(preset.swatches.length, 4);
    for (const hex of preset.swatches) {
      assert.match(hex, /^#[0-9A-Fa-f]{6}$/);
    }
  }
});

test('countUnicodeCodePoints counts UTF-16 surrogate pairs (emoji) as single code points', () => {
  assert.equal(countUnicodeCodePoints(''), 0);
  assert.equal(countUnicodeCodePoints('Chụp áo dài'), 11);
  // Each astral-plane emoji has .length === 2 in UTF-16, but 1 Unicode code point
  const astralEmojis = '📸🌸🎥🎬';
  assert.equal(astralEmojis.length, 8);
  assert.equal(countUnicodeCodePoints(astralEmojis), 4);
  // Mixed BMP symbol (✨ = 1 UTF-16 unit) + astral emojis
  const mixedEmojis = '📸🌸✨🎬';
  assert.equal(mixedEmojis.length, 7);
  assert.equal(countUnicodeCodePoints(mixedEmojis), 4);
  // Variation-selector emoji matches Array.from code points identically
  const vsEmoji = '📸🌸✨🎞️🎬';
  assert.equal(countUnicodeCodePoints(vsEmoji), Array.from(vsEmoji).length);
  // 500 📸 emojis = 1000 UTF-16 code units, still strictly valid at 500 code points
  const exactly500Emojis = '📸'.repeat(500);
  assert.equal(exactly500Emojis.length, 1000);
  assert.equal(countUnicodeCodePoints(exactly500Emojis), 500);
});

test('composeBookingNotes merges user notes, Tone tag, and sanitized REF tag cleanly', () => {
  const res = composeBookingNotes({
    userNotes: '  Chụp áo dài trắng sân trường  ',
    toneLabel: 'Học đường dịu nắng',
    referralCode: ' ref-ns261201 ',
  });

  assert.equal(
    res.text,
    'Chụp áo dài trắng sân trường · [Tone màu: Học đường dịu nắng] · [Mã giới thiệu bạn bè: REF-NS261201]',
  );
  assert.equal(res.isValid, true);
  assert.equal(res.overflow, 0);
  assert.equal(res.totalCodePoints, Array.from(res.text).length);
  assert.equal(res.remainingCodePoints, MAX_BOOKING_NOTES_CODEPOINTS - res.totalCodePoints);
});

test('composeBookingNotes handles empty inputs and partial tags cleanly', () => {
  const empty = composeBookingNotes({ userNotes: '   ' });
  assert.equal(empty.text, '');
  assert.equal(empty.totalCodePoints, 0);
  assert.equal(empty.remainingCodePoints, 500);
  assert.equal(empty.overflow, 0);
  assert.equal(empty.isValid, true);

  const toneOnly = composeBookingNotes({
    userNotes: '',
    toneLabel: 'Film Kodak ấm',
    referralCode: '',
  });
  assert.equal(toneOnly.text, '[Tone màu: Film Kodak ấm]');
  assert.equal(toneOnly.isValid, true);

  const refOnly = composeBookingNotes({
    userNotes: '',
    toneLabel: null,
    referralCode: 'ref-abc123!!!',
  });
  assert.equal(refOnly.text, '[Mã giới thiệu bạn bè: REF-ABC123]');
  assert.equal(refOnly.isValid, true);
});

test('composeBookingNotes NEVER silently truncates or deletes customer text when switching Tone causes overflow', () => {
  const customerTyped = 'A'.repeat(490);
  const beforeTone = composeBookingNotes({
    userNotes: customerTyped,
    toneLabel: null,
    referralCode: '',
  });
  assert.equal(beforeTone.isValid, true);
  assert.equal(beforeTone.remainingCodePoints, 10);

  // Adding a Tone tag pushes total past 500 code points
  const afterTone = composeBookingNotes({
    userNotes: customerTyped,
    toneLabel: 'Học đường dịu nắng',
    referralCode: 'REF-NS261201',
  });

  // Full customer text MUST remain intact in `text` (zero silent slicing)
  assert.ok(afterTone.text.startsWith(customerTyped));
  assert.ok(afterTone.text.includes('[Tone màu: Học đường dịu nắng]'));
  assert.ok(afterTone.text.includes('[Mã giới thiệu bạn bè: REF-NS261201]'));
  assert.equal(afterTone.isValid, false);
  assert.equal(afterTone.remainingCodePoints, 0);
  assert.equal(afterTone.overflow, afterTone.totalCodePoints - MAX_BOOKING_NOTES_CODEPOINTS);
  assert.ok(afterTone.overflow > 0);

  // Switching to a different tone still preserves every character the user typed
  const switchedTone = composeBookingNotes({
    userNotes: customerTyped,
    toneLabel: 'Bokeh Đêm',
    referralCode: 'REF-NS261201',
  });
  assert.ok(switchedTone.text.startsWith(customerTyped));
  assert.equal(switchedTone.isValid, false);

  const errMsg = formatBookingNotesOverflowError(afterTone.overflow);
  assert.ok(errMsg.includes('500'));
  assert.ok(errMsg.includes(`dư ${afterTone.overflow} ký tự`));
});

test('composeBookingNotes accepts exact boundary of 500 Unicode emoji code points and rejects 501', () => {
  const atLimit = composeBookingNotes({
    userNotes: '🌸'.repeat(500),
  });
  assert.equal(atLimit.totalCodePoints, 500);
  assert.equal(atLimit.remainingCodePoints, 0);
  assert.equal(atLimit.overflow, 0);
  assert.equal(atLimit.isValid, true);

  const overByOne = composeBookingNotes({
    userNotes: '🌸'.repeat(501),
  });
  assert.equal(overByOne.totalCodePoints, 501);
  assert.equal(overByOne.remainingCodePoints, 0);
  assert.equal(overByOne.overflow, 1);
  assert.equal(overByOne.isValid, false);
});

test('sliceUnicodeCodePoints preserves 500 emoji code points intact and never splits surrogate pairs', () => {
  const mixed = `${'📸'.repeat(260)} · [Tone màu: Bokeh Đêm] · [Mã giới thiệu bạn bè: REF-NS261201]`;
  assert.ok(mixed.length > 500); // > 500 UTF-16 code units
  assert.ok(countUnicodeCodePoints(mixed) <= 500); // <= 500 Unicode code points
  // Must NOT truncate valid <= 500 code-point strings
  assert.equal(sliceUnicodeCodePoints(mixed, 500), mixed);

  // Over-limit emoji string must slice cleanly without broken surrogate halves
  const sliced = sliceUnicodeCodePoints('📸'.repeat(505), 500);
  assert.equal(countUnicodeCodePoints(sliced), 500);
  assert.equal(sliced, '📸'.repeat(500));
});

test('shootPlanCanvas pure helpers distinguish An Giang presets from generic slot tips and compute split-bill', () => {
  const presetTip = resolveShootPlanTip(
    { area: 'Long Xuyên', bestTime: '15:30 – 17:15', outfitTip: 'Áo dài trắng' },
    'afternoon',
  );
  assert.equal(presetTip.isPreset, true);
  assert.match(presetTip.sourceLabel, /Long Xuyên/);

  const genericTip = resolveShootPlanTip(null, 'evening');
  assert.equal(genericTip.isPreset, false);
  assert.equal(genericTip.sourceLabel, 'Gợi ý chung theo ca chụp');

  assert.equal(calculateSplitPerPerson(150000, 1), 150000);
  assert.equal(calculateSplitPerPerson(150000, 4), 38000);

  const shareText = buildShootPlanShareText({
    brandName: 'Nostaldern',
    seasonName: 'Quanh năm',
    packageName: 'Squad Max',
    retouchQuota: 12,
    dateLabel: '10/05/2026',
    slotLabel: 'Ca Chiều (14:00 – 17:00)',
    locationLabel: 'Công trường Trưng Nữ Vương',
    tip: presetTip,
    tone: PHOTO_TONE_PRESETS[0],
    totalAmount: 150000,
    depositAmount: 45000,
    remainingAmount: 105000,
    splitCount: 4,
    appliedPromoCode: 'SUMMER26',
    discountAmount: 15000,
    zaloPhone: '0942035977',
    tiktokHandle: '@nostaldern',
    region: 'Châu Thành & Long Xuyên, An Giang',
    theme: DEFAULT_SEASONAL_CAMPAIGNS[0].theme,
  });
  assert.match(shareText, /Squad Max/);
  assert.match(shareText, /Film Kodak ấm/);
  assert.match(shareText, /Chia đầu người \(4 bạn\)/);
});
