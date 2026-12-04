#!/usr/bin/env node
/**
 * Draws KoalaChat's pixel-art koala and writes the sprite sheet to public/koala/koala-sprites.png.
 * Every pixel comes from the shapes below: no external art. Each row of the sheet is one animation,
 * each 32×32 cell one frame (see ANIMATIONS, mirrored in src/koala.ts and src/koala.css).
 *
 *   node scripts/build-koala-sprites.mjs [--preview <dir>]
 *
 * `--preview` additionally writes an 8× enlarged copy for review.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CELL = 32;
const COLS = 8;

const palette = {
  O: [0x2a, 0x2b, 0x3a, 255], // outline
  G: [0x95, 0x9a, 0xae, 255], // fur
  g: [0x74, 0x79, 0x8f, 255], // fur shade
  h: [0xb4, 0xb8, 0xc9, 255], // fur highlight
  L: [0xe3, 0xe4, 0xee, 255], // ear tufts, belly
  l: [0xc4, 0xc6, 0xd6, 255], // belly shade
  E: [0x1a, 0x1b, 0x26, 255], // eyes
  W: [0xff, 0xff, 0xff, 255], // eye highlight
  N: [0x33, 0x34, 0x45, 255], // nose
  n: [0x5c, 0x5e, 0x75, 255], // nose highlight
  P: [0xe8, 0x9d, 0xb3, 255], // blush, tongue
  A: [0x84, 0x75, 0xd6, 255], // phone body (accent)
  a: [0x5d, 0x52, 0x94, 255], // phone shade
  S: [0x9f, 0xe3, 0xc4, 255], // phone screen (mint, like the logo bubble)
  s: [0xe9, 0xfb, 0xf2, 255], // screen glow
  M: [0x6f, 0xcf, 0xa6, 255], // mint marks (sound waves, ring)
  Z: [0x9f, 0xb4, 0xe8, 255], // sleep letters
  H: [0xe8, 0x6c, 0x8e, 255], // heart
  T: [0x7f, 0xc4, 0xf0, 255], // tear
};

function canvas() {
  return Array.from({ length: CELL }, () => Array(CELL).fill("."));
}

function set(c, x, y, color) {
  if (x >= 0 && y >= 0 && x < CELL && y < CELL) c[y][x] = color;
}

/** Filled ellipse whose edge pixels get the outline colour (so every part reads on its own). */
function blob(c, cx, cy, rx, ry, fill, outline = "O") {
  const inside = (x, y) => ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1;
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      if (!inside(x, y)) continue;
      const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
      set(c, x, y, edge && outline ? outline : fill);
    }
  }
}

/** Ellipse without outline, only over pixels that are already painted (shading, tufts). */
function tint(c, cx, cy, rx, ry, fill, only) {
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      if (((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 > 1) continue;
      if (only && !only.includes(c[y][x])) continue;
      set(c, x, y, fill);
    }
  }
}

/** Stamps a small pixel map; "." is transparent. */
function stamp(c, x0, y0, rows) {
  rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== ".") set(c, x0 + x, y0 + y, ch); }));
}

const eyes = {
  open: ["EW", "EE"],
  wide: ["EEW", "EEE", "EEE"],
  half: ["..", "EE"],
  closed: ["..", "OO"],
  happy: [".O.", "O.O"],
  sad: ["O..", ".EE"],
  sadR: ["..O", "EE."],
};

const mouths = {
  smile: ["O..O", ".OO."],
  flat: [".OO.", "...."],
  open: [".OO.", "OPPO", ".OO."],
  small: [".OO.", ".PP."],
  grin: ["OOOO", ".PP."],
  frown: [".OO.", "O..O"],
  o: [".O.", "O.O", ".O."],
};

/**
 * One koala pose.
 * @param {object} p
 */
