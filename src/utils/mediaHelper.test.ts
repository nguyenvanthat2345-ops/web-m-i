import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeImageUrl, sanitizeExternalHref, sanitizeImageSrc } from './mediaHelper.ts';

test('sanitizeExternalHref allows only https:// URLs and strips dangerous schemes', () => {
  assert.equal(sanitizeExternalHref('https://zalo.me/0378462478'), 'https://zalo.me/0378462478');
  assert.equal(sanitizeExternalHref('javascript:alert(1)'), '');
  assert.equal(sanitizeExternalHref('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeExternalHref('http://insecure.example.com'), '');
  assert.equal(sanitizeExternalHref('vbscript:msgbox(1)'), '');
});

test('sanitizeImageSrc blocks SVG data URIs, HTML data URIs, and javascript: schemes', () => {
  assert.equal(sanitizeImageSrc('javascript:alert(1)'), '');
  assert.equal(sanitizeImageSrc('data:image/svg+xml,<svg onload=alert(1)>'), '');
  assert.equal(sanitizeImageSrc('data:text/html;base64,PHNjcmlwdD4='), '');
  assert.equal(sanitizeImageSrc('https://cdn.example.com/photo.jpg'), 'https://cdn.example.com/photo.jpg');
  assert.equal(sanitizeImageSrc('/assets/logo.png'), '/assets/logo.png');
  assert.equal(sanitizeImageSrc('data:image/jpeg;base64,/9j/4AAQ'), 'data:image/jpeg;base64,/9j/4AAQ');
});

test('normalizeImageUrl converts Google Drive share links and blocks unsafe protocols', () => {
  assert.equal(normalizeImageUrl('javascript:alert(document.cookie)'), '');
  assert.equal(normalizeImageUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(
    normalizeImageUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'),
    'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
});
