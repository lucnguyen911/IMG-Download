import assert from 'node:assert';
import { normalizeImageUrl, isTrackingParameter } from '../src/core/url-normalizer';

export function runUrlNormalizerTests() {
  console.log('--- Running URL Normalizer Tests ---');

  // Test tracking parameter detection
  assert.strictEqual(isTrackingParameter('utm_source'), true);
  assert.strictEqual(isTrackingParameter('utm_medium'), true);
  assert.strictEqual(isTrackingParameter('fbclid'), true);
  assert.strictEqual(isTrackingParameter('gclid'), true);
  assert.strictEqual(isTrackingParameter('_ga'), true);

  // Test preserving resource-significant parameters
  assert.strictEqual(isTrackingParameter('id'), false);
  assert.strictEqual(isTrackingParameter('v'), false);
  assert.strictEqual(isTrackingParameter('t'), false);
  assert.strictEqual(isTrackingParameter('width'), false);
  assert.strictEqual(isTrackingParameter('height'), false);
  assert.strictEqual(isTrackingParameter('w'), false);
  assert.strictEqual(isTrackingParameter('h'), false);
  assert.strictEqual(isTrackingParameter('format'), false);
  assert.strictEqual(isTrackingParameter('token'), false);
  assert.strictEqual(isTrackingParameter('signature'), false);
  assert.strictEqual(isTrackingParameter('expires'), false);

  // Test full URL normalization
  const urlWithTracking =
    'https://example.com/images/photo.jpg?utm_source=facebook&w=1200&fbclid=IwAR234&format=webp&utm_campaign=summer#preview';
  const normalized = normalizeImageUrl(urlWithTracking);

  assert.strictEqual(
    normalized,
    'https://example.com/images/photo.jpg?format=webp&w=1200'
  );

  // Test URL without parameters
  assert.strictEqual(
    normalizeImageUrl('https://example.com/image.png#heading'),
    'https://example.com/image.png'
  );

  // Test data URI preservation
  const dataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.strictEqual(normalizeImageUrl(dataUri), dataUri);

  // Test blob URI preservation
  const blobUri = 'blob:https://example.com/a1b2c3d4-e5f6-7890';
  assert.strictEqual(normalizeImageUrl(blobUri), blobUri);

  console.log('✓ All URL Normalizer tests passed!');
}