function koala(p = {}) {
  const {
    dx = 0, dy = 0, headDy = 0, earDy = 0,
    eye = "open", mouth = "smile", blush = true,
    arms = "rest", // rest | phoneEar | phoneFront | phoneLow | waveA | waveB | up
    extra = () => {},
  } = p;
  const c = canvas();
  const X = (v) => v + dx;
  const Y = (v) => v + dy;
  // Body and feet.
  blob(c, X(16), Y(24), 9.5, 6.5, "G");
  tint(c, X(16), Y(25), 5.2, 4.4, "L", ["G"]);
  tint(c, X(16), Y(27), 4.2, 2.2, "l", ["L"]);
  tint(c, X(23.5), Y(25.5), 2.5, 4, "g", ["G"]);
  blob(c, X(10.5), Y(29.5), 3.5, 2.5, "G");
  blob(c, X(21.5), Y(29.5), 3.5, 2.5, "G");
  stamp(c, X(9), Y(30), ["l.l"]);
  stamp(c, X(21), Y(30), ["l.l"]);
  // Ears behind the head.
  const hy = headDy;
  blob(c, X(6.5), Y(7.5 + hy + earDy), 5.6, 5.3, "G");
  blob(c, X(25.5), Y(7.5 + hy + earDy), 5.6, 5.3, "G");
  tint(c, X(7), Y(8 + hy + earDy), 3.4, 3.2, "L", ["G"]);
  tint(c, X(25), Y(8 + hy + earDy), 3.4, 3.2, "L", ["G"]);
  // Head.
  blob(c, X(16), Y(13.5 + hy), 10.6, 8.6, "G");
  tint(c, X(13), Y(8 + hy), 5, 2.2, "h", ["G"]);
  tint(c, X(16), Y(20.5 + hy), 7, 1.6, "g", ["G"]);
  // Face.
  const e = eyes[eye] ?? eyes.open;
  const eyeY = Y(12 + hy) - (e.length > 2 ? 1 : 0);
  const left = eye === "sad" ? eyes.sad : e;
  const right = eye === "sad" ? eyes.sadR : e;
  stamp(c, X(10) - (e[0].length > 2 ? 1 : 0), eyeY, left);
  stamp(c, X(21), eyeY, right);
  blob(c, X(16), Y(15.5 + hy), 2.6, 3.1, "N", "");
  set(c, X(15), Y(13 + hy), "n");
  set(c, X(15), Y(14 + hy), "n");
  const m = mouths[mouth] ?? mouths.smile;
  stamp(c, X(16) - Math.floor(m[0].length / 2), Y(19 + hy), m);
  if (blush) {
    stamp(c, X(8), Y(16 + hy), ["PP"]);
    stamp(c, X(22), Y(16 + hy), ["PP"]);
  }
  // Arms and props.
  const phone = (x, y, screen = "S") => stamp(c, x, y, [
    "OOOOO",
    "OAAAO",
    `O${screen}${screen}${screen}O`,
    `O${screen}${screen}${screen}O`,
    `O${screen}${screen}${screen}O`,
    "OAaAO",
    "OOOOO",
  ]);
  switch (arms) {
    case "rest":
      blob(c, X(10.5), Y(24), 2.6, 3, "G");
      blob(c, X(21.5), Y(24), 2.6, 3, "G");
      break;
    case "up":
      blob(c, X(8.5), Y(21), 2.4, 3.2, "G");
      blob(c, X(23.5), Y(21), 2.4, 3.2, "G");
      break;
    case "phoneEar":
      blob(c, X(10.5), Y(24), 2.6, 3, "G");
      blob(c, X(24.5), Y(20), 2.6, 3.6, "G");
      phone(X(24), Y(11 + hy));
      blob(c, X(25.5), Y(17.5 + hy), 2.2, 2, "G");
      break;
    case "phoneFront":
    case "phoneLow": {
      const py = arms === "phoneLow" ? 23 : 20;
      phone(X(13.5) | 0, Y(py), p.screen ?? "S");
      blob(c, X(12), Y(py + 4.5), 2.4, 2.4, "G");
      blob(c, X(20), Y(py + 4.5), 2.4, 2.4, "G");
      break;
    }
    case "waveA":
    case "waveB":
      blob(c, X(10.5), Y(24), 2.6, 3, "G");
      if (arms === "waveA") {
        blob(c, X(26.5), Y(17.5), 2.4, 3.6, "G");
      } else {
        blob(c, X(28), Y(16), 2.6, 3.4, "G");
      }
      break;
  }
  extra(c, X, Y);
  return c;
}

const heart = ["O.O.", "HOH.", "HHH.", ".H.."];
const zz = ["ZZZ", ".Z.", "ZZZ"];
const ringMark = (c, X, Y, on) => {
  if (!on) return;
  stamp(c, X(10), Y(19), ["M.", ".M"]);
  stamp(c, X(21), Y(19), [".M", "M."]);
  stamp(c, X(9), Y(23), ["M"]);
  stamp(c, X(23), Y(23), ["M"]);
};
const waves = (n) => (c, X, Y) => {
  if (n >= 1) stamp(c, X(29), Y(12), ["M", "M", "M"]);
  if (n >= 2) stamp(c, X(30), Y(10), ["M.", ".M", ".M", ".M", "M."]);
  if (n >= 3) stamp(c, X(31), Y(9), ["M"]);
};

