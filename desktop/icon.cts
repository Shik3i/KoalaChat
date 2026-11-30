import { deflateSync } from "node:zlib";

const crcTable = Uint32Array.from({ length: 256 }, (_v, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const header = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.byteLength, 0);
  const body = Buffer.concat([header, Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.subarray(y * width * 4, (y + 1) * width * 4).forEach((v, i) => {
      raw[y * stride + 1 + i] = v;
    });
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const compressed = deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function setPixel(rgba: Uint8Array, width: number, x: number, y: number, r: number, g: number, b: number, a = 255) {
  if (x < 0 || y < 0 || x >= width) return;
  const i = (y * width + x) * 4;
  if (i + 3 >= rgba.length) return;
  rgba[i] = r;
  rgba[i + 1] = g;
  rgba[i + 2] = b;
  rgba[i + 3] = a;
}

export function createAppIconPng(size = 32): Buffer {
  const rgba = new Uint8Array(size * size * 4);
  const radius = Math.max(4, Math.round(size * 0.22));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.max(0, Math.abs(x - (size - 1) / 2) - (size / 2 - radius));
      const dy = Math.max(0, Math.abs(y - (size - 1) / 2) - (size / 2 - radius));
      if (dx * dx + dy * dy > radius * radius) continue;
      // Smooth gradient violet -> indigo background
      const t = (x + y) / (2 * size);
      setPixel(rgba, size, x, y, Math.round(138 - t * 38), Math.round(108 - t * 34), Math.round(240 - t * 30), 255);
    }
  }
  // White stylized 'K' monogram in the center
  const left = Math.round(size * 0.28);
  const right = Math.round(size * 0.72);
  const top = Math.round(size * 0.24);
  const bottom = Math.round(size * 0.76);
  const midY = Math.round((top + bottom) / 2);
  const stem = Math.max(2, Math.round(size * 0.1));
  for (let y = top; y <= bottom; y++) {
    for (let dx = 0; dx < stem; dx++) setPixel(rgba, size, left + dx, y, 255, 255, 255);
  }
  const steps = Math.max(1, bottom - midY);
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(left + stem + (right - (left + stem)) * (i / steps));
    const yUp = midY - i;
    const yDown = midY + i;
    for (let d = 0; d < stem; d++) {
      setPixel(rgba, size, x - d, yUp, 255, 255, 255);
      setPixel(rgba, size, x - d, yDown, 255, 255, 255);
    }
  }
  return encodePngRgba(size, size, rgba);
}

export function createAppIconIco(): Buffer {
  const png = createAppIconPng(64);
  const header = Buffer.alloc(6 + 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(1, 4); // 1 image
  header[6] = 64; // width
  header[7] = 64; // height
  header.writeUInt16LE(1, 10); // planes
  header.writeUInt16LE(32, 12); // bpp
  header.writeUInt32LE(png.byteLength, 14);
  header.writeUInt32LE(header.byteLength, 18);
  return Buffer.concat([header, png]);
}

export function createBadgePng(count: number): Buffer {
  const size = 16;
  const rgba = new Uint8Array(size * size * 4);
  const center = 7.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dist = Math.hypot(x - center, y - center);
      if (dist <= 7.2) setPixel(rgba, size, x, y, 168, 49, 101, 255);
      if (count > 0 && dist <= 3.1) setPixel(rgba, size, x, y, 255, 255, 255, 255);
    }
  }
  return encodePngRgba(size, size, rgba);
}
