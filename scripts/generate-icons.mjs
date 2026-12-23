import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Generates crisp anti-aliased StaticGEO PNG icons (16, 32, 48, 128) using pure Node.js
 * with zero native dependencies.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // Filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // Bit depth
  ihdr[9] = 6; // Color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function blendPixel(buf, idx, r, g, b, a) {
  const srcA = clamp(a, 0, 1);
  if (srcA <= 0) return;
  const dstA = buf[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
  buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
  buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const half = size / 2;
  const pad = size * 0.06;
  const radius = size * 0.22;
  const boxHalf = half - pad - radius;
  const aa = Math.max(0.8, size * 0.015);

  // Geometric nodes (normalized -1..1 space)
  const nodes = [
    { x: 0.0, y: -0.44, r: 0.11 },
    { x: 0.42, y: -0.1, r: 0.1 },
    { x: 0.28, y: 0.4, r: 0.1 },
    { x: -0.34, y: 0.34, r: 0.1 },
    { x: -0.42, y: -0.14, r: 0.1 },
    { x: 0.0, y: 0.04, r: 0.135 },
  ];
  const edges = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 0],
    [0, 5],
    [1, 5],
    [2, 5],
    [3, 5],
    [4, 5],
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const dx = Math.abs(px - half) - boxHalf;
      const dy = Math.abs(py - half) - boxHalf;
      const sdf = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;

      const bgAlpha = 1 - smoothstep(-aa, aa, sdf);
      if (bgAlpha <= 0) continue;

      const idx = (y * size + x) * 4;
      // Rich indigo-slate diagonal gradient background
      const t = clamp((px + py) / (2 * size), 0, 1);
      const bgR = 15 + t * 18;
      const bgG = 23 + t * 28;
      const bgB = 46 + t * 52;
      blendPixel(rgba, idx, bgR, bgG, bgB, bgAlpha);

      // Subtle inner border ring
      const borderAlpha = (1 - smoothstep(0, aa * 1.6, Math.abs(sdf + size * 0.03))) * 0.35 * bgAlpha;
      if (borderAlpha > 0) {
        blendPixel(rgba, idx, 56, 189, 248, borderAlpha);
      }

      // Normalized coordinates for emblem
      const nx = (px - half) / (size * 0.42);
      const ny = (py - half) / (size * 0.42);

      // Subtle outer radar ring
      const ringDist = Math.abs(Math.hypot(nx, ny) - 0.64);
      const ringA = (1 - smoothstep(0.018, 0.055, ringDist)) * 0.25 * bgAlpha;
      if (ringA > 0) {
        blendPixel(rgba, idx, 52, 211, 153, ringA);
      }

      // Edges
      const stroke = Math.max(0.045, 1.35 / (size * 0.42));
      for (const [a, b] of edges) {
        const d = distToSegment(nx, ny, nodes[a].x, nodes[a].y, nodes[b].x, nodes[b].y);
        const edgeA = (1 - smoothstep(stroke * 0.65, stroke * 1.25, d)) * 0.78 * bgAlpha;
        if (edgeA > 0) {
          blendPixel(rgba, idx, 56, 189, 248, edgeA);
        }
      }

      // Nodes
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const d = Math.hypot(nx - n.x, ny - n.y);
        const nodeA = (1 - smoothstep(n.r - 0.035, n.r + 0.035, d)) * bgAlpha;
        if (nodeA > 0) {
          if (i === 5) {
            // Center emerald node
            blendPixel(rgba, idx, 16, 185, 129, nodeA);
            const coreA = (1 - smoothstep(n.r * 0.35, n.r * 0.6, d)) * bgAlpha;
            blendPixel(rgba, idx, 236, 253, 245, coreA);
          } else {
            blendPixel(rgba, idx, 224, 242, 254, nodeA);
          }
        }
      }
    }
  }

  return encodePng(size, size, rgba);
}

export function generateIcons(outDir) {
  const iconsDir = path.join(outDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const png = renderIcon(size);
    fs.writeFileSync(path.join(iconsDir, `icon-${size}.png`), png);
  }
}
