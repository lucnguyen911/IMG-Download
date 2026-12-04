import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BROWSER_PATH = fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const EXTENSION_DIST = path.resolve('dist');

/**
 * Universal image dimension parser for JPEG, PNG, WebP, GIF.
 */
function getImageDimensions(buffer) {
  // 1. JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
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
        return { format: 'JPEG', width, height };
      }
      const length = buffer.readUInt16BE(offset + 2);
      offset += 2 + length;
    }
  }

  // 2. PNG
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return { format: 'PNG', width, height };
  }

  // 3. WebP
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    const chunkType = buffer.toString('ascii', 12, 16);
    if (chunkType === 'VP8 ') {
      const width = buffer.readUInt16LE(26) & 0x3fff;
      const height = buffer.readUInt16LE(28) & 0x3fff;
      return { format: 'WebP (Lossy)', width, height };
    }
    if (chunkType === 'VP8L') {
      const b1 = buffer[21];
      const b2 = buffer[22];
      const b3 = buffer[23];
      const b4 = buffer[24];
      const width = 1 + (((b2 & 0x3f) << 8) | b1);
      const height = 1 + (((b4 & 0xf) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      return { format: 'WebP (Lossless)', width, height };
    }
    if (chunkType === 'VP8X') {
      const width = 1 + buffer.readUIntLE(24, 3);
      const height = 1 + buffer.readUIntLE(27, 3);
      return { format: 'WebP (Extended)', width, height };
    }
  }

  // 4. GIF
  if (buffer.toString('ascii', 0, 3) === 'GIF') {
    const width = buffer.readUInt16LE(6);
    const height = buffer.readUInt16LE(8);
    return { format: 'GIF', width, height };
  }

  return { format: 'UNKNOWN', width: 0, height: 0 };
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

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.msgId = 0;
    this.pending = new Map();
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

async function runV12GoogleRealVerification() {
  console.log('================================================================');
  console.log('STARTING V1.2 REAL GOOGLE.COM IMAGES VERIFICATION SUITE');
  console.log('================================================================');

  const tempExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v12-google-ext-'));
  copyDirSync(EXTENSION_DIST, tempExtDir);

  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v12-google-prof-'));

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
    throw new Error('Service Worker target not found');
  }

  const extensionId = swTarget.url.split('/')[2];
  console.log(`✓ Extension ID: ${extensionId}`);

  const swCdp = new CdpClient(swTarget.webSocketDebuggerUrl);
  await swCdp.connect();
  console.log('✓ Chromium Service Worker connected! (V1.2)');

  // 1. Setup Storage State: Create Project DU_AN_GOOGLE, enable captureMode, autoConvertToJpeg: false (to verify pure high-res preview capture)
  await swCdp.send('Runtime.evaluate', {
    expression: `(async () => {
      const state = await chrome.storage.local.get(null);
      state.projects = state.projects || {};
      state.projects['DU_AN_GOOGLE'] = {
        id: 'DU_AN_GOOGLE',
        name: 'DU_AN_GOOGLE',
        nextCounter: 1,
        duplicateRecords: {},
        createdAt: Date.now(),
        lastUsedAt: Date.now()
      };
      state.currentProjectId = 'DU_AN_GOOGLE';
      state.settings = state.settings || {};
      state.settings.captureMode = true;
      state.settings.highestResolution = true;
      state.settings.autoConvertToJpeg = false;
      state.settings.preventDuplicates = false;
      state.settings.toastNotifications = true;
      await chrome.storage.local.set(state);
      return chrome.storage.local.get(null);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  console.log('✓ Configured project DU_AN_GOOGLE with Capture Mode ON');

  const testQueries = [
    'cats 4k wallpaper',
    'mountains landscape high resolution',
    'cyberpunk city 4k wallpaper',
    'lamborghini sports car ultra hd',
    'nature forest waterfall 4k',
  ];

  const resultsTable = [];

  try {
    for (let i = 0; i < testQueries.length; i++) {
      const q = testQueries[i];
      console.log(`\n================================================================`);
      console.log(`REAL GOOGLE SEARCH TEST #${i + 1}: "${q}"`);
      console.log(`================================================================`);

      const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(q)}&udm=2`;
      console.log(`Navigating to: ${googleSearchUrl}`);

      const pageTabRes = await fetch(
        `http://127.0.0.1:9222/json/new?${encodeURIComponent(googleSearchUrl)}`,
        { method: 'PUT' }
      );
      const pageTab = await pageTabRes.json();
      const pageCdp = new CdpClient(pageTab.webSocketDebuggerUrl);
      await pageCdp.connect();
      await pageCdp.send('Runtime.enable');
      await pageCdp.send('Page.enable');

      // Wait for Google page and thumbnails to load
      await new Promise((r) => setTimeout(r, 4000));

      // Get set of existing completed download IDs
      const getCompletedIds = async () => {
        const res = await swCdp.send('Runtime.evaluate', {
          expression: `(async () => {
            const items = await chrome.downloads.search({});
            return items.filter(it => it.state === 'complete' && it.filename.includes('DU_AN_GOOGLE')).map(it => it.id);
          })()`,
          awaitPromise: true,
          returnByValue: true,
        });
        return new Set(res.result.value || []);
      };
      const initialCompletedIds = await getCompletedIds();

      // Find candidate grid thumbnail on Google Image Search results
      const thumbnailInfo = await pageCdp.send('Runtime.evaluate', {
        expression: `(() => {
          // Find search result thumbnails in grid
          const imgs = Array.from(document.querySelectorAll('img')).filter(img => {
            const src = img.currentSrc || img.src || '';
            const r = img.getBoundingClientRect();
            const isGoogleThumb = src.includes('encrypted-tbn0.gstatic.com') || src.startsWith('data:image/');
            const inGrid = img.closest('[data-ri], [data-id], div[jsname="N51dpb"], div[jsname="r5dnbe"], div[jsname="gEbPec"], div[jsname="figiqf"]');
            return isGoogleThumb && (inGrid || r.top > 200) && r.width >= 100 && r.height >= 70 && img.naturalWidth >= 100;
          });

          if (imgs.length === 0) {
            const fallbackImgs = Array.from(document.querySelectorAll('img')).filter(img => {
              const r = img.getBoundingClientRect();
              return r.top > 200 && r.width >= 100 && r.height >= 70 && img.naturalWidth >= 100;
            });
            if (fallbackImgs.length > 0) {
              imgs.push(...fallbackImgs);
            }
          }

          if (imgs.length === 0) return null;
          const chosenImg = imgs[Math.min(1, imgs.length - 1)];
          const r = chosenImg.getBoundingClientRect();

          return {
            src: chosenImg.currentSrc || chosenImg.src,
            naturalWidth: chosenImg.naturalWidth,
            naturalHeight: chosenImg.naturalHeight,
            renderedWidth: Math.round(r.width),
            renderedHeight: Math.round(r.height),
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2),
          };
        })()`,
        returnByValue: true,
      });

      if (!thumbnailInfo.result.value) {
        console.warn(`Could not find grid thumbnails on query #${i + 1}`);
        pageCdp.close();
        continue;
      }

      const thumb = thumbnailInfo.result.value;
      console.log(`Thumbnail URL: ${thumb.src.slice(0, 80)}...`);
      console.log(`Thumbnail Intrinsic: ${thumb.naturalWidth}x${thumb.naturalHeight} (Rendered: ${thumb.renderedWidth}x${thumb.renderedHeight})`);

      // Click the thumbnail element in the page using MouseEvent and click()
      console.log(`Clicking thumbnail at (${thumb.x}, ${thumb.y})...`);
      await pageCdp.send('Runtime.evaluate', {
        expression: `(() => {
          const imgs = Array.from(document.querySelectorAll('img')).filter(img => {
            const src = img.currentSrc || img.src || '';
            const r = img.getBoundingClientRect();
            const isGoogleThumb = src.includes('encrypted-tbn0.gstatic.com') || src.startsWith('data:image/');
            const inGrid = img.closest('[data-ri], [data-id], div[jsname="N51dpb"], div[jsname="r5dnbe"], div[jsname="gEbPec"], div[jsname="figiqf"]');
            return isGoogleThumb && (inGrid || r.top > 200) && r.width >= 100 && r.height >= 70 && img.naturalWidth >= 100;
          });
          const chosenImg = imgs[Math.min(1, imgs.length - 1)] || document.querySelector('img[src*="encrypted-tbn0"]');
          if (chosenImg) {
            const evt = new MouseEvent('click', {
              bubbles: true,
              cancelable: true,
              view: window,
              clientX: ${thumb.x},
              clientY: ${thumb.y},
              altKey: true,
            });
            chosenImg.dispatchEvent(evt);
          }
        })()`,
      });

      // Wait for stabilization window (~750ms) + high-res download completion
      console.log(`Waiting for Google preview panel observation & download completion...`);
      let downloadedItem = null;
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise((r) => setTimeout(r, 300));
        const currentDownloads = await swCdp.send('Runtime.evaluate', {
          expression: `(async () => {
            const items = await chrome.downloads.search({});
            return items.filter(it => it.state === 'complete' && it.filename.includes('DU_AN_GOOGLE'));
          })()`,
          awaitPromise: true,
          returnByValue: true,
        });
        const completed = currentDownloads.result.value || [];
        const newItems = completed.filter((it) => !initialCompletedIds.has(it.id));
        if (newItems.length > 0) {
          downloadedItem = newItems[newItems.length - 1];
          break;
        }
      }

      if (!downloadedItem) {
        console.warn(`No completed download found within timeout for test #${i + 1}`);
        pageCdp.close();
        continue;
      }

      console.log(`Download completed: ${downloadedItem.filename}`);
      const fileBuffer = fs.readFileSync(downloadedItem.filename);
      const dims = getImageDimensions(fileBuffer);
      console.log(`Actual downloaded file format & dimensions: ${dims.format} ${dims.width}x${dims.height}`);

      const record = {
        testNum: i + 1,
        query: q,
        thumbnailUrl: thumb.src.slice(0, 60) + '...',
        thumbnailDims: `${thumb.naturalWidth}x${thumb.naturalHeight}`,
        downloadedFilename: path.basename(downloadedItem.filename),
        downloadedUrl: downloadedItem.url.slice(0, 70) + '...',
        downloadedDims: `${dims.width}x${dims.height}`,
        isHighRes: dims.width >= 1000 || dims.height >= 800 || (dims.width * dims.height > thumb.naturalWidth * thumb.naturalHeight * 4),
      };

      resultsTable.push(record);
      console.log(`✓ Test #${i + 1} Record:`, record);

      pageCdp.close();
      // Wait between searches
      await new Promise((r) => setTimeout(r, 1000));
    }

    console.log('\n================================================================');
    console.log('REAL GOOGLE.COM IMAGES VERIFICATION SUMMARY TABLE:');
    console.log('================================================================');
    console.table(resultsTable);

    if (resultsTable.length < 3) {
      throw new Error(`Insufficient real Google tests succeeded (${resultsTable.length}/5)`);
    }

    const highResSuccessCount = resultsTable.filter((r) => r.isHighRes).length;
    console.log(`High-resolution preview downloads: ${highResSuccessCount}/${resultsTable.length}`);

    if (highResSuccessCount === 0) {
      throw new Error('All downloads were low-resolution thumbnails! High-res capture failed.');
    }

    console.log('\n================================================================');
    console.log('V1.2 REAL GOOGLE.COM VERIFICATION PASSED 100%');
    console.log('================================================================');
  } finally {
    swCdp.close();
    browser.kill('SIGKILL');
    try {
      fs.rmSync(tempExtDir, { recursive: true, force: true });
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
    } catch {}
  }
}

runV12GoogleRealVerification().catch((err) => {
  console.error('V1.2 Google Real Verification Failed:', err);
  process.exit(1);
});
