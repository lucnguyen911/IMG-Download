import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Minimal pure Node.js PNG encoder without external dependencies.
 * Creates clean RGB + Alpha PNG images with custom drawings.
 */
function createPng(width, height, drawFn) {
  // RGBA buffer
  const rgba = Buffer.alloc(width * height * 4);

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = (y * width + x) * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = a;
  };

  const getPixel = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return [0, 0, 0, 0];
    const idx = (y * width + x) * 4;
    return [rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3]];
  };

  drawFn({ width, height, setPixel, getPixel });

  // PNG chunk generator
  const createChunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);

    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);

    const fullBuf = Buffer.concat([typeBuf, data]);
    const crc = crc32(fullBuf);
    crcBuf.writeInt32BE(crc, 0);

    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };

  // CRC32 table
  const crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      if (c & 1) c = 0xedb88320 ^ (c >>> 1);
      else c = c >>> 1;
    }
    crcTable[n] = c;
  }

  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) | 0;
  }

  // PNG Header
  const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR chunk
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type 6 (RGBA)
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace
  const ihdrChunk = createChunk('IHDR', ihdrData);

  // Scanlines with filter byte 0
  const scanlines = Buffer.alloc(height * (width * 4 + 1));
  let scanOffset = 0;
  for (let y = 0; y < height; y++) {
    scanlines[scanOffset++] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      scanlines[scanOffset++] = rgba[idx];
      scanlines[scanOffset++] = rgba[idx + 1];
      scanlines[scanOffset++] = rgba[idx + 2];
      scanlines[scanOffset++] = rgba[idx + 3];
    }
  }

  const compressed = zlib.deflateSync(scanlines);
  const idatChunk = createChunk('IDAT', compressed);
  const iendChunk = createChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([header, ihdrChunk, idatChunk, iendChunk]);
}

/**
 * Draws a Material Symbols photo_camera icon on a vibrant blue rounded squircle background.
 */
function drawCameraIcon({ width, height, setPixel }) {
  const bgR = 37, bgG = 99, bgB = 235; // Blue #2563eb
  const iconR = 255, iconG = 255, iconB = 255; // Pure white

  const cx = width / 2;
  const cy = height / 2;
  const radius = width * 0.46;
  const cornerR = width * 0.22;

  // 1. Draw rounded squircle background
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = Math.abs(x + 0.5 - cx);
      const dy = Math.abs(y + 0.5 - cy);

      const maxD = width * 0.44;
      const roundZone = maxD - cornerR;

      let inside = false;
      if (dx <= maxD && dy <= maxD) {
        if (dx <= roundZone || dy <= roundZone) {
          inside = true;
        } else {
          const cornerDist = Math.hypot(dx - roundZone, dy - roundZone);
          if (cornerDist <= cornerR) {
            inside = true;
          }
        }
      }

      if (inside) {
        setPixel(x, y, bgR, bgG, bgB, 255);
      }
    }
  }

  // Helper: Draw filled rectangle
  const fillRect = (x0, y0, w, h, r, g, b, a = 255) => {
    for (let y = Math.round(y0); y < Math.round(y0 + h); y++) {
      for (let x = Math.round(x0); x < Math.round(x0 + w); x++) {
        setPixel(x, y, r, g, b, a);
      }
    }
  };

  // Helper: Draw filled circle
  const fillCircle = (centerX, centerY, rad, r, g, b, a = 255) => {
    for (let y = Math.floor(centerY - rad); y <= Math.ceil(centerY + rad); y++) {
      for (let x = Math.floor(centerX - rad); x <= Math.ceil(centerX + rad); x++) {
        if (Math.hypot(x + 0.5 - centerX, y + 0.5 - centerY) <= rad) {
          setPixel(x, y, r, g, b, a);
        }
      }
    }
  };

  // Helper: Draw circle ring
  const drawRing = (centerX, centerY, outerRad, innerRad, r, g, b, a = 255) => {
    for (let y = Math.floor(centerY - outerRad); y <= Math.ceil(centerY + outerRad); y++) {
      for (let x = Math.floor(centerX - outerRad); x <= Math.ceil(centerX + outerRad); x++) {
        const d = Math.hypot(x + 0.5 - centerX, y + 0.5 - centerY);
        if (d <= outerRad && d >= innerRad) {
          setPixel(x, y, r, g, b, a);
        }
      }
    }
  };

  // 2. Camera Glyph Geometry (scaled by width)
  const s = width / 128; // scale factor relative to 128px canvas

  // Camera top bump / viewfinder
  fillRect(cx - 16 * s, cy - 32 * s, 32 * s, 10 * s, iconR, iconG, iconB);

  // Camera main body (rounded rectangle)
  const bodyW = 74 * s;
  const bodyH = 50 * s;
  const bodyX = cx - bodyW / 2;
  const bodyY = cy - 23 * s;
  const bodyCorner = 8 * s;

  for (let y = Math.floor(bodyY); y <= Math.ceil(bodyY + bodyH); y++) {
    for (let x = Math.floor(bodyX); x <= Math.ceil(bodyX + bodyW); x++) {
      const bdx = Math.abs(x + 0.5 - cx);
      const bdy = Math.abs(y + 0.5 - (bodyY + bodyH / 2));
      const bMaxX = bodyW / 2;
      const bMaxY = bodyH / 2;
      const bZoneX = bMaxX - bodyCorner;
      const bZoneY = bMaxY - bodyCorner;

      let inBody = false;
      if (bdx <= bMaxX && bdy <= bMaxY) {
        if (bdx <= bZoneX || bdy <= bZoneY) inBody = true;
        else if (Math.hypot(bdx - bZoneX, bdy - bZoneY) <= bodyCorner) inBody = true;
      }
      if (inBody) {
        setPixel(x, y, iconR, iconG, iconB, 255);
      }
    }
  }

  // Camera lens cutout (outer ring / inner blue hole)
  const lensCenterY = bodyY + bodyH / 2 + 1 * s;
  const lensOuterR = 19 * s;
  const lensInnerR = 11 * s;
  fillCircle(cx, lensCenterY, lensOuterR, bgR, bgG, bgB, 255); // cutout
  fillCircle(cx, lensCenterY, lensInnerR, iconR, iconG, iconB, 255); // center pupil

  // Small flash dot on top right of camera body
  fillCircle(bodyX + bodyW - 12 * s, bodyY + 11 * s, 3.5 * s, bgR, bgG, bgB, 255);
}

// Generate all required sizes
const iconsDir = path.resolve('public/icons');
fs.mkdirSync(iconsDir, { recursive: true });

const sizes = [16, 32, 48, 128];
for (const sz of sizes) {
  const pngBuf = createPng(sz, sz, drawCameraIcon);
  const outPath = path.join(iconsDir, `icon${sz}.png`);
  fs.writeFileSync(outPath, pngBuf);
  console.log(`Generated ${outPath} (${sz}x${sz}, ${pngBuf.length} bytes)`);
}
