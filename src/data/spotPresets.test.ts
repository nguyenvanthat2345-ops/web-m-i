import assert from 'node:assert/strict';
import test from 'node:test';
import { AN_GIANG_SHOOTING_SPOTS, recommendPackageFromQuiz } from './spotPresets';

test('AN_GIANG_SHOOTING_SPOTS has valid An Giang coordinates and tips', () => {
  assert.ok(AN_GIANG_SHOOTING_SPOTS.length >= 5);
  for (const spot of AN_GIANG_SHOOTING_SPOTS) {
    assert.ok(spot.id.length > 0);
    assert.ok(spot.name.length > 0);
    assert.ok(spot.bestTime.length > 0);
    assert.ok(spot.outfitTip.length > 0);
    assert.ok(spot.coords.lat > 10 && spot.coords.lat < 11);
    assert.ok(spot.coords.lng > 105 && spot.coords.lng < 106);
  }
});

test('recommendPackageFromQuiz selects expected packages across quiz branches', () => {
  assert.equal(recommendPackageFromQuiz('solo', 'sport', 'mid').packageId, 'sport-action');
  assert.equal(recommendPackageFromQuiz('class', 'sport', 'high').packageId, 'sport-match');
  assert.equal(recommendPackageFromQuiz('class', 'yearbook', 'low').packageId, 'group-mini');
  assert.equal(recommendPackageFromQuiz('class', 'yearbook', 'high').packageId, 'class-yearbook');
  assert.equal(recommendPackageFromQuiz('duo_squad', 'night_reels', 'mid').packageId, 'photo-reels-combo');
  assert.equal(recommendPackageFromQuiz('duo_squad', 'casual', 'low').packageId, 'duo-pack');
  assert.equal(recommendPackageFromQuiz('duo_squad', 'casual', 'high').packageId, 'squad-trio');
});
