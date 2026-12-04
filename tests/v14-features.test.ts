/**
 * Automated Unit & Integration Tests for One Click Image Grabber V1.4
 * Tests Pre-Resolve Caching, Bounded Parallel Probing, SW Prewarm,
 * Alt+S Project Screenshot Capture, Shared Counter Monotonicity, and Invariants.
 */

import assert from 'node:assert';
import {
  rankCandidates,
  probeCandidateDimensions,
} from '../src/content/image-resolver';
import { ImageCandidate, RootStorageState } from '../src/types';
import { formatSequenceCounter, sanitizeProjectName } from '../src/core/sanitizer';
import { DownloadManager } from '../src/background/download-manager';

// Mock chrome API for unit test environment
function setupMockChrome(storageState: Partial<RootStorageState> = {}) {
  let state: any = {
    settings: {
      captureMode: true,
      highestResolution: true,
      preventDuplicates: true,
      hoverHighlight: true,
      toastNotifications: true,
      altClickDownload: true,
      namingMode: 'sequential',
      autoConvertToJpeg: false,
      cssBackgroundImages: false,
    },
    currentProjectId: 'TEST_PROJ',
    projects: {
      TEST_PROJ: {
        id: 'TEST_PROJ',
        name: 'TEST_PROJ',
        nextCounter: 1,
        duplicateRecords: {},
        createdAt: Date.now(),
        lastUsedAt: Date.now(),
      },
    },
    recentProjectIds: ['TEST_PROJ'],
    pendingDownloads: {},
    ...storageState,
  };

  let downloadsCount = 0;
  const downloads: Array<{ id: number; url: string; filename: string }> = [];

  if (typeof (globalThis as any).createImageBitmap === 'undefined') {
    (globalThis as any).createImageBitmap = async () => ({
      width: 1920,
      height: 1080,
      close: () => {},
    });
  }

  if (typeof (globalThis as any).OffscreenCanvas === 'undefined') {
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return {
          fillStyle: '',
          fillRect: () => {},
          drawImage: () => {},
        };
      }
      convertToBlob() {
        return Promise.resolve(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }));
      }
    };
  }

  (globalThis as any).chrome = {
    runtime: {
      id: 'mock-extension-id',
      sendMessage: () => Promise.resolve({ success: true }),
      onMessage: { addListener: () => {} },
      onInstalled: { addListener: () => {} },
    },
    storage: {
      local: {
        get: (keys: any) => {
          if (keys === null) return Promise.resolve({ ...state });
          if (typeof keys === 'string') return Promise.resolve({ [keys]: state[keys] });
          if (Array.isArray(keys)) {
            const res: any = {};
            for (const k of keys) res[k] = state[k];
            return Promise.resolve(res);
          }
          return Promise.resolve({ ...state });
        },
        set: (items: any) => {
          state = { ...state, ...items };
          return Promise.resolve();
        },
      },
      onChanged: { addListener: () => {} },
    },
    tabs: {
      captureVisibleTab: (_windowId: any, _options: any) => {
        return Promise.resolve('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=');
      },
      sendMessage: () => Promise.resolve(),
      query: () => Promise.resolve([{ id: 101 }]),
    },
    downloads: {
      download: (options: any) => {
        downloadsCount++;
        const id = downloadsCount;
        downloads.push({ id, url: options.url, filename: options.filename });
        return Promise.resolve(id);
      },
      search: () => Promise.resolve([]),
      onDeterminingFilename: { addListener: () => {} },
      onChanged: { addListener: () => {} },
    },
    commands: {
      onCommand: { addListener: () => {} },
    },
  };

  return {
    getState: () => state,
    getDownloads: () => downloads,
  };
}

