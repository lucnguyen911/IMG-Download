/**
 * Offscreen Document Script for MV3 Blob URL Management & ALWAYS-JPEG Conversion
 * Performs hardware-accelerated image & video conversion directly in offscreen context,
 * creating transient Blob URLs (0 Base64 memory/CPU serialization overhead).
 */

// Active Blob URLs mapped to creation timestamp for automatic TTL cleanup
const activeBlobUrls = new Map<string, number>();

// Reconcile and revoke orphaned Blob URLs older than 3 minutes
setInterval(() => {
  const now = Date.now();
  const TTL_MS = 180000;
  for (const [url, created] of activeBlobUrls.entries()) {
    if (now - created > TTL_MS) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
      activeBlobUrls.delete(url);
    }
  }
}, 30000);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'CONVERT_IMAGE_TO_JPEG_BLOB_URL') {
    convertImageToJpegBlobUrl(message.sourceUrl)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }

  if (message.type === 'CROP_SCREENSHOT_TO_JPEG_BLOB_URL') {
    cropScreenshotToJpegBlobUrl(message.pngDataUrl, message.rect)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }

  if (message.type === 'CREATE_BLOB_URL') {
    try {
      const bytes = message.bytes as number[];
      const mime = (message.mime as string) || 'image/jpeg';
      if (!bytes || !Array.isArray(bytes)) {
        sendResponse({ success: false, error: 'Thiếu mảng byte dữ liệu' });
        return false;
      }

      const uint8 = new Uint8Array(bytes);
      const blob = new Blob([uint8], { type: mime });
      const blobUrl = URL.createObjectURL(blob);
      activeBlobUrls.set(blobUrl, Date.now());

      sendResponse({ success: true, blobUrl });
    } catch (err: any) {
      sendResponse({ success: false, error: err?.message || String(err) });
    }
    return false;
  }

  if (message.type === 'REVOKE_BLOB_URL') {
    const blobUrl = message.blobUrl as string;
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {}
      activeBlobUrls.delete(blobUrl);
    }
    sendResponse({ success: true });
    return false;
  }

  if (message.type === 'EXTRACT_OFFSCREEN_VIDEO_FRAME') {
    extractVideoFrame(message.videoUrl)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  }

  return false;
});

/**
 * Fetches and converts a source image (AVIF, WebP, PNG, GIF) or video frame (WebM)
 * directly into a genuine high-quality JPEG Blob URL (quality = 0.97).
 */
async function convertImageToJpegBlobUrl(sourceUrl: string): Promise<{
  success: boolean;
  blobUrl: string;
  width: number;
  height: number;
}> {
  if (!sourceUrl) {
    throw new Error('Thiếu đường dẫn URL ảnh nguồn');
  }

  // 1. Direct SVG rejection
  if (sourceUrl.match(/\.svg(\?.*)?$/i)) {
    throw new Error('Định dạng vector (SVG) không được hỗ trợ');
  }

  // 2. Video format pre-check
  if (sourceUrl.match(/\.webm(\?.*)?$/i) || sourceUrl.match(/\.(mp4|ogg|ogv)(\?.*)?$/i)) {
    return extractVideoFrame(sourceUrl);
  }

  // 3. Fetch source bytes
  const response = await fetch(sourceUrl);
  if (!response.ok) {
    throw new Error(`Tải ảnh nguồn thất bại: HTTP ${response.status}`);
  }

  const blob = await response.blob();
  const rawContentType = (blob.type || response.headers.get('content-type') || '').toLowerCase();
  const mime = rawContentType.split(';')[0]?.trim() || '';

  if (mime === 'image/svg+xml') {
    throw new Error('Định dạng vector (SVG) không được hỗ trợ');
  }

  if (mime.startsWith('video/')) {
    return extractVideoFrame(sourceUrl);
  }

  // 4. Decode bitmap via hardware-accelerated createImageBitmap
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (err) {
    throw new Error(`Giải mã ảnh thất bại: ${err instanceof Error ? err.message : String(err)}`);
  }

  const width = bitmap.width;
  const height = bitmap.height;

  if (width <= 0 || height <= 0) {
    bitmap.close();
    throw new Error(`Kích thước ảnh không hợp lệ: ${width}x${height}`);
  }

  // 5. Draw on OffscreenCanvas with crisp white background (#FFFFFF)
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Không thể lấy context 2D của Canvas trong Offscreen Document');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // 6. Convert to high-quality JPEG Blob (quality = 0.97)
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (jpegBlob) => {
        if (!jpegBlob) {
          reject(new Error('Chuyển đổi sang JPEG thất bại'));
          return;
        }
        const blobUrl = URL.createObjectURL(jpegBlob);
        activeBlobUrls.set(blobUrl, Date.now());
        resolve({
          success: true,
          blobUrl,
          width,
          height,
        });
      },
      'image/jpeg',
      0.97
    );
  });
}

