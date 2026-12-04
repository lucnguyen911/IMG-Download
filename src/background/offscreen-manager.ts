/**
 * Offscreen Document Lifecycle & Direct Conversion Manager
 * Manages creation, warm lifecycle, and message dispatching to MV3 offscreen document.
 * Eliminates Base64 CPU/RAM bottlenecks by converting images directly in offscreen context.
 */

let creatingOffscreen: Promise<void> | null = null;
let offscreenIdleTimer: ReturnType<typeof setTimeout> | null = null;
const OFFSCREEN_IDLE_TIMEOUT_MS = 45000;

function refreshOffscreenIdleTimer() {
  if (offscreenIdleTimer) {
    clearTimeout(offscreenIdleTimer);
  }
  offscreenIdleTimer = setTimeout(async () => {
    try {
      if (typeof chrome !== 'undefined' && chrome.offscreen && typeof chrome.offscreen.closeDocument === 'function') {
        const hasDoc = await hasOffscreenDocument();
        if (hasDoc) {
          await chrome.offscreen.closeDocument();
        }
      }
    } catch {}
  }, OFFSCREEN_IDLE_TIMEOUT_MS);
}

/**
 * Checks if an offscreen document is currently active.
 */
export async function hasOffscreenDocument(path = 'offscreen.html'): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.offscreen) {
    return false;
  }
  if (typeof (chrome.runtime as any).getContexts === 'function') {
    const offscreenUrl = chrome.runtime.getURL(path);
    try {
      const contexts = await (chrome.runtime as any).getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [offscreenUrl],
      });
      return Boolean(contexts && contexts.length > 0);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Ensures that the offscreen document is open and ready.
 */
export async function ensureOffscreenDocument(path = 'offscreen.html'): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.offscreen) {
    return;
  }

  // If already open, keep it warm and return immediately
  const exists = await hasOffscreenDocument(path);
  if (exists) {
    refreshOffscreenIdleTimer();
    return;
  }

  if (creatingOffscreen) {
    await creatingOffscreen;
    refreshOffscreenIdleTimer();
    return;
  }

  creatingOffscreen = chrome.offscreen.createDocument({
    url: path,
    reasons: ['BLOBS' as chrome.offscreen.Reason],
    justification: 'High-performance JPEG conversion and Blob URL creation for downloads',
  });

  try {
    await creatingOffscreen;
    refreshOffscreenIdleTimer();
  } catch (err: any) {
    if (!err?.message?.includes('Only a single offscreen document may be created')) {
      throw err;
    }
  } finally {
    creatingOffscreen = null;
  }
}

/**
 * Converts a source image (AVIF, WebP, PNG, GIF) or video directly into a JPEG Blob URL via offscreen document.
 */
export async function convertImageViaOffscreen(sourceUrl: string): Promise<{
  blobUrl: string;
  width: number;
  height: number;
}> {
  await ensureOffscreenDocument('offscreen.html');

  const response = await chrome.runtime.sendMessage({
    type: 'CONVERT_IMAGE_TO_JPEG_BLOB_URL',
    sourceUrl,
  });

  if (!response || !response.success || !response.blobUrl) {
    throw new Error(response?.error || 'Chuyển đổi sang JPG thất bại');
  }

  refreshOffscreenIdleTimer();
  return {
    blobUrl: response.blobUrl,
    width: response.width,
    height: response.height,
  };
}

/**
 * Crops a screenshot PNG and converts to JPEG Blob URL via offscreen document.
 */
export async function cropScreenshotViaOffscreen(
  pngDataUrl: string,
  rect?: {
    x: number;
    y: number;
    width: number;
    height: number;
    viewportWidth: number;
    viewportHeight: number;
  }
): Promise<{
  blobUrl: string;
  width: number;
  height: number;
}> {
  await ensureOffscreenDocument('offscreen.html');

  const response = await chrome.runtime.sendMessage({
    type: 'CROP_SCREENSHOT_TO_JPEG_BLOB_URL',
    pngDataUrl,
    rect,
  });

  if (!response || !response.success || !response.blobUrl) {
    throw new Error(response?.error || 'Cắt ảnh chụp màn hình thất bại');
  }

  refreshOffscreenIdleTimer();
  return {
    blobUrl: response.blobUrl,
    width: response.width,
    height: response.height,
  };
}

/**
 * Creates a transient Blob URL in the offscreen document from raw byte numbers.
 */
export async function createBlobUrlViaOffscreen(
  bytes: number[],
  mime = 'image/jpeg'
): Promise<string> {
  await ensureOffscreenDocument('offscreen.html');

  const response = await chrome.runtime.sendMessage({
    type: 'CREATE_BLOB_URL',
    bytes,
    mime,
  });

  if (!response || !response.success || !response.blobUrl) {
    throw new Error(response?.error || 'Tạo Blob URL trong Offscreen Document thất bại');
  }

  refreshOffscreenIdleTimer();
  return response.blobUrl;
}

/**
 * Revokes an active Blob URL in the offscreen document to prevent memory leaks.
 */
export async function revokeBlobUrlViaOffscreen(blobUrl: string): Promise<void> {
  if (!blobUrl || !blobUrl.startsWith('blob:')) return;

  const exists = await hasOffscreenDocument('offscreen.html');
  if (!exists) return;

  try {
    await chrome.runtime.sendMessage({
      type: 'REVOKE_BLOB_URL',
      blobUrl,
    });
  } catch {
    // Ignore error if offscreen document is already closing
  }
}

/**
 * Extracts a video frame via the offscreen document as a high-quality JPEG Blob URL.
 */
export async function extractVideoFrameViaOffscreen(videoUrl: string): Promise<{
  blobUrl: string;
  width: number;
  height: number;
}> {
  await ensureOffscreenDocument('offscreen.html');

  const response = await chrome.runtime.sendMessage({
    type: 'EXTRACT_OFFSCREEN_VIDEO_FRAME',
    videoUrl,
  });

  if (!response || !response.success || !response.blobUrl) {
    throw new Error(response?.error || 'Trích xuất khung hình video thất bại');
  }

  refreshOffscreenIdleTimer();
  return {
    blobUrl: response.blobUrl,
    width: response.width,
    height: response.height,
  };
}
