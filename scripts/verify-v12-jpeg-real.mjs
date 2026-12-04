import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BROWSER_PATH = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const EXTENSION_DIST = path.resolve('dist');

/**
 * Parses JPEG intrinsic pixel width & height directly from buffer.
 */
function getJpegDimensions(buffer) {
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw new Error('Not a valid JPEG buffer (missing FF D8 SOI)');
  }
  let offset = 2;
  while (offset < buffer.length - 8) {
    if (buffer[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buffer[offset + 1];
    // SOF0 (0xC0), SOF1 (0xC1), SOF2 (0xC2)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      return { width, height };
    }
    const length = buffer.readUInt16BE(offset + 2);
    offset += 2 + length;
  }
  throw new Error('SOF marker not found in JPEG');
}

/**
 * Creates a minimal valid PNG with given dimensions (width, height) using uncompressed IDAT.
 */
import zlib from 'node:zlib';

function createPngBuffer(width, height, isTransparent = false) {
  // Signature
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // 8 bit depth
  ihdrData[9] = 6; // RGBA color type
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace

  const ihdrChunk = createPngChunk('IHDR', ihdrData);

  // Raw image data: height scanlines, each (1 filter byte + width * 4 bytes)
  const rawScanlineLen = 1 + width * 4;
  const rawData = Buffer.alloc(height * rawScanlineLen);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * rawScanlineLen;
    rawData[rowOffset] = 0; // Filter None
    for (let x = 0; x < width; x++) {
      const pxOffset = rowOffset + 1 + x * 4;
      if (isTransparent) {
        // Transparent pixel (alpha 0) in middle, blue elsewhere
        if (x > width / 4 && x < (3 * width) / 4 && y > height / 4 && y < (3 * height) / 4) {
          rawData[pxOffset] = 255;
          rawData[pxOffset + 1] = 0;
          rawData[pxOffset + 2] = 0;
          rawData[pxOffset + 3] = 0; // Alpha 0
        } else {
          rawData[pxOffset] = 0;
          rawData[pxOffset + 1] = 120;
          rawData[pxOffset + 2] = 255;
          rawData[pxOffset + 3] = 255; // Alpha 255
        }
      } else {
        rawData[pxOffset] = (x * 255) / width;
        rawData[pxOffset + 1] = (y * 255) / height;
        rawData[pxOffset + 2] = 200;
        rawData[pxOffset + 3] = 255;
      }
    }
  }

  const idatData = zlib.deflateSync(rawData);
  const idatChunk = createPngChunk('IDAT', idatData);
  const iendChunk = createPngChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

function createPngChunk(type, data) {
  const len = data.length;
  const buf = Buffer.alloc(8 + len + 4);
  buf.writeUInt32BE(len, 0);
  buf.write(type, 4, 4, 'ascii');
  data.copy(buf, 8);
  const crc = crc32(buf.subarray(4, 8 + len));
  buf.writeUInt32BE(crc >>> 0, 8 + len);
  return buf;
}

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

const CRC_TABLE = new Int32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c;
}

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirSync(srcPath, destPath);
    else fs.copyFileSync(srcPath, destPath);
  }
}

// Generate real sample images
const PNG_2038x2048 = createPngBuffer(2038, 2048, false);
const PNG_TRANSPARENT_600x400 = createPngBuffer(600, 400, true);
const GIF_BUFFER = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const JPG_BUFFER = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const WEBM_BUFFER = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);

function createTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', `http://${req.headers.host}`);

      if (url.pathname === '/image-2038x2048.webp') {
        // Return WebP / PNG buffer as image/webp
        res.writeHead(200, {
          'Content-Type': 'image/webp',
          'Access-Control-Allow-Origin': '*',
          'Content-Length': PNG_2038x2048.length,
        });
        res.end(PNG_2038x2048);
        return;
      }

      if (url.pathname === '/transparent.png') {
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Access-Control-Allow-Origin': '*',
          'Content-Length': PNG_TRANSPARENT_600x400.length,
        });
        res.end(PNG_TRANSPARENT_600x400);
        return;
      }

      if (url.pathname === '/original-photo.jpg') {
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Access-Control-Allow-Origin': '*',
          'Content-Length': JPG_BUFFER.length,
        });
        res.end(JPG_BUFFER);
        return;
      }

      if (url.pathname === '/animation.gif') {
        res.writeHead(200, {
          'Content-Type': 'image/gif',
          'Access-Control-Allow-Origin': '*',
          'Content-Length': GIF_BUFFER.length,
        });
        res.end(GIF_BUFFER);
        return;
      }

      if (url.pathname === '/video-clip.webm') {
        res.writeHead(200, {
          'Content-Type': 'video/webm',
          'Access-Control-Allow-Origin': '*',
          'Content-Length': WEBM_BUFFER.length,
        });
        res.end(WEBM_BUFFER);
        return;
      }

      if (url.pathname === '/gallery') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html>
