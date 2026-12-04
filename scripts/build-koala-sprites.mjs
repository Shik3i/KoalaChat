#!/usr/bin/env node
/**
 * Bakes KoalaChat's pixel koala into sprite sheets. The rig and its animation clips live in
 * src/koala/engine.ts (pure TypeScript, run here through Node's type stripping); every clip is sampled
 * at its frame rate, rasterised at 72×72 and packed into one atlas per theme. Identical frames are
 * stored once. Outputs:
 *
 *   public/koala/koala-atlas-light.png, public/koala/koala-atlas-dark.png  (indexed PNG)
 *   public/koala/koala-still.png                                            (start screen before JS)
 *   src/koala/atlas.json                                                    (clip → frame indices)
 *
 *   node scripts/build-koala-sprites.mjs [--preview <dir>]   (--preview also writes each clip as PNG strip)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const engine = await import(pathToFileURL(join(root, "src", "koala", "engine.ts")).href);
const { CLIP_NAMES, CLIPS, KOALA_SIZE, KOALA_GROUND, koalaPalette, renderKoala, sampleClip, createFrameBuffers } = engine;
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
/** Indexed PNG (colour type 3) with a tRNS chunk; `pixels` are little-endian RGBA uint32. */
function indexedPng(width, height, pixels) {
  const index = new Map([[0, 0]]);
  const colors = [0];
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) {
      let c = pixels[y * width + x] >>> 0;
      if ((c >>> 24) === 0) c = 0;
      let i = index.get(c);
      if (i === undefined) {
        i = colors.length;
        if (i > 255) throw new Error("more than 256 colours");
        index.set(c, i);
        colors.push(c);
      }
      raw[y * (width + 1) + 1 + x] = i;
    }
  }
  const plte = Buffer.alloc(colors.length * 3);
  const trns = Buffer.alloc(colors.length);
  colors.forEach((c, i) => {
    plte[i * 3] = c & 255; plte[i * 3 + 1] = (c >>> 8) & 255; plte[i * 3 + 2] = (c >>> 16) & 255;
    trns[i] = c >>> 24;
  });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 3;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("PLTE", plte), chunk("tRNS", trns),
    chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

const buffers = createFrameBuffers();
const poses = Object.fromEntries(CLIP_NAMES.map((name) => [name, sampleClip(name)]));

function bake(theme) {
  const palette = koalaPalette(theme);
  const unique = [];
  const seen = new Map();
  const clips = {};
  for (const name of CLIP_NAMES) {
    const frames = poses[name].map((pose, i) => {
      const out = new Uint32Array(S * S);
      renderKoala(out, pose, palette, i / CLIPS[name].fps, buffers);
      const key = Buffer.from(out.buffer).toString("base64");
      let at = seen.get(key);
      if (at === undefined) {
        at = unique.length;
        seen.set(key, at);
        unique.push(out);
      }
      return at;
    });
    clips[name] = { fps: CLIPS[name].fps, loop: CLIPS[name].loop, frames };
  }
  const columns = Math.ceil(Math.sqrt(unique.length));
  const rows = Math.ceil(unique.length / columns);
  const sheet = new Uint32Array(columns * S * rows * S);
  unique.forEach((frame, i) => {
    const ox = (i % columns) * S;
    const oy = Math.floor(i / columns) * S;
    for (let y = 0; y < S; y++) sheet.set(frame.subarray(y * S, y * S + S), (oy + y) * columns * S + ox);
  });
  return { png: indexedPng(columns * S, rows * S, sheet), columns, count: unique.length, clips, unique };
}

const outDir = join(root, "public", "koala");
mkdirSync(outDir, { recursive: true });
const light = bake("light");
const dark = bake("dark");
if (JSON.stringify(light.clips) !== JSON.stringify(dark.clips)) throw new Error("themes disagree on frame layout");
writeFileSync(join(outDir, "koala-atlas-light.png"), light.png);
writeFileSync(join(outDir, "koala-atlas-dark.png"), dark.png);
writeFileSync(join(outDir, "koala-still.png"), indexedPng(S, S, light.unique[light.clips.wave.frames[0]]));
writeFileSync(join(root, "src", "koala", "atlas.json"), JSON.stringify({
  size: S, ground: KOALA_GROUND, columns: light.columns, count: light.count, clips: light.clips,
}) + "\n");
const total = Object.values(light.clips).reduce((n, c) => n + c.frames.length, 0);
console.log(`baked ${CLIP_NAMES.length} clips, ${total} frames (${light.count} unique), atlas ${light.columns * S}px wide; ` +
  `light ${(light.png.length / 1024).toFixed(0)} KiB, dark ${(dark.png.length / 1024).toFixed(0)} KiB`);

const previewAt = process.argv.indexOf("--preview");
if (previewAt > 0 && process.argv[previewAt + 1]) {
  const dir = resolve(process.argv[previewAt + 1]);
  mkdirSync(dir, { recursive: true });
  for (const [theme, baked] of [["light", light], ["dark", dark]]) {
    const bg = theme === "dark" ? 0xff261816 : 0xfffef5f3;
    for (const name of CLIP_NAMES) {
      const frames = baked.clips[name].frames;
      const scale = 4;
      const w = frames.length * S * scale;
      const strip = new Uint32Array(w * S * scale);
      frames.forEach((f, n) => {
        const src = baked.unique[f];
        for (let y = 0; y < S * scale; y++) for (let x = 0; x < S * scale; x++) {
          const c = src[Math.floor(y / scale) * S + Math.floor(x / scale)];
          strip[y * w + n * S * scale + x] = (c >>> 24) > 200 ? c : bg;
        }
      });
      // Truecolour preview strip.
      const raw = Buffer.alloc((w * 4 + 1) * S * scale);
      for (let y = 0; y < S * scale; y++) {
        raw[y * (w * 4 + 1)] = 0;
        Buffer.from(strip.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
      }
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(S * scale, 4); ihdr[8] = 8; ihdr[9] = 6;
      writeFileSync(join(dir, `${theme}-${name}.png`), Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
        chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
      ]));
    }
  }
  console.log(`previews in ${dir}`);
}
