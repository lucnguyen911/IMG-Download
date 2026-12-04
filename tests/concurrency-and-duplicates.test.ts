import assert from 'node:assert';
import { normalizeImageUrl } from '../src/core/url-normalizer';

export async function runConcurrencyAndDuplicateTests() {
  console.log('--- Running Concurrency & Duplicate Lifecycle Tests ---');

  // 1. Duplicate URL normalization & isolation tests
  const url1 = 'https://example.com/photo.jpg?utm_source=twitter&w=1080';
  const url1Duplicate = 'https://example.com/photo.jpg?utm_source=facebook&w=1080#preview';
  const url1DifferentSize = 'https://example.com/photo.jpg?w=2048';

  const norm1 = normalizeImageUrl(url1);
  const norm1Dup = normalizeImageUrl(url1Duplicate);
  const norm1Diff = normalizeImageUrl(url1DifferentSize);

  // Marketing params stripped -> should match as duplicates
  assert.strictEqual(norm1, norm1Dup);
  // Resource param preserved -> should NOT match (different resolutions)
  assert.notStrictEqual(norm1, norm1Diff);

  // 2. Simulated Project State & Duplicate Lifecycle State Machine
  interface MockProject {
    name: string;
    nextCounter: number;
    duplicateRecords: Record<string, { status: 'pending' | 'success' | 'failed'; allocatedNumber: number }>;
  }

  const projectA: MockProject = {
    name: 'XM025',
    nextCounter: 1,
    duplicateRecords: {},
  };

  const projectB: MockProject = {
    name: 'XM026',
    nextCounter: 1,
    duplicateRecords: {},
  };

  function attemptDownload(proj: MockProject, rawUrl: string): { success: boolean; allocatedNumber?: number; reason?: string } {
    const norm = normalizeImageUrl(rawUrl);
    const existing = proj.duplicateRecords[norm];

    if (existing) {
      if (existing.status === 'pending' || existing.status === 'success') {
        return { success: false, reason: `DUPLICATE_${existing.status.toUpperCase()}` };
      }
      // if 'failed', allow retry
    }

    const counter = proj.nextCounter++;
    proj.duplicateRecords[norm] = { status: 'pending', allocatedNumber: counter };
    return { success: true, allocatedNumber: counter };
  }

  // Attempt 1: First download succeeds
  const res1 = attemptDownload(projectA, url1);
  assert.strictEqual(res1.success, true);
  assert.strictEqual(res1.allocatedNumber, 1);

  // Attempt 2: Duplicate while pending is blocked
  const res2 = attemptDownload(projectA, url1Duplicate);
  assert.strictEqual(res2.success, false);
  assert.strictEqual(res2.reason, 'DUPLICATE_PENDING');

  // Transition to success
  projectA.duplicateRecords[norm1]!.status = 'success';

  // Attempt 3: Duplicate while success is blocked
  const res3 = attemptDownload(projectA, url1Duplicate);
  assert.strictEqual(res3.success, false);
  assert.strictEqual(res3.reason, 'DUPLICATE_SUCCESS');

  // Attempt 4: Same URL in Project B is ALLOWED (Multi-project isolation)
  const res4 = attemptDownload(projectB, url1);
  assert.strictEqual(res4.success, true);
  assert.strictEqual(res4.allocatedNumber, 1);

  // Attempt 5: Failed download transitions to 'failed', retry is allowed without rollback
  const urlFailed = 'https://example.com/broken.jpg';
  const resFail1 = attemptDownload(projectA, urlFailed);
  assert.strictEqual(resFail1.allocatedNumber, 2);

  // Simulate network interruption
  projectA.duplicateRecords[normalizeImageUrl(urlFailed)]!.status = 'failed';

  // Retry after failure
  const resRetry = attemptDownload(projectA, urlFailed);
  assert.strictEqual(resRetry.success, true);
  assert.strictEqual(resRetry.allocatedNumber, 3); // counter increased, gap preserved!

  // 3. Concurrency Queue Simulation (5 and 20 simultaneous requests)
  class AsyncLockQueue {
    private queue: Promise<unknown> = Promise.resolve();
    public enqueue<T>(task: () => Promise<T>): Promise<T> {
      const next = this.queue.then(task, task);
      this.queue = next.catch(() => {});
      return next;
    }
  }

  // Stress test: 5 rapid simultaneous requests
  const lock5 = new AsyncLockQueue();
  let counter5 = 1;
  const numbers5: number[] = [];
  const reqs5 = Array.from({ length: 5 }, () => {
    return lock5.enqueue(async () => {
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 2));
      const allocated = counter5++;
      numbers5.push(allocated);
      return allocated;
    });
  });
  await Promise.all(reqs5);
  assert.strictEqual(numbers5.length, 5);
  for (let i = 0; i < 5; i++) {
    assert.strictEqual(numbers5[i], i + 1);
  }

  // Stress test: 20 rapid simultaneous requests
  const lock20 = new AsyncLockQueue();
  let counter20 = 1;
  const numbers20: number[] = [];
  const reqs20 = Array.from({ length: 20 }, () => {
    return lock20.enqueue(async () => {
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 3));
      const allocated = counter20++;
      numbers20.push(allocated);
      return allocated;
    });
  });
  await Promise.all(reqs20);
  assert.strictEqual(numbers20.length, 20);
  for (let i = 0; i < 20; i++) {
    assert.strictEqual(numbers20[i], i + 1);
  }

  console.log('✓ All Concurrency & Duplicate Lifecycle tests passed! (5-req & 20-req verified)');
}
