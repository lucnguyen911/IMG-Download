/**
 * Image Format & ALWAYS-JPEG Conversion Pipeline for One Click Image Grabber (V1.6)
 * Direct Offscreen Pipeline: Eliminates all Base64 CPU/RAM bottlenecks by delegating conversion
 * and transient Blob URL generation directly to the hardware-accelerated Offscreen Document.
 * Genuine JPEGs are passed through directly to prevent generational loss.
 */

import {
  convertImageViaOffscreen,
  cropScreenshotViaOffscreen,
  extractVideoFrameViaOffscreen,
} from './offscreen-manager';

export interface ConvertedImageSuccess {
  converted: true;
  blobUrl: string;
  width: number;
  height: number;
  mime: 'image/jpeg';
}

export interface ConvertedImagePassThrough {
  converted: false;
  isAlreadyJpeg: true;
  url?: string;
  mime: 'image/jpeg';
}

export type ConvertedImageResult = ConvertedImageSuccess | ConvertedImagePassThrough;

/**
 * Converts a Blob to a self-contained Data URI (retained for utility / unit tests).
 */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    const b = bytes[i];
    if (b !== undefined) {
      binary += String.fromCharCode(b);
    }
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

/**
 * Checks if a buffer contains genuine JPEG magic bytes (FF D8 FF).
 */
export function isJpegBuffer(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/**
 * Fetches the source image bytes and converts all eligible still formats (AVIF, WebP, PNG, GIF)
 * or video frames (WebM/MP4) into genuine high-quality JPEGs using transient Blob URLs.
 * Genuine JPEGs are passed through directly without re-encoding.
 */
export async function convertImageToJpeg(sourceUrl: string): Promise<ConvertedImageResult> {
  if (!sourceUrl) {
    throw new Error('Thiếu đường dẫn URL ảnh nguồn');
  }

  // 1. Data URI JPEG check
  if (sourceUrl.startsWith('data:image/jpeg') || sourceUrl.startsWith('data:image/jpg')) {
    return { converted: false, isAlreadyJpeg: true, mime: 'image/jpeg', url: sourceUrl };
  }

  // 2. Direct SVG rejection
  if (sourceUrl.match(/\.svg(\?.*)?$/i)) {
    throw new Error('Định dạng vector (SVG) không được hỗ trợ');
  }

  // 3. WebM / Video static URL pre-check
  if (sourceUrl.match(/\.webm(\?.*)?$/i) || sourceUrl.match(/\.(mp4|ogg|ogv)(\?.*)?$/i)) {
    try {
      const videoResult = await extractVideoFrameViaOffscreen(sourceUrl);
      return {
        converted: true,
        blobUrl: videoResult.blobUrl,
        width: videoResult.width,
        height: videoResult.height,
        mime: 'image/jpeg',
      };
    } catch (videoErr) {
      throw new Error(`Không thể trích xuất khung hình video sang JPG: ${videoErr instanceof Error ? videoErr.message : String(videoErr)}`);
    }
  }

  // 4. Genuine JPEG Fast Pass-Through Check (prevent re-encoding genuine JPEGs)
  try {
    const isJpgExtension = Boolean(sourceUrl.match(/\.(jpe?g)(\?.*)?$/i));
    if (isJpgExtension) {
      const response = await fetch(sourceUrl);
      if (response.ok) {
        const blob = await response.blob();
        const rawContentType = (blob.type || response.headers.get('content-type') || '').toLowerCase();
        const mime = rawContentType.split(';')[0]?.trim() || '';
        const buffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(buffer);

        if ((mime === 'image/jpeg' || mime === 'image/jpg' || isJpegBuffer(bytes)) && isJpegBuffer(bytes)) {
          return { converted: false, isAlreadyJpeg: true, mime: 'image/jpeg', url: sourceUrl };
        }
      }
    }
  } catch {
    // If fast pass-through check fails, let offscreen converter handle it
  }

  // 5. Direct Offscreen Conversion (0 Base64 memory/CPU serialization overhead)
  try {
    const offscreenRes = await convertImageViaOffscreen(sourceUrl);
    return {
      converted: true,
      blobUrl: offscreenRes.blobUrl,
      width: offscreenRes.width,
      height: offscreenRes.height,
      mime: 'image/jpeg',
    };
  } catch (offscreenErr) {
    // Fallback for non-extension environments (e.g. unit test runner)
    if (typeof OffscreenCanvas !== 'undefined') {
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

      const buffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (isJpegBuffer(bytes)) {
        return { converted: false, isAlreadyJpeg: true, mime: 'image/jpeg', url: sourceUrl };
      }

      const freshBlob = new Blob([bytes], { type: mime || 'image/png' });
      const bitmap = await createImageBitmap(freshBlob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d') as any;
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, bitmap.width, bitmap.height);
        ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height);
      }
      bitmap.close();
      const jpegBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.97 });
      const dataUrl = await blobToDataUrl(jpegBlob);
      return {
        converted: true,
        blobUrl: dataUrl,
        width: bitmap.width,
        height: bitmap.height,
        mime: 'image/jpeg',
      };
    }

    throw offscreenErr;
  }
}

/**
 * Crops an intermediate full-tab screenshot according to the user-selected region
 * and converts the cropped rectangle into a genuine high-quality JPEG (quality 0.97).
 * Accurately handles devicePixelRatio, Windows display scaling, and Chrome browser zoom.
 */
export async function cropAndConvertScreenshotToJpeg(
  sourceDataUrl: string,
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
  if (!sourceDataUrl) {
    throw new Error('Thiếu dữ liệu ảnh chụp màn hình');
  }

  // 1. Convert directly via offscreen document
  try {
    const offscreenRes = await cropScreenshotViaOffscreen(sourceDataUrl, rect);
    return {
      blobUrl: offscreenRes.blobUrl,
      width: offscreenRes.width,
      height: offscreenRes.height,
    };
  } catch (offscreenErr) {
    // Fallback for non-extension test runner
    if (typeof OffscreenCanvas !== 'undefined') {
      const response = await fetch(sourceDataUrl);
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);
      const bitmapWidth = bitmap.width;
      const bitmapHeight = bitmap.height;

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

      const canvas = new OffscreenCanvas(cropWidth, cropHeight);
      const ctx = canvas.getContext('2d') as any;
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, cropWidth, cropHeight);
        ctx.drawImage(bitmap, cropX, cropY, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
      }
      bitmap.close();

      const jpegBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.97 });
      const dataUrl = await blobToDataUrl(jpegBlob);
      return {
        blobUrl: dataUrl,
        width: cropWidth,
        height: cropHeight,
      };
    }

    throw offscreenErr;
  }
}