/** Rows of the sheet. Names and frame counts are mirrored in src/koala.ts. */
const ANIMATIONS = [
  ["idle", [
    koala({}), koala({}), koala({ headDy: 1 }), koala({ headDy: 1 }),
    koala({}), koala({}), koala({ eye: "half" }), koala({ eye: "closed" }),
  ]],
  ["sleep", [
    koala({ eye: "closed", mouth: "flat", headDy: 1, extra: (c, X, Y) => stamp(c, X(26), Y(3), zz) }),
    koala({ eye: "closed", mouth: "flat", headDy: 1, extra: (c, X, Y) => stamp(c, X(27), Y(1), zz) }),
    koala({ eye: "closed", mouth: "small", headDy: 2, extra: (c, X, Y) => stamp(c, X(28), Y(0), ["Z.", ".Z"]) }),
    koala({ eye: "closed", mouth: "flat", headDy: 2 }),
  ]],
  ["happy", [
    koala({ eye: "happy", mouth: "grin", arms: "up", dy: -1 }),
    koala({ eye: "happy", mouth: "open", arms: "up", dy: -3, extra: (c, X, Y) => stamp(c, X(26), Y(2), heart) }),
    koala({ eye: "happy", mouth: "grin", arms: "up", dy: -2, extra: (c, X, Y) => stamp(c, X(26), Y(1), heart) }),
    koala({ eye: "happy", mouth: "smile" }),
  ]],
  ["wave", [
    koala({ arms: "waveA", eye: "happy", mouth: "grin" }),
    koala({ arms: "waveB", eye: "happy", mouth: "grin", extra: (c, X, Y) => stamp(c, X(30), Y(10), [".M", "M.", ".M"]) }),
    koala({ arms: "waveA", eye: "happy", mouth: "grin" }),
    koala({ arms: "waveB", eye: "open", mouth: "open", extra: (c, X, Y) => stamp(c, X(30), Y(10), [".M", "M.", ".M"]) }),
    koala({ arms: "waveA", eye: "open", mouth: "smile" }),
    koala({ arms: "rest", eye: "open", mouth: "smile" }),
  ]],
  ["calling", [
    koala({ arms: "phoneEar", mouth: "small", extra: waves(1) }),
    koala({ arms: "phoneEar", mouth: "small", extra: waves(2) }),
    koala({ arms: "phoneEar", mouth: "small", eye: "half", extra: waves(3) }),
    koala({ arms: "phoneEar", mouth: "small", headDy: 1, extra: waves(0) }),
  ]],
  ["ringing", [
    koala({ arms: "phoneFront", eye: "wide", mouth: "o", dx: -1, screen: "s", extra: (c, X, Y) => ringMark(c, X, Y, true) }),
    koala({ arms: "phoneFront", eye: "wide", mouth: "o", dx: 1 }),
    koala({ arms: "phoneFront", eye: "wide", mouth: "o", dx: -1, screen: "s", extra: (c, X, Y) => ringMark(c, X, Y, true) }),
    koala({ arms: "phoneFront", eye: "open", mouth: "smile", dx: 0 }),
  ]],
  ["talking", [
    koala({ mouth: "open" }),
    koala({ mouth: "small", earDy: -1 }),
    koala({ mouth: "open", headDy: 1 }),
    koala({ mouth: "smile", eye: "half" }),
  ]],
  ["ended", [
    koala({ arms: "phoneLow", eye: "sad", mouth: "frown", headDy: 1, blush: false, screen: "a" }),
    koala({ arms: "phoneLow", eye: "sad", mouth: "frown", headDy: 1, blush: false, screen: "a",
      extra: (c, X, Y) => stamp(c, X(9), Y(15), ["T"]) }),
    koala({ arms: "phoneLow", eye: "sad", mouth: "frown", headDy: 1, blush: false, screen: "a",
      extra: (c, X, Y) => stamp(c, X(9), Y(17), ["T", "T"]) }),
    koala({ arms: "phoneLow", eye: "closed", mouth: "frown", headDy: 2, blush: false, screen: "a" }),
  ]],
];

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

function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const i = y * (width * 4 + 1) + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const width = CELL * COLS;
const height = CELL * ANIMATIONS.length;
const sheetPixel = (x, y) => {
  const [, frames] = ANIMATIONS[Math.floor(y / CELL)];
  const frame = frames[Math.floor(x / CELL)];
  if (!frame) return [0, 0, 0, 0];
  const ch = frame[y % CELL][x % CELL];
  return ch === "." ? [0, 0, 0, 0] : palette[ch];
};

const out = join(root, "public", "koala", "koala-sprites.png");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png(width, height, sheetPixel));
console.log(`wrote ${out} (${width}×${height}, ${ANIMATIONS.map(([name, f]) => `${name}:${f.length}`).join(" ")})`);

const previewAt = process.argv.indexOf("--preview");
if (previewAt > 0 && process.argv[previewAt + 1]) {
  const scale = 8;
  const dir = resolve(process.argv[previewAt + 1]);
  mkdirSync(dir, { recursive: true });
  const checker = (x, y) => ((Math.floor(x / scale) + Math.floor(y / scale)) % 2 ? [0xe4, 0xe7, 0xf5, 255] : [0xf3, 0xf5, 0xfe, 255]);
  writeFileSync(join(dir, "koala-sprites-8x.png"), png(width * scale, height * scale, (x, y) => {
    const p = sheetPixel(Math.floor(x / scale), Math.floor(y / scale));
    if ((x % (CELL * scale) === 0 || y % (CELL * scale) === 0)) return [0x55, 0x55, 0x70, 255];
    return p[3] ? p : checker(x, y);
  }));
  console.log(`preview in ${dir}`);
}
