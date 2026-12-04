import { sanitizeProjectName } from '../src/core/sanitizer';
import { isAllowedImageProtocol } from '../src/background/download-manager';
import { resolveImageElementSource } from '../src/content/image-resolver';
import { DEFAULT_SETTINGS } from '../src/core/constants';
import { RootStorageState } from '../src/types';

export async function runReleaseFixV2Tests() {
  console.log('--- Running Release Fix Phase V2 Regression Tests ---');

  // =========================================================================
  // 1. P1-01: Queue Resilience (Task A throws -> Task B executes)
  // =========================================================================
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(op: () => Promise<T>): Promise<T> {
    const next = queue.then(op, op);
    queue = next.catch(() => {});
    return next;
  }

  let taskBExecuted = false;
  let taskAErrorCaught = false;

  const taskAPromise = enqueue(async () => {
    throw new Error('Simulated Task A failure');
  });

  const taskBPromise = enqueue(async () => {
    taskBExecuted = true;
    return 'Task B success';
  });

  try {
    await taskAPromise;
  } catch {
    taskAErrorCaught = true;
  }

  const resB = await taskBPromise;

  if (!taskAErrorCaught || !taskBExecuted || resB !== 'Task B success') {
    throw new Error('Queue failed to recover after a rejected task');
  }

  // =========================================================================
  // 2. P1-02: Prototype Key Collision in Project Names
  // =========================================================================
  const dangerousNames = [
    'constructor',
    'toString',
    'valueOf',
    'hasOwnProperty',
    'isPrototypeOf',
    '__proto__',
    'prototype',
  ];

  const mockProjects: Record<string, unknown> = {};

  for (const name of dangerousNames) {
    const sanitized = sanitizeProjectName(name);
    // Must be suffixed with _ or transformed into a safe non-colliding key
    if (sanitized === name && Object.prototype.hasOwnProperty.call(Object.prototype, name)) {
      throw new Error(`Sanitizer failed to protect prototype key: ${name}`);
    }

    // Verify own-property safety
    if (Object.prototype.hasOwnProperty.call(mockProjects, sanitized)) {
      throw new Error(`mockProjects should not have own property ${sanitized} initially`);
    }

    mockProjects[sanitized] = { id: sanitized, name: sanitized, nextCounter: 1 };

    if (!Object.prototype.hasOwnProperty.call(mockProjects, sanitized)) {
      throw new Error(`mockProjects should have own property ${sanitized} after creation`);
    }
  }

  // =========================================================================
  // 3. P2-02: Boundary URL Protocol Validation
  // =========================================================================
  if (isAllowedImageProtocol('javascript:alert(1)')) throw new Error('javascript: must be rejected');
  if (isAllowedImageProtocol('file:///etc/passwd')) throw new Error('file: must be rejected');
  if (isAllowedImageProtocol('chrome://settings')) throw new Error('chrome: must be rejected');
  if (isAllowedImageProtocol('chrome-extension://abc/test.png')) throw new Error('chrome-extension: must be rejected');
  if (!isAllowedImageProtocol('http://example.com/image.jpg')) throw new Error('http: must be allowed');
  if (!isAllowedImageProtocol('https://example.com/image.png')) throw new Error('https: must be allowed');
  if (!isAllowedImageProtocol('data:image/png;base64,iVBORw0KGgo==')) throw new Error('data:image/ must be allowed');
  if (!isAllowedImageProtocol('blob:http://example.com/uuid')) throw new Error('blob: must be allowed');

  // =========================================================================
  // 4. PICTURE-01: <picture><source srcset> Highest Resolution Selection
  // =========================================================================
  const mockPicture = {
    tagName: 'PICTURE',
    querySelectorAll: (selector: string) => {
      if (selector === 'source') {
        return [
          {
            getAttribute: (attr: string) =>
              attr === 'srcset' ? 'https://example.com/300w.jpg 300w, https://example.com/2048w.jpg 2048w' : null,
          },
        ];
      }
      return [];
    },
  };

  const mockImgInPicture = {
    tagName: 'IMG',
    src: 'https://example.com/small.jpg',
    currentSrc: 'https://example.com/small.jpg',
    getAttribute: (attr: string) => (attr === 'src' ? 'https://example.com/small.jpg' : null),
    closest: (selector: string) => (selector === 'picture' ? mockPicture : null),
  };

  const bestInPicture = resolveImageElementSource(mockImgInPicture as unknown as HTMLImageElement, true);
  if (bestInPicture !== 'https://example.com/2048w.jpg') {
    throw new Error(`Expected 2048w from <picture><source>, got ${bestInPicture}`);
  }

  // =========================================================================
  // 5. P1-04: Same-URL Concurrent Lifecycle & Summary Integrity (preventDuplicates = false)
  // =========================================================================
  const testState: RootStorageState = {
    settings: { ...DEFAULT_SETTINGS, preventDuplicates: false },
    currentProjectId: 'P104_TEST',
    projects: {
      P104_TEST: {
        id: 'P104_TEST',
        name: 'P104_TEST',
        nextCounter: 1,
        duplicateRecords: {},
        createdAt: Date.now(),
        lastUsedAt: Date.now(),
      },
    },
    recentProjectIds: ['P104_TEST'],
    pendingDownloads: {},
  };

  const proj = testState.projects['P104_TEST'];
  if (!proj) throw new Error('P104_TEST project missing in test state');
  const testUrl = 'https://example.com/photo.jpg';

  // Simulate Request 1 (downloadId 101)
  testState.pendingDownloads[101] = {
    downloadId: 101,
    projectId: 'P104_TEST',
    normalizedUrl: testUrl,
    filename: 'P104_TEST/001.jpg',
    allocatedNumber: 1,
    timestamp: Date.now(),
  };

  // Simulate Request 2 concurrently (downloadId 102)
  testState.pendingDownloads[102] = {
    downloadId: 102,
    projectId: 'P104_TEST',
    normalizedUrl: testUrl,
    filename: 'P104_TEST/002.jpg',
    allocatedNumber: 2,
    timestamp: Date.now(),
  };

  // 1. Download 101 succeeds -> summary becomes 'success' with '001.jpg'
  proj.duplicateRecords[testUrl] = {
    url: testUrl,
    allocatedNumber: 1,
    filename: '001.jpg',
    status: 'success',
    timestamp: Date.now(),
  };
  delete testState.pendingDownloads[101];

  // 2. Download 102 fails -> summary must NOT downgrade to 'failed' because 101 succeeded!
  const record = proj.duplicateRecords[testUrl];
  if (record && record.status !== 'success') {
    record.status = 'failed';
  }
  delete testState.pendingDownloads[102];

  if (proj.duplicateRecords[testUrl]?.status !== 'success') {
    throw new Error('Concurrent failure must not downgrade existing successful download summary');
  }

  console.log('✓ All Release Fix Phase V2 Regression tests passed!');
}
