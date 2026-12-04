import assert from 'node:assert';
import {
  sanitizeProjectName,
  sanitizeFilenameStem,
  formatSequenceCounter,
  buildRelativeDownloadPath,
} from '../src/core/sanitizer';
import { PATH_LIMITS } from '../src/core/constants';

export function runSanitizerTests() {
  console.log('--- Running Sanitizer Tests ---');

  // Test standard clean name
  assert.strictEqual(sanitizeProjectName('XM025'), 'XM025');

  // Test path traversal with .. and /
  assert.strictEqual(sanitizeProjectName('../XM025'), 'XM025');
  assert.strictEqual(sanitizeProjectName('../../XM025'), 'XM025');

  // Test path traversal with \
  assert.strictEqual(sanitizeProjectName('..\\XM025'), 'XM025');
  assert.strictEqual(sanitizeProjectName('..\\..\\XM025'), 'XM025');

  // Test slash replacement inside project name
  assert.strictEqual(sanitizeProjectName('XM/025'), 'XM_025');

  // Test backslash replacement inside project name
  assert.strictEqual(sanitizeProjectName('XM\\025'), 'XM_025');

  // Test colon and illegal chars
  assert.strictEqual(sanitizeProjectName('XM:025'), 'XM_025');
  assert.strictEqual(sanitizeProjectName('XM*025?test"one<two>three|bar'), 'XM_025_test_one_two_three_bar');

  // Test leading/trailing dots and spaces
  assert.strictEqual(sanitizeProjectName('  ..XM025..  '), 'XM025');
  assert.strictEqual(sanitizeProjectName('...Project...'), 'Project');
  assert.strictEqual(sanitizeProjectName('   '), 'Project'); // fallback
  assert.strictEqual(sanitizeProjectName(''), 'Project'); // fallback

  // Test Windows reserved device names
  assert.strictEqual(sanitizeProjectName('CON'), 'CON_');
  assert.strictEqual(sanitizeProjectName('nul'), 'nul_');
  assert.strictEqual(sanitizeProjectName('aux'), 'aux_');

  // Test length limit (max 50 chars)
  const longName = 'A'.repeat(80);
  const sanitizedLong = sanitizeProjectName(longName);
  assert.strictEqual(sanitizedLong.length, PATH_LIMITS.MAX_PROJECT_NAME_LENGTH);
  assert.strictEqual(sanitizedLong, 'A'.repeat(50));

  // Test sanitizeFilenameStem
  assert.strictEqual(sanitizeFilenameStem('my-image_01'), 'my-image_01');
  assert.strictEqual(sanitizeFilenameStem('../my-image'), 'my-image');
  assert.strictEqual(sanitizeFilenameStem('my/photo'), 'my_photo');
  assert.strictEqual(sanitizeFilenameStem('CON'), 'CON_');

  // Test counter formatting
  assert.strictEqual(formatSequenceCounter(1), '001');
  assert.strictEqual(formatSequenceCounter(25), '025');
  assert.strictEqual(formatSequenceCounter(999), '999');
  assert.strictEqual(formatSequenceCounter(1000), '1000');
  assert.strictEqual(formatSequenceCounter(12345), '12345');

  // Test buildRelativeDownloadPath
  assert.strictEqual(buildRelativeDownloadPath('XM025', '001.jpg'), 'XM025/001.jpg');
  assert.strictEqual(buildRelativeDownloadPath('../XM025', '../001.jpg'), 'XM025/001.jpg');
  assert.strictEqual(buildRelativeDownloadPath('My Project', 'vacation photo.png'), 'My Project/vacation photo.png');

  console.log('✓ All Sanitizer tests passed!');
}
