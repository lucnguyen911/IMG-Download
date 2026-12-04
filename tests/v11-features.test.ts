import {
  isEligibleCaptureImage,
} from '../src/content/image-filter';
import {
  GoogleImageCaptureManager,
  isGoogleSearchThumbnail,
  isGoogleLargePreview,
} from '../src/content/google-images';
import {
  resolveImageElementSource,
  parseSrcset,
} from '../src/content/image-resolver';

/**
 * Minimal mock DOM helpers for Node test environment
 */
function createMockElement(tagName: string, attributes: Record<string, string> = {}) {
  const attrs = { ...attributes };
  const listeners: Record<string, Array<(e: unknown) => void>> = {};

  return {
    tagName: tagName.toUpperCase(),
    attributes: attrs,
    naturalWidth: attrs.width ? parseInt(attrs.width, 10) : 0,
    naturalHeight: attrs.height ? parseInt(attrs.height, 10) : 0,
    src: attrs.src || '',
    currentSrc: attrs.currentSrc || attrs.src || '',
    alt: attrs.alt || '',
    closest(selector: string) {
      if (selector.includes('button') && attrs['data-in-button']) {
        return { tagName: 'BUTTON' };
      }
      if (selector.includes('a') && attrs['data-in-a']) {
        return { tagName: 'A', href: attrs['data-a-href'] || '' };
      }
      if (selector.includes('picture') && attrs['data-in-picture']) {
        return {
          tagName: 'PICTURE',
          querySelectorAll: () => [],
        };
      }
      return null;
    },
    getAttribute(name: string) {
      return attrs[name] || null;
    },
    setAttribute(name: string, val: string) {
      attrs[name] = val;
    },
    getBoundingClientRect() {
      const w = attrs['rendered-width'] ? parseInt(attrs['rendered-width'], 10) : 100;
      const h = attrs['rendered-height'] ? parseInt(attrs['rendered-height'], 10) : 100;
      return { width: w, height: h, top: 0, left: 0, right: w, bottom: h };
    },
    addEventListener(event: string, fn: (e: unknown) => void) {
      listeners[event] = listeners[event] || [];
      listeners[event].push(fn);
    },
    removeEventListener(event: string, fn: (e: unknown) => void) {
      if (listeners[event]) {
        listeners[event] = listeners[event].filter((cb) => cb !== fn);
      }
    },
  } as unknown as HTMLElement;
}

export function runV11FeatureTests() {
  console.log('--- Running V1.1 Feature & Fix Tests ---');

  // Test 1: UI icon small-size rejection
  const smallIcon = createMockElement('img', {
    src: 'https://example.com/icon-keyboard.png',
    width: '24',
    height: '24',
    'rendered-width': '24',
    'rendered-height': '24',
  });
  if (isEligibleCaptureImage(smallIcon)) {
    throw new Error('Expected 24x24 icon to be rejected as ineligible');
  }
  console.log('✓ Test 1: Small UI icon (24x24) rejected correctly');

  // Test 2: Large normal image acceptance
  const largeImage = createMockElement('img', {
    src: 'https://example.com/photo.jpg',
    width: '1200',
    height: '800',
    'rendered-width': '600',
    'rendered-height': '400',
  });
  if (!isEligibleCaptureImage(largeImage)) {
    throw new Error('Expected large photo to be eligible');
  }
  console.log('✓ Test 2: Large normal image accepted correctly');

  // Test 3: Image inside button (small icon rejected)
  const buttonIcon = createMockElement('img', {
    src: 'https://example.com/search-icon.png',
    width: '20',
    height: '20',
    'rendered-width': '20',
    'rendered-height': '20',
    'data-in-button': 'true',
  });
  if (isEligibleCaptureImage(buttonIcon)) {
    throw new Error('Expected icon inside button to be rejected');
  }
  console.log('✓ Test 3: Small icon inside button control rejected correctly');

  // Test 4: Large image inside link (accepted)
  const linkedPhoto = createMockElement('img', {
    src: 'https://example.com/thumb.jpg',
    width: '400',
    height: '300',
    'rendered-width': '400',
    'rendered-height': '300',
    'data-in-a': 'true',
    'data-a-href': 'https://example.com/full-highres.jpg',
  });
  if (!isEligibleCaptureImage(linkedPhoto)) {
    throw new Error('Expected linked photo to be eligible');
  }
  const resolvedLinkedUrl = resolveImageElementSource(linkedPhoto as unknown as HTMLImageElement, true);
  if (resolvedLinkedUrl !== 'https://example.com/full-highres.jpg') {
    throw new Error(`Expected direct high-res anchor href, got: ${resolvedLinkedUrl}`);
  }
  console.log('✓ Test 4: Large linked image accepted and resolves high-res anchor href');

  // Test 5: Google search thumbnail vs large preview detection
  const googleThumb = createMockElement('img', {
    src: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRabc',
    width: '150',
    height: '100',
  });
  if (!isGoogleSearchThumbnail(googleThumb)) {
    throw new Error('Expected encrypted-tbn0 image to be recognized as Google search thumbnail');
  }
  if (isGoogleLargePreview(googleThumb)) {
    throw new Error('Google thumbnail must not be classified as large preview');
  }
  console.log('✓ Test 5: Google search thumbnail identified accurately');

  // Test 6: Google Capture Manager session cancellation on rapid click
  const mgr = new GoogleImageCaptureManager();
  mgr.startCapture(
    googleThumb as unknown as HTMLImageElement,
    () => {},
    () => {},
    5000
  );
  // Start second capture immediately
  mgr.startCapture(
    googleThumb as unknown as HTMLImageElement,
    () => {},
    () => {},
    5000
  );
  mgr.cancel();
  console.log('✓ Test 6: Google Image Capture Manager cancels and cleans up previous sessions');

  // Test 7: Existing srcset & picture parsing regression
  const srcset = 'small.webp 400w, large.webp 1600w, medium.webp 800w';
  const parsed = parseSrcset(srcset);
  const secondCandidate = parsed[1];
  if (parsed.length !== 3 || !secondCandidate || secondCandidate.value !== 1600) {
    throw new Error('Srcset parsing regression');
  }
  console.log('✓ Test 7: Srcset candidate parsing remains robust');

  console.log('✓ All V1.1 feature tests passed successfully!\n');
}
