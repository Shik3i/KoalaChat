#!/usr/bin/env node
/**
 * Imports the hand-off pixel art of KoalaChat's koala into the app. The art (one PNG sheet per
 * animation, 256×256 cells laid out row by row, plus manifest.json with grid, frame count, fps, loop
 * range and follow-up clips) is the source of truth; it lives outside the repository, by default in
 * the ignored `.local/koala-art/`. This script validates every sheet against the manifest, copies the
 * runtime sheets (pixels copied 1:1, cells cropped to each clip's union bounding box, indexed PNG when
 * the colours fit) and writes the atlas the runtime reads. Previews, drafts and raw sheets stay where they are. Outputs:
 *
 *   public/koala/sprites/<clip>.webp  (one lossless WebP sheet per manifest animation)
 *   public/koala/koala-still.png      (start screen before JS: first idle frame)
 *   src/koala/atlas.json              (cell size, ground row, per clip: grid, fps, loop range,
 *                                      follow-ups, anchors, the frames a loop may be left at and
 *                                      which transitions are seamless)
 *
 *   node scripts/build-koala-sprites.mjs [--from <dir>]     (default .local/koala-art, or $KOALA_ART)
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fromAt = process.argv.indexOf("--from");
const source = resolve(root, fromAt > 0 ? process.argv[fromAt + 1] : process.env.KOALA_ART || join(".local", "koala-art"));
const manifestPath = join(source, "manifest.json");
if (!existsSync(manifestPath)) {
  console.error(`Koala art not found: ${manifestPath}`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (manifest.frameIndexBase !== 0) throw new Error("manifest: frameIndexBase must be 0");

// ---- PNG ----------------------------------------------------------------------------------------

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

/** Decodes an 8-bit RGBA or RGB PNG (non-interlaced) into RGBA bytes. */
function decodePng(file) {
  const buf = readFileSync(file);
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error(`${file}: not a PNG`);
  let at = 8;
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const kind = buf.toString("ascii", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (kind === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      type = data[9];
      interlace = data[12];
    } else if (kind === "IDAT") idat.push(data);
    at += 12 + len;
  }
  if (depth !== 8 || (type !== 6 && type !== 2) || interlace) throw new Error(`${file}: expected 8-bit RGB(A), non-interlaced`);
  const channels = type === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let p;
      if (filter === 0) p = 0;
      else if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = (line[x] + p) & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      out[o] = line[x * channels];
      out[o + 1] = line[x * channels + 1];
      out[o + 2] = line[x * channels + 2];
      out[o + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    prev = line;
  }
  return { width, height, rgba: out };
}

/** Lossless PNG: indexed with tRNS when ≤256 colours (fully transparent pixels merged), else RGBA. */
function encodePng(width, height, rgba) {
  const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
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
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// ---- cells --------------------------------------------------------------------------------------

function cellOf(sheet, columns, cell, frame) {
  const out = Buffer.alloc(cell * cell * 4);
  const ox = (frame % columns) * cell;
  const oy = Math.floor(frame / columns) * cell;
  for (let y = 0; y < cell; y++) sheet.rgba.copy(out, y * cell * 4, ((oy + y) * sheet.width + ox) * 4, ((oy + y) * sheet.width + ox + cell) * 4);
  return out;
}
/** Pixels that differ visibly (alpha or colour) between two cells. */
function difference(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    const aa = a[i + 3], ba = b[i + 3];
    if (aa < 16 && ba < 16) continue;
    if (Math.abs(aa - ba) > 32 || Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 48) n++;
  }
  return n;
}
/** Lowest opaque row (exclusive) of a cell: where the feet stand. */
function groundOf(cellRgba, cell) {
  for (let y = cell - 1; y >= 0; y--) {
    for (let x = 0; x < cell; x++) if (cellRgba[(y * cell + x) * 4 + 3] > 128) return y + 1;
  }
  return cell;
}

