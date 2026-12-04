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

function createPngBuffer(width, height) {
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
      row[idx] = 40; row[idx + 1] = 120; row[idx + 2] = 220; row[idx + 3] = 255;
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

function getJpegDimensions(buffer) {
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw new Error('Not a valid JPEG buffer');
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
  throw new Error('SOF marker not found');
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

      if (urlPath.startsWith('/img-') && urlPath.endsWith('.jpg')) {
        const buf = createJpegBuffer(1200, 800);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length });
        res.end(buf);
        return;
      }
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

      if (urlPath === '/' || urlPath === '/interaction-test.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        let imagesHtml = '';
        for (let i = 1; i <= 25; i++) {
          imagesHtml += `
            <div class="card" id="card-${i}" style="margin: 10px; display: inline-block;">
              <a href="#link-${i}" id="link-${i}">
                <img id="img-${i}" src="/img-${i}.jpg" width="200" height="150" alt="Image ${i}" style="display:block;" />
              </a>
            </div>
          `;
        }

        res.end(`
          <!DOCTYPE html>
          <html>
          <head>
            <title>Interaction Semantics Test Page</title>
            <style>
              body { font-family: sans-serif; padding: 20px; }
              .icon-box { margin-bottom: 20px; }
            </style>
          </head>
          <body>
            <h1>Final Alt+Click Interaction Test</h1>

            <div class="icon-box">
              <img id="icon-20" src="/icon-20.png" srcset="/icon-40.png 2x" width="20" height="20" alt="Tiny Icon" />
              <button id="btn-keyboard"><img id="icon-btn" src="/icon-20.png" width="24" height="24" /><span>Phím</span></button>
              <div role="toolbar"><img id="icon-tool" src="/icon-40.png" width="48" height="48" /></div>
            </div>

            <div id="tesla-box" style="margin-bottom: 20px;">
              <picture id="tesla-picture">
                <source type="image/avif" media="(min-width: 1024px)" srcset="/tesla-desktop-2048.avif 2048w" />
                <source type="image/webp" media="(max-width: 767px)" srcset="/tesla-mobile-780.webp 780w" />
                <img id="tesla-hero-img" src="/tesla-mobile-780.webp" alt="Tesla Semi" style="width:780px; height:400px;" />
              </picture>
            </div>

            <div id="grid-container">
              ${imagesHtml}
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

async function runInteractionRealVerification() {
  console.log('===============================================================');
  console.log('STARTING ALT+CLICK ONLY INTERACTION UX REAL CHROMIUM AUDIT');
  console.log('===============================================================');

  const { server, port } = await createTestServer();
  const baseUrl = `http://127.0.0.1:${port}`;

  const tempExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ux-ext-'));
  copyDirSync(EXTENSION_DIST, tempExtDir);

  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ux-prof-'));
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

  // Open Popup page
  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  const popupTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(popupUrl)}`, { method: 'PUT' });
  const popupTab = await popupTabRes.json();
  const popupCdp = new CdpClient(popupTab.webSocketDebuggerUrl);
  await popupCdp.connect();
  await popupCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 600));

  // Initialize Project
  await popupCdp.send('Runtime.evaluate', {
    expression: `(async () => {
      document.getElementById('btn-show-new-project').click();
      document.getElementById('new-project-name').value = 'UX_PROJECT';
      document.getElementById('btn-create-project').click();
      await new Promise(r => setTimeout(r, 600));
      // Ensure captureMode is enabled (BẬT)
      const state = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...state.settings, captureMode: true, preventDuplicates: false } });
    })()`,
    awaitPromise: true,
  });
  await new Promise((r) => setTimeout(r, 600));

  // Open Test Page
  const testPageUrl = `${baseUrl}/interaction-test.html`;
  const testTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(testPageUrl)}`, { method: 'PUT' });
  const testTab = await testTabRes.json();
  const testCdp = new CdpClient(testTab.webSocketDebuggerUrl);
  await testCdp.connect();
  await testCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 1200));

  try {
    // =========================================================================
    // 1. TEST A: 20 Normal Left Clicks while Extension is Enabled (BẬT)
    // =========================================================================
    console.log('\n--- 1. Testing 20 Normal Left Clicks with Extension Enabled ---');
    const stateBefore20 = await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    });
    const counterBefore20 = stateBefore20.result.value.projects['UX_PROJECT'].nextCounter;

    for (let i = 1; i <= 20; i++) {
      await testCdp.send('Runtime.evaluate', {
        expression: `document.getElementById('img-${i}').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, altKey: false }))`,
      });
    }
    await new Promise((r) => setTimeout(r, 1200));

    const stateAfter20Normal = await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    });
    const counterAfter20Normal = stateAfter20Normal.result.value.projects['UX_PROJECT'].nextCounter;
    console.log(`Counter before 20 normal clicks: ${counterBefore20}, after: ${counterAfter20Normal}`);

    if (counterAfter20Normal !== counterBefore20) {
      throw new Error(`Normal click caused an extension download! Counter changed to ${counterAfter20Normal}`);
    }
    console.log('✓ TEST A PASS: 20 Normal Clicks generated exactly 0 extension downloads!');

    // =========================================================================
    // 2. TEST B: 20 Alt + Left Clicks on Content Images (First-Attempt Sensitivity)
    // =========================================================================
    console.log('\n--- 2. Testing 20 Alt + Left Clicks (Target: 20/20 Successful Downloads) ---');
    for (let i = 1; i <= 20; i++) {
      await testCdp.send('Runtime.evaluate', {
        expression: `document.getElementById('img-${i}').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, altKey: true }))`,
      });
      await new Promise((r) => setTimeout(r, 150));
    }
    await new Promise((r) => setTimeout(r, 2500));

    const stateAfter20Alt = await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    });
    const counterAfter20Alt = stateAfter20Alt.result.value.projects['UX_PROJECT'].nextCounter;
    console.log(`Counter after 20 Alt+Clicks: ${counterAfter20Alt} (expected ${counterBefore20 + 20})`);

    if (counterAfter20Alt !== counterBefore20 + 20) {
      throw new Error(`Expected counter to be ${counterBefore20 + 20}, got ${counterAfter20Alt}`);
    }
    console.log('✓ TEST B PASS: 20/20 Alt+Clicks successfully captured on first attempt!');

    // =========================================================================
    // 3. TEST C: Extension Disabled (TẮT) -> Alt+Click Does Nothing
    // =========================================================================
    console.log('\n--- 3. Testing Extension Disabled State (TẮT) ---');
    // Disable captureMode
    await popupCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const state = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...state.settings, captureMode: false } });
      })()`,
      awaitPromise: true,
    });
    await new Promise((r) => setTimeout(r, 400));

    const counterBeforeDisabledAlt = counterAfter20Alt;
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('img-21').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 1000));

    const stateAfterDisabledAlt = await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    });
    const counterAfterDisabledAlt = stateAfterDisabledAlt.result.value.projects['UX_PROJECT'].nextCounter;
    console.log(`Counter after Alt+Click while Disabled: ${counterAfterDisabledAlt} (expected unchanged ${counterBeforeDisabledAlt})`);

    if (counterAfterDisabledAlt !== counterBeforeDisabledAlt) {
      throw new Error(`Alt+Click triggered a download while extension was disabled!`);
    }
    console.log('✓ TEST C PASS: Disabled extension ignores Alt+Click completely.');

    // Re-enable extension (BẬT)
    await popupCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const state = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...state.settings, captureMode: true } });
      })()`,
      awaitPromise: true,
    });
    await new Promise((r) => setTimeout(r, 400));

    // =========================================================================
    // 4. TEST D: Hover UI & Keyboard State (Alt Keydown / Keyup / Blur)
    // =========================================================================
    console.log('\n--- 4. Testing Hover UX & Keyboard State ---');
    // Move mouse over img-22 without Alt
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('img-22').dispatchEvent(new MouseEvent('mouseover', { bubbles: true, altKey: false }))`,
    });
    await new Promise((r) => setTimeout(r, 200));

    const isHoverVisibleNoAlt = await testCdp.send('Runtime.evaluate', {
      expression: `Boolean(
        document.getElementById('one-click-image-grabber-root')?.shadowRoot?.querySelector('.hover-box') &&
        document.getElementById('one-click-image-grabber-root').shadowRoot.querySelector('.hover-box').style.display !== 'none'
      )`,
      returnByValue: true,
    });
    console.log(`Hover outline visible without Alt: ${isHoverVisibleNoAlt.result.value} (expected false)`);
    if (isHoverVisibleNoAlt.result.value) {
      throw new Error('Hover outline appeared when Alt was NOT pressed!');
    }

    // Move mouse with Alt pressed over img-22
    await testCdp.send('Runtime.evaluate', {
      expression: `
        document.getElementById('img-22').dispatchEvent(new MouseEvent('mouseover', { bubbles: true, altKey: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true, bubbles: true }));
      `,
    });
    await new Promise((r) => setTimeout(r, 300));

    const isHoverVisibleWithAlt = await testCdp.send('Runtime.evaluate', {
      expression: `Boolean(
        document.getElementById('one-click-image-grabber-root')?.shadowRoot?.querySelector('.hover-box') &&
        document.getElementById('one-click-image-grabber-root').shadowRoot.querySelector('.hover-box').style.display !== 'none'
      )`,
      returnByValue: true,
    });
    console.log(`Hover outline visible with Alt pressed: ${isHoverVisibleWithAlt.result.value} (expected true)`);
    if (!isHoverVisibleWithAlt.result.value) {
      throw new Error('Hover outline did NOT appear when Alt was pressed over image!');
    }

    // Release Alt keyup
    await testCdp.send('Runtime.evaluate', {
      expression: `window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false, bubbles: true }))`,
    });
    await new Promise((r) => setTimeout(r, 200));

    const isHoverVisibleAfterKeyup = await testCdp.send('Runtime.evaluate', {
      expression: `Boolean(
        document.getElementById('one-click-image-grabber-root')?.shadowRoot?.querySelector('.hover-box') &&
        document.getElementById('one-click-image-grabber-root').shadowRoot.querySelector('.hover-box').style.display !== 'none'
      )`,
      returnByValue: true,
    });
    console.log(`Hover outline visible after Alt keyup: ${isHoverVisibleAfterKeyup.result.value} (expected false)`);
    if (isHoverVisibleAfterKeyup.result.value) {
      throw new Error('Hover outline did not disappear after Alt keyup!');
    }
    console.log('✓ TEST D PASS: Hover outline and badge appear strictly when Alt is held.');

    // =========================================================================
    // 5. TEST E: UI Icons & Buttons Ignored even on Alt+Click
    // =========================================================================
    console.log('\n--- 5. Testing UI Icons & Buttons on Alt+Click ---');
    const counterBeforeIcons = (await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    })).result.value.projects['UX_PROJECT'].nextCounter;

    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('icon-20').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, altKey: true }))`,
    });
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('icon-btn').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, altKey: true }))`,
    });
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('icon-tool').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 1000));

    const counterAfterIcons = (await swCdp.send('Runtime.evaluate', {
      expression: `chrome.storage.local.get(null)`,
      awaitPromise: true,
      returnByValue: true,
    })).result.value.projects['UX_PROJECT'].nextCounter;
    console.log(`Counter after Alt+Click on icons: ${counterAfterIcons} (expected unchanged ${counterBeforeIcons})`);

    if (counterAfterIcons !== counterBeforeIcons) {
      throw new Error('Alt+Click on UI icons triggered a download!');
    }
    console.log('✓ TEST E PASS: UI icons strictly ignored even on Alt+Click.');

    // =========================================================================
    // 6. TEST F: Tesla Responsive AVIF -> JPEG on Alt+Click
    // =========================================================================
    console.log('\n--- 6. Testing Tesla Responsive Hero on Alt+Click ---');
    await testCdp.send('Runtime.evaluate', {
      expression: `document.getElementById('tesla-hero-img').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, altKey: true }))`,
    });
    await new Promise((r) => setTimeout(r, 2000));

    const teslaFile = path.join(userDownloadsDir, 'UX_PROJECT', `0${counterBeforeIcons}.jpg`);
    const waitForFile = async (filePath, timeoutMs = 3000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (fs.existsSync(filePath)) return true;
        await new Promise((r) => setTimeout(r, 200));
      }
      return fs.existsSync(filePath);
    };
    await waitForFile(teslaFile);

    if (!fs.existsSync(teslaFile)) {
      throw new Error(`Tesla download file ${teslaFile} not found!`);
    }
    const teslaBytes = fs.readFileSync(teslaFile);
    const teslaDims = getJpegDimensions(teslaBytes);
    console.log(`Tesla download: ${teslaFile} -> Dimensions: ${teslaDims.width}x${teslaDims.height}`);

    if (teslaDims.width !== 2048 || teslaDims.height !== 1280) {
      throw new Error(`Expected 2048x1280 JPEG, got ${teslaDims.width}x${teslaDims.height}`);
    }
    console.log('✓ TEST F PASS: Tesla responsive AVIF 2048x1280 converted to JPEG on Alt+Click!');

    // Clean up test files
    try {
      const projDir = path.join(userDownloadsDir, 'UX_PROJECT');
      if (fs.existsSync(projDir)) {
        for (const f of fs.readdirSync(projDir)) {
          fs.unlinkSync(path.join(projDir, f));
        }
        fs.rmdirSync(projDir);
      }
    } catch {}

    console.log('\n===============================================================');
    console.log('ALT+CLICK ONLY INTERACTION UX AUDIT COMPLETED: 100% PASS');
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

runInteractionRealVerification().catch((err) => {
  console.error('Fatal Verification Error:', err);
  process.exit(1);
});
