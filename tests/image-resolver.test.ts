import assert from 'node:assert';
import {
  parseSrcset,
  selectHighestResolutionCandidate,
  isAllowedImageProtocol,
  resolveAbsoluteUrl,
  resolveImageElementSource,
  resolveCssBackgroundImage,
} from '../src/content/image-resolver';

export function runImageResolverTests() {
  console.log('--- Running Image Resolver Tests ---');

  // 1. Protocol validation
  assert.strictEqual(isAllowedImageProtocol('https://example.com/image.jpg'), true);
  assert.strictEqual(isAllowedImageProtocol('http://example.com/image.png'), true);
  assert.strictEqual(isAllowedImageProtocol('data:image/png;base64,abc'), true);
  assert.strictEqual(isAllowedImageProtocol('blob:https://example.com/uuid'), true);
  assert.strictEqual(isAllowedImageProtocol('javascript:alert(1)'), false);
  assert.strictEqual(isAllowedImageProtocol('file:///C:/secret.txt'), false);
  assert.strictEqual(isAllowedImageProtocol('chrome-extension://xyz/popup.html'), false);

  // 2. Srcset parsing with width descriptors (300w / 1080w / 2048w)
  const srcsetWidth = 'https://example.com/small.jpg 300w, https://example.com/med.jpg 1080w, https://example.com/large.jpg 2048w';
  const parsedWidth = parseSrcset(srcsetWidth);
  assert.strictEqual(parsedWidth.length, 3);
  assert.strictEqual(parsedWidth[0]?.value, 300);
  assert.strictEqual(parsedWidth[0]?.descriptorType, 'w');
  assert.strictEqual(parsedWidth[2]?.value, 2048);
  assert.strictEqual(parsedWidth[2]?.descriptorType, 'w');

  const highestWidth = selectHighestResolutionCandidate(parsedWidth);
  assert.strictEqual(highestWidth, 'https://example.com/large.jpg');

  // 3. Srcset parsing with density descriptors (1x / 2x / 3x)
  const srcsetDensity = 'https://example.com/1x.png 1x, https://example.com/2x.png 2x, https://example.com/3x.png 3x';
  const parsedDensity = parseSrcset(srcsetDensity);
  assert.strictEqual(parsedDensity.length, 3);
  assert.strictEqual(parsedDensity[2]?.value, 3);
  assert.strictEqual(parsedDensity[2]?.descriptorType, 'x');

  const highestDensity = selectHighestResolutionCandidate(parsedDensity);
  assert.strictEqual(highestDensity, 'https://example.com/3x.png');

  // 4. Srcset parsing with commas in URLs
  const srcsetWithCommas = 'https://cdn.example.com/res,w_300,q_80.jpg 300w, https://cdn.example.com/res,w_1200,q_90.jpg 1200w';
  const parsedCommas = parseSrcset(srcsetWithCommas);
  assert.strictEqual(parsedCommas.length, 2);
  assert.strictEqual(parsedCommas[1]?.value, 1200);
  const highestComma = selectHighestResolutionCandidate(parsedCommas);
  assert.strictEqual(highestComma, 'https://cdn.example.com/res,w_1200,q_90.jpg');

  // 5. Malformed srcset handling (ignores invalid tokens without throwing)
  const malformedSrcset = '  ,  invalid descriptor 9999z,  https://example.com/good.jpg 1000w ,  ';
  const parsedMalformed = parseSrcset(malformedSrcset);
  const highestMalformed = selectHighestResolutionCandidate(parsedMalformed);
  assert.strictEqual(highestMalformed, 'https://example.com/good.jpg');

  // 6. Absolute URL resolution & Relative to absolute
  assert.strictEqual(resolveAbsoluteUrl('https://example.com/pic.jpg'), 'https://example.com/pic.jpg');
  assert.strictEqual(resolveAbsoluteUrl('/assets/pic.jpg'), 'http://localhost/assets/pic.jpg');
  assert.strictEqual(resolveAbsoluteUrl('javascript:void(0)'), null);

  // 7. Mock IMG element resolution (Highest Resolution ON vs OFF & Lazy attributes)
  const mockImg = {
    currentSrc: 'https://example.com/thumbnail.jpg',
    src: 'https://example.com/fallback.jpg',
    getAttribute(name: string) {
      if (name === 'srcset') return 'https://example.com/low.jpg 400w, https://example.com/high.jpg 2000w';
      if (name === 'data-original') return 'https://example.com/original.jpg';
      if (name === 'src') return 'https://example.com/fallback.jpg';
      return null;
    },
  } as unknown as HTMLImageElement;

  // With highestResolution ON: should select 2000w from srcset
  const resolvedHigh = resolveImageElementSource(mockImg, true);
  assert.strictEqual(resolvedHigh, 'https://example.com/high.jpg');

  // With highestResolution OFF: should prefer currentSrc
  const resolvedCurrent = resolveImageElementSource(mockImg, false);
  assert.strictEqual(resolvedCurrent, 'https://example.com/thumbnail.jpg');

  // 8. Mock Lazy-loaded IMG with data-src
  const mockLazyImg = {
    currentSrc: '',
    src: '',
    getAttribute(name: string) {
      if (name === 'data-src') return 'https://example.com/lazy-real.webp';
      return null;
    },
  } as unknown as HTMLImageElement;

  assert.strictEqual(resolveImageElementSource(mockLazyImg, true), 'https://example.com/lazy-real.webp');
  assert.strictEqual(resolveImageElementSource(mockLazyImg, false), 'https://example.com/lazy-real.webp');

  // 9. CSS Background Image Resolution
  if (typeof window !== 'undefined') {
    // In browser context
    const divWithBg = document.createElement('div');
    divWithBg.style.backgroundImage = 'url("https://example.com/bg.png")';
    assert.strictEqual(resolveCssBackgroundImage(divWithBg), 'https://example.com/bg.png');

    const divWithGradient = document.createElement('div');
    divWithGradient.style.backgroundImage = 'linear-gradient(to right, red, blue)';
    assert.strictEqual(resolveCssBackgroundImage(divWithGradient), null);
  }

  console.log('✓ All Image Resolver tests passed!');
}
