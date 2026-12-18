import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleMapsDirectionsUrl,
  classifyDistanceTier,
  estimateRoadDistanceKm,
  isShortGoogleMapsUrl,
  parseCoordsFromInput,
  STUDIO_COORDS,
} from './locationHelper';

test('parseCoordsFromInput extracts coordinates from raw text and Google Maps URLs', () => {
  const raw = parseCoordsFromInput('10.4641092419237, 105.32646071529051');
  assert.ok(raw);
  assert.ok(Math.abs(raw.lat - 10.4641092419237) < 1e-6);
  assert.ok(Math.abs(raw.lng - 105.32646071529051) < 1e-6);

  const fromAtUrl = parseCoordsFromInput(
    'https://www.google.com/maps/place/Long+Xuyen/@10.386391,105.435184,15z/data=!4m6!3m5',
  );
  assert.deepEqual(fromAtUrl, { lat: 10.386391, lng: 105.435184 });

  const fromPinUrl = parseCoordsFromInput(
    'https://www.google.com/maps/place/Cafe/@10.4000,105.4000,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d10.389123!4d105.438456',
  );
  assert.deepEqual(fromPinUrl, { lat: 10.389123, lng: 105.438456 });

  const embedded = parseCoordsFromInput('Quán cafe ABC (10.471234, 105.331234)');
  assert.deepEqual(embedded, { lat: 10.471234, lng: 105.331234 });

  assert.equal(parseCoordsFromInput('THPT Cần Đăng'), null);
  assert.equal(parseCoordsFromInput('0, 0'), null);
});

test('isShortGoogleMapsUrl allows only official Google Maps shortlinks', () => {
  assert.equal(isShortGoogleMapsUrl('https://maps.app.goo.gl/AbCdEf123'), true);
  assert.equal(isShortGoogleMapsUrl('https://goo.gl/maps/xyz987'), true);
  assert.equal(isShortGoogleMapsUrl('http://maps.app.goo.gl/insecure'), false);
  assert.equal(isShortGoogleMapsUrl('https://evil.example.com/10.4,105.3'), false);
});

test('estimateRoadDistanceKm and classifyDistanceTier match Nostaldern pricing tiers', () => {
  assert.equal(estimateRoadDistanceKm(STUDIO_COORDS), 0);
  assert.equal(classifyDistanceTier(0), 'none');
  assert.equal(classifyDistanceTier(6.9), 'none');
  assert.equal(classifyDistanceTier(7.0), 'mid');
  assert.equal(classifyDistanceTier(12.0), 'mid');
  assert.equal(classifyDistanceTier(12.1), 'far');

  // Long Xuyen center (~10.386, 105.435) from Chau Thanh studio (~10.464, 105.326) is > 12km road
  const lxKm = estimateRoadDistanceKm({ lat: 10.386391, lng: 105.435184 });
  assert.ok(lxKm > 12 && lxKm < 25);
  assert.equal(classifyDistanceTier(lxKm), 'far');

  const dirUrl = buildGoogleMapsDirectionsUrl({ lat: 10.386391, lng: 105.435184 });
  assert.ok(dirUrl.startsWith('https://www.google.com/maps/dir/?'));
  assert.ok(dirUrl.includes('10.4641092419237'));
});
