import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildReferralCodeFromBooking,
  buildReferralShareUrl,
  extractReferralCodeFromSearch,
} from './referral';

test('referral helpers build and parse referral codes and share links safely', () => {
  assert.equal(buildReferralCodeFromBooking('ns261201'), 'REF-NS261201');
  assert.equal(buildReferralCodeFromBooking('REF-NS261201'), 'REF-NS261201');
  assert.equal(
    buildReferralShareUrl('NS261201', 'https://nostaldern-studio.onrender.com'),
    'https://nostaldern-studio.onrender.com/?ref=REF-NS261201#booking',
  );
  assert.equal(extractReferralCodeFromSearch('?ref=ref-ns261201&utm=fb'), 'REF-NS261201');
  assert.equal(extractReferralCodeFromSearch('?ref=<script>'), 'SCRIPT');
  assert.equal(extractReferralCodeFromSearch(''), '');
});
