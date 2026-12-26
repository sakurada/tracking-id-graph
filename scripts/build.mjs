import { build as viteBuild } from 'vite';
import { build as esbuild } from 'esbuild';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');

/**
 * Generate a clean RGBA PNG icon programmatically (no native image deps needed).
 * Draws a dark rounded badge with two site nodes connected to a glowing shared ID node.
 */
function createPngIcon(size) {
  const width = size;
  const height = size;
  const raw = Buffer.alloc((width * 4 + 1) * height);

  const setPixel = (x, y, r, g, b, a = 255) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    const offset = iy * (width * 4 + 1) + 1 + ix * 4;
    const alpha = a / 255;
    const inv = 1 - alpha;
    raw[offset] = Math.round(r * alpha + raw[offset] * inv);
    raw[offset + 1] = Math.round(g * alpha + raw[offset + 1] * inv);
    raw[offset + 2] = Math.round(b * alpha + raw[offset + 2] * inv);
    raw[offset + 3] = Math.min(255, Math.round(a + raw[offset + 3] * inv));
  };

  const radius = size * 0.22;
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      // Rounded square mask
      const dx = Math.max(radius - x, 0, x - (width - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (height - 1 - radius));
      const dist = Math.hypot(dx, dy);
      if (dist <= radius + 0.5) {
        const edgeAlpha = dist <= radius - 0.5 ? 255 : Math.max(0, Math.round((radius + 0.5 - dist) * 255));
        const t = (x + y) / (width + height);
        const r = Math.round(15 + t * 18);
        const g = Math.round(23 + t * 24);
        const b = Math.round(42 + t * 44);
        setPixel(x, y, r, g, b, edgeAlpha);
      }
    }
  }

  const drawLine = (x0, y0, x1, y1, thickness, color) => {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const cx = x0 + (x1 - x0) * t;
      const cy = y0 + (y1 - y0) * t;
      for (let oy = -thickness; oy <= thickness; oy++) {
        for (let ox = -thickness; ox <= thickness; ox++) {
          const d = Math.hypot(ox, oy);
          if (d <= thickness) {
            const a = Math.round((1 - Math.max(0, d - (thickness - 1))) * color[3]);
            setPixel(cx + ox, cy + oy, color[0], color[1], color[2], Math.max(0, Math.min(255, a)));
          }
        }
      }
    }
  };

  const drawCircle = (cx, cy, rad, color) => {
    for (let y = Math.floor(cy - rad - 1); y <= Math.ceil(cy + rad + 1); y++) {
      for (let x = Math.floor(cx - rad - 1); x <= Math.ceil(cx + rad + 1); x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d <= rad + 0.6) {
          const a = d <= rad - 0.6 ? color[3] : Math.round(((rad + 0.6 - d) / 1.2) * color[3]);
          setPixel(x, y, color[0], color[1], color[2], Math.max(0, Math.min(255, a)));
        }
      }
    }
  };

  // Three nodes: Top-left site, Top-right site, Bottom-center Shared ID
  const n1 = [size * 0.28, size * 0.30];
  const n2 = [size * 0.72, size * 0.30];
  const center = [size * 0.50, size * 0.70];
  const lineW = Math.max(1, size * 0.055);

  drawLine(n1[0], n1[1], center[0], center[1], lineW, [148, 163, 184, 210]);
  drawLine(n2[0], n2[1], center[0], center[1], lineW, [148, 163, 184, 210]);
  drawLine(n1[0], n1[1], n2[0], n2[1], Math.max(0.8, lineW * 0.6), [56, 189, 248, 110]);

  // Glow around shared ID node
  drawCircle(center[0], center[1], size * 0.21, [244, 63, 94, 70]);
  // Nodes
  drawCircle(n1[0], n1[1], size * 0.13, [56, 189, 248, 255]);
  drawCircle(n2[0], n2[1], size * 0.13, [56, 189, 248, 255]);
  drawCircle(center[0], center[1], size * 0.15, [244, 63, 94, 255]);
  drawCircle(center[0], center[1], size * 0.06, [255, 255, 255, 255]);

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function main() {
  console.log('[1/3] Building UI pages with Vite...');
  await viteBuild({ configFile: resolve(root, 'vite.config.ts') });

  console.log('[2/3] Bundling Background Service Worker & Content Script...');
  await esbuild({
    entryPoints: [resolve(root, 'src/background/index.ts')],
    outfile: resolve(dist, 'background.js'),
    bundle: true,
    format: 'esm',
    target: 'chrome120',
    minify: false,
    sourcemap: true,
  });

  await esbuild({
    entryPoints: [resolve(root, 'src/content/index.ts')],
    outfile: resolve(dist, 'content.js'),
    bundle: true,
    format: 'iife',
    target: 'chrome120',
    minify: false,
    sourcemap: true,
  });

  console.log('[3/3] Generating icons and verifying manifest...');
  const iconsDir = resolve(dist, 'icons');
  mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 48, 128]) {
    writeFileSync(resolve(iconsDir, `icon${size}.png`), createPngIcon(size));
  }
  cpSync(resolve(root, 'public/manifest.json'), resolve(dist, 'manifest.json'));
  cpSync(resolve(root, 'public/_locales'), resolve(dist, '_locales'), { recursive: true });

  console.log('Build complete -> dist/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
