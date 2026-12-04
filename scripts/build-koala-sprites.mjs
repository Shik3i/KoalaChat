#!/usr/bin/env node
/**
 * Bakes KoalaChat's pixel koala into sprite sheets. The rig and its animation clips live in
 * src/koala/engine.ts (pure TypeScript, run here through Node's type stripping); every clip is sampled
 * at its frame rate, rasterised once (theme-independent palette indices) and coloured per theme.
 * Each clip gets its own sheet per theme so the app only loads (and decodes) the clips it plays.
 * Identical frames within a clip are stored once. Outputs:
 *
 *   public/koala/<theme>/<clip>.png   (indexed PNG when the colours fit, else RGBA)
 *   public/koala/koala-still.png      (start screen before JS)
 *   src/koala/atlas.json              (frame size, ground row, per clip: fps, loop, columns, frames)
 *
 *   node scripts/build-koala-sprites.mjs [--preview <dir>]
 *     --preview also writes a frame grid per clip and theme (every frame, 1×, on a theme background).
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const engine = await import(pathToFileURL(join(root, "src", "koala", "engine.ts")).href);
const { CLIP_NAMES, CLIPS, KOALA_SIZE, KOALA_GROUND, KOALA_UNIT, koalaPalette, rasterKoala, colorizeKoala, sampleClip, createFrameBuffers } = engine;
const S = KOALA_SIZE;

function crc32(buf) {
  let crc = -1;
  for (const byte of buf) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** PNG from little-endian RGBA uint32 pixels: indexed with tRNS when ≤256 colours, else RGBA. */
function png(width, height, pixels) {
  const index = new Map([[0, 0]]);
  const colors = [0];
  for (let i = 0; i < pixels.length && colors.length <= 256; i++) {
    let c = pixels[i] >>> 0;
    if ((c >>> 24) === 0) c = 0;
    if (!index.has(c)) {
      index.set(c, colors.length);
      colors.push(c);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  if (colors.length <= 256) {
    const raw = Buffer.alloc((width + 1) * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let c = pixels[y * width + x] >>> 0;
        if ((c >>> 24) === 0) c = 0;
        raw[y * (width + 1) + 1 + x] = index.get(c);
      }
    }
    const plte = Buffer.alloc(colors.length * 3);
    const trns = Buffer.alloc(colors.length);
    colors.forEach((c, i) => {
      plte[i * 3] = c & 255; plte[i * 3 + 1] = (c >>> 8) & 255; plte[i * 3 + 2] = (c >>> 16) & 255;
      trns[i] = c >>> 24;
    });
    ihdr[9] = 3;
    return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("PLTE", plte), chunk("tRNS", trns),
      chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
  }
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(pixels.buffer, pixels.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function grid(frames, columns, background = 0) {
  const rows = Math.ceil(frames.length / columns);
  const sheet = new Uint32Array(columns * S * rows * S).fill(background);
  frames.forEach((frame, i) => {
    const ox = (i % columns) * S;
    const oy = Math.floor(i / columns) * S;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const c = frame[y * S + x];
        if (!background) sheet[(oy + y) * columns * S + ox + x] = c;
        else if (c >>> 24) {
          const a = (c >>> 24) / 255;
          const d = background;
          const ch = (sh) => Math.round(((c >>> sh) & 255) * a + ((d >>> sh) & 255) * (1 - a));
          sheet[(oy + y) * columns * S + ox + x] = ((0xff << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0;
        }
      }
    }
  });
  return { sheet, width: columns * S, height: rows * S };
}

const started = Date.now();
const buffers = createFrameBuffers();
const themes = { light: koalaPalette("light"), dark: koalaPalette("dark") };
const outDir = join(root, "public", "koala");
for (const theme of Object.keys(themes)) {
  rmSync(join(outDir, theme), { recursive: true, force: true });
  mkdirSync(join(outDir, theme), { recursive: true });
}
const previewAt = process.argv.indexOf("--preview");
const previewDir = previewAt > 0 && process.argv[previewAt + 1] ? resolve(process.argv[previewAt + 1]) : undefined;
if (previewDir) mkdirSync(previewDir, { recursive: true });

const atlas = { size: S, ground: KOALA_GROUND, unit: KOALA_UNIT, clips: {} };
let totalFrames = 0;
let uniqueFrames = 0;
let bytes = 0;
let still;
for (const name of CLIP_NAMES) {
  const poses = sampleClip(name);
  const fps = CLIPS[name].fps;
  const seen = new Map();
  const unique = [];
  const frames = poses.map((pose, i) => {
    const indices = rasterKoala(pose, i / fps, buffers);
    const key = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength).toString("base64");
    let at = seen.get(key);
    if (at === undefined) {
      at = unique.length;
      seen.set(key, at);
      unique.push(Int16Array.from(indices));
    }
    return at;
  });
  const columns = Math.min(unique.length, Math.max(1, Math.ceil(Math.sqrt(unique.length))));
  for (const [theme, palette] of Object.entries(themes)) {
    const colored = unique.map((indices) => {
      const out = new Uint32Array(S * S);
      colorizeKoala(indices, palette, out);
      return out;
    });
    const { sheet, width, height } = grid(colored, columns);
    const file = png(width, height, sheet);
    bytes += file.length;
    writeFileSync(join(outDir, theme, `${name}.png`), file);
    if (theme === "light" && name === "wave") still = colored[frames[0]];
    if (previewDir) {
      const bg = theme === "dark" ? 0xff261816 : 0xfffef5f3;
      const preview = grid(frames.map((f) => colored[f]), Math.min(frames.length, 12), bg);
      writeFileSync(join(previewDir, `${theme}-${name}.png`), png(preview.width, preview.height, preview.sheet));
    }
  }
  // Effective rate: frames are spread evenly over the clip length.
  atlas.clips[name] = { fps: Number((frames.length / CLIPS[name].length).toFixed(4)), loop: CLIPS[name].loop, columns, frames };
  totalFrames += frames.length;
  uniqueFrames += unique.length;
}
writeFileSync(join(outDir, "koala-still.png"), png(S, S, still));
writeFileSync(join(root, "src", "koala", "atlas.json"), JSON.stringify(atlas) + "\n");
console.log(`baked ${CLIP_NAMES.length} clips at ${S}px: ${totalFrames} frames (${uniqueFrames} unique), ` +
  `${(bytes / 1024 / 1024).toFixed(1)} MiB for both themes, ${((Date.now() - started) / 1000).toFixed(0)} s`);
