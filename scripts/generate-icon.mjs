import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const size = 128;
const pixels = Buffer.alloc(size * size * 4);

function setPixel(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const idx = (y * size + x) * 4;
  const srcA = a / 255;
  const dstA = pixels[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  pixels[idx] = Math.round((r * srcA + pixels[idx] * dstA * (1 - srcA)) / outA);
  pixels[idx + 1] = Math.round((g * srcA + pixels[idx + 1] * dstA * (1 - srcA)) / outA);
  pixels[idx + 2] = Math.round((b * srcA + pixels[idx + 2] * dstA * (1 - srcA)) / outA);
  pixels[idx + 3] = Math.round(outA * 255);
}

function dist(x1, y1, x2, y2) {
  return Math.hypot(x1 - x2, y1 - y2);
}

function insideRoundedRect(x, y, left, top, right, bottom, radius) {
  if (x < left || x > right || y < top || y > bottom) return false;
  const cx = Math.max(left + radius, Math.min(x, right - radius));
  const cy = Math.max(top + radius, Math.min(y, bottom - radius));
  return dist(x, y, cx, cy) <= radius;
}

// Draw rounded blue gradient background + white cloud shape
for (let y = 0; y < size; y += 1) {
  for (let x = 0; x < size; x += 1) {
    if (insideRoundedRect(x + 0.5, y + 0.5, 6, 6, size - 6, size - 6, 26)) {
      const t = (x + y) / (2 * size);
      const r = Math.round(29 + (59 - 29) * t);
      const g = Math.round(78 + (130 - 78) * t);
      const b = Math.round(216 + (246 - 216) * t);
      setPixel(x, y, r, g, b, 255);
    }

    // White cloud silhouette centered at (64, 68)
    const px = x + 0.5;
    const py = y + 0.5;
    const inCloud =
      dist(px, py, 60, 56) <= 22 ||
      dist(px, py, 41, 68) <= 15 ||
      dist(px, py, 82, 66) <= 16 ||
      insideRoundedRect(px, py, 34, 62, 92, 83, 10);

    if (inCloud) {
      setPixel(x, y, 255, 255, 255, 255);
    }
  }
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const rawRows = Buffer.alloc(size * (1 + size * 4));
for (let y = 0; y < size; y += 1) {
  const rowStart = y * (1 + size * 4);
  rawRows[rowStart] = 0;
  pixels.copy(rawRows, rowStart + 1, y * size * 4, (y + 1) * size * 4);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(rawRows)),
  chunk('IEND', Buffer.alloc(0)),
]);

const outPath = path.resolve(import.meta.dirname, '..', 'resources', 'icon.png');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, png);
console.log('Generated icon:', outPath, png.length, 'bytes');
