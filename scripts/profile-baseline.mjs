import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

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

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.callbacks = new Map();
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(err);
      this.ws.onmessage = (event) => {
        const raw = typeof event.data === 'string' ? event.data : event.data.toString();
        const msg = JSON.parse(raw);
        if (msg.id && this.callbacks.has(msg.id)) {
          const { resolve, reject } = this.callbacks.get(msg.id);
          this.callbacks.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      };
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.id++;
      this.callbacks.set(id, { resolve, reject });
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

async function startProfilingFixtureServer() {
  const sampleJpeg = createJpegBuffer(1200, 800);
  const sampleAvif2048 = createJpegBuffer(2048, 1280); // Transcoded buffer fixture
  const sampleWebp = createJpegBuffer(1600, 900);

  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url, 'http://localhost');
    const p = parsed.pathname;

    res.setHeader('Access-Control-Allow-Origin', '*');

    if (p === '/normal.jpg') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(sampleJpeg);
    }
    if (p === '/hero-2048.avif') {
      res.writeHead(200, { 'Content-Type': 'image/avif' });
      return res.end(sampleAvif2048);
    }
    if (p === '/photo.webp') {
      res.writeHead(200, { 'Content-Type': 'image/webp' });
      return res.end(sampleWebp);
    }
    if (p.startsWith('/probe-')) {
      // Simulate slow un-hinted image probe
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        res.end(sampleJpeg);
      }, 120);
      return;
    }

    if (p === '/profile-page.html') {
      const html = `<!DOCTYPE html>
      <html>
      <head>
        <title>V1.6 Baseline Profiling Page</title>
        <style>
          body { font-family: sans-serif; padding: 20px; background: #f8fafc; }
          .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 20px; }
          .card { background: white; padding: 15px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
          img { max-width: 100%; height: auto; display: block; }
        </style>
      </head>
      <body>
        <h1>One Click Image Grabber Baseline Profiling</h1>
        <div class="grid">
          <!-- 1. Normal JPG -->
          <div class="card">
            <h3>1. Normal JPG</h3>
            <img id="img-normal-jpg" src="/normal.jpg" width="600" height="400" />
          </div>

          <!-- 2. AVIF Responsive Picture (Tesla Style) -->
          <div class="card">
            <h3>2. Tesla Style AVIF Picture</h3>
            <picture id="pic-tesla">
              <source srcset="/hero-2048.avif 2048w, /normal.jpg 1200w" type="image/avif" />
              <img id="img-tesla" src="/normal.jpg" width="600" height="400" />
            </picture>
          </div>

          <!-- 3. WebP Image -->
          <div class="card">
            <h3>3. WebP Image</h3>
            <img id="img-webp" src="/photo.webp" width="600" height="400" />
          </div>

          <!-- 4. Un-hinted Ambiguous Candidates requiring Probing -->
          <div class="card">
            <h3>4. Ambiguous Candidates (Probing)</h3>
            <picture id="pic-ambiguous">
              <source srcset="/probe-a.jpg, /probe-b.jpg" />
              <img id="img-ambiguous" src="/probe-c.jpg" width="600" height="400" />
            </picture>
          </div>
        </div>
      </body>
      </html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return { server, port, baseUrl: `http://127.0.0.1:${port}` };
}

