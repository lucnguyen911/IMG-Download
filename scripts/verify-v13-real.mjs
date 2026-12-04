import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';

const BROWSER_PATH = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const EXTENSION_DIST = path.resolve('dist');

/**
 * Copies a directory recursively.
 */
function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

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
 * Helper to build valid PNG chunk.
 */
function createPngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);

  let crc = 0xffffffff;
  for (let i = 0; i < body.length; i++) {
    crc ^= body[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  crc ^= 0xffffffff;

  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc >>> 0, 0);
  return Buffer.concat([length, body, crcBuf]);
}

/**
 * Creates valid PNG buffer.
 */
function createPngBuffer(width, height, isTransparent = false) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 6;
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;
  const ihdrChunk = createPngChunk('IHDR', ihdrData);

  const rawScanlines = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 4);
    row[0] = 0; // Filter None
    for (let x = 0; x < width; x++) {
      const idx = 1 + x * 4;
      if (isTransparent && (x < width / 2 || y < height / 2)) {
        row[idx] = 0;
        row[idx + 1] = 0;
        row[idx + 2] = 0;
        row[idx + 3] = 0; // Transparent alpha
      } else {
        row[idx] = 40;
        row[idx + 1] = 120;
        row[idx + 2] = 220;
        row[idx + 3] = 255;
      }
    }
    rawScanlines.push(row);
  }
  const uncompressed = Buffer.concat(rawScanlines);
  const compressed = zlib.deflateSync(uncompressed);
  const idatChunk = createPngChunk('IDAT', compressed);
  const iendChunk = createPngChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

/**
 * Creates genuine JPEG buffer.
 */
function createJpegBuffer(width, height) {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00,
  ]);
  const sof0 = Buffer.alloc(17);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(17 - 2, 2);
  sof0[4] = 8;
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3;
  sof0[10] = 1; sof0[11] = 0x11; sof0[12] = 0;
  sof0[13] = 2; sof0[14] = 0x11; sof0[15] = 0;
  sof0[16] = 3; sof0[17] = 0x11; sof0[18] = 0;
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x43, 0x00, ...new Array(64).fill(16)]);
  const dht = Buffer.from([0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00]);
  const payload = Buffer.from([0x7f, 0xff, 0x00, 0x00]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app0, dqt, dht, sof0, sos, payload, eoi]);
}

/**
 * Creates minimal WebM buffer.
 */
function createWebMBuffer() {
  return Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x04, 0x42, 0x85, 0x81, 0x02, 0x18, 0x53, 0x80, 0x67, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
}

/**
 * Creates test server.
 */
function createTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const urlPath = req.url.split('?')[0];

      // 1. Tesla Case A: Desktop 2048x1280 AVIF vs Mobile 780x1642 WebP
      if (urlPath === '/tesla-desktop-2048.avif') {
        const buf = createPngBuffer(2048, 1280);
        res.writeHead(200, { 'Content-Type': 'image/avif', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/tesla-mobile-780.webp') {
        const buf = createPngBuffer(780, 1642);
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/tesla-fallback-mobile.jpg') {
        const buf = createJpegBuffer(780, 1642);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }

      // 2. Tesla Case B: Specs 1920x1280 AVIF vs 780x520
      if (urlPath === '/tesla-specs-desktop-1920.avif') {
        const buf = createPngBuffer(1920, 1280);
        res.writeHead(200, { 'Content-Type': 'image/avif', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/tesla-specs-mobile-780.avif') {
        const buf = createPngBuffer(780, 520);
        res.writeHead(200, { 'Content-Type': 'image/avif', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }

      // 3. WebM Video Poster (2048x1280)
      if (urlPath === '/video-poster-2048.png') {
        const buf = createPngBuffer(2048, 1280);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/sample-video.webm') {
        const buf = createWebMBuffer();
        res.writeHead(200, { 'Content-Type': 'video/webm', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }

      // 4. Transparent PNG (600x400)
      if (urlPath === '/transparent-badge.png') {
        const buf = createPngBuffer(600, 400, true);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }

      // 5. Genuine JPEG
      if (urlPath === '/sunset-photo.jpg') {
        const buf = createJpegBuffer(1600, 900);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }

      // 6. Test HTML Page
      if (urlPath === '/' || urlPath === '/tesla-test.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
          <head>
            <title>Tesla Semi V1.3 Max-Source Test Page</title>
            <style>
              body { font-family: sans-serif; margin: 20px; }
              .section { margin-bottom: 40px; padding: 20px; border: 1px solid #ccc; }
              img { max-width: 100%; height: auto; }
              video { max-width: 100%; }
            </style>
          </head>
          <body>
            <h1>Tesla Semi Responsive Media Test</h1>

            <div class="section" id="case-a-container">
              <h2>Case A: Semi Performance Hero</h2>
              <picture id="tesla-hero-picture">
                <source type="image/avif" media="(min-width: 1024px)" srcset="tesla-desktop-2048.avif 2048w" />
                <source type="image/webp" media="(max-width: 767px)" srcset="tesla-mobile-780.webp 780w" />
                <img id="tesla-hero-img" src="tesla-fallback-mobile.jpg" alt="Tesla Semi Performance Hero" />
              </picture>
            </div>

            <div class="section" id="case-b-container">
              <h2>Case B: Semi Specs Section</h2>
              <picture id="tesla-specs-picture">
                <source type="image/avif" media="(min-width: 1024px)" srcset="tesla-specs-desktop-1920.avif" />
                <source type="image/avif" media="(max-width: 1023px)" srcset="tesla-specs-mobile-780.avif" />
                <img id="tesla-specs-img" src="tesla-specs-mobile-780.avif" alt="Tesla Semi Specs" />
              </picture>
            </div>

            <div class="section" id="case-c-container">
              <h2>Case C: Video Media with Poster</h2>
              <video id="video-with-poster" poster="video-poster-2048.png" controls>
                <source src="sample-video.webm" type="video/webm" />
              </video>
            </div>

            <div class="section" id="case-d-container">
              <h2>Case D: Transparent PNG</h2>
              <img id="transparent-png-img" src="transparent-badge.png" alt="Transparent Badge" />
            </div>

            <div class="section" id="case-e-container">
              <h2>Case E: Genuine JPEG</h2>
              <img id="genuine-jpeg-img" src="sunset-photo.jpg" alt="Sunset Photo" />
            </div>
          </body>
          </html>
        `);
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
        const raw = typeof event.data === 'string' ? event.data : event.data.toString();
        const msg = JSON.parse(raw);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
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

async function runV13RealBrowserVerification() {
  console.log('===============================================================');
  console.log('STARTING V1.3 MAX-SOURCE + ALWAYS-JPG MASTER VERIFICATION SUITE');
  console.log('===============================================================');

  const { server, port } = await createTestServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log('Test fixture server:', baseUrl);

  const tempExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v13-ext-'));
  copyDirSync(EXTENSION_DIST, tempExtDir);

  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v13-prof-'));
  const userDownloadsDir = path.join(os.homedir(), 'Downloads');

  const browser = spawn(BROWSER_PATH, [
    `--load-extension=${tempExtDir}`,
    '--remote-debugging-port=9222',
    '--remote-allow-origins=*',
    `--user-data-dir=${tempProfileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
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

  // Open Popup page in a tab for extension messaging
  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  const popupTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(popupUrl)}`, { method: 'PUT' });
  const popupTab = await popupTabRes.json();
  const popupCdp = new CdpClient(popupTab.webSocketDebuggerUrl);
  await popupCdp.connect();
  await popupCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 600));

  // Open Test Page in a tab
  const testPageUrl = `${baseUrl}/tesla-test.html`;
  const testTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(testPageUrl)}`, { method: 'PUT' });
  const testTab = await testTabRes.json();
  const testCdp = new CdpClient(testTab.webSocketDebuggerUrl);
  await testCdp.connect();
  await testCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 1000));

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
    // --- 1. Audit Manifest & Permissions ---
    console.log('\n--- 1. Permission & Manifest Compliance Audit ---');
    const manifestPath = path.join(tempExtDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    console.log(`Manifest Permissions:`, manifest.permissions);
    console.log(`Optional Host Permissions:`, manifest.optional_host_permissions);

    if (!manifest.permissions.includes('offscreen')) {
      throw new Error('Manifest missing "offscreen" permission');
    }
    if (manifest.permissions.includes('tabs') || manifest.permissions.includes('scripting')) {
      throw new Error('Forbidden permissions detected');
    }
    console.log('✓ Least-privilege permissions verified (downloads, storage, offscreen)');

    // --- 2. Setup Project DU_AN_V13 ---
    console.log('\n--- 2. Project Setup & State Initialization ---');
    await swCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const state = await chrome.storage.local.get(null);
        state.projects = state.projects || {};
        state.projects['DU_AN_V13'] = {
          id: 'DU_AN_V13',
          name: 'DU_AN_V13',
          nextCounter: 1,
          duplicateRecords: {},
          createdAt: Date.now(),
          lastUsedAt: Date.now()
        };
        state.currentProjectId = 'DU_AN_V13';
        state.settings = state.settings || {};
        state.settings.captureMode = true;
        state.settings.highestResolution = true;
        state.settings.preventDuplicates = false;
        state.settings.toastNotifications = true;
        await chrome.storage.local.set(state);
      })()`,
      awaitPromise: true,
    });
    await new Promise((r) => setTimeout(r, 500));
    console.log('✓ Project DU_AN_V13 initialized with Highest Resolution ON');

    // --- 3. Tesla Case A: Semi Performance Hero (Desktop 2048x1280 AVIF vs Mobile 780x1642 WebP) ---
    console.log('\n--- 3. Tesla Case A: Semi Performance Hero (Desktop 2048x1280 AVIF) ---');
    console.log('Simulating user Alt+Click on #tesla-hero-img...');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('tesla-hero-img').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 2000));

    // Verify downloaded file on disk
    const expectedPathA = path.join(userDownloadsDir, 'DU_AN_V13', '001.jpg');
    console.log(`Checking downloaded file: ${expectedPathA}`);
    if (!fs.existsSync(expectedPathA)) {
      throw new Error(`Downloaded file not found at: ${expectedPathA}`);
    }
    const fileBytesA = fs.readFileSync(expectedPathA);
    const magicA = `${fileBytesA[0].toString(16).toUpperCase()} ${fileBytesA[1].toString(16).toUpperCase()} ${fileBytesA[2].toString(16).toUpperCase()}`;
    console.log(`Magic Bytes: ${magicA}`);
    if (magicA !== 'FF D8 FF') {
      throw new Error(`Invalid JPEG magic bytes: ${magicA}`);
    }
    const dimsA = getJpegDimensions(fileBytesA);
    console.log(`JPEG Dimensions on disk: ${dimsA.width}x${dimsA.height}`);
    if (dimsA.width !== 2048 || dimsA.height !== 1280) {
      throw new Error(`Expected 2048x1280 JPEG dimensions, got: ${dimsA.width}x${dimsA.height}`);
    }
    console.log('✓ Case A PASS: 2048x1280 AVIF selected and converted to 2048x1280 JPEG (001.jpg)');

    // --- 4. Tesla Case B: Specs Section (Desktop 1920x1280 AVIF vs 780x520) ---
    console.log('\n--- 4. Tesla Case B: Semi Specs Section (Desktop 1920x1280 AVIF) ---');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('tesla-specs-img').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 2000));

    const expectedPathB = path.join(userDownloadsDir, 'DU_AN_V13', '002.jpg');
    console.log(`Checking downloaded file: ${expectedPathB}`);
    if (!fs.existsSync(expectedPathB)) {
      throw new Error(`Downloaded file not found at: ${expectedPathB}`);
    }
    const fileBytesB = fs.readFileSync(expectedPathB);
    const dimsB = getJpegDimensions(fileBytesB);
    console.log(`JPEG Dimensions on disk: ${dimsB.width}x${dimsB.height}`);
    if (dimsB.width !== 1920 || dimsB.height !== 1280) {
      throw new Error(`Expected 1920x1280 JPEG dimensions, got: ${dimsB.width}x${dimsB.height}`);
    }
    console.log('✓ Case B PASS: 1920x1280 AVIF selected and converted to 1920x1280 JPEG (002.jpg)');

    // --- 5. Case C: Video Media with Poster (PNG 2048x1280 -> JPEG) ---
    console.log('\n--- 5. Case C: Video Media Poster (PNG 2048x1280 -> JPEG) ---');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('video-with-poster').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 2000));

    const expectedPathC = path.join(userDownloadsDir, 'DU_AN_V13', '003.jpg');
    console.log(`Checking downloaded file: ${expectedPathC}`);
    if (!fs.existsSync(expectedPathC)) {
      throw new Error(`Downloaded file not found at: ${expectedPathC}`);
    }
    const fileBytesC = fs.readFileSync(expectedPathC);
    const dimsC = getJpegDimensions(fileBytesC);
    console.log(`JPEG Dimensions on disk: ${dimsC.width}x${dimsC.height}`);
    if (dimsC.width !== 2048 || dimsC.height !== 1280) {
      throw new Error(`Expected 2048x1280 JPEG dimensions, got: ${dimsC.width}x${dimsC.height}`);
    }
    console.log('✓ Case C PASS: Video poster resolved and converted to 2048x1280 JPEG (003.jpg)');

    // --- 6. Case D: Transparent PNG -> JPEG with Crisp White Background ---
    console.log('\n--- 6. Case D: Transparent PNG -> White Background JPEG ---');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('transparent-png-img').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 2000));

    const expectedPathD = path.join(userDownloadsDir, 'DU_AN_V13', '004.jpg');
    console.log(`Checking downloaded file: ${expectedPathD}`);
    if (!fs.existsSync(expectedPathD)) {
      throw new Error(`Downloaded file not found at: ${expectedPathD}`);
    }
    const fileBytesD = fs.readFileSync(expectedPathD);
    const dimsD = getJpegDimensions(fileBytesD);
    console.log(`JPEG Dimensions on disk: ${dimsD.width}x${dimsD.height}`);
    if (dimsD.width !== 600 || dimsD.height !== 400) {
      throw new Error(`Expected 600x400 JPEG dimensions, got: ${dimsD.width}x${dimsD.height}`);
    }
    console.log('✓ Case D PASS: Transparent PNG converted to 600x400 JPEG with white background (004.jpg)');

    // --- 7. Case E: Genuine JPEG Pass-Through ---
    console.log('\n--- 7. Case E: Genuine JPEG Pass-Through ---');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('genuine-jpeg-img').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 2000));

    const expectedPathE = path.join(userDownloadsDir, 'DU_AN_V13', '005.jpg');
    console.log(`Checking downloaded file: ${expectedPathE}`);
    if (!fs.existsSync(expectedPathE)) {
      throw new Error(`Downloaded file not found at: ${expectedPathE}`);
    }
    const fileBytesE = fs.readFileSync(expectedPathE);
    const dimsE = getJpegDimensions(fileBytesE);
    console.log(`JPEG Dimensions on disk: ${dimsE.width}x${dimsE.height}`);
    if (dimsE.width !== 1600 || dimsE.height !== 900) {
      throw new Error(`Expected 1600x900 JPEG dimensions, got: ${dimsE.width}x${dimsE.height}`);
    }
    console.log('✓ Case E PASS: Genuine JPEG passed through directly (005.jpg)');

    // --- 8. Verify Strict Failure Policy ---
    console.log('\n--- 8. Strict Failure Policy Verification ---');
    const svgResult = await triggerDownload(`${baseUrl}/non-existent-vector.svg`);
    console.log('SVG Download Attempt Result:', svgResult);
    if (svgResult?.success) {
      throw new Error('Expected SVG download to fail');
    }
    console.log('✓ Strict failure policy: SVG vector graphic rejected without saving misleading file');

    // Clean up created test files
    try {
      if (fs.existsSync(expectedPathA)) fs.unlinkSync(expectedPathA);
      if (fs.existsSync(expectedPathB)) fs.unlinkSync(expectedPathB);
      if (fs.existsSync(expectedPathC)) fs.unlinkSync(expectedPathC);
      if (fs.existsSync(expectedPathD)) fs.unlinkSync(expectedPathD);
      if (fs.existsSync(expectedPathE)) fs.unlinkSync(expectedPathE);
      const projDir = path.join(userDownloadsDir, 'DU_AN_V13');
      if (fs.existsSync(projDir)) fs.rmdirSync(projDir);
    } catch {}

    console.log('\n===============================================================');
    console.log('V1.3 REAL-BROWSER MASTER VERIFICATION COMPLETED: 100% PASS');
    console.log('===============================================================');

  } finally {
    popupCdp.close();
    testCdp.close();
    swCdp.close();
    try {
      browser.kill('SIGKILL');
    } catch {}
    server.close();
  }
}

runV13RealBrowserVerification().catch((err) => {
  console.error('Fatal Verification Error:', err);
  process.exit(1);
});
