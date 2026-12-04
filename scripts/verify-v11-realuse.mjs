import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BROWSER_PATH = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

import zlib from 'node:zlib';

const EXTENSION_DIST = path.resolve('dist');

function createPngBuffer(width, height) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 6;
  const ihdrChunk = createPngChunk('IHDR', ihdrData);
  const rawScanlineLen = 1 + width * 4;
  const rawData = Buffer.alloc(height * rawScanlineLen);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * rawScanlineLen;
    rawData[rowOffset] = 0;
    for (let x = 0; x < width; x++) {
      const pxOffset = rowOffset + 1 + x * 4;
      rawData[pxOffset] = (x * 255) / width;
      rawData[pxOffset + 1] = (y * 255) / height;
      rawData[pxOffset + 2] = 200;
      rawData[pxOffset + 3] = 255;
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

const CRC_TABLE = new Int32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c;
}

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

const PNG_24x24 = createPngBuffer(24, 24);
const PNG_150x110 = createPngBuffer(150, 110);
const PNG_800x600 = createPngBuffer(800, 600);

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirSync(srcPath, destPath);
    else fs.copyFileSync(srcPath, destPath);
  }
}

function createTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', `http://${req.headers.host}`);

      if (url.pathname === '/icon-keyboard.png' || url.pathname === '/icon-btn.png') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG_24x24.length });
        res.end(PNG_24x24);
        return;
      }

      if (url.pathname === '/encrypted-thumb.jpg' || url.pathname === '/thumb.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG_150x110.length });
        res.end(PNG_150x110);
        return;
      }

      if (url.pathname === '/highres-original-cat.jpg' || url.pathname === '/full-gallery-photo.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG_800x600.length });
        res.end(PNG_800x600);
        return;
      }

      // Google Images Search Simulation Page
      if (url.pathname === '/search') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html>
<html>
<head><title>Google Images Mock</title></head>
<body style="padding: 20px;">
  <!-- Google Header & UI Icons -->
  <header>
    <img id="img-keyboard-icon" src="/icon-keyboard.png" width="24" height="24" alt="Keyboard" />
    <button id="btn-search-icon">
      <img id="img-btn-icon" src="/icon-btn.png" width="18" height="18" alt="Search" />
      <span>Search</span>
    </button>
  </header>

  <!-- Google Search Result Grid -->
  <main id="search-grid" style="margin-top: 20px;">
    <div id="grid-item-0" data-ri="0" style="display:inline-block; border:1px solid #ccc; padding:5px; cursor:pointer;">
      <img id="google-thumb-0" src="/encrypted-thumb.jpg" width="150" height="110" alt="Cat Thumbnail" />
    </div>

    <!-- Normal Direct Linked Gallery Photo -->
    <div id="gallery-box" style="margin-top: 20px;">
      <a id="gallery-anchor" href="/full-gallery-photo.jpg">
        <img id="gallery-thumb" src="/thumb.jpg" width="300" height="200" alt="Gallery Photo" />
      </a>
    </div>
  </main>

  <!-- Google Side/Modal Preview Panel (Populated on click) -->
  <div id="preview-panel" jsname="kn3ccd" style="margin-top: 30px; padding: 15px; border: 2px solid #2563eb; display: none;">
    <h3>Preview Panel</h3>
    <img id="google-large-preview" src="" width="800" height="600" alt="Large Preview" />
  </div>

  <script>
    // Simulate Google thumbnail click handler: opens preview panel and loads 1600x1200 high-res image
    document.getElementById('grid-item-0').addEventListener('click', function(e) {
      const panel = document.getElementById('preview-panel');
      panel.style.display = 'block';
      const previewImg = document.getElementById('google-large-preview');
      // Initially show thumbnail, then simulate original image load in 100ms
      previewImg.src = '/encrypted-thumb.jpg';
      setTimeout(() => {
        previewImg.src = '/highres-original-cat.jpg';
      }, 100);
    });
  </script>
