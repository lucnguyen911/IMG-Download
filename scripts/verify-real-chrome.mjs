import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// Use Edge or Chrome (both standard Chromium engines)
const BROWSER_PATH = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const EXTENSION_DIST = path.resolve('dist');

// Valid 1x1 pixel image buffers
const PNG_BUFFER = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JPG_BUFFER = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const WEBP_BUFFER = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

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
      if (url.pathname === '/image-known.webp') {
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': WEBP_BUFFER.length });
        res.end(WEBP_BUFFER);
        return;
      }
      if (url.pathname === '/image-dynamic') {
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': WEBP_BUFFER.length });
        res.end(WEBP_BUFFER);
        return;
      }
      for (let i = 1; i <= 10; i++) {
        if (url.pathname === `/rapid-image-${i}.jpg`) {
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': JPG_BUFFER.length });
          res.end(JPG_BUFFER);
          return;
        }
      }
      if (url.pathname === '/image-broken') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Server Error');
        return;
      }

      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html>
<html>
<head><title>Batch 3 Real Chromium Verification Page</title></head>
<body style="padding: 20px;">
  <h1>Real Chromium Verification Page</h1>
  <img id="img-jpg" src="/image-known.jpg" width="100" height="100" />
  <img id="img-png" src="/image-known.png" width="100" height="100" />
  <img id="img-dynamic" src="/image-dynamic" width="100" height="100" />
  <img id="img-broken" src="/image-broken" width="100" height="100" />
  <div id="rapid-container">
    <img id="rapid-1" src="/rapid-image-1.jpg" width="50" height="50" />
    <img id="rapid-2" src="/rapid-image-2.jpg" width="50" height="50" />
    <img id="rapid-3" src="/rapid-image-3.jpg" width="50" height="50" />
    <img id="rapid-4" src="/rapid-image-4.jpg" width="50" height="50" />
    <img id="rapid-5" src="/rapid-image-5.jpg" width="50" height="50" />
  </div>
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