/** Union of the opaque pixels of all frames: [x, y, width, height] in cell coordinates. */
function unionBox(sheet, anim, cell) {
  let x0 = cell, y0 = cell, x1 = 0, y1 = 0;
  for (let f = 0; f < anim.frames; f++) {
    const ox = (f % anim.columns) * cell;
    const oy = Math.floor(f / anim.columns) * cell;
    for (let y = 0; y < cell; y++) {
      const row = ((oy + y) * sheet.width + ox) * 4;
      for (let x = 0; x < cell; x++) {
        if (sheet.rgba[row + x * 4 + 3] === 0) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0) return [0, 0, 1, 1];
  return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}
function pack(sheet, anim, cell, [bx, by, bw, bh]) {
  const rows = Math.ceil(anim.frames / anim.columns);
  const width = anim.columns * bw;
  const height = rows * bh;
  const rgba = Buffer.alloc(width * height * 4);
  for (let f = 0; f < anim.frames; f++) {
    const sx = (f % anim.columns) * cell + bx;
    const sy = Math.floor(f / anim.columns) * cell + by;
    const dx = (f % anim.columns) * bw;
    const dy = Math.floor(f / anim.columns) * bh;
    for (let y = 0; y < bh; y++) {
      sheet.rgba.copy(rgba, ((dy + y) * width + dx) * 4, ((sy + y) * sheet.width + sx) * 4, ((sy + y) * sheet.width + sx + bw) * 4);
    }
  }
  return { width, height, rgba };
}

// ---- import -------------------------------------------------------------------------------------

/** A loop may be left (or blended out of) at frames that match its rest pose closely. */
const NEUTRAL = 300;

const outDir = join(root, "public", "koala", "sprites");
rmSync(outDir, { recursive: true, force: true });
for (const legacy of ["light", "dark"]) rmSync(join(root, "public", "koala", legacy), { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const atlas = { cell: 0, ground: 0, clips: {} };
let bytes = 0;
let decodedBytes = 0;
let frames = 0;
let idle0;
const missing = [];
/** First frame and rest pose (loop start, or last frame of a one-shot) of every clip. */
const edges = new Map();
for (const anim of manifest.animations) {
  const file = join(source, anim.file);
  if (!existsSync(file)) {
    missing.push(file);
    continue;
  }
  const size = anim.cellSize;
  const cell = typeof size === "number" ? size : size.width;
  if (typeof size === "object" && size.height !== size.width) throw new Error(`${anim.name}: cells must be square`);
  atlas.cell ||= cell;
  if (cell !== atlas.cell) throw new Error(`${anim.name}: cell ${cell} differs from ${atlas.cell}`);
  const sheet = decodePng(file);
  if (sheet.width !== anim.columns * cell || sheet.height !== anim.rows * cell) {
    throw new Error(`${anim.name}: sheet is ${sheet.width}×${sheet.height}, manifest says ${anim.columns}×${anim.rows} cells of ${cell}`);
  }
  if (anim.frames > anim.columns * anim.rows || anim.frames < 1) throw new Error(`${anim.name}: ${anim.frames} frames do not fit the grid`);
  // Repack the frames tightly: only the clip's union bounding box per cell (lossless; the art's
  // pixels are copied 1:1). This roughly halves download and decoded memory.
  const box = unionBox(sheet, anim, cell);
  const packed = pack(sheet, anim, cell, box);
  const png = encodePng(packed.width, packed.height, packed.rgba);
  const tmpPng = join(outDir, `${anim.name}.tmp.png`);
  const outWebp = join(outDir, `${anim.name}.webp`);
  writeFileSync(tmpPng, png);
  try {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", tmpPng, "-c:v", "libwebp", "-lossless", "1", "-compression_level", "6", outWebp]);
  } finally {
    rmSync(tmpPng, { force: true });
  }
  bytes += statSync(outWebp).size;
  decodedBytes += packed.width * packed.height * 4;
  frames += anim.frames;

  const clip = { columns: anim.columns, frames: anim.frames, fps: anim.fps, loop: Boolean(anim.loop), box };
  if (anim.loop) {
    const start = anim.loopStartFrame ?? 0;
    const end = anim.loopEndFrameExclusive ?? anim.frames;
    if (start || end !== anim.frames) clip.loopRange = [start, end];
    const rest = cellOf(sheet, anim.columns, cell, start);
    const exits = [];
    for (let f = start; f < end; f++) if (difference(rest, cellOf(sheet, anim.columns, cell, f)) < NEUTRAL) exits.push(f);
    clip.exits = exits;
  }
  if (anim.holdLastFrame) {
    clip.hold = true;
    // A held pose can be left without a jump at frames that match it; before `pivot` the clip is
    // still closer to its start, so letting go there plays it back instead of running the exit.
    const first = cellOf(sheet, anim.columns, cell, 0);
    const held = cellOf(sheet, anim.columns, cell, anim.frames - 1);
    const exits = [];
    let pivot = anim.frames - 1;
    for (let f = anim.frames - 1; f >= 0; f--) {
      const frame = cellOf(sheet, anim.columns, cell, f);
      const toHeld = difference(frame, held);
      if (toHeld < NEUTRAL) exits.unshift(f);
      if (toHeld < difference(frame, first)) pivot = f;
    }
    clip.exits = exits;
    clip.pivot = pivot;
  }
  if (anim.next) clip.next = anim.next;
  const on = {};
  for (const [key, value] of Object.entries(anim)) if (/^on[A-Z]/.test(key)) on[key[2].toLowerCase() + key.slice(3)] = value;
  if (Object.keys(on).length) clip.on = on;
  if (anim.edgeAnchor) clip.edge = anim.edgeAnchor;
  if (anim.overlayAnchor) clip.overlay = { ...anim.overlayAnchor, kind: anim.overlay };
  if (anim.triggerHint) {
    const hint = anim.triggerHint;
    clip.trigger = { event: hint.event, min: hint.minSeconds ?? 0, cooldown: hint.cooldownSeconds ?? 0, rare: Boolean(hint.rare) };
  }
  atlas.clips[anim.name] = clip;
  const restFrame = anim.loop ? (anim.loopStartFrame ?? 0) : anim.frames - 1;
  edges.set(anim.name, { first: cellOf(sheet, anim.columns, cell, 0), rest: cellOf(sheet, anim.columns, cell, restFrame) });
  if (anim.name === "idle") {
    idle0 = cellOf(sheet, anim.columns, cell, 0);
    atlas.ground = groundOf(idle0, cell);
  }
}
if (missing.length) {
  console.error(`Missing koala sheets:\n${missing.join("\n")}`);
  process.exit(1);
}
if (!idle0) throw new Error("manifest has no idle animation");
// Where clips meet without a visible jump: starts and ends in the idle pose, and follow-ups whose
// first frame continues the rest pose. Everything else gets a short dithered dissolve at runtime.
for (const [name, clip] of Object.entries(atlas.clips)) {
  const { first, rest } = edges.get(name);
  clip.head = difference(first, idle0) < NEUTRAL;
  clip.tail = difference(rest, idle0) < NEUTRAL;
  const seams = {};
  for (const target of new Set([clip.next, ...Object.values(clip.on ?? {})].filter(Boolean))) {
    if (!edges.has(target)) throw new Error(`${name}: follow-up ${target} is not in the manifest`);
    seams[target] = difference(rest, edges.get(target).first) < NEUTRAL;
  }
  if (Object.keys(seams).length) clip.seams = seams;
}
writeFileSync(join(root, "public", "koala", "koala-still.png"), encodePng(atlas.cell, atlas.cell, idle0));
writeFileSync(join(root, "src", "koala", "atlas.json"), JSON.stringify(atlas) + "\n");
console.log(`imported ${manifest.animations.length} clips (${frames} frames, ${atlas.cell}px cells) from ${source}: ` +
  `${(bytes / 1024 / 1024).toFixed(1)} MiB, ${(decodedBytes / 1024 / 1024).toFixed(0)} MiB decoded`);
