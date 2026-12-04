import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BROWSER_PATH = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const EXTENSION_DIST = path.resolve('dist');

const PNG_BUFFER = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JPG_BUFFER = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const WEBP_BUFFER = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
const BIN_BUFFER = Buffer.from([0x00, 0x01, 0x02, 0x03]);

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

      if (url.pathname === '/image-known.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': JPG_BUFFER.length });
        res.end(JPG_BUFFER);
        return;
      }

      if (url.pathname === '/image-known.png') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG_BUFFER.length });
        res.end(PNG_BUFFER);
        return;
      }

      if (url.pathname.startsWith('/dyn-webp-')) {
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': WEBP_BUFFER.length });
        res.end(WEBP_BUFFER);
        return;
      }

      if (url.pathname.startsWith('/dyn-png-')) {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG_BUFFER.length });
        res.end(PNG_BUFFER);
        return;
      }

      if (url.pathname.startsWith('/dyn-jpg-')) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': JPG_BUFFER.length });
        res.end(JPG_BUFFER);
        return;
      }

      if (url.pathname === '/dyn-bin-unknown') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': BIN_BUFFER.length });
        res.end(BIN_BUFFER);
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
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(err);
      this.ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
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

async function runP103TargetedVerification() {
  console.log('===============================================================');
  console.log('STARTING TARGETED P1-03 ON-DETERMINING-FILENAME VERIFICATION');
  console.log('===============================================================');

  const { server, port } = await createTestServer();
  const testServerUrl = `http://127.0.0.1:${port}`;
  console.log(`Test server active: ${testServerUrl}`);

  const tempProfileDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'p103-prof-')));
  const tempExtDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'p103-ext-')));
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

  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  const popupTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(popupUrl)}`, { method: 'PUT' });
  const popupTab = await popupTabRes.json();
  const popupCdp = new CDPClient(popupTab.webSocketDebuggerUrl);
  await popupCdp.connect();
  await popupCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 800));

  const triggerDownload = async (url) => {
    return await popupCdp.eval(`(async () => {
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'DOWNLOAD_IMAGE', url: '${url}' }, resolve);
      });
    })()`);
  };

  // =========================================================================
  // Test 1: Forced Race B Demonstration & Token Correlation
  // =========================================================================
  console.log('\n--- Test 1: Pre-Download Correlation Token under Extensionless Request ---');
  await popupCdp.eval(`(async () => {
    document.getElementById('btn-show-new-project').click();
    document.getElementById('new-project-name').value = 'PROJ_ALPHA';
    document.getElementById('btn-create-project').click();
    await new Promise(r => setTimeout(r, 600));
  })()`);

  const resAlpha1 = await triggerDownload(`${testServerUrl}/dyn-webp-1`);
  console.log('Extensionless WebP download result:', resAlpha1);
  if (!resAlpha1.success) {
    throw new Error('Extensionless download failed');
  }
  await new Promise((r) => setTimeout(r, 1500));

  // Check actual downloaded item in Chrome
  const dlAlphaItem = await swCdp.eval(`(async () => {
    const [item] = await chrome.downloads.search({ id: ${resAlpha1.downloadId} });
    return { id: item.id, filename: item.filename, mime: item.mime, state: item.state };
  })()`);
  console.log('Chrome download record on disk:', dlAlphaItem);

  if (!dlAlphaItem.filename.endsWith('PROJ_ALPHA\\001.webp') && !dlAlphaItem.filename.endsWith('PROJ_ALPHA/001.webp')) {
    throw new Error(`Expected filename to end with PROJ_ALPHA/001.webp, got ${dlAlphaItem.filename}`);
  }
  if (dlAlphaItem.filename.includes('__oig_')) {
    throw new Error('Provisional token leaked into final filename!');
  }

  // =========================================================================
  // Test 2: 10 Rapid Extensionless Downloads Across Two Projects
  // =========================================================================
  console.log('\n--- Test 2: 10 Rapid Extensionless Downloads Across 2 Projects ---');
  await popupCdp.eval(`(async () => {
    document.getElementById('btn-show-new-project').click();
    document.getElementById('new-project-name').value = 'PROJ_BETA';
    document.getElementById('btn-create-project').click();
    await new Promise(r => setTimeout(r, 600));
  })()`);

  // Switch between PROJ_ALPHA and PROJ_BETA while firing 10 rapid extensionless downloads
  const rapidRequests = [
    { proj: 'PROJ_ALPHA', url: `${testServerUrl}/dyn-webp-2` },
    { proj: 'PROJ_BETA',  url: `${testServerUrl}/dyn-png-1` },
    { proj: 'PROJ_ALPHA', url: `${testServerUrl}/dyn-jpg-1` },
    { proj: 'PROJ_BETA',  url: `${testServerUrl}/dyn-webp-3` },
    { proj: 'PROJ_ALPHA', url: `${testServerUrl}/dyn-png-2` },
    { proj: 'PROJ_BETA',  url: `${testServerUrl}/dyn-jpg-2` },
    { proj: 'PROJ_ALPHA', url: `${testServerUrl}/dyn-webp-4` },
    { proj: 'PROJ_BETA',  url: `${testServerUrl}/dyn-png-3` },
    { proj: 'PROJ_ALPHA', url: `${testServerUrl}/dyn-jpg-3` },
    { proj: 'PROJ_BETA',  url: `${testServerUrl}/dyn-webp-5` },
  ];

  const rapidResults = [];
  for (const req of rapidRequests) {
    await swCdp.eval(`chrome.storage.local.set({ currentProjectId: '${req.proj}' })`);
    const res = await triggerDownload(req.url);
    rapidResults.push({ ...req, downloadId: res.downloadId, filename: res.filename });
  }

  console.log('10 Rapid downloads triggered:');
  for (const r of rapidResults) {
    console.log(` - [${r.proj}] ${r.filename} (downloadId: ${r.downloadId})`);
  }

  await new Promise((r) => setTimeout(r, 3000));

  // Inspect all 10 downloads from Chrome history
  const allHistory = await swCdp.eval(`(async () => {
    const items = await chrome.downloads.search({});
    return items.map(d => ({ id: d.id, filename: d.filename, mime: d.mime, state: d.state }));
  })()`);

  console.log('\nVerified Chrome Downloads History:');
  for (const h of allHistory) {
    console.log(` - [${h.state}] ${h.filename} (${h.mime})`);
    if (h.filename.includes('__oig_')) {
      throw new Error(`Provisional token leaked into final filename: ${h.filename}`);
    }
  }

  // =========================================================================
  // Test 3: Identical URL Concurrency with preventDuplicates = false
  // =========================================================================
  console.log('\n--- Test 3: Identical URL Concurrency (preventDuplicates = false) ---');
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s.settings, preventDuplicates: false }, currentProjectId: 'PROJ_ALPHA' });
  })()`);

  const sameExtUrl = `${testServerUrl}/dyn-webp-same`;
  const [c1, c2, c3] = await Promise.all([
    triggerDownload(sameExtUrl),
    triggerDownload(sameExtUrl),
    triggerDownload(sameExtUrl),
  ]);

  console.log('Concurrent identical URL results:', [c1.filename, c2.filename, c3.filename]);
  if (!c1.success || !c2.success || !c3.success) {
    throw new Error('Concurrent identical URL downloads failed');
  }
  if (c1.filename === c2.filename || c2.filename === c3.filename) {
    throw new Error('Concurrent identical URL downloads collided on filename stem');
  }
  await new Promise((r) => setTimeout(r, 2000));

  // =========================================================================
  // Test 4: Known Extension Regression
  // =========================================================================
  console.log('\n--- Test 4: Known Extension Downloads Regression ---');
  const knownJpg = await triggerDownload(`${testServerUrl}/image-known.jpg`);
  const knownPng = await triggerDownload(`${testServerUrl}/image-known.png`);
  console.log('Known extension results:', [knownJpg.filename, knownPng.filename]);
  if (!knownJpg.filename.endsWith('.jpg') || !knownPng.filename.endsWith('.png')) {
    throw new Error('Known extension filename corrupted');
  }
  await new Promise((r) => setTimeout(r, 1500));

  // =========================================================================
  // Test 5: Unknown MIME (No Fake .jpg fallback)
  // =========================================================================
  console.log('\n--- Test 5: Unknown MIME (No fake .jpg fallback) ---');
  const unknownMimeRes = await triggerDownload(`${testServerUrl}/dyn-bin-unknown`);
  console.log('Unknown MIME download result:', unknownMimeRes);
  await new Promise((r) => setTimeout(r, 1500));

  const unknownHistory = await swCdp.eval(`(async () => {
    const [item] = await chrome.downloads.search({ id: ${unknownMimeRes.downloadId} });
    return { id: item.id, filename: item.filename, mime: item.mime };
  })()`);
  console.log('Unknown MIME history item:', unknownHistory);

  if (unknownHistory.filename.endsWith('.jpg')) {
    throw new Error('Unknown MIME was incorrectly given a fake .jpg extension!');
  }

  console.log('\n===============================================================');
  console.log('TARGETED P1-03 VERIFICATION PASSED (100%)');
  console.log('===============================================================');

  // Clean up
  popupCdp.close();
  swCdp.close();
  browserProcess.kill();
  server.close();
}

runP103TargetedVerification().catch((err) => {
  console.error('P1-03 Targeted Verification Failed:', err);
  process.exit(1);
});
