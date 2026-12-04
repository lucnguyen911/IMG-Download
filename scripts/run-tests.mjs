import { resolve } from 'path';
import { build } from 'vite';

async function runTests() {
  console.log('Compiling test bundle...');

  // Build a temporary test bundle with Vite
  await build({
    configFile: false,
    build: {
      outDir: '.test-dist',
      emptyOutDir: true,
      target: 'esnext',
      lib: {
        entry: resolve('scripts/run-tests.ts'),
        formats: ['es'],
        fileName: () => 'test-runner.mjs',
      },
      rollupOptions: {
        external: [/^node:/],
      },
    },
  });

  console.log('Running test suite via Node.js...');
  const { pathToFileURL } = await import('url');
  const testBundleUrl = pathToFileURL(resolve('.test-dist/test-runner.mjs')).href;
  await import(testBundleUrl);
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
