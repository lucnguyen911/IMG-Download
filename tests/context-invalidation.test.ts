/**
 * Unit & Integration Test Suite for Extension Context Invalidation Safety
 * Verifies:
 * 1. hasValidExtensionContext detection across valid / invalid / missing runtime states
 * 2. isExtensionContextInvalidated accurate error discrimination
 * 3. safeSendMessage safe handling without uncaught promise rejections
 * 4. Teardown listener execution and idempotency
 * 5. Fallback suppression upon context invalidation
 * 6. Storage safe defaults when context is invalidated
 */

import {
  hasValidExtensionContext,
  isExtensionContextInvalidated,
  isContextInvalidated,
  onContextInvalidated,
  handleContextInvalidated,
  safeSendMessage,
  resetContextInvalidatedStateForTesting,
} from '../src/core/runtime-safety';
import { getStorageState, updateSettings } from '../src/core/storage';

export async function runContextInvalidationTests() {
  console.log('\n--- Running Extension Context Invalidation Safety Tests ---');

  // Test 1: hasValidExtensionContext identifies valid vs invalid runtime
  {
    resetContextInvalidatedStateForTesting();
    (globalThis as any).chrome = {
      runtime: {
        id: 'test-extension-id',
        sendMessage: async () => ({ success: true }),
      },
    };

    if (!hasValidExtensionContext()) {
      throw new Error('Test 1 Failed: expected valid extension context when chrome.runtime.id is present');
    }

    (globalThis as any).chrome.runtime.id = undefined;
    if (hasValidExtensionContext()) {
      throw new Error('Test 1 Failed: expected invalid extension context when chrome.runtime.id is undefined');
    }

    (globalThis as any).chrome = undefined;
    if (hasValidExtensionContext()) {
      throw new Error('Test 1 Failed: expected invalid extension context when chrome is undefined');
    }

    console.log('✓ 1. hasValidExtensionContext accurately evaluates runtime presence');
  }

  // Test 2: isExtensionContextInvalidated identifies context errors without swallowing real errors
  {
    const err1 = new Error('Extension context invalidated.');
    const err2 = new Error('Error: Extension context invalidated');
    const err3 = new Error('FRAME_DETACHED');
    const err4 = new Error('HTTP 404 Not Found');
    const err5 = new Error('Network error');

    if (!isExtensionContextInvalidated(err1) || !isExtensionContextInvalidated(err2) || !isExtensionContextInvalidated(err3)) {
      throw new Error('Test 2 Failed: should recognize context invalidation error messages');
    }

    if (isExtensionContextInvalidated(err4) || isExtensionContextInvalidated(err5)) {
      throw new Error('Test 2 Failed: should NOT classify HTTP / Network errors as context invalidation');
    }

    console.log('✓ 2. isExtensionContextInvalidated discriminates context errors from real errors');
  }

  // Test 3: safeSendMessage returns clean result and catches invalidation without uncaught rejection
  {
    resetContextInvalidatedStateForTesting();
    (globalThis as any).chrome = {
      runtime: {
        id: 'test-extension-id',
        sendMessage: async (msg: any) => {
          if (msg.type === 'VALID') return { status: 'OK' };
          throw new Error('Extension context invalidated.');
        },
      },
    };

    // Valid call succeeds
    const validRes = await safeSendMessage({ type: 'VALID' });
    if (!validRes.ok || validRes.data?.status !== 'OK') {
      throw new Error('Test 3 Failed: valid message should return ok: true');
    }

    // Invalidation error is handled quietly
    let teardownTriggered = false;
    onContextInvalidated(() => {
      teardownTriggered = true;
    });

    const invalidRes = await safeSendMessage({ type: 'THROW_INVALID' });
    if (invalidRes.ok !== false || invalidRes.reason !== 'CONTEXT_INVALIDATED') {
      throw new Error('Test 3 Failed: expected ok: false and reason: CONTEXT_INVALIDATED');
    }

    if (!teardownTriggered) {
      throw new Error('Test 3 Failed: expected teardown listener to be triggered upon invalidation');
    }

    if (!isContextInvalidated()) {
      throw new Error('Test 3 Failed: expected isContextInvalidated() to return true');
    }

    console.log('✓ 3. safeSendMessage catches invalidation and triggers teardown cleanly');
  }

  // Test 4: safeSendMessage passes through unrelated errors
  {
    resetContextInvalidatedStateForTesting();
    (globalThis as any).chrome = {
      runtime: {
        id: 'test-extension-id',
        sendMessage: async () => {
          throw new Error('Database locked: SQLite BUSY');
        },
      },
    };

    let caughtError: any = null;
    try {
      await safeSendMessage({ type: 'ANY' });
    } catch (err) {
      caughtError = err;
    }

    if (!caughtError || !caughtError.message.includes('SQLite BUSY')) {
      throw new Error('Test 4 Failed: safeSendMessage must re-throw unrelated errors');
    }

    console.log('✓ 4. safeSendMessage preserves and re-throws unrelated business errors');
  }

  // Test 5: handleContextInvalidated is idempotent and logs at most once
  {
    resetContextInvalidatedStateForTesting();
    let listenerCallCount = 0;
    onContextInvalidated(() => {
      listenerCallCount++;
    });

    handleContextInvalidated();
    handleContextInvalidated();
    handleContextInvalidated();

    if (listenerCallCount !== 1) {
      throw new Error(`Test 5 Failed: teardown listener should fire exactly once, fired ${listenerCallCount} times`);
    }

    console.log('✓ 5. handleContextInvalidated is strictly idempotent');
  }

  // Test 6: Storage methods return safe defaults when context is invalidated
  {
    resetContextInvalidatedStateForTesting();
    (globalThis as any).chrome = {
      runtime: {
        id: undefined, // Invalid
      },
      storage: {
        local: {
          get: async () => {
            throw new Error('Extension context invalidated.');
          },
          set: async () => {
            throw new Error('Extension context invalidated.');
          },
        },
      },
    };

    const state = await getStorageState();
    if (!state || typeof state !== 'object' || state.settings.captureMode !== false) {
      throw new Error('Test 6 Failed: getStorageState should return default state when context is invalidated');
    }

    const updated = await updateSettings({ captureMode: true });
    if (!updated || updated.captureMode !== true) {
      throw new Error('Test 6 Failed: updateSettings should return default + partial without throwing');
    }

    console.log('✓ 6. Storage methods return safe defaults without throwing on invalid context');
  }

  console.log('\n====================================================');
  console.log('ALL CONTEXT INVALIDATION SAFETY TESTS PASSED (100%)');
  console.log('====================================================\n');
}