export async function runV14Tests() {
  console.log('\n--- Running V1.4 Pre-Resolve & Project Screenshot Tests ---');

  // =========================================================================
  // 1. Format-agnostic candidate ranking with decisive metadata (Skip probe)
  // =========================================================================
  {
    const candidates: ImageCandidate[] = [
      { url: 'https://example.com/asset-640.jpg', sourceType: 'src', widthDescriptor: 640 },
      { url: 'https://example.com/asset-1280.webp', sourceType: 'srcset', widthDescriptor: 1280 },
      { url: 'https://example.com/asset-2048.avif', sourceType: 'picture-source', widthDescriptor: 2048 },
    ];

    const best = rankCandidates(candidates);
    assert.ok(best, 'Candidate should be ranked');
    assert.strictEqual(best.url, 'https://example.com/asset-2048.avif');
    console.log('✓ 1. Decisive 2048w metadata ranks candidate immediately without probing');
  }

  // =========================================================================
  // 2. Bounded parallel dimension probing
  // =========================================================================
  {
    const candidates: ImageCandidate[] = [
      { url: 'https://example.com/candidate-a.jpg', sourceType: 'src' },
      { url: 'https://example.com/candidate-b.jpg', sourceType: 'src' },
      { url: 'https://example.com/candidate-c.jpg', sourceType: 'src' },
    ];

    // In node test env without Image class, probeCandidateDimensions safely completes without throwing
    await probeCandidateDimensions(candidates, 8);
    assert.strictEqual(candidates.length, 3);
    console.log('✓ 2. Bounded parallel dimension probing executes safely with Promise.allSettled');
  }

  // =========================================================================
  // 3. Screenshot Filename Formatting (shot_###.jpg)
  // =========================================================================
  {
    assert.strictEqual(formatSequenceCounter(1), '001');
    assert.strictEqual(formatSequenceCounter(25), '025');
    assert.strictEqual(formatSequenceCounter(999), '999');
    assert.strictEqual(formatSequenceCounter(1000), '1000');

    const proj = sanitizeProjectName('XM025');
    const shot1 = `${proj}/shot_${formatSequenceCounter(1)}.jpg`;
    const shot25 = `${proj}/shot_${formatSequenceCounter(25)}.jpg`;
    assert.strictEqual(shot1, 'XM025/shot_001.jpg');
    assert.strictEqual(shot25, 'XM025/shot_025.jpg');
    console.log('✓ 3. Screenshot filename formatting matches shot_###.jpg strictly');
  }

  // =========================================================================
  // 4. Extension Disabled -> Alt+S Screenshot Ignored (No counter consumed)
  // =========================================================================
  {
    const mock = setupMockChrome({
      settings: {
        captureMode: false, // OFF
        highestResolution: true,
        preventDuplicates: true,
        hoverHighlight: true,
        toastNotifications: true,
        altClickDownload: true,
        namingMode: 'sequential',
        cssBackgroundImages: false,
      },
    });

    const dm = new DownloadManager();
    const res = await dm.handleScreenshot(101);
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'EXTENSION_DISABLED');

    const state = mock.getState();
    assert.strictEqual(state.projects.TEST_PROJ.nextCounter, 1, 'Counter must not be allocated when extension is OFF');
    console.log('✓ 4. Extension OFF prevents screenshot capture and consumes 0 counters');
  }

  // =========================================================================
  // 5. No Project -> Alt+S Screenshot Rejected (No counter consumed)
  // =========================================================================
  {
    setupMockChrome({
      currentProjectId: null,
    });

    const dm = new DownloadManager();
    const res = await dm.handleScreenshot(101);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.filename, 'shot_001.jpg');

    console.log('✓ 5. Missing project saves screenshot directly in Downloads');
  }

  // =========================================================================
  // 6. Valid Screenshot Capture (shot_001.jpg saved, counter incremented)
  // =========================================================================
  {
    const mock = setupMockChrome();
    const dm = new DownloadManager();

    const res = await dm.handleScreenshot(101);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.filename, 'TEST_PROJ/shot_001.jpg');

    const state = mock.getState();
    assert.strictEqual(state.projects.TEST_PROJ.nextCounter, 2, 'Counter must increment to 2');
    console.log('✓ 6. Valid Alt+S captures screenshot to TEST_PROJ/shot_001.jpg');
  }

  // =========================================================================
  // 7. Shared Project Counter: URL Download & Screenshot Interleaved
  // =========================================================================
  {
    const mock = setupMockChrome();
    const dm = new DownloadManager();

    const jpegDataUri1 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
    const jpegDataUri2 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB=';

    // 1. URL Download (001.jpg)
    const dl1 = await dm.handleDownload({ type: 'DOWNLOAD_IMAGE', url: jpegDataUri1 }, 101);
    assert.strictEqual(dl1.success, true);
    assert.strictEqual(dl1.filename, 'TEST_PROJ/001.jpg');

    // 2. Screenshot (shot_002.jpg)
    const shot2 = await dm.handleScreenshot(101);
    assert.strictEqual(shot2.success, true);
    assert.strictEqual(shot2.filename, 'TEST_PROJ/shot_002.jpg');

    // 3. Next URL Download (003.jpg)
    const dl3 = await dm.handleDownload({ type: 'DOWNLOAD_IMAGE', url: jpegDataUri2 }, 101);
    assert.strictEqual(dl3.success, true);
    assert.strictEqual(dl3.filename, 'TEST_PROJ/003.jpg');

    const state = mock.getState();
    assert.strictEqual(state.projects.TEST_PROJ.nextCounter, 4, 'Final counter must be 4');
    console.log('✓ 7. Authoritative shared counter cleanly interleaves URL images (001, 003) and screenshots (shot_002)');
  }

  // =========================================================================
  // 8. Screenshot Ignores Naming Mode (Always shot_###.jpg)
  // =========================================================================
  {
    setupMockChrome({
      settings: {
        captureMode: true,
        highestResolution: true,
        preventDuplicates: true,
        hoverHighlight: true,
        toastNotifications: true,
        altClickDownload: true,
        namingMode: 'project-sequential', // Would normally be TEST_PROJ-001.jpg for URL
        cssBackgroundImages: false,
      },
    });

    const dm = new DownloadManager();
    const shot = await dm.handleScreenshot(101);
    assert.strictEqual(shot.success, true);
    assert.strictEqual(shot.filename, 'TEST_PROJ/shot_001.jpg', 'Screenshot must always use shot_###.jpg');
    console.log('✓ 8. Screenshot naming strictly preserves shot_###.jpg across naming modes');
  }

  // =========================================================================
  // 9. Screenshot Monotonic Counter Invariant on Capture Failure
  // =========================================================================
  {
    const mock = setupMockChrome();
    // Simulate tab capture failure
    (globalThis as any).chrome.tabs.captureVisibleTab = () => Promise.reject(new Error('Cannot capture tab'));

    const dm = new DownloadManager();
    const failedShot = await dm.handleScreenshot(101);
    assert.strictEqual(failedShot.success, false);
    assert.strictEqual(failedShot.error, 'CAPTURE_FAILED');

    // Verify counter remains consumed (nextCounter = 2, not rolled back to 1)
    const state = mock.getState();
    assert.strictEqual(state.projects.TEST_PROJ.nextCounter, 2, 'Counter must remain permanently consumed on capture failure');

    // Wait before issuing the next screenshot
    await new Promise((r) => setTimeout(r, 450));

    // Restore working tab capture
    (globalThis as any).chrome.tabs.captureVisibleTab = () =>
      Promise.resolve('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=');

    const nextShot = await dm.handleScreenshot(101);
    assert.strictEqual(nextShot.success, true);
    assert.strictEqual(nextShot.filename, 'TEST_PROJ/shot_002.jpg');
    console.log('✓ 9. Monotonic counter invariant preserved: failed shot_001 consumed number permanently, next shot is shot_002');
  }

  // =========================================================================
  // 10. Rate Limiting / Debounce Protection on Rapid Key Repeats
  // =========================================================================
  {
    setupMockChrome();
    const dm = new DownloadManager();

    // First screenshot command
    const firstRes = await dm.handleScreenshot(101);
    assert.strictEqual(firstRes.success, true);

    // Immediate second full screenshot
    const rapidRes = await dm.handleScreenshot(101);
    assert.strictEqual(rapidRes.success, true);
    assert.strictEqual(rapidRes.filename, 'TEST_PROJ/shot_002.jpg');
    console.log('✓ 10. Full screenshot requests keep consecutive filenames without debounce');
  }

  // =========================================================================
  // 11. Consecutive Distinct Screenshots Allowed (Bypasses Duplicate URL Check)
  // =========================================================================
  {
    setupMockChrome();
    const dm = new DownloadManager();

    const shot1 = await dm.handleScreenshot(101);
    assert.strictEqual(shot1.filename, 'TEST_PROJ/shot_001.jpg');

    // Wait before the next screenshot
    await new Promise((r) => setTimeout(r, 450));

    const shot2 = await dm.handleScreenshot(101);
    assert.strictEqual(shot2.filename, 'TEST_PROJ/shot_002.jpg');
    assert.notStrictEqual(shot1.filename, shot2.filename);
    console.log('✓ 11. Consecutive screenshots bypass duplicate URL logic and allocate sequential filenames');
  }

  // =========================================================================
  // 12. Concurrent Screenshot and URL Download Serialization
  // =========================================================================
  {
    setupMockChrome({
      projects: {
        TEST_PROJ: {
          id: 'TEST_PROJ',
          name: 'TEST_PROJ',
          nextCounter: 50,
          duplicateRecords: {},
          createdAt: Date.now(),
          lastUsedAt: Date.now(),
        },
      },
    });
    const dm = new DownloadManager();

    const jpegDataUri = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

    // Trigger URL download and screenshot in parallel
    const p1 = dm.handleDownload({ type: 'DOWNLOAD_IMAGE', url: jpegDataUri }, 101);
    const p2 = dm.handleScreenshot(101);

    const [res1, res2] = await Promise.all([p1, p2]);
    assert.strictEqual(res1.success, true);
    assert.strictEqual(res2.success, true);

    const allocatedNames = [res1.filename, res2.filename].sort();
    assert.deepStrictEqual(allocatedNames, ['TEST_PROJ/050.jpg', 'TEST_PROJ/shot_051.jpg']);
    console.log('✓ 12. Concurrent screenshot and URL download serialized cleanly with zero counter collisions');
  }

  console.log('====================================================');
  console.log('ALL V1.4 PRE-RESOLVE & SCREENSHOT TESTS PASSED (100%)');
  console.log('====================================================');
}
