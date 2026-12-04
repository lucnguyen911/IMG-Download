import assert from 'node:assert/strict';
import { build } from 'vite';

const bundle = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: 'src/core/content-connection.ts', formats: ['es'] },
  },
});
const output = Array.isArray(bundle) ? bundle[0] : bundle;
const { ensureContentScript } = await import(
  `data:text/javascript;base64,${Buffer.from(output.output[0].code).toString('base64')}`
);

let injections = 0;
let connected = true;
globalThis.chrome = {
  tabs: {
    async sendMessage(tabId, message) {
      assert.equal(tabId, 42);
      assert.equal(message.type, 'OIG_PING');
      if (!connected) throw new Error('Receiving end does not exist');
      return { ready: true };
    },
  },
  scripting: {
    async executeScript(options) {
      assert.deepEqual(options, { target: { tabId: 42 }, files: ['content.js'] });
      injections++;
      connected = true;
    },
  },
};

await ensureContentScript(42);
assert.equal(injections, 0, 'Do not inject again into a connected page');
connected = false;
await ensureContentScript(42);
assert.equal(injections, 1, 'Restore content script on an existing tab');
await ensureContentScript(42);
assert.equal(injections, 1, 'Subsequent commands reuse the receiver');

connected = false;
chrome.scripting.executeScript = async () => { throw new Error('Cannot access this page'); };
await assert.rejects(ensureContentScript(42), /Cannot access this page/);

chrome.scripting.executeScript = async () => {};
await assert.rejects(ensureContentScript(42), /Receiving end does not exist/);
console.log('PASS: connected tab, existing tab recovery, reuse, restricted page, missing receiver');
