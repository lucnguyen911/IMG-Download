import { resolve, join } from 'path';
import { existsSync, mkdirSync, copyFileSync, readdirSync } from 'fs';
import { build } from 'vite';

function copyDirRecursive(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      copyFileSync(srcPath, destPath);
    }
  }
}

async function buildExtension() {
  console.log('Building One Click Image Grabber...');

  // 1. Build Popup and Background (ES Modules)
  await build({
    configFile: false,
    publicDir: 'public',
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'esnext',
      rollupOptions: {
        input: {
          popup: resolve('popup.html'),
          offscreen: resolve('offscreen.html'),
          background: resolve('src/background/index.ts'),
        },
        output: {
          entryFileNames: (chunkInfo) => {
            if (chunkInfo.name === 'background') return 'background.js';
            return 'assets/[name]-[hash].js';
          },
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash].[ext]',
        },
      },
    },
  });

  // 2. Build Content Script as standalone IIFE (Self-contained, no external chunk imports)
  await build({
    configFile: false,
    publicDir: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      target: 'esnext',
      lib: {
        entry: resolve('src/content/index.ts'),
        name: 'OneClickImageGrabberContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          extend: true,
        },
      },
    },
  });

  // 3. Ensure public/icons are copied into dist/icons
  const publicIconsDir = resolve('public/icons');
  const distIconsDir = resolve('dist/icons');
  if (existsSync(publicIconsDir)) {
    copyDirRecursive(publicIconsDir, distIconsDir);
  }

  // 4. Ensure manifest.json is copied into dist/
  const manifestSrc = resolve('public/manifest.json');
  const manifestDest = resolve('dist/manifest.json');
  if (existsSync(manifestSrc)) {
    copyFileSync(manifestSrc, manifestDest);
  }

  console.log('Extension build complete in dist/ directory!');
}

buildExtension().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
