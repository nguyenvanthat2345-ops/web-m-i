import assert from 'node:assert/strict';
import test from 'node:test';
import { PACKAGES } from './catalog';
import { AN_GIANG_SHOOTING_SPOTS, recommendPackageFromQuiz, QuizBudget, QuizGroupSize, QuizVibe } from './spotPresets';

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
  assert.equal(recommendPackageFromQuiz('solo', 'sport', 'mid').packageId, 'match-standard');
  assert.equal(recommendPackageFromQuiz('class', 'sport', 'high').packageId, 'tournament-pack');
  assert.equal(recommendPackageFromQuiz('class', 'yearbook', 'low').packageId, 'group-mini');
  assert.equal(recommendPackageFromQuiz('class', 'yearbook', 'high').packageId, 'class-yearbook');
  assert.equal(recommendPackageFromQuiz('duo_squad', 'night_reels', 'mid').packageId, 'creator-combo');
  assert.equal(recommendPackageFromQuiz('duo_squad', 'casual', 'low').packageId, 'duo-pack');
  assert.equal(recommendPackageFromQuiz('duo_squad', 'casual', 'high').packageId, 'squad-trio');
  assert.equal(recommendPackageFromQuiz('solo', 'casual', 'high').packageId, 'solo-plus');
});

test('recommendPackageFromQuiz always returns an existing catalog package ID', () => {
  const validIds = new Set(PACKAGES.map((p) => p.id));
  const groups: QuizGroupSize[] = ['solo', 'duo_squad', 'class'];
  const vibes: QuizVibe[] = ['casual', 'night_reels', 'sport', 'yearbook'];
  const budgets: QuizBudget[] = ['low', 'mid', 'high'];
  for (const g of groups) {
    for (const v of vibes) {
      for (const b of budgets) {
        const rec = recommendPackageFromQuiz(g, v, b);
        assert.ok(validIds.has(rec.packageId), `Missing package ID "${rec.packageId}" for ${g}/${v}/${b}`);
      }
    }
  }
});
