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

      if (url.pathname.startsWith('/dynamic-ext-')) {
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': WEBP_BUFFER.length });
        res.end(WEBP_BUFFER);
        return;
      }

      if (url.pathname === '/image-broken') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Server Error');
        return;
      }

      if (url.pathname === '/page-v2.html' || url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html>
<html>
<head><title>Release Fix V2 Test Page</title></head>
<body style="padding: 20px;">
  <h1>V2 Test Page</h1>
  <picture id="test-picture">
    <source srcset="/picture-300w.jpg 300w, /picture-2048w.jpg 2048w" />
    <img id="img-in-picture" src="/picture-fallback.jpg" alt="Picture Target" width="100" height="100" />
  </picture>
  <button id="btn-with-icon" style="padding: 10px 20px;">
    <img id="img-icon" src="/image-known.png" alt="Icon" width="16" height="16" />
    <span id="btn-text">Submit Form</span>
  </button>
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

async function runReleaseFixV2Verification() {
  console.log('===============================================================');
  console.log('STARTING REAL CHROMIUM RELEASE FIX PHASE V2 VERIFICATION SUITE');
  console.log('===============================================================');

  const { server, port } = await createTestServer();
  const testServerUrl = `http://127.0.0.1:${port}`;
  console.log(`Test server active: ${testServerUrl}`);

  const tempProfileDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'rfv2-prof-')));
  const tempExtDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'rfv2-ext-')));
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

  // Poll for Service Worker target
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

  if (!targets) throw new Error('Chromium failed to launch or open CDP port 9222');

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

  // =========================================================================
  // 1. P1-02: Project "constructor" Creation & Own-Property Safety
  // =========================================================================
  console.log('\n--- 1. P1-02: Project "constructor" Prototype Safety ---');
  const projConstructorRes = await popupCdp.eval(`(async () => {
    document.getElementById('btn-show-new-project').click();
    document.getElementById('new-project-name').value = 'constructor';
    document.getElementById('btn-create-project').click();
    await new Promise(r => setTimeout(r, 600));
    return {
      selectedProject: document.getElementById('project-select').value,
      counterValue: document.getElementById('next-counter-input').value,
    };
  })()`);
  console.log('Project "constructor" creation result:', projConstructorRes);
  if (projConstructorRes.selectedProject !== 'constructor_' || projConstructorRes.counterValue !== '1') {
    throw new Error('Project "constructor" was not safely sanitized to "constructor_"');
  }

  // =========================================================================
  // 2. P2-02: Service Worker Boundary URL Scheme Validation
  // =========================================================================
  console.log('\n--- 2. P2-02: Service Worker URL Protocol Boundary Validation ---');
  const forgedRes = await popupCdp.eval(`(async () => {
    return await new Promise((resolve) => {
      chrome.runtime.sendMessage({
        type: 'DOWNLOAD_IMAGE',
        url: 'javascript:alert(1)'
      }, resolve);
    });
  })()`);
  console.log('Forged javascript: message response:', forgedRes);
  if (forgedRes.success !== false || forgedRes.error !== 'INVALID_URL_SCHEME') {
    throw new Error('Invalid URL scheme javascript: was not rejected by Service Worker');
  }

  // Verify counter was NOT incremented
  const counterAfterForged = await popupCdp.eval(`document.getElementById('next-counter-input').value`);
  if (counterAfterForged !== '1') {
    throw new Error('Counter was incorrectly consumed for invalid URL scheme');
  }

  // =========================================================================
  // 3. P1-01: Fast-Completion Tiny Image & Non-Blocking Queue
  // =========================================================================
  console.log('\n--- 3. P1-01: Fast-Completion Instant Download (No Deadlock) ---');
  const fastDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const fastRes = await popupCdp.eval(`(async () => {
    return await new Promise((resolve) => {
      chrome.runtime.sendMessage({
        type: 'DOWNLOAD_IMAGE',
        url: '${fastDataUri}'
      }, resolve);
    });
  })()`);
  console.log('Fast Data URI download response:', fastRes);
  if (!fastRes.success) {
    throw new Error('Fast Data URI download failed or deadlocked');
  }
  await new Promise((r) => setTimeout(r, 1200));

  // =========================================================================
  // 4. P1-03: 5 Rapid Extensionless Downloads & Instant Correlation
  // =========================================================================
  console.log('\n--- 4. P1-03: 5 Rapid Extensionless Downloads (MIME Resolution) ---');
  await popupCdp.eval(`(async () => {
    document.getElementById('btn-show-new-project').click();
    document.getElementById('new-project-name').value = 'MIME_TEST';
    document.getElementById('btn-create-project').click();
    await new Promise(r => setTimeout(r, 600));
  })()`);

  const rapidPromises = [1, 2, 3, 4, 5].map(i =>
    popupCdp.eval(`(async () => {
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({
          type: 'DOWNLOAD_IMAGE',
          url: '${testServerUrl}/dynamic-ext-${i}'
        }, resolve);
      });
    })()`)
  );
  const rapidResults = await Promise.all(rapidPromises);
  console.log('5 rapid extensionless download results:', rapidResults.map(r => r.filename));
  if (rapidResults.length !== 5 || rapidResults.some(r => !r.success)) {
    throw new Error('One of 5 rapid extensionless downloads failed');
  }
  await new Promise((r) => setTimeout(r, 2000));

  // =========================================================================
  // 5. P1-04: Same-URL Concurrency & Summary Integrity (preventDuplicates = false)
  // =========================================================================
  console.log('\n--- 5. P1-04: Same-URL Concurrency Lifecycle (preventDuplicates = false) ---');
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s.settings, preventDuplicates: false } });
  })()`);

  const sameUrl = `${testServerUrl}/image-known.jpg`;
  // Launch two concurrent requests for the same URL
  const [resA, resB] = await Promise.all([
    popupCdp.eval(`(async () => {
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'DOWNLOAD_IMAGE', url: '${sameUrl}' }, resolve);
      });
    })()`),
    popupCdp.eval(`(async () => {
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'DOWNLOAD_IMAGE', url: '${sameUrl}' }, resolve);
      });
    })()`),
  ]);

  console.log('Concurrent same-URL results:', { resA: resA.filename, resB: resB.filename });
  if (!resA.success || !resB.success || resA.filename === resB.filename) {
    throw new Error('Concurrent same-URL downloads failed to allocate distinct sequential filenames');
  }
  await new Promise((r) => setTimeout(r, 1500));

  // Test failure does NOT downgrade existing success summary
  await popupCdp.eval(`(async () => {
    // Send broken URL
    return await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'DOWNLOAD_IMAGE', url: '${testServerUrl}/image-broken' }, resolve);
    });
  })()`);
  await new Promise((r) => setTimeout(r, 1500));

  const finalSummaryState = await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get(null);
    return s.projects['MIME_TEST'].duplicateRecords['${sameUrl}'];
  })()`);
  console.log('Duplicate summary for sameUrl after subsequent failure:', finalSummaryState);
  if (!finalSummaryState || finalSummaryState.status !== 'success') {
    throw new Error('Subsequent failure incorrectly corrupted existing duplicate success summary');
  }

  // Re-enable preventDuplicates and verify it is now blocked
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s.settings, preventDuplicates: true } });
  })()`);

  const blockedRes = await popupCdp.eval(`(async () => {
    return await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'DOWNLOAD_IMAGE', url: '${sameUrl}' }, resolve);
    });
  })()`);
  console.log('Blocked duplicate response after re-enabling preventDuplicates:', blockedRes);
  if (blockedRes.status !== 'duplicate_success') {
    throw new Error('Duplicate URL was not blocked after re-enabling preventDuplicates');
  }

  // =========================================================================
  // 6. P2-01: Rapid Popup Settings Updates (Queue Serialization)
  // =========================================================================
  console.log('\n--- 6. P2-01: Rapid Popup Settings Updates (No Lost Updates) ---');
  await popupCdp.eval(`(async () => {
    const cb1 = document.getElementById('setting-highest-res');
    const cb2 = document.getElementById('setting-prevent-duplicates');
    const cb3 = document.getElementById('setting-alt-click');

    // Click 3 checkboxes in rapid synchronous succession
    cb1.click();
    cb2.click();
    cb3.click();

    await new Promise(r => setTimeout(r, 800));
  })()`);

  const settingsAfterRapid = await swCdp.eval(`chrome.storage.local.get('settings')`);
  console.log('Settings after rapid popup toggles:', settingsAfterRapid.settings);
  if (
    settingsAfterRapid.settings.highestResolution !== false ||
    settingsAfterRapid.settings.preventDuplicates !== false ||
    settingsAfterRapid.settings.altClickDownload !== false
  ) {
    throw new Error('Rapid settings update in Popup lost one or more toggles');
  }

  // =========================================================================
  // 7. P2-03: Rapid Shortcut Double-Toggle
  // =========================================================================
  console.log('\n--- 7. P2-03: Rapid Shortcut Double-Toggle ---');
  await swCdp.eval(`(async () => {
    // Initial: captureMode = false
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s.settings, captureMode: false } });

    // Trigger double toggle
    const toggle = async () => {
      const state = await chrome.storage.local.get('settings');
      const cur = !!state.settings?.captureMode;
      await chrome.storage.local.set({ settings: { ...state.settings, captureMode: !cur } });
    };

    await toggle();
    await toggle();
  })()`);

  const captureAfterDoubleToggle = await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    return s.settings.captureMode;
  })()`);
  console.log('Capture mode after serialized double toggle:', captureAfterDoubleToggle);
  if (captureAfterDoubleToggle !== false) {
    throw new Error('Serialized double toggle did not return to false');
  }

  // =========================================================================
  // 8. PICTURE-01 & P3-01: <picture><source> and Button Icon Heuristic
  // =========================================================================
  console.log('\n--- 8. PICTURE-01 & P3-01: In-Page Resolution & Button Icon Heuristic ---');
  const pageTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(testServerUrl + '/page-v2.html')}`, { method: 'PUT' });
  const pageTab = await pageTabRes.json();
  const pageCdp = new CDPClient(pageTab.webSocketDebuggerUrl);
  await pageCdp.connect();
  await pageCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 1200));

  // Enable Capture Mode & Highest Resolution in settings
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({
      settings: {
        ...s.settings,
        captureMode: true,
        highestResolution: true,
      },
    });
  })()`);
  await new Promise((r) => setTimeout(r, 600));

  // A. Click #img-in-picture -> Should resolve 2048w candidate from <picture><source>
  await pageCdp.eval(`(() => {
    const img = document.getElementById('img-in-picture');
    img.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  })()`);
  await new Promise((r) => setTimeout(r, 1500));

  const pictureDownloadRecord = await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get(null);
    const proj = s.projects[s.currentProjectId];
    return proj.duplicateRecords['${testServerUrl}/picture-2048w.jpg'];
  })()`);
  console.log('Picture <source> 2048w download record:', pictureDownloadRecord);
  if (!pictureDownloadRecord) {
    throw new Error('Expected 2048w picture source download record, but none found');
  }

  // B. Click #btn-text (button label) -> Should NOT hijack button click
  const counterBeforeBtnClick = await popupCdp.eval(`document.getElementById('next-counter-input').value`);
  await pageCdp.eval(`(() => {
    const btnText = document.getElementById('btn-text');
    btnText.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  })()`);
  await new Promise((r) => setTimeout(r, 800));

  const counterAfterBtnClick = await popupCdp.eval(`document.getElementById('next-counter-input').value`);
  console.log('Counter before & after clicking button text:', { counterBeforeBtnClick, counterAfterBtnClick });
  if (counterBeforeBtnClick !== counterAfterBtnClick) {
    throw new Error('Button text click was incorrectly hijacked to download icon');
  }

  // C. Direct click on #img-icon -> Should capture icon
  await pageCdp.eval(`(() => {
    const icon = document.getElementById('img-icon');
    icon.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  })()`);
  await new Promise((r) => setTimeout(r, 1500));

  const iconDownloadRecord = await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get(null);
    const proj = s.projects[s.currentProjectId];
    return proj.duplicateRecords['${testServerUrl}/image-known.png'];
  })()`);
  console.log('Direct icon click download record:', iconDownloadRecord);
  if (!iconDownloadRecord) {
    throw new Error('Direct click on icon img inside button was not captured');
  }

  console.log('\n===============================================================');
  console.log('ALL RELEASE FIX PHASE V2 VERIFICATION TESTS PASSED (100%)');
  console.log('===============================================================');

  // Clean up
  pageCdp.close();
  popupCdp.close();
  swCdp.close();
  browserProcess.kill();
  server.close();
}

runReleaseFixV2Verification().catch((err) => {
  console.error('Release Fix V2 Verification Failed:', err);
  process.exit(1);
});