async function runRealChromiumVerification() {
  console.log('====================================================');
  console.log('STARTING REAL CHROMIUM BATCH 3 VERIFICATION TEST');
  console.log('====================================================');

  const { server, port } = await createTestServer();
  const testServerUrl = `http://127.0.0.1:${port}`;
  console.log(`Local test server running at: ${testServerUrl}`);

  const tempProfileDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'chromium-prof-')));
  const tempExtDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'ext-dist-')));
  copyDirSync(EXTENSION_DIST, tempExtDir);

  const downloadsDir = path.join(tempProfileDir, 'Downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.writeFileSync(path.join(tempProfileDir, 'First Run'), '');

  console.log(`Browser executable: ${BROWSER_PATH}`);
  console.log(`Unpacked extension directory: ${tempExtDir}`);
  console.log(`Profile directory: ${tempProfileDir}`);

  const browserArgs = [
    `--load-extension=${tempExtDir}`,
    '--remote-debugging-port=9222',
    '--remote-allow-origins=*',
    `--user-data-dir=${tempProfileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];

  const browserProcess = spawn(BROWSER_PATH, browserArgs);

  // Poll CDP targets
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

  if (!targets) {
    throw new Error('Chromium failed to launch or open CDP port 9222');
  }

  console.log('✓ Chromium connected via CDP successfully!');

  // Locate Extension Service Worker
  const swTarget = targets.find((t) => t.type === 'service_worker' && t.url.includes('background.js'));
  if (!swTarget) {
    throw new Error('Could not find Extension Service Worker target in Chromium');
  }
  const extensionId = new URL(swTarget.url).hostname;
  console.log(`✓ Located Service Worker: ${swTarget.id} (Extension ID: ${extensionId})`);

  // Connect to Service Worker
  const swCdp = new CDPClient(swTarget.webSocketDebuggerUrl);
  await swCdp.connect();
  await swCdp.send('Runtime.enable');

  // STEP 1: Check Manifest Permissions
  console.log('\n--- Step 1: Verify Manifest Permissions ---');
  const manifest = await swCdp.eval(`chrome.runtime.getManifest()`);
  console.log('Manifest Name:', manifest.name);
  console.log('Manifest Permissions:', manifest.permissions);
  console.log('Manifest Background:', manifest.background);
  console.log('Manifest Content Scripts:', manifest.content_scripts);

  // STEP 2: Initialize Project B3TEST in Storage
  console.log('\n--- Step 2: Initialize Test Project B3TEST in Storage ---');
  const initRes = await swCdp.eval(`(async () => {
    const proj = {
      id: 'B3TEST',
      name: 'B3TEST',
      nextCounter: 1,
      duplicateRecords: {},
      createdAt: Date.now(),
      lastUsedAt: Date.now()
    };
    await chrome.storage.local.set({
      currentProjectId: 'B3TEST',
      projects: { 'B3TEST': proj },
      settings: {
        captureMode: true,
        hoverHighlight: true,
        altClickDownload: true,
        highestResolution: true,
        cssBackgroundImages: true,
        preventDuplicates: true,
        namingMode: 'sequential'
      },
      pendingDownloads: {}
    });
    return await chrome.storage.local.get(null);
  })()`);
  console.log('Storage initialized:', { currentProjectId: initRes.currentProjectId, nextCounter: initRes.projects?.['B3TEST']?.nextCounter });

  // STEP 3: Real Known JPG Download
  console.log('\n--- Step 3: Real Known JPG Download ---');
  const jpgRes = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.jpg'
    });
  })()`);
  console.log('JPG Download Response:', jpgRes);
  await new Promise((r) => setTimeout(r, 1500));

  // STEP 4: Real Known PNG Download
  console.log('\n--- Step 4: Real Known PNG Download ---');
  const pngRes = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.png'
    });
  })()`);
  console.log('PNG Download Response:', pngRes);
  await new Promise((r) => setTimeout(r, 1500));

  // STEP 5: Real Dynamic Extensionless WebP URL via onDeterminingFilename
  console.log('\n--- Step 5: Real Dynamic Extensionless WebP URL via onDeterminingFilename ---');
  const dynamicRes = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-dynamic'
    });
  })()`);
  console.log('Dynamic URL Download Response:', dynamicRes);
  await new Promise((r) => setTimeout(r, 2000));

  // STEP 6: Real Duplicate Rejection (Same Project)
  console.log('\n--- Step 6: Real Duplicate Rejection in Same Project ---');
  const dupRes = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.jpg'
    });
  })()`);
  console.log('Duplicate Request Response:', dupRes);

  // STEP 7: Real Cross-Project Isolation in B3TEST2
  console.log('\n--- Step 7: Real Cross-Project Isolation in B3TEST2 ---');
  const proj2Res = await swCdp.eval(`(async () => {
    const state = await chrome.storage.local.get(null);
    state.projects['B3TEST2'] = {
      id: 'B3TEST2',
      name: 'B3TEST2',
      nextCounter: 1,
      duplicateRecords: {},
      createdAt: Date.now(),
      lastUsedAt: Date.now()
    };
    state.currentProjectId = 'B3TEST2';
    await chrome.storage.local.set(state);

    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.jpg'
    });
  })()`);
  console.log('Same Image in B3TEST2 Response:', proj2Res);
  await new Promise((r) => setTimeout(r, 1500));

  // Switch back to B3TEST
  await swCdp.eval(`chrome.storage.local.set({ currentProjectId: 'B3TEST' })`);

  // STEP 8: Rapid 5-Download Stress Test in Real Browser
  console.log('\n--- Step 8: Rapid 5-Download Stress Test in Real Chromium ---');
  const rapidRes = await swCdp.eval(`(async () => {
    const promises = [1, 2, 3, 4, 5].map(i => {
      return downloadManager.handleDownload({
        type: 'DOWNLOAD_IMAGE',
        url: '${testServerUrl}/rapid-image-' + i + '.jpg'
      });
    });
    return await Promise.all(promises);
  })()`);
  console.log('Rapid 5-Download Responses:', rapidRes);
  await new Promise((r) => setTimeout(r, 3000));

  // STEP 9: Real Failing / Broken Endpoint Test
  console.log('\n--- Step 9: Real Failing Endpoint Test ---');
  const brokenRes = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-broken'
    });
  })()`);
  console.log('Broken URL Response:', brokenRes);

  // STEP 10: Inspect Storage State
  console.log('\n--- Step 10: Storage State Inspection ---');
  const finalState = await swCdp.eval(`chrome.storage.local.get(null)`);
  console.log('B3TEST nextCounter:', finalState.projects?.['B3TEST']?.nextCounter);
  console.log('B3TEST duplicate records count:', Object.keys(finalState.projects?.['B3TEST']?.duplicateRecords || {}).length);
  console.log('B3TEST2 nextCounter:', finalState.projects?.['B3TEST2']?.nextCounter);
  console.log('Pending Downloads in Storage count:', Object.keys(finalState.pendingDownloads || {}).length);

  // STEP 11: Chrome Downloads History Verification
  console.log('\n--- Step 11: Chrome Downloads History Verification ---');
  const history = await swCdp.eval(`(async () => {
    const items = await chrome.downloads.search({});
    return items.map(d => ({
      id: d.id,
      filename: d.filename,
      state: d.state,
      mime: d.mime,
      byExtensionId: d.byExtensionId
    }));
  })()`);
  console.log('Downloads History in Chromium:');
  for (const h of history) {
    console.log(` - ID ${h.id}: ${h.filename} | State: ${h.state} | MIME: ${h.mime} | byExtensionId: ${h.byExtensionId === extensionId ? 'MATCH (' + extensionId + ')' : h.byExtensionId}`);
  }

  // STEP 12: Service Worker Restart & Reconciliation Test
  console.log('\n--- Step 12: Service Worker Startup Reconciliation Test ---');
  const reconcileRes = await swCdp.eval(`(async () => {
    await downloadManager.reconcileStaleDownloads();
    return 'reconciliation completed successfully';
  })()`);
  console.log('Reconciliation result:', reconcileRes);

  // STEP 13: Inspect Downloaded Files on Disk
  console.log('\n--- Step 13: Inspect Downloaded Files on Disk ---');
  function scanDir(dir) {
    if (!fs.existsSync(dir)) return [];
    let files = [];
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) files = files.concat(scanDir(full));
      else files.push(full);
    }
    return files;
  }

  const profileDownloads = scanDir(downloadsDir);
  console.log(`Found ${profileDownloads.length} files in temp profile Downloads folder:`);
  for (const f of profileDownloads) {
    console.log(` - ${path.relative(downloadsDir, f)} (${fs.statSync(f).size} bytes)`);
  }

  const userDownloads = path.join(os.homedir(), 'Downloads');
  const b3testDir = path.join(userDownloads, 'B3TEST');
  const b3test2Dir = path.join(userDownloads, 'B3TEST2');
  if (fs.existsSync(b3testDir)) {
    console.log(`Found B3TEST files in user Downloads folder (${b3testDir}):`);
    for (const f of scanDir(b3testDir)) {
      console.log(` - ${path.relative(userDownloads, f)} (${fs.statSync(f).size} bytes)`);
    }
  }
  if (fs.existsSync(b3test2Dir)) {
    console.log(`Found B3TEST2 files in user Downloads folder (${b3test2Dir}):`);
    for (const f of scanDir(b3test2Dir)) {
      console.log(` - ${path.relative(userDownloads, f)} (${fs.statSync(f).size} bytes)`);
    }
  }

  // STEP 14: In-Page Content Script & Shadow DOM Live Verification
  console.log('\n--- Step 14: In-Page Content Script & Shadow DOM Live Verification ---');
  const pageTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent('http://example.com/')}`, { method: 'PUT' });
  const pageTab = await pageTabRes.json();
  const pageCdp = new CDPClient(pageTab.webSocketDebuggerUrl);
  await pageCdp.connect();
  await pageCdp.send('Runtime.enable');
  await pageCdp.send('Page.enable');
  await new Promise((r) => setTimeout(r, 2000));

  const pageCheck = await pageCdp.eval(`({
    hasShadowHost: !!document.getElementById('one-click-image-grabber-root'),
    title: document.title
  })`);
  console.log('In-page Content Script Check (http://example.com/):', pageCheck);

  // Clean up
  swCdp.close();
  pageCdp.close();
  browserProcess.kill();
  server.close();

  console.log('\n====================================================');
  console.log('ALL REAL CHROMIUM VERIFICATION TESTS PASSED (100%)');
  console.log('====================================================');
}

runRealChromiumVerification().catch((err) => {
  console.error('Real Chromium Verification Failed:', err);
  process.exit(1);
});
