/**
 * Runtime Context Safety & Extension Lifecycle Management
 * Protects Content Scripts against "Extension context invalidated" errors
 * when the extension is updated or reloaded while existing webpage tabs are open.
 */

let contextInvalidated = false;
let loggedInvalidationWarning = false;
const teardownListeners = new Set<() => void>();

/**
 * Checks if the Chrome Extension runtime context is currently valid and accessible.
 * Extremely fast synchronous check (0ms, 0 storage/network reads).
 */
export function hasValidExtensionContext(): boolean {
  if (contextInvalidated) {
    return false;
  }
  try {
    return (
      typeof chrome !== 'undefined' &&
      typeof chrome.runtime !== 'undefined' &&
      Boolean(chrome.runtime?.id)
    );
  } catch {
    return false;
  }
}

/**
 * Checks if a thrown error or rejection is caused by an invalidated extension context.
 * Strict check: Only matches genuine context invalidation patterns to avoid swallowing real errors.
 */
export function isExtensionContextInvalidated(error: unknown): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('Extension context invalidated') ||
    message.includes('context invalidated') ||
    message.includes('context_invalidated') ||
    message.includes('FRAME_DETACHED')
  );
}

/**
 * Returns whether context invalidation has been flagged for this content script session.
 * If invalidation is detected for the first time, automatically triggers handleContextInvalidated.
 */
export function isContextInvalidated(): boolean {
  if (contextInvalidated) {
    return true;
  }
  if (!hasValidExtensionContext()) {
    handleContextInvalidated();
    return true;
  }
  return false;
}

/**
 * Registers a teardown listener to be executed once when context invalidation occurs.
 */
export function onContextInvalidated(callback: () => void): () => void {
  teardownListeners.add(callback);
  return () => {
    teardownListeners.delete(callback);
  };
}

/**
 * Handles extension context invalidation idempotently:
 * 1. Sets global invalidation flag.
 * 2. Emits at most ONE development-level informational message (NEVER console.error).
 * 3. Executes all registered transient cleanup callbacks (observers, overlays, timers).
 */
export function handleContextInvalidated(): void {
  if (contextInvalidated) {
    return;
  }
  contextInvalidated = true;

  if (!loggedInvalidationWarning) {
    loggedInvalidationWarning = true;
    try {
      console.info('[OIG] Extension context invalidated; waiting for page refresh.');
    } catch {}
  }

  for (const listener of Array.from(teardownListeners)) {
    try {
      listener();
    } catch {}
  }
  teardownListeners.clear();
}

/**
 * Safely sends a runtime message to the Service Worker.
 * If the extension context is invalid or becomes invalid in-flight:
 * - Marks context as invalidated and runs cleanup.
 * - Returns { ok: false, reason: 'CONTEXT_INVALIDATED' } without throwing uncaught promise rejections.
 * - Non-context errors are re-thrown so genuine bugs remain visible.
 */
export async function safeSendMessage<T = any>(
  message: any
): Promise<{ ok: boolean; data?: T; reason?: string }> {
  if (!hasValidExtensionContext()) {
    handleContextInvalidated();
    return { ok: false, reason: 'CONTEXT_INVALIDATED' };
  }

  try {
    const response = await chrome.runtime.sendMessage(message);
    return { ok: true, data: response };
  } catch (error) {
    if (isExtensionContextInvalidated(error)) {
      handleContextInvalidated();
      return { ok: false, reason: 'CONTEXT_INVALIDATED' };
    }
    // Real runtime / business errors are preserved
    throw error;
  }
}

/**
 * Utility for unit tests to reset context invalidation state.
 */
export function resetContextInvalidatedStateForTesting(): void {
  contextInvalidated = false;
  loggedInvalidationWarning = false;
  teardownListeners.clear();
}