/**
 * Crops an intermediate screenshot PNG and converts to JPEG Blob URL.
 */
async function cropScreenshotToJpegBlobUrl(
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
  success: boolean;
  blobUrl: string;
  width: number;
  height: number;
}> {
  if (!pngDataUrl) {
    throw new Error('Thiếu dữ liệu ảnh chụp màn hình');
  }

  const response = await fetch(pngDataUrl);
  const blob = await response.blob();
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (err) {
    throw new Error(`Giải mã ảnh chụp màn hình thất bại: ${err instanceof Error ? err.message : String(err)}`);
  }

  const bitmapWidth = bitmap.width;
  const bitmapHeight = bitmap.height;

  if (bitmapWidth <= 0 || bitmapHeight <= 0) {
    bitmap.close();
    throw new Error('Ảnh chụp màn hình có kích thước không hợp lệ');
  }

  let cropX = 0;
  let cropY = 0;
  let cropWidth = bitmapWidth;
  let cropHeight = bitmapHeight;

  if (rect && rect.viewportWidth > 0 && rect.viewportHeight > 0 && rect.width > 0 && rect.height > 0) {
    const scaleX = bitmapWidth / rect.viewportWidth;
    const scaleY = bitmapHeight / rect.viewportHeight;

    cropX = Math.round(rect.x * scaleX);
    cropY = Math.round(rect.y * scaleY);
    cropWidth = Math.round(rect.width * scaleX);
    cropHeight = Math.round(rect.height * scaleY);

    cropX = Math.max(0, Math.min(cropX, bitmapWidth - 1));
    cropY = Math.max(0, Math.min(cropY, bitmapHeight - 1));
    cropWidth = Math.max(1, Math.min(cropWidth, bitmapWidth - cropX));
    cropHeight = Math.max(1, Math.min(cropHeight, bitmapHeight - cropY));
  }

  const canvas = document.createElement('canvas');
  canvas.width = cropWidth;
  canvas.height = cropHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Không thể lấy context 2D cho ảnh cắt');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, cropWidth, cropHeight);
  ctx.drawImage(bitmap, cropX, cropY, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
  bitmap.close();

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (jpegBlob) => {
        if (!jpegBlob) {
          reject(new Error('Chuyển đổi ảnh chụp sang JPEG thất bại'));
          return;
        }
        const blobUrl = URL.createObjectURL(jpegBlob);
        activeBlobUrls.set(blobUrl, Date.now());
        resolve({
          success: true,
          blobUrl,
          width: cropWidth,
          height: cropHeight,
        });
      },
      'image/jpeg',
      0.97
    );
  });
}

/**
 * Extracts native video frame directly as high-quality JPEG Blob URL.
 */
async function extractVideoFrame(videoUrl: string): Promise<{
  success: boolean;
  blobUrl: string;
  width: number;
  height: number;
}> {
  return new Promise((resolve, reject) => {
    if (!videoUrl) {
      reject(new Error('Missing video URL'));
      return;
    }

    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Video frame extraction timed out'));
    }, 8000);

    const cleanup = () => {
      clearTimeout(timeout);
      video.onloadeddata = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
    };

    video.onloadeddata = () => {
      try {
        const width = video.videoWidth;
        const height = video.videoHeight;
        if (width <= 0 || height <= 0) {
          cleanup();
          reject(new Error(`Invalid native video dimensions: ${width}x${height}`));
          return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          reject(new Error('Canvas 2d context unavailable'));
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(video, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            cleanup();
            if (!blob) {
              reject(new Error('Khung hình video không thể chuyển thành JPEG'));
              return;
            }
            const blobUrl = URL.createObjectURL(blob);
            activeBlobUrls.set(blobUrl, Date.now());
            resolve({
              success: true,
              blobUrl,
              width,
              height,
            });
          },
          'image/jpeg',
          0.97
        );
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    video.onerror = () => {
      const err = video.error;
      cleanup();
      reject(new Error(`Video loading failed: ${err ? err.message || err.code : 'Unknown error'}`));
    };

    video.src = videoUrl;
    video.load();
  });
}
