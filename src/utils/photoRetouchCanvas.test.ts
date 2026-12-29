import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyRetouchToImageData,
  RETOUCH_PRESETS,
  sanitizeAdjustments,
} from './photoRetouchCanvas';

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

test('applyRetouchToImageData keeps dark warm shadow pixels dark without neon cyan/blue artifacts', () => {
  const darkPixel = new Uint8ClampedArray([23, 12, 5, 255]);
  applyRetouchToImageData(darkPixel, 1, 1, {
    exposure: 0,
    contrast: 25,
    highlights: 0,
    shadows: 0,
    warmth: 20,
    tint: 0,
    saturation: 0,
    vibrance: 20,
    fade: 0,
    vignette: 0,
    skinSmooth: 0,
  });

  // Previously inverted into neon blue/cyan (B=255) due to unclamped negative channel before vibrance
  assert.ok(darkPixel[0] <= 30, `Expected dark red channel, got ${darkPixel[0]}`);
  assert.ok(darkPixel[1] <= 15, `Expected dark green channel, got ${darkPixel[1]}`);
  assert.ok(darkPixel[2] <= 10, `Expected no neon blue spike, got ${darkPixel[2]}`);
  assert.ok(darkPixel[0] >= darkPixel[2], 'Warm shadow pixel must not invert toward blue');

  // Extreme negative saturation + vibrance must clamp dynamicMul >= 0 (no hue inversion)
  const warmMidtone = new Uint8ClampedArray([180, 130, 90, 255]);
  applyRetouchToImageData(warmMidtone, 1, 1, {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    warmth: 0,
    tint: 0,
    saturation: -40,
    vibrance: -40,
    fade: 0,
    vignette: 0,
    skinSmooth: 0,
  });
  assert.ok(
    warmMidtone[0] >= warmMidtone[2],
    `Negative saturation/vibrance must desaturate rather than invert hue: RGB(${warmMidtone[0]}, ${warmMidtone[1]}, ${warmMidtone[2]})`,
  );
});

test('RETOUCH_PRESETS exposes valid Vietnamese photography presets', () => {
  assert.ok(RETOUCH_PRESETS.length >= 5);
  for (const preset of RETOUCH_PRESETS) {
    assert.ok(preset.id.length > 0);
    assert.ok(preset.label.length > 0);
    assert.ok(preset.prompt.length > 20);
  }
});