async function runBaselineProfiling() {
  console.log('===============================================================');
  console.log('PHASE 0: BASELINE PROFILING FOR CAPTURE PIPELINE');
  console.log('===============================================================');

  const { server, baseUrl } = await startProfilingFixtureServer();
  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v16-prof-'));
  const tempExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v16-ext-'));
  copyDirSync(EXTENSION_DIST, tempExtDir);

  const tempManifestPath = path.join(tempExtDir, 'manifest.json');
  const tempManifest = JSON.parse(fs.readFileSync(tempManifestPath, 'utf8'));
  tempManifest.host_permissions = ['<all_urls>'];
  fs.writeFileSync(tempManifestPath, JSON.stringify(tempManifest, null, 2));

  const browserProcess = spawn(
    BROWSER_PATH,
    [
      `--user-data-dir=${tempProfileDir}`,
      `--disable-extensions-except=${tempExtDir}`,
      `--load-extension=${tempExtDir}`,
      '--remote-debugging-port=9222',
      '--no-first-run',
      '--no-default-browser-check',
      '--start-maximized',
      `${baseUrl}/profile-page.html`,
    ],
    { stdio: 'ignore' }
  );

  await new Promise((r) => setTimeout(r, 2500));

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

  if (!swTarget) throw new Error('Service worker not found');
  const pageTarget = targets.find((t) => t.type === 'page' && t.url.includes('profile-page.html'));
  if (!pageTarget) throw new Error('Page target not found');

  const swCdp = new CDPClient(swTarget.webSocketDebuggerUrl);
  await swCdp.connect();
  await swCdp.send('Runtime.enable');

  const pageCdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
  await pageCdp.connect();
  await pageCdp.send('Runtime.enable');

  try {
    // Setup initial project
    await swCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const state = await chrome.storage.local.get(null);
        state.projects = state.projects || {};
        state.projects['PROFILE_PROJ'] = {
          id: 'PROFILE_PROJ',
          name: 'PROFILE_PROJ',
          nextCounter: 1,
          duplicateRecords: {},
          createdAt: Date.now(),
          lastUsedAt: Date.now()
        };
        state.currentProjectId = 'PROFILE_PROJ';
        state.settings = state.settings || {};
        state.settings.captureMode = true;
        state.settings.highestResolution = true;
        state.settings.preventDuplicates = false;
        await chrome.storage.local.set(state);
      })()`,
      awaitPromise: true,
    });
    await new Promise((r) => setTimeout(r, 500));

    // Profile Cold vs Warm Alt+Click on Normal JPG
    console.log('\n--- Measuring Normal JPG Alt+Click ---');
    const coldJpgRes = await pageCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const el = document.getElementById('img-normal-jpg');
        const t0 = performance.now();
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
        return { durationMs: performance.now() - t0 };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    console.log(`Cold Normal JPG Local Processing: ${coldJpgRes.result.value.durationMs.toFixed(2)}ms`);

    // Profile Tesla 2048w AVIF
    console.log('\n--- Measuring Tesla Responsive AVIF 2048w ---');
    const teslaRes = await pageCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const el = document.getElementById('img-tesla');
        const t0 = performance.now();
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
        return { durationMs: performance.now() - t0 };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    console.log(`Tesla Responsive AVIF Click Local Processing: ${teslaRes.result.value.durationMs.toFixed(2)}ms`);

    // Profile Ambiguous Un-hinted Probing (Cold Probing latency)
    console.log('\n--- Measuring Ambiguous Candidate Probing Latency ---');
    const probeRes = await pageCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const el = document.getElementById('img-ambiguous');
        const t0 = performance.now();
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, altKey: true }));
        return { durationMs: performance.now() - t0 };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    console.log(`Ambiguous Candidate Cold Probing Latency: ${probeRes.result.value.durationMs.toFixed(2)}ms`);

    // Measure Service Worker Conversion pipeline (Base64 encoding cost)
    console.log('\n--- Measuring Service Worker Conversion & Base64 Pipeline ---');
    const swBenchmark = await swCdp.send('Runtime.evaluate', {
      expression: `(async () => {
        try {
          const url = '${baseUrl}/hero-2048.avif';
          const t0 = performance.now();
          const res = await fetch(url);
          const tFetch = performance.now();
          const blob = await res.blob();
          const bitmap = await createImageBitmap(blob);
          const tDecode = performance.now();
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bitmap, 0, 0);
          const jpegBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.97 });
          const tCanvas = performance.now();
          
          // Measure old Base64 path
          const buf = await jpegBlob.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
          const dataUrl = 'data:image/jpeg;base64,' + btoa(binary);
          const tBase64 = performance.now();

          return {
            success: true,
            totalMs: Number((tBase64 - t0).toFixed(2)),
            fetchMs: Number((tFetch - t0).toFixed(2)),
            decodeMs: Number((tDecode - tFetch).toFixed(2)),
            canvasMs: Number((tCanvas - tDecode).toFixed(2)),
            base64Ms: Number((tBase64 - tCanvas).toFixed(2)),
            base64Length: dataUrl.length
          };
        } catch (err) {
          return { success: false, error: err.message, stack: err.stack };
        }
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    console.log('SW Pipeline Breakdown (2048x1280 AVIF -> JPEG):', swBenchmark.result.value);

    console.log('\n===============================================================');
    console.log('BASELINE PROFILING COMPLETED');
    console.log('===============================================================');
  } finally {
    swCdp.close();
    pageCdp.close();
    browserProcess.kill();
    server.close();
    try {
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
      fs.rmSync(tempExtDir, { recursive: true, force: true });
    } catch {}
  }
}

runBaselineProfiling().catch((err) => {
  console.error('Profiling failed:', err);
  process.exit(1);
});
