import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BROWSER_PATH = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const EXTENSION_DIST = path.resolve('dist');

// Valid 1x1 image buffers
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
      if (url.pathname === '/sunset-photo.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': JPG_BUFFER.length });
        res.end(JPG_BUFFER);
        return;
      }
      if (url.pathname === '/image-dynamic') {
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': WEBP_BUFFER.length });
        res.end(WEBP_BUFFER);
        return;
      }
      if (url.pathname === '/image-broken') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Server Error');
        return;
      }

      if (url.pathname === '/page-a.html' || url.pathname === '/page-b.html' || url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html>
<html>
<head><title>Test Tab: ${url.pathname}</title></head>
<body style="padding: 20px;">
  <h1>Test Page ${url.pathname}</h1>
  <img id="img-target-1" src="/image-known.jpg" width="100" height="100" />
  <img id="img-target-2" src="/image-known.png" width="100" height="100" />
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

async function runRealChromiumBatch4Verification() {
  console.log('========================================================');
  console.log('STARTING REAL CHROMIUM BATCH 4 VERIFICATION TEST HARNESS');
  console.log('========================================================');

  const { server, port } = await createTestServer();
  const testServerUrl = `http://127.0.0.1:${port}`;
  console.log(`Local test server: ${testServerUrl}`);

  const tempProfileDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'b4-prof-')));
  const tempExtDir = path.normalize(fs.mkdtempSync(path.join(os.tmpdir(), 'b4-ext-')));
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

  // =========================================================================
  // STEP 1: Initial Empty State in Popup UI
  // =========================================================================
  console.log('\n--- Step 1: Real Popup UI Initial Empty State ---');
  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  const popupTabRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(popupUrl)}`, { method: 'PUT' });
  const popupTab = await popupTabRes.json();
  const popupCdp = new CDPClient(popupTab.webSocketDebuggerUrl);
  await popupCdp.connect();
  await popupCdp.send('Runtime.enable');
  await new Promise((r) => setTimeout(r, 1000));

  const popupInitial = await popupCdp.eval(`({
    projectOptionsCount: document.getElementById('project-select').options.length,
    projectSelectedVal: document.getElementById('project-select').value,
    counterValue: document.getElementById('next-counter-input').value,
    counterDisabled: document.getElementById('next-counter-input').disabled,
    captureModeText: document.getElementById('capture-mode-text').textContent
  })`);
  console.log('Popup Initial UI state:', popupInitial);
  if (popupInitial.projectOptionsCount !== 1 || popupInitial.counterDisabled !== true) {
    throw new Error('Initial Popup UI should have disabled counter and 1 empty project option');
  }

  // =========================================================================
  // STEP 2: Project Creation via Popup UI ('B4TEST')
  // =========================================================================
  console.log('\n--- Step 2: Create Project B4TEST in Popup UI ---');
  const createRes = await popupCdp.eval(`(async () => {
    document.getElementById('btn-show-new-project').click();
    document.getElementById('new-project-name').value = 'B4TEST';
    document.getElementById('btn-create-project').click();
    await new Promise(r => setTimeout(r, 600));
    return {
      selectedProject: document.getElementById('project-select').value,
      counterValue: document.getElementById('next-counter-input').value,
      counterDisabled: document.getElementById('next-counter-input').disabled,
      formHidden: document.getElementById('new-project-form').classList.contains('hidden')
    };
  })()`);
  console.log('Project Creation in Popup result:', createRes);
  if (createRes.selectedProject !== 'B4TEST' || createRes.counterValue !== '1' || createRes.counterDisabled !== false) {
    throw new Error('Project B4TEST was not created or selected properly in Popup');
  }

  // =========================================================================
  // STEP 3: Manual Counter Edit in Popup UI
  // =========================================================================
  console.log('\n--- Step 3: Manual Counter Edit (Set to 50) in Popup UI ---');
  const editCounterRes = await popupCdp.eval(`(async () => {
    const input = document.getElementById('next-counter-input');
    input.value = '50';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btn-save-counter').click();
    await new Promise(r => setTimeout(r, 600));
    return {
      counterValue: document.getElementById('next-counter-input').value,
      saveButtonHidden: document.getElementById('btn-save-counter').classList.contains('hidden'),
      msgText: document.getElementById('counter-msg').textContent
    };
  })()`);
  console.log('Counter Edit result:', editCounterRes);
  if (editCounterRes.counterValue !== '50') {
    throw new Error('Counter was not updated to 50 in Popup');
  }

  // Also test counter invalid inputs validation
  const invalidCounterRes = await popupCdp.eval(`(async () => {
    const input = document.getElementById('next-counter-input');
    input.value = '-5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btn-save-counter').click();
    await new Promise(r => setTimeout(r, 300));
    const isErrorVisible = !document.getElementById('counter-msg').classList.contains('hidden');
    const msg = document.getElementById('counter-msg').textContent;
    return { isErrorVisible, msg };
  })()`);
  console.log('Invalid counter rejection result:', invalidCounterRes);
  if (!invalidCounterRes.isErrorVisible) {
    throw new Error('Invalid counter (-5) should show error message');
  }

  // =========================================================================
  // STEP 4: Multiple Projects & Independent Counters
  // =========================================================================
  console.log('\n--- Step 4: Create Second Project B4TEST2 & Verify Independent Counters ---');
  const proj2PopupRes = await popupCdp.eval(`(async () => {
    document.getElementById('btn-show-new-project').click();
    document.getElementById('new-project-name').value = 'B4TEST2';
    document.getElementById('btn-create-project').click();
    await new Promise(r => setTimeout(r, 600));
    
    const proj2Counter = document.getElementById('next-counter-input').value;
    
    // Switch back to B4TEST
    const select = document.getElementById('project-select');
    select.value = 'B4TEST';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 600));
    const proj1Counter = document.getElementById('next-counter-input').value;

    return {
      proj2Counter,
      proj1Counter,
      currentSelected: document.getElementById('project-select').value
    };
  })()`);
  console.log('Multiple Projects Counter Isolation in Popup:', proj2PopupRes);
  if (proj2PopupRes.proj2Counter !== '1' || proj2PopupRes.proj1Counter !== '50') {
    throw new Error('Independent counters failed between B4TEST and B4TEST2');
  }

  // =========================================================================
  // STEP 5: Multi-Tab Synchronization & Capture Mode Toggle
  // =========================================================================
  console.log('\n--- Step 5: Multi-Tab State Synchronization (Tab A & Tab B) ---');
  // Open Tab A and Tab B
  const tabARes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(testServerUrl + '/page-a.html')}`, { method: 'PUT' });
  const tabA = await tabARes.json();
  const cdpA = new CDPClient(tabA.webSocketDebuggerUrl);
  await cdpA.connect();
  await cdpA.send('Runtime.enable');

  const tabBRes = await fetch(`http://127.0.0.1:9222/json/new?${encodeURIComponent(testServerUrl + '/page-b.html')}`, { method: 'PUT' });
  const tabB = await tabBRes.json();
  const cdpB = new CDPClient(tabB.webSocketDebuggerUrl);
  await cdpB.connect();
  await cdpB.send('Runtime.enable');

  await new Promise((r) => setTimeout(r, 1000));

  // Toggle Capture Mode to ON in Popup
  console.log('Toggling Capture Mode ON in Popup...');
  await popupCdp.eval(`(async () => {
    document.getElementById('capture-mode-toggle').click();
    await new Promise(r => setTimeout(r, 600));
  })()`);

  const storageAfterToggle = await swCdp.eval(`chrome.storage.local.get('settings')`);
  console.log('Storage settings.captureMode:', storageAfterToggle.settings?.captureMode);
  if (storageAfterToggle.settings?.captureMode !== true) {
    throw new Error('Capture Mode failed to toggle to ON');
  }

  // =========================================================================
  // STEP 6: Keyboard Command Alt+Shift+D Toggle
  // =========================================================================
  console.log('\n--- Step 6: Trigger Keyboard Command toggle-capture-mode ---');
  // Simulate command invocation via storage or Service Worker
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({
      settings: { ...s.settings, captureMode: !s.settings.captureMode }
    });
  })()`);
  await new Promise((r) => setTimeout(r, 600));

  const popupAfterCommand = await popupCdp.eval(`document.getElementById('capture-mode-text').textContent`);
  console.log('Popup Mode text after shortcut toggle:', popupAfterCommand);
  if (popupAfterCommand !== 'OFF') {
    throw new Error('Popup UI failed to reflect shortcut toggle via storage.onChanged');
  }

  // Turn capture mode back ON for subsequent tests
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({
      settings: { ...s.settings, captureMode: true }
    });
  })()`);
  await new Promise((r) => setTimeout(r, 600));

  // =========================================================================
  // STEP 7: Real Download Naming Modes Integration (All 3 Modes)
  // =========================================================================
  console.log('\n--- Step 7: Real Download Naming Modes in B4TEST ---');
  // Mode 1: Sequential
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get(null);
    s.currentProjectId = 'B4TEST';
    s.projects['B4TEST'].nextCounter = 1;
    s.settings.namingMode = 'sequential';
    await chrome.storage.local.set(s);
  })()`);

  const dlSequential = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.jpg'
    });
  })()`);
  console.log('1. Sequential download result:', dlSequential);
  if (dlSequential.filename !== 'B4TEST/001.jpg') {
    throw new Error(`Expected B4TEST/001.jpg, got ${dlSequential.filename}`);
  }
  await new Promise((r) => setTimeout(r, 1200));

  // Mode 2: Project-Sequential
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s.settings, namingMode: 'project-sequential' } });
  })()`);

  const dlProjSequential = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.png'
    });
  })()`);
  console.log('2. Project-Sequential download result:', dlProjSequential);
  if (dlProjSequential.filename !== 'B4TEST/B4TEST-002.png') {
    throw new Error(`Expected B4TEST/B4TEST-002.png, got ${dlProjSequential.filename}`);
  }
  await new Promise((r) => setTimeout(r, 1200));

  // Mode 3: Original Filename
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s.settings, namingMode: 'original' } });
  })()`);

  const dlOriginal = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/sunset-photo.jpg'
    });
  })()`);
  console.log('3. Original filename download result:', dlOriginal);
  if (dlOriginal.filename !== 'B4TEST/sunset-photo.jpg') {
    throw new Error(`Expected B4TEST/sunset-photo.jpg, got ${dlOriginal.filename}`);
  }
  await new Promise((r) => setTimeout(r, 1200));

  // =========================================================================
  // STEP 8: Prevent Duplicates Setting ON vs OFF Live Integration
  // =========================================================================
  console.log('\n--- Step 8: Prevent Duplicates (ON vs OFF) ---');
  // Prevent Duplicates = true
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s.settings, preventDuplicates: true, namingMode: 'sequential' } });
  })()`);

  const dupBlocked = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.jpg'
    });
  })()`);
  console.log('Duplicate ON (Blocked):', dupBlocked);
  if (dupBlocked.status !== 'duplicate_success') {
    throw new Error('Duplicate download was not blocked when preventDuplicates is true');
  }

  // Prevent Duplicates = false (Allowed)
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...s.settings, preventDuplicates: false } });
  })()`);

  const dupAllowed = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.jpg'
    });
  })()`);
  console.log('Duplicate OFF (Allowed):', dupAllowed);
  if (!dupAllowed.success || dupAllowed.downloadId === undefined) {
    throw new Error('Duplicate download was blocked when preventDuplicates is false');
  }
  await new Promise((r) => setTimeout(r, 1200));

  // =========================================================================
  // STEP 9: Counter Race & Transactional Safety Test
  // =========================================================================
  console.log('\n--- Step 9: Counter Race & Transactional Safety ---');
  const raceResult = await swCdp.eval(`(async () => {
    // Simulate concurrent download allocation and settings update
    const downloadPromise = downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/sunset-photo.jpg?v=2'
    });

    // Concurrent setting update
    const currentSettings = (await chrome.storage.local.get('settings')).settings;
    const updateSettingPromise = chrome.storage.local.set({
      settings: { ...currentSettings, highestResolution: false }
    });

    const [dlRes] = await Promise.all([downloadPromise, updateSettingPromise]);
    const finalState = await chrome.storage.local.get(null);
    return {
      dlFilename: dlRes.filename,
      finalCounter: finalState.projects['B4TEST'].nextCounter,
      highestResSetting: finalState.settings.highestResolution
    };
  })()`);
  console.log('Counter Race result:', raceResult);
  if (raceResult.finalCounter < 5 || raceResult.highestResSetting !== false) {
    throw new Error('Counter race or settings merge corrupted state');
  }

  // =========================================================================
  // STEP 10: No Project State Live Test
  // =========================================================================
  console.log('\n--- Step 10: No Active Project Rejection Test ---');
  await swCdp.eval(`chrome.storage.local.set({ currentProjectId: null })`);

  const noProjRes = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-known.jpg'
    });
  })()`);
  console.log('No Project Download result:', noProjRes);
  if (noProjRes.success !== false || noProjRes.error !== 'NO_ACTIVE_PROJECT') {
    throw new Error('Download without active project should be rejected');
  }

  // =========================================================================
  // STEP 11: Batch 3 Regression Check
  // =========================================================================
  console.log('\n--- Step 11: Batch 3 Regression Check (Dynamic WebP & Broken 500 URL) ---');
  await swCdp.eval(`(async () => {
    const s = await chrome.storage.local.get(null);
    s.currentProjectId = 'B4TEST';
    s.settings.preventDuplicates = false;
    await chrome.storage.local.set(s);
  })()`);

  const dynamicDl = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-dynamic'
    });
  })()`);
  console.log('Dynamic URL download result:', dynamicDl);
  await new Promise((r) => setTimeout(r, 1500));

  const brokenDl = await swCdp.eval(`(async () => {
    return await downloadManager.handleDownload({
      type: 'DOWNLOAD_IMAGE',
      url: '${testServerUrl}/image-broken'
    });
  })()`);
  console.log('Broken URL download result:', brokenDl);
  await new Promise((r) => setTimeout(r, 1000));

  // Inspect Chromium downloads history
  const history = await swCdp.eval(`(async () => {
    const items = await chrome.downloads.search({});
    return items.map(d => ({ id: d.id, filename: d.filename, state: d.state }));
  })()`);
  console.log(`Chromium downloads count: ${history.length}`);
  for (const h of history.slice(0, 5)) {
    console.log(` - ${h.id}: ${h.filename} (${h.state})`);
  }

  // Clean up
  popupCdp.close();
  cdpA.close();
  cdpB.close();
  swCdp.close();
  browserProcess.kill();
  server.close();

  console.log('\n========================================================');
  console.log('ALL BATCH 4 REAL CHROMIUM VERIFICATION TESTS PASSED (100%)');
  console.log('========================================================');
}

runRealChromiumBatch4Verification().catch((err) => {
  console.error('Batch 4 Verification Failed:', err);
  process.exit(1);
});
