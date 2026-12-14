import assert from 'node:assert/strict';
import test from 'node:test';
import { RETOUCH_PRESETS, sanitizeAdjustments } from './photoRetouchCanvas';

test('sanitizeAdjustments clamps out-of-range AI parameters safely', () => {
  const safe = sanitizeAdjustments({
    exposure: 999,
    contrast: -500,
    highlights: 80,
    shadows: -90,
    warmth: 45,
    tint: -60,
    saturation: 70,
    vibrance: -80,
    fade: -10,
    vignette: 120,
    skinSmooth: Number.NaN,
  });

  assert.equal(safe.exposure, 40);
  assert.equal(safe.contrast, -40);
  assert.equal(safe.highlights, 50);
  assert.equal(safe.shadows, -50);
  assert.equal(safe.warmth, 40);
  assert.equal(safe.tint, -30);
  assert.equal(safe.saturation, 40);
  assert.equal(safe.vibrance, -40);
  assert.equal(safe.fade, 0);
  assert.equal(safe.vignette, 50);
  assert.equal(safe.skinSmooth, 0);
});

test('RETOUCH_PRESETS exposes valid Vietnamese photography presets', () => {
  assert.ok(RETOUCH_PRESETS.length >= 5);
  for (const preset of RETOUCH_PRESETS) {
    assert.ok(preset.id.length > 0);
    assert.ok(preset.label.length > 0);
    assert.ok(preset.prompt.length > 20);
  }
});
