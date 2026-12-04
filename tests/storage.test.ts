import assert from 'node:assert';
import {
  DEFAULT_SETTINGS,
  INITIAL_STORAGE_STATE,
  SUPPORTED_EXTENSIONS,
  SUPPORTED_MIME_MAP,
} from '../src/core/constants';

export function runStorageTests() {
  console.log('--- Running Storage Schema Tests ---');

  // Verify initial state starts empty without default project
  assert.deepStrictEqual(INITIAL_STORAGE_STATE.projects, {});
  assert.strictEqual(INITIAL_STORAGE_STATE.currentProjectId, null);
  assert.deepStrictEqual(INITIAL_STORAGE_STATE.recentProjectIds, []);
  assert.deepStrictEqual(INITIAL_STORAGE_STATE.pendingDownloads, {});

  // Verify default settings
  assert.strictEqual(DEFAULT_SETTINGS.captureMode, false);
  assert.strictEqual(DEFAULT_SETTINGS.highestResolution, true);
  assert.strictEqual(DEFAULT_SETTINGS.cssBackgroundImages, false);
  assert.strictEqual(DEFAULT_SETTINGS.preventDuplicates, true);
  assert.strictEqual(DEFAULT_SETTINGS.hoverHighlight, true);
  assert.strictEqual(DEFAULT_SETTINGS.toastNotifications, true);
  assert.strictEqual(DEFAULT_SETTINGS.altClickDownload, true);
  assert.strictEqual(DEFAULT_SETTINGS.namingMode, 'sequential');

  // Verify supported formats (JPG, PNG, WebP, AVIF, GIF - NO SVG)
  const supportedList: readonly string[] = SUPPORTED_EXTENSIONS;
  assert.strictEqual(supportedList.includes('.jpg'), true);
  assert.strictEqual(supportedList.includes('.jpeg'), true);
  assert.strictEqual(supportedList.includes('.png'), true);
  assert.strictEqual(supportedList.includes('.webp'), true);
  assert.strictEqual(supportedList.includes('.avif'), true);
  assert.strictEqual(supportedList.includes('.gif'), true);
  assert.strictEqual(supportedList.includes('.svg'), false);

  // Verify MIME map has no SVG
  assert.strictEqual('image/svg+xml' in SUPPORTED_MIME_MAP, false);

  console.log('✓ All Storage Schema tests passed!');
}
