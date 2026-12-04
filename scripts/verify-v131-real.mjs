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
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const idx = 1 + x * 4;
      if (isTransparent && (x < width / 2 || y < height / 2)) {
        row[idx] = 0; row[idx + 1] = 0; row[idx + 2] = 0; row[idx + 3] = 0;
      } else {
        row[idx] = 40; row[idx + 1] = 120; row[idx + 2] = 220; row[idx + 3] = 255;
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
      if (urlPath === '/tesla-specs-desktop-1920.avif') {
        const buf = createPngBuffer(1920, 1280);
        res.writeHead(200, { 'Content-Type': 'image/avif', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/good-photo-1.jpg' || urlPath === '/good-photo-2.jpg' || urlPath === '/good-photo-3.jpg') {
        const buf = createJpegBuffer(1200, 800);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/broken-photo.jpg') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Internal Server Error');
        return;
      }
      if (urlPath === '/icon-20.png') {
        const buf = createPngBuffer(20, 20);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/icon-40.png') {
        const buf = createPngBuffer(40, 40);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/thumbnail-300.jpg') {
        const buf = createJpegBuffer(300, 200);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
      if (urlPath === '/full-photo-1200.jpg') {
        const buf = createJpegBuffer(1200, 800);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }

      if (urlPath === '/' || urlPath === '/test-v131.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <!DOCTYPE html>
          <html>
          <head>
            <title>V1.3.1 QA Test Page</title>
            <style>
              body { font-family: sans-serif; padding: 20px; }
              .box { margin-bottom: 20px; padding: 15px; border: 1px solid #ddd; }
            </style>
          </head>
          <body>
            <h1>V1.3.1 QA Real Verification Page</h1>

            <!-- Icon A: 20x20 IMG with 40x40 srcset -->
            <div class="box" id="box-icon-a">
              <h3>Icon A: 20x20 with 40x40 srcset</h3>
              <img id="icon-a" src="/icon-20.png" srcset="/icon-40.png 2x" width="20" height="20" alt="20px Icon" style="width:20px; height:20px;" />
            </div>

            <!-- Icon B: 24x24 icon inside button -->
            <div class="box" id="box-icon-b">
              <h3>Icon B: 24x24 Inside Button</h3>
              <button id="btn-with-icon" style="padding: 6px 12px;">
                <img id="icon-b" src="/icon-20.png" width="24" height="24" alt="Keyboard Icon" style="width:24px; height:24px;" />
                <span>Bàn phím ảo</span>
              </button>
            </div>

            <!-- Icon C: 48x48 Toolbar Image -->
            <div class="box" id="box-icon-c">
              <h3>Icon C: 48x48 Toolbar Graphic</h3>
              <div role="toolbar" class="toolbar">
                <img id="icon-c" class="icon-tool" src="/icon-40.png" width="48" height="48" alt="Toolbar Graphic" style="width:48px; height:48px;" />
              </div>
            </div>

            <!-- Item D: 300x200 Content Thumbnail -->
            <div class="box" id="box-thumb-d">
              <h3>Item D: 300x200 Content Thumbnail</h3>
              <a href="/full-photo-1200.jpg" id="link-thumb-d">
                <img id="thumb-d" src="/thumbnail-300.jpg" width="300" height="200" alt="Card Thumbnail" style="width:300px; height:200px;" />
              </a>
            </div>

            <!-- Item E: Tesla Responsive Component -->
            <div class="box" id="box-tesla-e">
              <h3>Item E: Tesla Responsive Hero</h3>
              <picture id="tesla-hero-picture">
                <source type="image/avif" media="(min-width: 1024px)" srcset="/tesla-desktop-2048.avif 2048w" />
                <source type="image/webp" media="(max-width: 767px)" srcset="/tesla-mobile-780.webp 780w" />
                <img id="tesla-hero-img" src="/tesla-mobile-780.webp" alt="Tesla Semi Performance" style="width:780px; height:400px;" />
              </picture>
            </div>

            <!-- Item F: Large Image inside Anchor -->
            <div class="box" id="box-anchor-f">
              <h3>Item F: Large Image inside Anchor</h3>
              <a href="/full-photo-1200.jpg" id="link-anchor-f">
                <img id="img-anchor-f" src="/good-photo-1.jpg" width="600" height="400" alt="Large Linked Photo" style="width:600px; height:400px;" />
              </a>
            </div>
          </body>
          </html>
        `);
        return;
      }

      res.writeHead(404);
      res.end('Not Found');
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

async function runV131RealVerification() {
  console.log('===============================================================');
  console.log('STARTING V1.3.1 MONOTONIC COUNTER & ICON ELIGIBILITY QA SUITE');
  console.log('===============================================================');

  const { server, port } = await createTestServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`Test fixture server: ${baseUrl}`);

  const tempExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v131-ext-'));
  copyDirSync(EXTENSION_DIST, tempExtDir);

  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v131-prof-'));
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
  const testPageUrl = `${baseUrl}/test-v131.html`;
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
    // =========================================================================
    // 1. ISSUE 1: Monotonic Counter Allocation Scenario (Starting Counter = 10)
    // =========================================================================
    console.log('\n--- 1. Testing Monotonic Counter Invariant (No Rollback on Failure) ---');
    await swCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const state = await chrome.storage.local.get(null);
        state.projects = state.projects || {};
        state.projects['DU_AN_MONO'] = {
          id: 'DU_AN_MONO',
          name: 'DU_AN_MONO',
          nextCounter: 10,
          duplicateRecords: {},
          createdAt: Date.now(),
          lastUsedAt: Date.now()
        };
        state.currentProjectId = 'DU_AN_MONO';
        state.settings = state.settings || {};
        state.settings.captureMode = true;
        state.settings.highestResolution = true;
        state.settings.preventDuplicates = false;
        await chrome.storage.local.set(state);
      })()`,
      awaitPromise: true,
    });
    await new Promise((r) => setTimeout(r, 400));

    // Request A: Reserve 010 -> Conversion fails (broken URL HTTP 500)
    console.log('Sending Request A (broken URL, expected to fail)...');
    const resA = await triggerDownload(`${baseUrl}/broken-photo.jpg`);
    console.log('Request A Result:', resA);

    // Request B: Reserve 011 -> Succeeds
    console.log('Sending Request B (valid URL, expected 011.jpg)...');
    const resB = await triggerDownload(`${baseUrl}/good-photo-1.jpg`);
    console.log('Request B Result:', resB);

    // Request C: Reserve 012 -> Succeeds
    console.log('Sending Request C (valid URL, expected 012.jpg)...');
    const resC = await triggerDownload(`${baseUrl}/good-photo-2.jpg`);
    console.log('Request C Result:', resC);

    // Helper to wait for download to finish writing to disk
    const waitForFile = async (filePath, timeoutMs = 3000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (fs.existsSync(filePath)) return true;
        await new Promise((r) => setTimeout(r, 200));
      }
      return fs.existsSync(filePath);
    };

    // Check nextCounter in storage
    const stateAfterC = await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    });
    const finalNextCounter = stateAfterC.result.value.projects['DU_AN_MONO'].nextCounter;
    console.log(`Current nextCounter in storage after A, B, C: ${finalNextCounter}`);

    if (finalNextCounter !== 13) {
      throw new Error(`Expected nextCounter = 13, got ${finalNextCounter}`);
    }

    // Verify files on disk
    const diskPath010 = path.join(userDownloadsDir, 'DU_AN_MONO', '010.jpg');
    const diskPath011 = path.join(userDownloadsDir, 'DU_AN_MONO', '011.jpg');
    const diskPath012 = path.join(userDownloadsDir, 'DU_AN_MONO', '012.jpg');

    await waitForFile(diskPath011);
    await waitForFile(diskPath012);

    if (fs.existsSync(diskPath010)) {
      throw new Error(`Failed download 010.jpg should not exist on disk!`);
    }
    if (!fs.existsSync(diskPath011) || !fs.existsSync(diskPath012)) {
      throw new Error(`Successful downloads 011.jpg and 012.jpg must exist on disk!`);
    }

    // Request D: Next download should get 013.jpg (NO NUMBER REUSE!)
    console.log('Sending Request D (expected 013.jpg)...');
    const resD = await triggerDownload(`${baseUrl}/good-photo-3.jpg`);
    console.log('Request D Result:', resD);
    const diskPath013 = path.join(userDownloadsDir, 'DU_AN_MONO', '013.jpg');
    await waitForFile(diskPath013);

    if (resD.filename !== 'DU_AN_MONO/013.jpg' || !fs.existsSync(diskPath013)) {
      throw new Error(`Expected Request D to receive 013.jpg, got ${resD.filename}`);
    }
    console.log('✓ Counter monotonicity test PASSED! (010 failed, 011 saved, 012 saved, 013 saved, 010 never reused)');

    // =========================================================================
    // 2. 5 Simultaneous Accepted Downloads (2 Fail, 3 Succeed)
    // =========================================================================
    console.log('\n--- 2. Testing 5 Simultaneous Accepted Downloads (2 Fail, 3 Succeed) ---');
    const urls5 = [
      `${baseUrl}/broken-photo.jpg?idx=1`, // Fail 1
      `${baseUrl}/good-photo-1.jpg?idx=2`,  // Success 1
      `${baseUrl}/good-photo-2.jpg?idx=3`,  // Success 2
      `${baseUrl}/broken-photo.jpg?idx=4`, // Fail 2
      `${baseUrl}/good-photo-3.jpg?idx=5`,  // Success 3
    ];
    const results5 = await Promise.all(urls5.map((u) => triggerDownload(u)));
    console.log('5 Simultaneous Results:', results5.map((r) => ({ success: r.success, filename: r.filename, error: r.error })));

    const stateAfter5 = await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    });
    const counterAfter5 = stateAfter5.result.value.projects['DU_AN_MONO'].nextCounter;
    console.log(`Counter after 5 simultaneous requests: ${counterAfter5} (expected 19)`);
    if (counterAfter5 !== 19) {
      throw new Error(`Expected nextCounter = 19 after 5 allocations, got ${counterAfter5}`);
    }
    console.log('✓ 5 simultaneous downloads test PASSED! All 5 sequence numbers consumed monotonically.');

    // =========================================================================
    // 3. ISSUE 2: Small UI Icons vs Content Images Eligibility Tests (A-F)
    // =========================================================================
    console.log('\n--- 3. Testing UI Icon Rejection vs Content Image Eligibility (A-F) ---');

    // Case A: 20x20 with 40x40 srcset (Expected: IGNORED)
    const counterBeforeA = counterAfter5;
    console.log('Clicking Icon A (20x20 with 40x40 srcset)...');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('icon-a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 1000));

    // Case B: 24x24 icon inside button (Expected: IGNORED)
    console.log('Clicking Icon B (24x24 in button)...');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('icon-b').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 1000));

    // Case C: 48x48 Toolbar graphic (Expected: IGNORED)
    console.log('Clicking Icon C (48x48 toolbar icon)...');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('icon-c').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 1000));

    const stateAfterIcons = await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    });
    const counterAfterIcons = stateAfterIcons.result.value.projects['DU_AN_MONO'].nextCounter;
    console.log(`Counter after clicking Icons A, B, C: ${counterAfterIcons} (expected unchanged ${counterBeforeA})`);
    if (counterAfterIcons !== counterBeforeA) {
      throw new Error(`Icons A, B, or C incorrectly triggered a download! Counter moved to ${counterAfterIcons}`);
    }
    console.log('✓ Icons A, B, C successfully ignored!');

    // Case D: 300x200 Content Thumbnail (Expected: ACCEPTED -> downloads 019.jpg)
    console.log('Clicking Item D (300x200 Content Thumbnail)...');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('thumb-d').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 1500));

    // Case E: Tesla 780px responsive image with 2048px AVIF variant (Expected: ACCEPTED -> downloads 020.jpg)
    console.log('Clicking Item E (Tesla Responsive Hero with 2048px AVIF)...');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('tesla-hero-img').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 2000));

    // Case F: Large image inside anchor (Expected: ACCEPTED -> downloads 021.jpg)
    console.log('Clicking Item F (Large image inside anchor)...');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('img-anchor-f').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 1500));

    const diskPath019 = path.join(userDownloadsDir, 'DU_AN_MONO', '019.jpg');
    const diskPath020 = path.join(userDownloadsDir, 'DU_AN_MONO', '020.jpg');
    const diskPath021 = path.join(userDownloadsDir, 'DU_AN_MONO', '021.jpg');

    await waitForFile(diskPath019, 4000);
    await waitForFile(diskPath020, 4000);
    await waitForFile(diskPath021, 4000);

    if (!fs.existsSync(diskPath019) || !fs.existsSync(diskPath020) || !fs.existsSync(diskPath021)) {
      throw new Error('Expected items D, E, F to download files 019.jpg, 020.jpg, 021.jpg!');
    }

    // Verify Case E (Tesla) has exact 2048x1280 JPEG dimensions and FF D8 FF magic bytes
    const teslaBytes = fs.readFileSync(diskPath020);
    const magicTesla = `${teslaBytes[0].toString(16).toUpperCase()} ${teslaBytes[1].toString(16).toUpperCase()} ${teslaBytes[2].toString(16).toUpperCase()}`;
    if (magicTesla !== 'FF D8 FF') {
      throw new Error(`Invalid JPEG magic bytes for Case E: ${magicTesla}`);
    }
    const dimsTesla = getJpegDimensions(teslaBytes);
    console.log(`Tesla Case E Dimensions on disk: ${dimsTesla.width}x${dimsTesla.height} (Magic: ${magicTesla})`);
    if (dimsTesla.width !== 2048 || dimsTesla.height !== 1280) {
      throw new Error(`Expected 2048x1280 JPEG dimensions, got: ${dimsTesla.width}x${dimsTesla.height}`);
    }
    console.log('✓ Content items D, E, F successfully captured and verified! (Tesla 2048x1280 AVIF -> JPEG 020.jpg)');

    // Clean up test files
    try {
      if (fs.existsSync(diskPath011)) fs.unlinkSync(diskPath011);
      if (fs.existsSync(diskPath012)) fs.unlinkSync(diskPath012);
      if (fs.existsSync(diskPath013)) fs.unlinkSync(diskPath013);
      if (fs.existsSync(diskPath019)) fs.unlinkSync(diskPath019);
      if (fs.existsSync(diskPath020)) fs.unlinkSync(diskPath020);
      if (fs.existsSync(diskPath021)) fs.unlinkSync(diskPath021);
      const projDir = path.join(userDownloadsDir, 'DU_AN_MONO');
      if (fs.existsSync(projDir)) fs.rmdirSync(projDir);
    } catch {}

    console.log('\n===============================================================');
    console.log('V1.3.1 REAL CHROMIUM QA SUITE COMPLETED: 100% PASS');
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

runV131RealVerification().catch((err) => {
  console.error('Fatal Verification Error:', err);
  process.exit(1);
});