</body>
</html>`);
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

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 1;
    this.callbacks = new Map();
    this.eventListeners = [];
  }

  onEvent(fn) {
    this.eventListeners.push(fn);
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(err);
      this.ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        for (const fn of this.eventListeners) {
          fn(msg);
        }
        if (msg.id && this.callbacks.has(msg.id)) {
          const { res, rej } = this.callbacks.get(msg.id);
          this.callbacks.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else if (msg.result?.exceptionDetails) {
            rej(new Error(msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text));
          } else {
            res(msg.result);
          }
        }
      };
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return res.result?.value;
  }

  async send(method, params = {}) {
    return new Promise((res, rej) => {
      const reqId = this.id++;
      this.callbacks.set(reqId, { res, rej });
      this.ws.send(JSON.stringify({ id: reqId, method, params }));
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

async function runV11RealUseVerification() {
  console.log('===============================================================');
  console.log('STARTING V1.1 REAL-USE BROWSER VERIFICATION SUITE');
  console.log('===============================================================');

  const { server, port } = await createTestServer();
  const testServerUrl = `http://127.0.0.1:${port}`;
  console.log(`Test server: ${testServerUrl}`);

  const tempProfileDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'v11-prof-')));
  const tempExtDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'v11-ext-')));
  copyDirSync(EXTENSION_DIST, tempExtDir);

  const downloadsDir = path.join(tempProfileDir, 'Downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.writeFileSync(path.join(tempProfileDir, 'First Run'), '');

  const browserArgs = [
    `--load-extension=${tempExtDir}`,
    '--remote-debugging-port=9222',
    '--remote-allow-origins=*',
    `--user-data-dir=${tempProfileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];

  const browserProcess = spawn(BROWSER_PATH, browserArgs);

  let targets = null;
  for (let i = 0; i < 30; i++) {
    try {
      await new Promise((r) => setTimeout(r, 500));
      const res = await fetch('http://127.0.0.1:9222/json');
      if (res.ok) {
        targets = await res.json();
        const sw = targets.find((t) => t.type === 'service_worker' && t.url.includes('background.js'));
        if (sw) break;
      }
    } catch {}
  }

  if (!targets) throw new Error('Chromium failed to launch');

  const swTarget = targets.find((t) => t.type === 'service_worker' && t.url.includes('background.js'));
  const extensionId = new URL(swTarget.url).hostname;
  console.log(`✓ Chromium connected! Service Worker: ${swTarget.id} (Ext ID: ${extensionId})`);

  const swCdp = new CDPClient(swTarget.webSocketDebuggerUrl);
  await swCdp.connect();
  await swCdp.send('Runtime.enable');
  await swCdp.send('Runtime.addBinding', { name: 'swLog' }).catch(() => {});

  swCdp.onEvent((m) => {
    if (m.method === 'Runtime.consoleAPICalled') {
      console.log('[SW Console]', ...m.params.args.map(a => a.value));
    }
  });

  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  const popupTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(popupUrl)}`, { method: 'PUT' });
  const popupTab = await popupTabRes.json();
  const popupCdp = new CDPClient(popupTab.webSocketDebuggerUrl);
  await popupCdp.connect();
  await popupCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 800));

  // --- 1. Camera Icons Existence & Manifest Audit ---
  console.log('\n--- 1. Camera Icon Files & Manifest Audit ---');
  const iconFiles = ['icon16.png', 'icon32.png', 'icon48.png', 'icon128.png'];
  for (const f of iconFiles) {
    const p = path.join(EXTENSION_DIST, 'icons', f);
    if (!fs.existsSync(p) || fs.statSync(p).size < 50) {
      throw new Error(`Icon file missing or empty: ${f}`);
    }
    console.log(`✓ ${f} verified (${fs.statSync(p).size} bytes)`);
  }

  // --- 2. Vietnamese UI Strings in Popup ---
  console.log('\n--- 2. Vietnamese UI Strings in Popup ---');
  const uiStrings = await popupCdp.eval(`({
    title: document.querySelector('.popup-title').textContent.trim(),
    captureLabel: document.querySelector('.control-label.font-bold').textContent.trim(),
    captureText: document.getElementById('capture-mode-text').textContent.trim(),
    projectLabel: document.querySelector('label[for="project-select"]').textContent.trim(),
    emptyOptText: document.querySelector('#project-select option').textContent.trim(),
    btnNewText: document.getElementById('btn-show-new-project').textContent.trim(),
    counterLabel: document.querySelector('label[for="next-counter-input"]').textContent.trim(),
    settingsSummary: document.getElementById('advanced-settings-summary').textContent.trim(),
    shortcutHint: document.querySelector('.shortcut-hint').textContent.trim(),
  })`);
  console.log('Popup Vietnamese UI Strings:', uiStrings);

  if (
    uiStrings.title !== 'TẢI ẢNH MỘT CHẠM' ||
    uiStrings.captureLabel !== 'Chế độ tải nhanh' ||
    uiStrings.captureText !== 'TẮT' ||
    uiStrings.projectLabel !== 'Dự án' ||
    uiStrings.emptyOptText !== '(Chưa có dự án)' ||
    uiStrings.btnNewText !== '+ Dự án mới' ||
    uiStrings.counterLabel !== 'Số tiếp theo' ||
    !uiStrings.shortcutHint.includes('Phím tắt:')
  ) {
    throw new Error('Popup UI contains non-Vietnamese or mismatched strings!');
  }
  console.log('✓ All Popup visible strings correctly localized to Vietnamese!');

  // Create Project in Vietnamese UI
  await popupCdp.eval(`(async () => {
    document.getElementById('btn-show-new-project').click();
    document.getElementById('new-project-name').value = 'DU_AN_V11';
    document.getElementById('btn-create-project').click();
    await new Promise(r => setTimeout(r, 600));
  })()`);

  // Enable Capture Mode
  await popupCdp.eval(`(async () => {
    document.getElementById('capture-mode-toggle').click();
    await new Promise(r => setTimeout(r, 600));
  })()`);

  // --- 3. Open Test Page & Test UI Icon Rejection ---
  console.log('\n--- 3. In-Page UI Icon Rejection Test ---');
  const searchPageUrl = `${testServerUrl}/search?q=cats&udm=2`;
  const pageTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(searchPageUrl)}`, { method: 'PUT' });
  const pageTab = await pageTabRes.json();
  const pageCdp = new CDPClient(pageTab.webSocketDebuggerUrl);
  await pageCdp.connect();
  await pageCdp.send('Runtime.enable');
  await pageCdp.send('Page.enable');
  pageCdp.onEvent((m) => {
    if (m.method === 'Runtime.consoleAPICalled') {
      console.log('[Page Console]', ...m.params.args.map(a => a.value));
    }
  });
  await new Promise((r) => setTimeout(r, 1200));

  // Hover over keyboard icon (24x24) -> Shadow DOM hover box must be display: none
  await pageCdp.eval(`(async () => {
    const icon = document.getElementById('img-keyboard-icon');
    icon.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
  })()`);

  const hoverStateIcon = await pageCdp.eval(`(async () => {
    const host = document.getElementById('one-click-image-grabber-root');
    if (!host || !host.shadowRoot) return 'no-host';
    const box = host.shadowRoot.querySelector('.hover-box');
    return box ? box.style.display : 'none';
  })()`);
  console.log('Hover state on 24x24 keyboard icon:', hoverStateIcon);
  if (hoverStateIcon === 'block') {
    throw new Error('Keyboard icon was incorrectly highlighted!');
  }
  console.log('✓ UI keyboard icon correctly ignored (no hover highlight)');

  // Hover over button icon -> Shadow DOM hover box must be display: none
  await pageCdp.eval(`(async () => {
    const btnIcon = document.getElementById('img-btn-icon');
    btnIcon.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
  })()`);

  const hoverStateBtn = await pageCdp.eval(`(async () => {
    const host = document.getElementById('one-click-image-grabber-root');
    if (!host || !host.shadowRoot) return 'no-host';
    const box = host.shadowRoot.querySelector('.hover-box');
    return box ? box.style.display : 'none';
  })()`);
  console.log('Hover state on button icon:', hoverStateBtn);
  if (hoverStateBtn === 'block') {
    throw new Error('Button icon was incorrectly highlighted!');
  }
  console.log('✓ Button UI icon correctly ignored (no hover highlight)');

  // Hover over Google search thumbnail -> Shadow DOM hover box MUST be display: block
  await pageCdp.eval(`(async () => {
    const thumb = document.getElementById('google-thumb-0');
    thumb.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
  })()`);

  const hoverStateThumb = await pageCdp.eval(`(async () => {
    const host = document.getElementById('one-click-image-grabber-root');
    if (!host || !host.shadowRoot) return 'no-host';
    const box = host.shadowRoot.querySelector('.hover-box');
    return box ? box.style.display : 'none';
  })()`);
  console.log('Hover state on search thumbnail:', hoverStateThumb);
  if (hoverStateThumb !== 'block') {
    throw new Error('Search thumbnail was not highlighted!');
  }
  console.log('✓ Search thumbnail correctly highlighted for capture');

  // --- 4. Google Search Thumbnail Click -> Large Preview Automatic Capture ---
  console.log('\n--- 4. Google Thumbnail Click -> Large Preview Automatic Capture ---');
  // Click Google search thumbnail
  const clickDiag = await pageCdp.eval(`(async () => {
    const thumb = document.getElementById('google-thumb-0');
    thumb.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 1000));
    return {
      panelDisplay: document.getElementById('preview-panel').style.display,
      previewSrc: document.getElementById('google-large-preview').src,
    };
  })()`);
  console.log('Click diagnostics in page:', clickDiag);

  // Wait 1.5s for preview panel mutation and download initiation
  await new Promise((r) => setTimeout(r, 2000));

  // Check downloaded item in Chrome
  const dlHistory = await swCdp.eval(`(async () => {
    const items = await chrome.downloads.search({});
    return items.map(d => ({ id: d.id, url: d.url, filename: d.filename, state: d.state }));
  })()`);
  console.log('Downloads History after Google thumbnail click:', dlHistory);

  const googleDl = dlHistory.find(d => d.url.includes('highres-original-cat.jpg'));
  if (!googleDl) {
    throw new Error('Expected high-resolution preview image to be downloaded, but got: ' + JSON.stringify(dlHistory));
  }
  console.log('✓ Google high-res original preview image captured successfully! File:', googleDl.filename);

  // --- 5. Direct Linked High-Res Image in Gallery ---
  console.log('\n--- 5. Direct Linked High-Res Gallery Photo Capture ---');
  await pageCdp.eval(`(async () => {
    const galleryThumb = document.getElementById('gallery-thumb');
    galleryThumb.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  })()`);
  await new Promise((r) => setTimeout(r, 1500));

  const galleryHistory = await swCdp.eval(`(async () => {
    const items = await chrome.downloads.search({});
    return items.map(d => ({ id: d.id, url: d.url, filename: d.filename }));
  })()`);
  const galleryDl = galleryHistory.find(d => d.url.includes('full-gallery-photo.jpg'));
  if (!galleryDl) {
    throw new Error('Expected linked full-gallery-photo.jpg to be resolved from parent anchor href!');
  }
  console.log('✓ Direct linked gallery full-res image captured successfully! File:', galleryDl.filename);

  console.log('\n===============================================================');
  console.log('V1.1 REAL-USE VERIFICATION SUITE PASSED 100%');
  console.log('===============================================================');

  pageCdp.close();
  popupCdp.close();
  swCdp.close();
  browserProcess.kill();
  server.close();
}

runV11RealUseVerification().catch((err) => {
  console.error('V1.1 Real-Use Verification Failed:', err);
  process.exit(1);
});
