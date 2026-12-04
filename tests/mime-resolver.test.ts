import assert from 'node:assert';
import {
  extractExtensionFromUrl,
  resolveExtensionFromMime,
  extractOriginalFilenameStem,
} from '../src/background/mime-resolver';

export function runMimeResolverTests() {
  console.log('--- Running MIME & Extension Resolver Tests ---');

  // 1. Known path extensions
  assert.strictEqual(extractExtensionFromUrl('https://example.com/image.jpg'), '.jpg');
  assert.strictEqual(extractExtensionFromUrl('https://example.com/image.jpeg'), '.jpg');
  assert.strictEqual(extractExtensionFromUrl('https://example.com/image.png'), '.png');
  assert.strictEqual(extractExtensionFromUrl('https://example.com/image.webp'), '.webp');
  assert.strictEqual(extractExtensionFromUrl('https://example.com/image.avif'), '.avif');
  assert.strictEqual(extractExtensionFromUrl('https://example.com/image.gif'), '.gif');

  // 2. Case-insensitivity & query strings
  assert.strictEqual(extractExtensionFromUrl('https://example.com/IMAGE.JPG'), '.jpg');
  assert.strictEqual(extractExtensionFromUrl('https://example.com/IMAGE.PNG?width=1200'), '.png');
  assert.strictEqual(extractExtensionFromUrl('https://example.com/photo.webp?v=1.2#preview'), '.webp');

  // 3. Data URIs
  assert.strictEqual(extractExtensionFromUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), '.jpg');
  assert.strictEqual(extractExtensionFromUrl('data:image/png;base64,iVBORw0KGgo=='), '.png');
  assert.strictEqual(extractExtensionFromUrl('data:image/webp;base64,UklGRg=='), '.webp');
  assert.strictEqual(extractExtensionFromUrl('data:image/avif;base64,AAAAIGZ0eXBhdmlm'), '.avif');
  assert.strictEqual(extractExtensionFromUrl('data:image/gif;base64,R0lGODlhAQABAIAAAP'), '.gif');

  // 4. Unsupported formats (SVG, PDF, HTML)
  assert.strictEqual(extractExtensionFromUrl('https://example.com/vector.svg'), null);
  assert.strictEqual(extractExtensionFromUrl('data:image/svg+xml;utf8,<svg></svg>'), null);
  assert.strictEqual(extractExtensionFromUrl('https://example.com/page.html'), null);
  assert.strictEqual(extractExtensionFromUrl('https://example.com/dynamic?id=123'), null);

  // 5. MIME mapping
  assert.strictEqual(resolveExtensionFromMime('image/jpeg'), '.jpg');
  assert.strictEqual(resolveExtensionFromMime('image/png'), '.png');
  assert.strictEqual(resolveExtensionFromMime('image/webp'), '.webp');
  assert.strictEqual(resolveExtensionFromMime('image/avif'), '.avif');
  assert.strictEqual(resolveExtensionFromMime('image/gif'), '.gif');
  assert.strictEqual(resolveExtensionFromMime('image/jpeg; charset=utf-8'), '.jpg');
  assert.strictEqual(resolveExtensionFromMime('image/svg+xml'), null);
  assert.strictEqual(resolveExtensionFromMime('text/html'), null);

  // 6. Original filename stem extraction
  assert.strictEqual(
    extractOriginalFilenameStem('https://example.com/photos/summer-vacation.jpg'),
    'summer-vacation'
  );
  assert.strictEqual(
    extractOriginalFilenameStem('https://example.com/assets/banner_hero.webp?q=80'),
    'banner_hero'
  );

  // Generic endpoint stems fallback to null (to trigger sequential fallback)
  assert.strictEqual(extractOriginalFilenameStem('https://example.com/image.php?id=99'), null);
  assert.strictEqual(extractOriginalFilenameStem('https://example.com/view?id=99'), null);
  assert.strictEqual(extractOriginalFilenameStem('https://example.com/download?file=1'), null);
  assert.strictEqual(extractOriginalFilenameStem('https://example.com/12345.jpg'), null);

  console.log('✓ All MIME & Extension Resolver tests passed!');
}
