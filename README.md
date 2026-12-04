# One Click Image Grabber (Chrome Extension Manifest V3)

A high-performance, single-click image downloader and asset organizer extension for Google Chrome.

## Features

- **Capture Mode**: Click any image on any webpage to immediately download and organize it into a project subfolder.
- **Alt + Click**: One-shot immediate image capture without needing to toggle Capture Mode.
- **Sequential Naming**: Choose between `Sequential` (001, 002...), `Project-Sequential` (Project-001...), or `Original` filename.
- **Independent Project Counters**: Each project folder maintains its own isolated counter sequence with manual counter editing.
- **Duplicate Prevention**: Prevent duplicate downloads of the same image URL within a project folder.
- **Highest Resolution Resolver**: Automatically extracts high-resolution images from `srcset`, `<picture><source>`, and lazy-loaded attributes (`data-src`, `data-srcset`).
- **Dynamic MIME Resolution**: Deterministically resolves actual image formats (`.webp`, `.png`, `.jpg`, `.avif`, `.gif`) for extensionless or query-based URLs without fake file extensions.
- **Privacy & Security by Default**: Zero analytics, zero external API calls, zero telemetry. Operates locally with strictly least-privilege permissions.

---

## Build & Installation

### 1. Build from Source
```bash
# Install dependencies
npm install

# Typecheck & run automated test suite
npm run typecheck
npm test

# Build production bundle
npm run build
```

### 2. Load into Chrome
1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select the `dist/` directory inside this project folder (`d:/TOOL MMO/Source code/Extension Download/dist`).

---

## Usage Guide

1. **Open Popup**: Click the extension icon in the Chrome toolbar.
2. **Create / Select Project**:
   - Click **+ New** to create a project (e.g. `FINAL_TEST`).
   - With a selected project, files go directly into `Downloads/<ProjectName>/`. Choose **Không chọn dự án** to save directly into the browser’s Downloads folder.
3. **Capture Images**:
   - Toggle **Capture Mode** ON (or press `Alt+Shift+D`).
   - Hover over any image to preview the blue highlight box and sequence counter.
   - Click the image to download immediately.
   - Alternatively, hold **Alt** and **Left Click** any image even when Capture Mode is OFF.
4. **Settings & Customization**:
   - **Naming Mode**: Choose `Sequential`, `Project-Sequential`, or `Original`.
   - **Highest Resolution**: Automatically choose the highest pixel width/density candidate.
   - **Prevent Duplicates**: Skip downloading the same image URL twice in the same project.
   - **CSS Background Images**: Allow capturing single CSS background images.
   - **Toast Notifications**: Show non-intrusive feedback in the bottom-right corner.

---

## Supported Formats & Known Limitations

- **Supported Formats**: JPEG/JPG, PNG, WebP, AVIF, GIF.
- **Known Limitations (V1)**:
  - **SVG**: Vector SVG images are unsupported in V1 to prevent cross-site scripting (XSS) risks.
  - **Blob URLs**: Handled on a best-effort basis without cross-world script injection.
  - **Unknown MIME**: If a server provides an unknown MIME type (e.g. `application/octet-stream`), the file is saved extensionless without appending fake `.jpg` extensions.
  - **Storage Limit**: Extension metadata is stored in `chrome.storage.local` (subject to Chrome's local storage limit).
  - **Top Frames Only**: Operates in top-level frames for security and performance.
