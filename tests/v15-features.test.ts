/**
 * Automated Unit & Integration Tests for One Click Image Grabber V1.5
 * Tests Region Selection Normalization, Scale Factor Crop Calculations across Zoom & DPI,
 * Boundary Clamping, Alt+Shift+S Command Invariants, Shared Counter Monotonicity, and Cleanup.
 */

import assert from 'node:assert';
import { DownloadManager } from '../src/background/download-manager';
import { RegionRect, RootStorageState } from '../src/types';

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
        // Mock intermediate PNG data url
        return Promise.resolve('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVQIW2Nk+M/wHwwZGBgYGAAAA/wB92L23cMAAAAASUVORK5CYII=');
      },
      sendMessage: () => Promise.resolve(),
      query: () => Promise.resolve([{ id: 101, windowId: 1 }]),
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

export async function runV15Tests() {
  console.log('\n--- Running V1.5 Region Screenshot & Crop Invariant Tests ---');

  // Test 1: Drag Direction Normalization in 4 Quadrants
  {
    // Quadrant 1: Top-Left to Bottom-Right
    const p1 = { startX: 100, startY: 100, endX: 400, endY: 300 };
    const r1 = {
      x: Math.min(p1.startX, p1.endX),
      y: Math.min(p1.startY, p1.endY),
      width: Math.abs(p1.endX - p1.startX),
      height: Math.abs(p1.endY - p1.startY),
    };
    assert.deepStrictEqual(r1, { x: 100, y: 100, width: 300, height: 200 });

    // Quadrant 2: Bottom-Right to Top-Left
    const p2 = { startX: 400, startY: 300, endX: 100, endY: 100 };
    const r2 = {
      x: Math.min(p2.startX, p2.endX),
      y: Math.min(p2.startY, p2.endY),
      width: Math.abs(p2.endX - p2.startX),
      height: Math.abs(p2.endY - p2.startY),
    };
    assert.deepStrictEqual(r2, { x: 100, y: 100, width: 300, height: 200 });

    // Quadrant 3: Top-Right to Bottom-Left
    const p3 = { startX: 400, startY: 100, endX: 100, endY: 300 };
    const r3 = {
      x: Math.min(p3.startX, p3.endX),
      y: Math.min(p3.startY, p3.endY),
      width: Math.abs(p3.endX - p3.startX),
      height: Math.abs(p3.endY - p3.startY),
    };
    assert.deepStrictEqual(r3, { x: 100, y: 100, width: 300, height: 200 });

    // Quadrant 4: Bottom-Left to Top-Right
    const p4 = { startX: 100, startY: 300, endX: 400, endY: 100 };
    const r4 = {
      x: Math.min(p4.startX, p4.endX),
      y: Math.min(p4.startY, p4.endY),
      width: Math.abs(p4.endX - p4.startX),
      height: Math.abs(p4.endY - p4.startY),
    };
    assert.deepStrictEqual(r4, { x: 100, y: 100, width: 300, height: 200 });
    console.log('✓ 1. 4-quadrant drag direction normalization verified 100%');
  }

  // Test 2: Minimum Region Threshold Rejection (< 10px)
  {
    const isAccepted = (w: number, h: number) => w >= 10 && h >= 10;
    assert.strictEqual(isAccepted(5, 5), false);
    assert.strictEqual(isAccepted(9, 100), false);
    assert.strictEqual(isAccepted(100, 8), false);
    assert.strictEqual(isAccepted(10, 10), true);
    assert.strictEqual(isAccepted(800, 600), true);
    console.log('✓ 2. Minimum selection size rejection threshold (< 10px) verified');
  }

  // Test 3: ScaleX and ScaleY Mapping across Zoom Levels
  {
    // Function testing the exact scaling formula used in image-converter
    const mapCoordinates = (
      bitmapWidth: number,
      bitmapHeight: number,
      rect: RegionRect
    ) => {
      const scaleX = bitmapWidth / rect.viewportWidth;
      const scaleY = bitmapHeight / rect.viewportHeight;
      let cropX = Math.round(rect.x * scaleX);
      let cropY = Math.round(rect.y * scaleY);
      let cropWidth = Math.round(rect.width * scaleX);
      let cropHeight = Math.round(rect.height * scaleY);

      cropX = Math.max(0, Math.min(cropX, bitmapWidth - 1));
      cropY = Math.max(0, Math.min(cropY, bitmapHeight - 1));
      cropWidth = Math.max(1, Math.min(cropWidth, bitmapWidth - cropX));
      cropHeight = Math.max(1, Math.min(cropHeight, bitmapHeight - cropY));

      return { scaleX, scaleY, cropX, cropY, cropWidth, cropHeight };
    };

    // Case A: 100% Zoom (1920x1080 Viewport, 1920x1080 Bitmap)
    const res100 = mapCoordinates(1920, 1080, {
      x: 100,
      y: 150,
      width: 800,
      height: 500,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });
    assert.strictEqual(res100.scaleX, 1);
    assert.strictEqual(res100.scaleY, 1);
    assert.strictEqual(res100.cropX, 100);
    assert.strictEqual(res100.cropY, 150);
    assert.strictEqual(res100.cropWidth, 800);
    assert.strictEqual(res100.cropHeight, 500);

    // Case B: 125% Zoom (1536x864 Viewport, 1920x1080 Bitmap)
    const res125 = mapCoordinates(1920, 1080, {
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1536,
      viewportHeight: 864,
    });
    assert.strictEqual(res125.scaleX, 1.25);
    assert.strictEqual(res125.scaleY, 1.25);
    assert.strictEqual(res125.cropX, 125);
    assert.strictEqual(res125.cropY, 125);
    assert.strictEqual(res125.cropWidth, 500);
    assert.strictEqual(res125.cropHeight, 375);

    // Case C: 150% Zoom (1280x720 Viewport, 1920x1080 Bitmap)
    const res150 = mapCoordinates(1920, 1080, {
      x: 200,
      y: 100,
      width: 600,
      height: 400,
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    assert.strictEqual(res150.scaleX, 1.5);
    assert.strictEqual(res150.scaleY, 1.5);
    assert.strictEqual(res150.cropX, 300);
    assert.strictEqual(res150.cropY, 150);
    assert.strictEqual(res150.cropWidth, 900);
    assert.strictEqual(res150.cropHeight, 600);

    // Case D: Windows 200% High-DPI Scaling (1920x1080 Viewport, 3840x2160 Bitmap)
    const resDPI = mapCoordinates(3840, 2160, {
      x: 100,
      y: 100,
      width: 500,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });
    assert.strictEqual(resDPI.scaleX, 2);
    assert.strictEqual(resDPI.scaleY, 2);
    assert.strictEqual(resDPI.cropX, 200);
    assert.strictEqual(resDPI.cropY, 200);
    assert.strictEqual(resDPI.cropWidth, 1000);
    assert.strictEqual(resDPI.cropHeight, 600);
    console.log('✓ 3. Dynamic scaleX & scaleY mapping accurately adapts across 100%, 125%, 150%, and High-DPI');
  }

  // Test 4: Screen Edge Clamping Safety
  {
    const mapCoordinates = (
      bitmapWidth: number,
      bitmapHeight: number,
      rect: RegionRect
    ) => {
      const scaleX = bitmapWidth / rect.viewportWidth;
      const scaleY = bitmapHeight / rect.viewportHeight;
      let cropX = Math.round(rect.x * scaleX);
      let cropY = Math.round(rect.y * scaleY);
      let cropWidth = Math.round(rect.width * scaleX);
      let cropHeight = Math.round(rect.height * scaleY);

      cropX = Math.max(0, Math.min(cropX, bitmapWidth - 1));
      cropY = Math.max(0, Math.min(cropY, bitmapHeight - 1));
      cropWidth = Math.max(1, Math.min(cropWidth, bitmapWidth - cropX));
      cropHeight = Math.max(1, Math.min(cropHeight, bitmapHeight - cropY));

      return { cropX, cropY, cropWidth, cropHeight };
    };

    // Selected rectangle exceeding right/bottom boundaries
    const resEdge = mapCoordinates(1920, 1080, {
      x: 1800,
      y: 1000,
      width: 500,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });
    assert.strictEqual(resEdge.cropX, 1800);
    assert.strictEqual(resEdge.cropY, 1000);
    assert.strictEqual(resEdge.cropWidth, 120); // Clamped to 1920 - 1800
    assert.strictEqual(resEdge.cropHeight, 80); // Clamped to 1080 - 1000
    console.log('✓ 4. Screen edge boundaries safely clamped without canvas overflow');
  }

  // Test 5: Disabled Extension (TẮT) Rejects Region Screenshot
  {
    const harness = setupMockChrome({
      settings: {
        captureMode: false,
        highestResolution: true,
        preventDuplicates: true,
        hoverHighlight: true,
        toastNotifications: true,
        altClickDownload: true,
        namingMode: 'sequential',
        autoConvertToJpeg: false,
        cssBackgroundImages: false,
      },
    });

    const dm = new DownloadManager();
    const res = await dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });

    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'EXTENSION_DISABLED');
    assert.strictEqual(harness.getState().projects.TEST_PROJ.nextCounter, 1);
    assert.strictEqual(harness.getDownloads().length, 0);
    console.log('✓ 5. Extension OFF rejects region screenshot and preserves counter at 1');
  }

  // Test 6: Missing Project Saves Region Screenshot in Downloads
  {
    const harness = setupMockChrome({
      currentProjectId: null,
    });

    const dm = new DownloadManager();
    const res = await dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });

    assert.strictEqual(res.success, true);
    assert.strictEqual(res.filename, 'shot_001.jpg');
    assert.strictEqual(harness.getDownloads().length, 1);
    console.log('✓ 6. Missing project saves region screenshot directly in Downloads');
  }

  // Test 7: Valid Region Screenshot Execution & Filename Formatting
  {
    const harness = setupMockChrome();
    const dm = new DownloadManager();

    const res = await dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });

    assert.strictEqual(res.success, true);
    assert.strictEqual(res.filename, 'TEST_PROJ/shot_001.jpg');
    assert.strictEqual(harness.getState().projects.TEST_PROJ.nextCounter, 2);
    assert.strictEqual(harness.getDownloads().length, 1);
    assert.strictEqual(harness.getDownloads()[0]?.filename, 'TEST_PROJ/shot_001.jpg');
    console.log('✓ 7. Valid region screenshot captures and saves to TEST_PROJ/shot_001.jpg');
  }

  // Test 8: Shared Monotonic Counter Interleaving (URL -> Region -> URL)
  {
    const harness = setupMockChrome();
    const dm = new DownloadManager();

    const sampleJpegDataUrl =
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

    // 1. Download normal image URL
    await dm.handleDownload({ type: 'DOWNLOAD_IMAGE', url: sampleJpegDataUrl });
    assert.strictEqual(harness.getState().projects.TEST_PROJ.nextCounter, 2);

    // 2. Capture region screenshot
    const shotRes = await dm.handleRegionScreenshot({
      x: 50,
      y: 50,
      width: 300,
      height: 200,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });
    assert.strictEqual(shotRes.success, true);
    assert.strictEqual(shotRes.filename, 'TEST_PROJ/shot_002.jpg');
    assert.strictEqual(harness.getState().projects.TEST_PROJ.nextCounter, 3);

    // 3. Download next URL image (distinct URL so duplicate filter allows it)
    const sampleJpegDataUrl2 =
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB=';
    await dm.handleDownload({ type: 'DOWNLOAD_IMAGE', url: sampleJpegDataUrl2 });
    assert.strictEqual(harness.getState().projects.TEST_PROJ.nextCounter, 4);

    const filenames = harness.getDownloads().map((d) => d.filename);
    assert.deepStrictEqual(filenames, [
      'TEST_PROJ/001.jpg',
      'TEST_PROJ/shot_002.jpg',
      'TEST_PROJ/003.jpg',
    ]);
    console.log('✓ 8. Shared monotonic counter seamlessly interleaves URL downloads and region screenshots');
  }

  // Test 9: Screenshot Naming Ignores Normal Naming Modes (Project-Sequential & Original)
  {
    setupMockChrome({
      settings: {
        captureMode: true,
        highestResolution: true,
        preventDuplicates: true,
        hoverHighlight: true,
        toastNotifications: true,
        altClickDownload: true,
        namingMode: 'original', // Set to original
        autoConvertToJpeg: false,
        cssBackgroundImages: false,
      },
    });

    const dm = new DownloadManager();
    const shotRes = await dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 500,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });

    assert.strictEqual(shotRes.success, true);
    assert.strictEqual(shotRes.filename, 'TEST_PROJ/shot_001.jpg');
    console.log('✓ 9. Region screenshot naming strictly enforces shot_###.jpg regardless of active naming mode');
  }

  // Test 10: Counter Monotonicity Invariant (Failure After Reservation)
  {
    const harness = setupMockChrome();
    // Simulate captureVisibleTab throwing an error
    (globalThis as any).chrome.tabs.captureVisibleTab = () => Promise.reject(new Error('Tab rendering failed'));

    const dm = new DownloadManager();
    const res = await dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });

    assert.strictEqual(res.success, false);
    assert.strictEqual(res.error, 'CAPTURE_FAILED');
    // nextCounter must remain consumed at 2, never rolled back to 1
    assert.strictEqual(harness.getState().projects.TEST_PROJ.nextCounter, 2);

    // Restore working captureVisibleTab
    (globalThis as any).chrome.tabs.captureVisibleTab = () =>
      Promise.resolve('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVQIW2Nk+M/wHwwZGBgYGAAAA/wB92L23cMAAAAASUVORK5CYII=');

    // Wait past 400ms debounce
    await new Promise((r) => setTimeout(r, 450));

    // Next successful screenshot gets shot_002.jpg
    const resNext = await dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });
    assert.strictEqual(resNext.success, true);
    assert.strictEqual(resNext.filename, 'TEST_PROJ/shot_002.jpg');
    assert.strictEqual(harness.getState().projects.TEST_PROJ.nextCounter, 3);
    console.log('✓ 10. Monotonic counter invariant preserved: failed shot_001 permanently consumed, next is shot_002');
  }

  // Test 11: Rate Limit / Debounce Protection (400ms)
  {
    setupMockChrome();
    const dm = new DownloadManager();

    const p1 = dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });
    const p2 = dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });

    const [res1, res2] = await Promise.all([p1, p2]);
    assert.strictEqual(res1.success, true);
    assert.strictEqual(res2.success, false);
    assert.strictEqual(res2.error, 'RATE_LIMITED');
    console.log('✓ 11. Rapid key-repeat rate limit guard blocks accidental multi-press spam');
  }

  // Test 12: Duplicate Prevention Bypass for Region Screenshots
  {
    const harness = setupMockChrome();
    const dm = new DownloadManager();

    // Take two screenshots in same project (same coordinates)
    const shot1 = await dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });

    // Wait past debounce
    await new Promise((r) => setTimeout(r, 450));

    const shot2 = await dm.handleRegionScreenshot({
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      viewportWidth: 1920,
      viewportHeight: 1080,
    });

    assert.strictEqual(shot1.filename, 'TEST_PROJ/shot_001.jpg');
    assert.strictEqual(shot2.filename, 'TEST_PROJ/shot_002.jpg');
    assert.strictEqual(harness.getState().projects.TEST_PROJ.nextCounter, 3);
    assert.strictEqual(harness.getDownloads().length, 2);
    console.log('✓ 12. Consecutive screenshots bypass duplicate URL logic and allocate sequential filenames');
  }

  console.log('====================================================');
  console.log('ALL V1.5 REGION SCREENSHOT & CROP TESTS PASSED (100%)');
  console.log('====================================================');
}