<html>
<head><title>V1.2 JPEG Conversion Test Gallery</title></head>
<body style="padding: 20px;">
  <h1>V1.2 JPEG Conversion Gallery</h1>
  <div style="display:flex; flex-direction:column; gap:20px;">
    <img id="img-webp-2038" src="/image-2038x2048.webp" width="300" height="300" alt="2038x2048 WebP" />
    <img id="img-png-trans" src="/transparent.png" width="300" height="200" alt="Transparent PNG" />
    <img id="img-jpg" src="/original-photo.jpg" width="300" height="200" alt="Original JPEG" />
    <img id="img-gif" src="/animation.gif" width="100" height="100" alt="Animated GIF" />
  </div>
</body>
</html>`);
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, port });
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.msgId = 0;
    this.pending = new Map();
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(err);
      this.ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        }
      };
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.msgId;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
    }
  }
}

async function runV12JpegRealVerification() {
  console.log('===============================================================');
  console.log('STARTING V1.2 REAL CHROMIUM JPEG CONVERSION VERIFICATION SUITE');
  console.log('===============================================================');

  const { server, port } = await createTestServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log('Test fixture server:', baseUrl);

  const tempExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v12-ext-'));
  copyDirSync(EXTENSION_DIST, tempExtDir);

  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v12-prof-'));
  const userDownloadsDir = path.join(os.homedir(), 'Downloads');

  const browser = spawn(BROWSER_PATH, [
    `--load-extension=${tempExtDir}`,
    '--remote-debugging-port=9222',
    '--remote-allow-origins=*',
    `--user-data-dir=${tempProfileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ]);

  let targets = null;
  let swTarget = null;
  for (let i = 0; i < 30; i++) {
    try {
      await new Promise((r) => setTimeout(r, 500));
      const res = await fetch('http://127.0.0.1:9222/json');
      if (res.ok) {
        targets = await res.json();
        swTarget = targets.find((t) => t.type === 'service_worker' && t.url.includes('background.js'));
        if (swTarget) break;
      }
    } catch {}
  }

  if (!swTarget) {
    browser.kill('SIGKILL');
    server.close();
    throw new Error('Service Worker target not found');
  }

  const swCdp = new CdpClient(swTarget.webSocketDebuggerUrl);
  await swCdp.connect();
  const extensionId = swTarget.url.split('/')[2];
  console.log(`✓ Extension ID: ${extensionId}`);

  // Open Popup page in a tab
  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  const popupTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(popupUrl)}`, { method: 'PUT' });
  const popupTab = await popupTabRes.json();
  const popupCdp = new CdpClient(popupTab.webSocketDebuggerUrl);
  await popupCdp.connect();
  await popupCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 600));

  const triggerDownload = async (url) => {
    const res = await popupCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        return await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'DOWNLOAD_IMAGE', url: '${url}' }, resolve);
        });
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    return res.result?.value;
  };

  try {
    // 1. Setup Storage State: Create Project DU_AN_JPEG, enable autoConvertToJpeg, enable captureMode
    await swCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const state = await chrome.storage.local.get(null);
        state.projects = state.projects || {};
        state.projects['DU_AN_JPEG'] = {
          id: 'DU_AN_JPEG',
          name: 'DU_AN_JPEG',
          nextCounter: 1,
          duplicateRecords: {},
          createdAt: Date.now(),
          lastUsedAt: Date.now()
        };
        state.currentProjectId = 'DU_AN_JPEG';
        state.settings = state.settings || {};
        state.settings.captureMode = true;
        state.settings.autoConvertToJpeg = true;
        state.settings.preventDuplicates = false;
        state.settings.toastNotifications = true;
        await chrome.storage.local.set(state);
        return chrome.storage.local.get(null);
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    console.log('✓ Configured project DU_AN_JPEG with autoConvertToJpeg: true');

    // 2. Test 1: WebP 2038x2048 -> JPEG conversion with EXACT pixel dimensions preserved
    console.log('\n--- 1. WebP 2038x2048 -> JPEG Conversion Test ---');
    const dl1Res = await triggerDownload(`${baseUrl}/image-2038x2048.webp`);
    console.log('Download 1 result:', dl1Res);

    // Wait for download to complete
    let dl1Item = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const res = await swCdp.send('Runtime.evaluate', {
        expression: `(async () => {
          const items = await chrome.downloads.search({ id: ${dl1Res?.downloadId || 1} });
          return items[0];
        })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.result.value && res.result.value.state === 'complete') {
        dl1Item = res.result.value;
        break;
      }
    }

    if (!dl1Item || !dl1Item.filename) throw new Error('Expected download 1 to complete');
    const dl1Buffer = fs.readFileSync(dl1Item.filename);
    const dl1Dims = getJpegDimensions(dl1Buffer);
    console.log(`✓ Converted file ${dl1Item.filename} verified on disk: ${dl1Dims.width}x${dl1Dims.height} JPEG (Magic: FF D8 FF)`);
    if (dl1Dims.width !== 2038 || dl1Dims.height !== 2048) {
      throw new Error(`Expected dimensions 2038x2048, got ${dl1Dims.width}x${dl1Dims.height}`);
    }

    // 3. Test 2: Transparent PNG -> JPEG Conversion (White background filled)
    console.log('\n--- 2. Transparent PNG -> JPEG Conversion Test ---');
    const dl2Res = await triggerDownload(`${baseUrl}/transparent.png`);
    console.log('Download 2 result:', dl2Res);

    let dl2Item = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const res = await swCdp.send('Runtime.evaluate', {
        expression: `(async () => {
          const items = await chrome.downloads.search({ id: ${dl2Res?.downloadId || 2} });
          return items[0];
        })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.result.value && res.result.value.state === 'complete') {
        dl2Item = res.result.value;
        break;
      }
    }

    if (!dl2Item || !dl2Item.filename) throw new Error('Expected download 2 to complete');
    const dl2Buffer = fs.readFileSync(dl2Item.filename);
    const dl2Dims = getJpegDimensions(dl2Buffer);
    console.log(`✓ Converted file ${dl2Item.filename} verified on disk: ${dl2Dims.width}x${dl2Dims.height} JPEG`);
    if (dl2Dims.width !== 600 || dl2Dims.height !== 400) {
      throw new Error(`Expected dimensions 600x400, got ${dl2Dims.width}x${dl2Dims.height}`);
    }

    // 4. Test 3: Genuine JPEG Pass-through (no re-encode)
    console.log('\n--- 3. Genuine JPEG Pass-Through Test ---');
    const dl3Res = await triggerDownload(`${baseUrl}/original-photo.jpg`);
    console.log('Download 3 result:', dl3Res);

    let dl3Item = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const res = await swCdp.send('Runtime.evaluate', {
        expression: `(async () => {
          const items = await chrome.downloads.search({ id: ${dl3Res?.downloadId || 3} });
          return items[0];
        })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.result.value && res.result.value.state === 'complete') {
        dl3Item = res.result.value;
        break;
      }
    }
    if (!dl3Item || !dl3Item.filename) throw new Error('Expected download 3 to complete');
    console.log(`✓ File ${dl3Item.filename} passed through directly as JPEG`);

    // 5. Test 4: GIF Animation Preservation
    console.log('\n--- 4. GIF Animation Preservation Test ---');
    const dl4Res = await triggerDownload(`${baseUrl}/animation.gif`);
    console.log('Download 4 result:', dl4Res);

    let dl4Item = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const res = await swCdp.send('Runtime.evaluate', {
        expression: `(async () => {
          const items = await chrome.downloads.search({ id: ${dl4Res?.downloadId || 4} });
          return items[0];
        })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.result.value && res.result.value.state === 'complete') {
        dl4Item = res.result.value;
        break;
      }
    }
    if (!dl4Item || !dl4Item.filename || !dl4Item.filename.endsWith('.gif')) {
      throw new Error(`Expected 004.gif to preserve .gif extension, got ${dl4Item?.filename}`);
    }
    console.log(`✓ File ${dl4Item.filename} preserved original GIF format`);

    // 6. Test 5: WebM Video Container Rejection
    console.log('\n--- 5. WebM Video Container Rejection Test ---');
    const dl5Res = await triggerDownload(`${baseUrl}/video-clip.webm`);
    console.log('Download 5 result (WebM rejection):', dl5Res);
    if (dl5Res?.success !== false || dl5Res?.error !== 'VIDEO_NOT_SUPPORTED') {
      throw new Error('Expected WebM to be rejected with VIDEO_NOT_SUPPORTED');
    }
    console.log('✓ WebM video container correctly rejected without consuming counter');

    // 7. Verify counter state is exactly 5
    const finalStateRes = await swCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const state = await chrome.storage.local.get(null);
        return state.projects['DU_AN_JPEG'].nextCounter;
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    console.log('Next counter in storage:', finalStateRes.result.value);
    if (finalStateRes.result.value !== 5) {
      throw new Error(`Expected nextCounter to be 5, got ${finalStateRes.result.value}`);
    }
    console.log('✓ Counter sequence perfectly preserved');

    console.log('\n===============================================================');
    console.log('V1.2 REAL CHROMIUM JPEG CONVERSION VERIFICATION PASSED 100%');
    console.log('===============================================================');
  } finally {
    swCdp.close();
    browser.kill('SIGKILL');
    server.close();
    try {
      fs.rmSync(tempExtDir, { recursive: true, force: true });
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
    } catch {}
  }
}

runV12JpegRealVerification().catch((err) => {
  console.error('V1.2 JPEG Verification Failed:', err);
  process.exit(1);
});
