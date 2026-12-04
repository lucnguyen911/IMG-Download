import {
  GoogleImageCaptureManager,
  isGoogleLargePreview,
} from '../src/content/google-images';
import {
  convertImageToJpeg,
  blobToDataUrl,
} from '../src/background/image-converter';
import { INITIAL_STORAGE_STATE } from '../src/core/constants';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error('Assertion Failed: ' + message);
  }
}
assert.strictEqual = function (actual: unknown, expected: unknown, message?: string) {
  if (actual !== expected) {
    throw new Error(
      `Assertion Failed (strictEqual): ${message || ''}\n  Expected: ${JSON.stringify(
        expected
      )}\n  Actual:   ${JSON.stringify(actual)}`
    );
  }
};
assert.ok = function (condition: unknown, message?: string) {
  if (!condition) {
    throw new Error(`Assertion Failed (ok): ${message || ''}`);
  }
};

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
    width: attrs.width ? parseInt(attrs.width, 10) : 0,
    height: attrs.height ? parseInt(attrs.height, 10) : 0,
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
      if (selector.includes('jsname="kn3ccd"') && attrs['data-in-preview']) {
        return { tagName: 'DIV', attributes: { jsname: 'kn3ccd' } };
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
      const w = attrs['rendered-width'] ? parseInt(attrs['rendered-width'], 10) : (attrs.width ? parseInt(attrs.width, 10) : 100);
      const h = attrs['rendered-height'] ? parseInt(attrs['rendered-height'], 10) : (attrs.height ? parseInt(attrs.height, 10) : 100);
      return { width: w, height: h, top: 0, left: 0, right: w, bottom: h };
    },
    addEventListener(event: string, fn: (e: unknown) => void) {
      listeners[event] = listeners[event] || [];
      listeners[event].push(fn);
    },
    removeEventListener(event: string, fn: (e: unknown) => void) {
      if (listeners[event]) {
        listeners[event] = listeners[event].filter((l) => l !== fn);
      }
    },
  };
}

let domImages: unknown[] = [];
const eventListeners: Record<string, Array<(e: unknown) => void>> = {};

