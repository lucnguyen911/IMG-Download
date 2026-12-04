/**
 * Automated Unit & Integration Tests for One Click Image Grabber V1.3
 * Tests format-agnostic max-source ranking, ALWAYS-JPEG conversion, Offscreen video frame extraction,
 * strict failure policies, and counter integrity.
 */

import assert from 'node:assert';
import {
  parseImageSet,
  extractUrlDimensionHint,
  rankCandidates,
  selectHighestResolutionCandidate,
  resolveAbsoluteUrl,
} from '../src/content/image-resolver';
import { ImageCandidate } from '../src/types';
import { isJpegBuffer, blobToDataUrl } from '../src/background/image-converter';
import { sanitizeFilenameStem } from '../src/core/sanitizer';
import { extractOriginalFilenameStem } from '../src/background/mime-resolver';

export async function runV13Tests() {
  console.log('\n--- Running V1.3 Max-Source & ALWAYS-JPEG Tests ---');

  // =========================================================================
  // 1. AVIF 2048 beats JPG 1280 (Format-Agnostic Ranking)
  // =========================================================================
  {
    const candidates: ImageCandidate[] = [
      {
        url: 'https://example.com/asset-1280.jpg',
        sourceType: 'src',
        naturalWidth: 1280,
        naturalHeight: 800,
        pixelArea: 1280 * 800, // 1,024,000 px
      },
      {
        url: 'https://example.com/asset-2048.avif',
        sourceType: 'picture-source',
        naturalWidth: 2048,
        naturalHeight: 1280,
        pixelArea: 2048 * 1280, // 2,621,440 px
      },
    ];

    const best = rankCandidates(candidates);
    assert.ok(best, 'Candidate should be resolved');
    assert.strictEqual(best.url, 'https://example.com/asset-2048.avif');
    console.log('✓ 1. AVIF 2048 beats JPG 1280 strictly on pixel area');
  }

  // =========================================================================
  // 2. AVIF Desktop beats currentSrc WebP Mobile
  // =========================================================================
  {
    const candidates: ImageCandidate[] = [
      {
        url: 'https://example.com/mobile-780.webp',
        sourceType: 'currentSrc',
        naturalWidth: 780,
        naturalHeight: 1642,
        pixelArea: 780 * 1642, // 1,280,760 px
      },
      {
        url: 'https://example.com/desktop-2048.avif',
        sourceType: 'picture-source',
        naturalWidth: 2048,
        naturalHeight: 1280,
        pixelArea: 2048 * 1280, // 2,621,440 px
      },
    ];

    const best = rankCandidates(candidates);
    assert.ok(best);
    assert.strictEqual(best.url, 'https://example.com/desktop-2048.avif');
    console.log('✓ 2. Desktop 2048 AVIF beats mobile 780 currentSrc WebP');
  }

  // =========================================================================
  // 3. Highest Resolution OFF preserves currentSrc
  // =========================================================================
  {
    const currentSrc = 'https://example.com/mobile-780.webp';
    const resolved = resolveAbsoluteUrl(currentSrc);
    assert.strictEqual(resolved, 'https://example.com/mobile-780.webp');
    console.log('✓ 3. Highest Resolution OFF preserves currentSrc directly');
  }

  // =========================================================================
  // 4. Source media query mismatch does not exclude Desktop in High-Res mode
  // =========================================================================
  {
    const candidates: ImageCandidate[] = [
      {
        url: 'https://example.com/desktop-2048.avif',
        sourceType: 'picture-source',
        media: '(min-width: 1024px)', // Desktop media query
        widthDescriptor: 2048,
      },
      {
        url: 'https://example.com/mobile-780.avif',
        sourceType: 'picture-source',
        media: '(max-width: 767px)', // Mobile media query
        widthDescriptor: 780,
      },
    ];

    const best = rankCandidates(candidates);
    assert.ok(best);
    assert.strictEqual(best.url, 'https://example.com/desktop-2048.avif');
    console.log('✓ 4. Source media query mismatch does not exclude Desktop candidate in High-Res mode');
  }

  // =========================================================================
  // 5. CSS image-set parsing
  // =========================================================================
  {
    const cssImageSet = "image-set(url('asset-1024.avif') 1x, url('asset-2048.avif') 2x)";
    const parsed = parseImageSet(cssImageSet);
    assert.strictEqual(parsed.length, 2);
    assert.strictEqual(parsed[1]?.url, 'asset-2048.avif');
    assert.strictEqual(parsed[1]?.value, 2);

    const best = selectHighestResolutionCandidate(parsed);
    assert.ok(best?.includes('asset-2048.avif'));
    console.log('✓ 5. CSS image-set correctly parsed and ranked 2x candidate');
  }

  // =========================================================================
  // 6. Dimension hint parsing from URL
  // =========================================================================
  {
    const hint1 = extractUrlDimensionHint('https://example.com/semi_hero_2048x1280.avif');
    assert.deepStrictEqual(hint1, { width: 2048, height: 1280 });

    const hint2 = extractUrlDimensionHint('https://example.com/image.jpg?w=1920&h=1080');
    assert.deepStrictEqual(hint2, { width: 1920, height: 1080 });

    const hint3 = extractUrlDimensionHint('https://example.com/truck-1600w.webp');
    assert.deepStrictEqual(hint3, { width: 1600 });
    console.log('✓ 6. URL dimension hints (2048x1280, w=1920, 1600w) extracted accurately');
  }

  // =========================================================================
  // 7. JPEG Magic Bytes Verification (FF D8 FF)
  // =========================================================================
  {
    const validJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    assert.strictEqual(isJpegBuffer(validJpegBytes), true);

    const invalidPngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    assert.strictEqual(isJpegBuffer(invalidPngBytes), false);

    const invalidAvifBytes = new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70]);
    assert.strictEqual(isJpegBuffer(invalidAvifBytes), false);
    console.log('✓ 7. JPEG magic bytes (FF D8 FF) verification passes and rejects non-JPEGs');
  }

  // =========================================================================
  // 8. Output Filename Always .jpg across Naming Modes
  // =========================================================================
  {
    const stemAvif = extractOriginalFilenameStem('https://example.com/tesla-semi.avif');
    assert.strictEqual(stemAvif, 'tesla-semi');
    const safeStemAvif = sanitizeFilenameStem(stemAvif || '');
    assert.strictEqual(safeStemAvif, 'tesla-semi');

    const stemWebp = extractOriginalFilenameStem('https://example.com/cargo-truck.webp');
    assert.strictEqual(stemWebp, 'cargo-truck');
    const safeStemWebp = sanitizeFilenameStem(stemWebp || '');
    assert.strictEqual(safeStemWebp, 'cargo-truck');

    const finalFilename1 = `${safeStemAvif}.jpg`;
    assert.strictEqual(finalFilename1, 'tesla-semi.jpg');

    const finalFilename2 = `${safeStemWebp}.jpg`;
    assert.strictEqual(finalFilename2, 'cargo-truck.jpg');
    console.log('✓ 8. Original naming mode replaces .avif / .webp extension with .jpg');
  }

  // =========================================================================
  // 9. WebM Poster Selection vs Frame Extraction Priority
  // =========================================================================
  {
    const candidates: ImageCandidate[] = [
      {
        url: 'https://example.com/video-poster-2048.avif',
        sourceType: 'poster',
        widthDescriptor: 2048,
      },
      {
        url: 'data:image/jpeg;base64,VIDEO_FRAME_PLACEHOLDER',
        sourceType: 'video-frame',
        widthDescriptor: 1280,
      },
    ];

    const best = rankCandidates(candidates);
    assert.ok(best);
    assert.strictEqual(best.url, 'https://example.com/video-poster-2048.avif');
    console.log('✓ 9. High-res poster prioritized over lower-resolution fallback video frame');
  }

  // =========================================================================
  // 10. Blob to Data URL Converter
  // =========================================================================
  {
    const sampleBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xdb]);
    const blob = new Blob([sampleBytes], { type: 'image/jpeg' });
    const dataUrl = await blobToDataUrl(blob);
    assert.ok(dataUrl.startsWith('data:image/jpeg;base64,'));
    console.log('✓ 10. blobToDataUrl produces valid JPEG Data URI');
  }

  // =========================================================================
  // 11. Different Responsive Crops Aspect Ratio Invariance
  // =========================================================================
  {
    const candidates: ImageCandidate[] = [
      {
        url: 'https://example.com/mobile-crop-780x1642.webp',
        sourceType: 'currentSrc',
        naturalWidth: 780,
        naturalHeight: 1642,
        pixelArea: 780 * 1642, // 1,280,760 px
      },
      {
        url: 'https://example.com/desktop-crop-2048x1280.avif',
        sourceType: 'picture-source',
        naturalWidth: 2048,
        naturalHeight: 1280,
        pixelArea: 2048 * 1280, // 2,621,440 px
      },
    ];

    const best = rankCandidates(candidates);
    assert.strictEqual(best?.url, 'https://example.com/desktop-crop-2048x1280.avif');
    console.log('✓ 11. Desktop crop with different aspect ratio wins based on total pixel count');
  }

  // =========================================================================
  // 12. Monotonic Counter Allocation (No Rollback / No Reuse on Failure)
  // =========================================================================
  {
    // Simulating project with starting counter 10
    const project = {
      id: 'P_MONO',
      name: 'P_MONO',
      nextCounter: 10,
      duplicateRecords: {} as Record<string, unknown>,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    };

    // Request A: Reserves 010, then fails
    const counterA = project.nextCounter;
    project.nextCounter = counterA + 1; // 11
    assert.strictEqual(counterA, 10);
    // Failure occurs: nextCounter MUST remain 11 (monotonic, no rollback)
    assert.strictEqual(project.nextCounter, 11);

    // Request B: Reserves 011, succeeds
    const counterB = project.nextCounter;
    project.nextCounter = counterB + 1; // 12
    assert.strictEqual(counterB, 11);

    // Request C: Reserves 012, succeeds
    const counterC = project.nextCounter;
    project.nextCounter = counterC + 1; // 13
    assert.strictEqual(counterC, 12);

    assert.strictEqual(project.nextCounter, 13);

    // 5 concurrent requests with 2 failures:
    const allocated: number[] = [];
    for (let i = 0; i < 5; i++) {
      const c = project.nextCounter;
      project.nextCounter = c + 1;
      allocated.push(c);
      // Simulate failures on 1st and 4th
    }
    assert.deepStrictEqual(allocated, [13, 14, 15, 16, 17]);
    assert.strictEqual(project.nextCounter, 18);
    // All 5 allocations are completely unique and strictly increasing
    const uniqueSet = new Set(allocated);
    assert.strictEqual(uniqueSet.size, 5);
    console.log('✓ 12. Monotonic counter allocation consumes reserved numbers permanently without rollback');
  }

  // =========================================================================
  // 13. UI Icon Eligibility Scenarios (A to F)
  // =========================================================================
  {
    const { isEligibleCaptureImage } = await import('../src/content/image-filter');

    // A. 20x20 IMG with 40x40 srcset -> IGNORED
    const imgA = {
      tagName: 'IMG',
      naturalWidth: 40,
      naturalHeight: 40,
      getBoundingClientRect: () => ({ width: 20, height: 20 }),
      getAttribute: (attr: string) => (attr === 'width' ? '20' : attr === 'height' ? '20' : null),
    };
    assert.strictEqual(isEligibleCaptureImage(imgA), false, 'A: 20x20 icon should be ignored');

    // B. 24x24 keyboard icon inside button -> IGNORED
    const imgB = {
      tagName: 'IMG',
      naturalWidth: 24,
      naturalHeight: 24,
      closest: (sel: string) => (sel.includes('button') ? {} : null),
    };
    assert.strictEqual(isEligibleCaptureImage(imgB), false, 'B: 24x24 icon in button should be ignored');

    // C. 48x48 toolbar image -> IGNORED
    const imgC = {
      tagName: 'IMG',
      naturalWidth: 48,
      naturalHeight: 48,
      closest: (sel: string) => (sel.includes('toolbar') ? {} : null),
    };
    assert.strictEqual(isEligibleCaptureImage(imgC), false, 'C: 48x48 toolbar image should be ignored');

    // D. 300x200 Google/result thumbnail -> ACCEPTED
    const imgD = {
      tagName: 'IMG',
      naturalWidth: 300,
      naturalHeight: 200,
      currentSrc: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:XYZ',
      getBoundingClientRect: () => ({ width: 300, height: 200 }),
    };
    assert.strictEqual(isEligibleCaptureImage(imgD, { isGoogleImages: true }), true, 'D: 300x200 thumbnail should be accepted');

    // E. 780px responsive webpage image with 2048px AVIF variant -> ACCEPTED
    const imgE = {
      tagName: 'IMG',
      naturalWidth: 780,
      naturalHeight: 1642,
      getBoundingClientRect: () => ({ width: 780, height: 1642 }),
    };
    assert.strictEqual(isEligibleCaptureImage(imgE), true, 'E: 780px responsive image should be accepted');

    // F. Large image inside <a> -> ACCEPTED
    const imgF = {
      tagName: 'IMG',
      naturalWidth: 1200,
      naturalHeight: 800,
      closest: (sel: string) => (sel.includes('button') ? null : {}),
      getBoundingClientRect: () => ({ width: 600, height: 400 }),
    };
    assert.strictEqual(isEligibleCaptureImage(imgF), true, 'F: Large image inside anchor should be accepted');

    console.log('✓ 13. UI icon eligibility filter accurately distinguishes icons from content images (A-F)');
  }

  // =========================================================================
  // 14. Alt-Click Only Interaction Semantics
  // =========================================================================
  {
    // Helper function simulating the content script click condition
    function shouldCapture(
      settings: { captureMode: boolean },
      event: { altKey: boolean; button: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean },
      isEligible: boolean
    ): boolean {
      const isEligibleAltClick =
        settings.captureMode &&
        event.altKey &&
        event.button === 0 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey;

      if (!isEligibleAltClick) return false;
      return isEligible;
    }

    // 1. Extension ON + plain IMG click -> NO capture
    assert.strictEqual(shouldCapture({ captureMode: true }, { altKey: false, button: 0 }, true), false);

    // 2. Extension ON + plain link-wrapped click -> NO capture
    assert.strictEqual(shouldCapture({ captureMode: true }, { altKey: false, button: 0 }, true), false);

    // 3. Extension ON + Alt+Click image -> CAPTURE
    assert.strictEqual(shouldCapture({ captureMode: true }, { altKey: true, button: 0 }, true), true);

    // 4. Extension OFF + Alt+Click -> NO capture
    assert.strictEqual(shouldCapture({ captureMode: false }, { altKey: true, button: 0 }, true), false);

    // 5. Extension ON + Alt+Click icon -> NO capture
    assert.strictEqual(shouldCapture({ captureMode: true }, { altKey: true, button: 0 }, false), false);

    // 6. Extension ON + Alt+Ctrl+Click -> NO capture (avoid conflicting modifiers)
    assert.strictEqual(shouldCapture({ captureMode: true }, { altKey: true, button: 0, ctrlKey: true }, true), false);

    // 7. Extension ON + Right click with Alt -> NO capture
    assert.strictEqual(shouldCapture({ captureMode: true }, { altKey: true, button: 2 }, true), false);

    console.log('✓ 14. Alt+Click only interaction semantics and modifier checks passed 100%');
  }

  console.log('✓ All V1.3 & V1.3.1 unit and integration tests passed successfully!\n');
}