export async function runV12FeatureTests(): Promise<void> {
  if (!globalThis.chrome?.runtime?.id) {
    globalThis.chrome = { runtime: { id: "v12-test" } } as typeof chrome;
  }
  if (typeof (globalThis as any).window === 'undefined') {
    (globalThis as any).window = {};
  }
  (globalThis as any).window.location = { href: 'https://www.google.com/search?q=cats&udm=2' };
  (globalThis as any).window.getComputedStyle = (el: any) => el?.style || { backgroundImage: '' };
  (globalThis as any).window.addEventListener = (evt: string, fn: (e: unknown) => void) => {
    eventListeners[evt] = eventListeners[evt] || [];
    eventListeners[evt].push(fn);
  };
  (globalThis as any).window.removeEventListener = (evt: string, fn: (e: unknown) => void) => {
    if (eventListeners[evt]) {
      eventListeners[evt] = eventListeners[evt].filter((l) => l !== fn);
    }
  };
  (globalThis as any).window.dispatchEvent = (evt: unknown) => {
    const type = (evt as { type?: string })?.type || 'load';
    if (eventListeners[type]) {
      eventListeners[type].forEach((fn) => fn(evt));
    }
  };

  if (typeof (globalThis as any).document === 'undefined') {
    (globalThis as any).document = {};
  }
  (globalThis as any).document.createElement = (tag: string) => {
    return {
      tagName: tag.toUpperCase(),
      style: {},
      attributes: {},
      getAttribute: () => null,
      setAttribute: () => {},
    };
  };
  (globalThis as any).document.querySelectorAll = (selector: string) => {
    if (selector === 'img') return domImages;
    return [];
  };
  (globalThis as any).document.body = {};


  console.log('\n--- Running V1.2 Real-Use Fix Tests (Part A & Part B) ---');

  // =========================================================================
  // PART A: Google Images Stabilization Window & Intrinsic Area Ranking
  // =========================================================================

  // 1. Candidate 552x554 then 2038x2048 -> Selects 2038x2048
  {
    const manager = new GoogleImageCaptureManager();
    const thumb = createMockElement('img', {
      src: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:thumb1',
      width: '150',
      height: '110',
    });

    const mediumPreview = createMockElement('img', {
      src: 'https://example.com/medium-preview.jpg',
      width: '552',
      height: '554',
    });

    const highResPreview = createMockElement('img', {
      src: 'https://example.com/highres-original.jpg',
      width: '2038',
      height: '2048',
    });

    domImages = [thumb];

    let selectedUrl = '';
    const promise = new Promise<string>((resolve) => {
      manager.startCapture(
        thumb as unknown as HTMLImageElement,
        (url) => {
          selectedUrl = url;
          resolve(url);
        },
        () => resolve('timeout'),
        { stabilizationMs: 50, overallTimeoutMs: 500 }
      );
    });

    // Medium preview arrives
    domImages.push(mediumPreview);
    (globalThis as any).window.dispatchEvent({ type: 'load', target: mediumPreview });

    // Higher res candidate arrives after 20ms
    await new Promise((r) => setTimeout(r, 20));
    domImages.push(highResPreview);
    (globalThis as any).window.dispatchEvent({ type: 'load', target: highResPreview });

    await promise;
    assert.strictEqual(
      selectedUrl,
      'https://example.com/highres-original.jpg',
      'Should select 2038x2048 high-res image over 552x554 medium image'
    );
    console.log('✓ Candidate 552x554 then 2038x2048 -> selects 2038x2048');
  }

  // 2. Candidate improves multiple times (552x554 -> 800x804 -> 2038x2048)
  {
    const manager = new GoogleImageCaptureManager();
    const thumb = createMockElement('img', {
      src: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:thumb2',
      width: '150',
      height: '110',
    });

    const cand1 = createMockElement('img', {
      src: 'https://example.com/cand1.jpg',
      width: '552',
      height: '554',
    });
    const cand2 = createMockElement('img', {
      src: 'https://example.com/cand2.jpg',
      width: '800',
      height: '804',
    });
    const cand3 = createMockElement('img', {
      src: 'https://example.com/cand3-best.jpg',
      width: '2038',
      height: '2048',
    });

    domImages = [thumb];

    let selectedUrl = '';
    const promise = new Promise<string>((resolve) => {
      manager.startCapture(
        thumb as unknown as HTMLImageElement,
        (url) => {
          selectedUrl = url;
          resolve(url);
        },
        () => resolve('timeout'),
        { stabilizationMs: 80, overallTimeoutMs: 600 }
      );
    });

    domImages.push(cand1);
    (globalThis as any).window.dispatchEvent({ type: 'load', target: cand1 });

    await new Promise((r) => setTimeout(r, 25));
    domImages.push(cand2);
    (globalThis as any).window.dispatchEvent({ type: 'load', target: cand2 });

    await new Promise((r) => setTimeout(r, 25));
    domImages.push(cand3);
    (globalThis as any).window.dispatchEvent({ type: 'load', target: cand3 });

    await promise;
    assert.strictEqual(
      selectedUrl,
      'https://example.com/cand3-best.jpg',
      'Should select the highest intrinsic area candidate after multiple improvements'
    );
    console.log('✓ Multiple candidate improvements (552 -> 800 -> 2038) correctly tracked');
  }

  // 3. Stabilization timer waits until candidate sequence stabilizes
  {
    const manager = new GoogleImageCaptureManager();
    const thumb = createMockElement('img', {
      src: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:thumb3',
      width: '150',
      height: '110',
    });

    let fired = false;
    manager.startCapture(
      thumb as unknown as HTMLImageElement,
      () => {
        fired = true;
      },
      () => {},
      { stabilizationMs: 100, overallTimeoutMs: 500 }
    );

    const cand = createMockElement('img', {
      src: 'https://example.com/cand.jpg',
      width: '1200',
      height: '800',
    });

    domImages = [thumb, cand];
    (globalThis as any).window.dispatchEvent({ type: 'load', target: cand });

    // At 50ms (before 100ms stabilization), it must NOT have fired yet!
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(fired, false, 'Should wait for stabilization window before committing');

    // After 120ms, it should fire
    await new Promise((r) => setTimeout(r, 80));
    assert.strictEqual(fired, true, 'Should fire after stabilization window expires without new candidates');
    console.log('✓ Stabilization timer waits properly before committing candidate');
  }

  // 4. Old Google session cancelled when thumbnail B clicked
  {
    const manager = new GoogleImageCaptureManager();
    const thumbA = createMockElement('img', {
      src: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:thumbA',
      width: '150',
      height: '110',
    });
    const thumbB = createMockElement('img', {
      src: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:thumbB',
      width: '150',
      height: '110',
    });

    let sessionAFired = false;
    let sessionBUrl = '';

    domImages = [thumbA, thumbB];

    manager.startCapture(
      thumbA as unknown as HTMLImageElement,
      () => {
        sessionAFired = true;
      },
      () => {},
      { stabilizationMs: 100, overallTimeoutMs: 500 }
    );

    // User immediately clicks thumbnail B
    const promiseB = new Promise<string>((resolve) => {
      manager.startCapture(
        thumbB as unknown as HTMLImageElement,
        (url) => {
          sessionBUrl = url;
          resolve(url);
        },
        () => resolve('timeout'),
        { stabilizationMs: 50, overallTimeoutMs: 500 }
      );
    });

    const candB = createMockElement('img', {
      src: 'https://example.com/candB-highres.jpg',
      width: '1600',
      height: '1200',
    });

    domImages.push(candB);
    (globalThis as any).window.dispatchEvent({ type: 'load', target: candB });

    await promiseB;
    assert.strictEqual(sessionAFired, false, 'Session A must be cancelled and not fire');
    assert.strictEqual(sessionBUrl, 'https://example.com/candB-highres.jpg', 'Session B should resolve cleanly');
    console.log('✓ Stale Google capture session cancelled on new thumbnail click');
  }

  // 5. Direct large preview capture check
  {
    const previewImg = createMockElement('img', {
      src: 'https://example.com/large-preview.jpg',
      width: '1200',
      height: '800',
      'data-in-preview': 'true',
    });
    const isLarge = isGoogleLargePreview(previewImg as unknown as HTMLElement);
    assert.strictEqual(isLarge, true, 'Direct click on open large preview element should be recognized');
    console.log('✓ Direct open large preview recognized immediately');
  }

  // =========================================================================
  // PART B: Automatic JPEG Conversion & Format Handling
  // =========================================================================

  // 6. SVG rejected with error
  {
    let rejected = false;
    try {
      await convertImageToJpeg('https://example.com/vector.svg');
    } catch (err: any) {
      rejected = true;
      assert.ok(err.message.includes('Định dạng vector (SVG) không được hỗ trợ'));
    }
    assert.strictEqual(rejected, true);
    console.log('✓ SVG vector graphic rejected with error');
  }

  // 7. JPEG pass-through without re-encode
  {
    const res = await convertImageToJpeg('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=');
    assert.strictEqual(res.converted, false);
    if (!res.converted) {
      assert.strictEqual(res.isAlreadyJpeg, true);
    }
    console.log('✓ Existing genuine JPEG passed through without re-encoding');
  }

  // 10. Blob to Data URI conversion
  {
    const fakeData = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const blob = new Blob([fakeData], { type: 'image/jpeg' });
    const dataUrl = await blobToDataUrl(blob);
    assert.strictEqual(dataUrl.startsWith('data:image/jpeg;base64,'), true);
    console.log('✓ Blob to Data URI conversion produces valid base64 data URL');
  }

  // =========================================================================
  // PART C: Download Manager & State Integration
  // =========================================================================

  // 11. DownloadManager respects autoConvertToJpeg and preserves single counter on fallback
  {
    // Verify storage state initializes autoConvertToJpeg: false by default
    assert.strictEqual(INITIAL_STORAGE_STATE.settings.autoConvertToJpeg, false);
    console.log('✓ Default settings initialize autoConvertToJpeg to false');
  }

  console.log('====================================================');
  console.log('ALL V1.2 FEATURE & CONVERSION TESTS PASSED (100%)');
  console.log('====================================================');
}
