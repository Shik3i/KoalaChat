/**
 * KoalaChat's pixel koala, drawn procedurally. The rig lives in a 72×72 design space ("units");
 * every frame is rasterised onto a KOALA_SIZE pixel grid: shapes with bounding boxes, a light vector
 * with seven-tone ramps and fine ordered dither, strand noise for fur, fuzzy fur silhouettes,
 * selective outlines (each part outlined in a darker shade of itself, lighter on the lit side),
 * hand-style corner anti-aliasing and particles built from signed shapes instead of pixel glyphs.
 * The animator turns states plus time into poses with easing, squash and stretch, spring-driven ears
 * and blinking. No DOM and no imports: the build script bakes the sprite sheets in Node.
 */

/** Sprite size in pixels (square). */
export const KOALA_SIZE = 160;
/** Pixels per design unit. */
export const KOALA_UNIT = KOALA_SIZE / 72;
const U = KOALA_UNIT;
const W = KOALA_SIZE;
const H = KOALA_SIZE;
/** Design space: horizontal centre, ground line and rotation pivot (units). */
const CX = 36;
const G0 = 67;
const PIVOT_Y = 40;
/** Feet rest on this pixel row. */
export const KOALA_GROUND = Math.round(G0 * U);

export type Eyes = "open" | "happy" | "closed" | "wide" | "dizzy" | "sad";
export type Mouth = "smile" | "open" | "o" | "flat" | "frown" | "grin";
export type PhoneHold = "none" | "ear" | "front" | "low";
export type ParticleKind = "z" | "star" | "heart" | "wave" | "ring" | "tear" | "sweat" | "dot";
export type Particle = { kind: ParticleKind; x: number; y: number; size?: number; phase?: number };

export type Pose = {
  x: number; y: number; rot: number; sx: number; sy: number;
  sit: number;
  headX: number; headY: number; tilt: number; turn: number;
  lookX: number; lookY: number;
  earL: number; earR: number; perk: number; tuft: number;
  blink: number; eyes: Eyes; brow: number;
  mouth: Mouth; open: number;
  pawLX: number; pawLY: number; pawRX: number; pawRY: number; armsFront: number;
  legL: number; legR: number; strideL: number; strideR: number;
  phone: PhoneHold; phoneX: number; phoneY: number; phoneRot: number; glow: number;
  particles: Particle[];
};

export function basePose(): Pose {
  return {
    x: 0, y: 0, rot: 0, sx: 1, sy: 1, sit: 0,
    headX: 0, headY: 0, tilt: 0, turn: 0, lookX: 0, lookY: 0,
    earL: 0, earR: 0, perk: 1, tuft: 0,
    blink: 0, eyes: "open", brow: 0, mouth: "smile", open: 0,
    pawLX: -10, pawLY: -13, pawRX: 10, pawRY: -13, armsFront: 0,
    legL: 0, legR: 0, strideL: 0, strideR: 0,
    phone: "none", phoneX: 0, phoneY: 0, phoneRot: 0, glow: 0,
    particles: [],
  };
}

// ---------------------------------------------------------------------------------------------
// Palette: per material seven tones (dark → light) plus its outline shade.

type Rgba = [number, number, number, number];
const hex = (value: string, alpha = 255): Rgba => [
  parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16), alpha,
];
const mix = (a: Rgba, b: Rgba, t: number): Rgba => [0, 1, 2, 3].map((k) => Math.round(a[k] + (b[k] - a[k]) * t)) as Rgba;

const MATERIALS = ["fur", "light", "nose", "phone", "screen", "eye", "white", "blush", "mouth", "tongue",
  "tear", "star", "heart", "zz", "wave", "outline", "rim", "inner"] as const;
type Material = typeof MATERIALS[number];
const MAT = Object.fromEntries(MATERIALS.map((name, index) => [name, index])) as Record<Material, number>;
const TONES = 7;
const STRIDE = 8;
const LINE = 7;
/** Flag on a colour index: corner anti-aliasing pixel, drawn at partial opacity. */
const AA = 0x4000;

export type KoalaPalette = { theme: "light" | "dark"; colors: Uint32Array; rim: number };

function packColor([r, g, b, a]: Rgba): number {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/** Little-endian RGBA colours for an ImageData-backed Uint32Array. */
export function koalaPalette(theme: "light" | "dark"): KoalaPalette {
  const dark = theme === "dark";
  const keys: Record<Material, string[]> = {
    fur: ["#4a4e66", "#6a6f88", "#8d92aa", "#b9bdd0"],
    light: ["#a9adc2", "#c9ccdc", "#e5e7f1", "#fbfbff"],
    inner: ["#c7a7b6", "#dcbfcb", "#ecd6df", "#f8ecf1"],
    nose: ["#141526", "#232539", "#3a3d57", "#6d7396"],
    phone: ["#3a2f7d", "#5a4cb3", "#7f71da", "#b1a7f7"],
    screen: ["#348a6c", "#61c29a", "#9fe5c6", "#e8fff5"],
    eye: ["#07080f", "#10121f", "#1f2440", "#3c4677"],
    white: ["#ffffff", "#ffffff", "#ffffff", "#ffffff"],
    blush: ["#de7a99", "#e88aa6", "#f29db6", "#f8b8ca"],
    mouth: ["#2a1320", "#3a1b2b", "#4a2638", "#5a3245"],
    tongue: ["#c24c6b", "#dc6787", "#ec88a3", "#f6abbf"],
    tear: ["#3f9ad6", "#72c0ef", "#a6dbf9", "#e3f6ff"],
    star: ["#d9971c", "#f4c240", "#ffdc72", "#fff4c6"],
    heart: ["#bf355b", "#e45379", "#f7819d", "#ffc3d2"],
    zz: dark ? ["#7a8dca", "#9db0e9", "#c2d0f7", "#e8eeff"] : ["#45579f", "#5c70c0", "#7f92da", "#a9b7ee"],
    wave: ["#36916f", "#55bd91", "#8edbbb", "#c9f4e0"],
    outline: dark ? ["#090a12", "#090a12", "#090a12", "#090a12"] : ["#20213a", "#20213a", "#20213a", "#20213a"],
    rim: ["#a7acd0", "#a7acd0", "#a7acd0", "#a7acd0"],
  };
  const ink = hex(dark ? "#06070d" : "#1d1e33");
  const colors = new Uint32Array(MATERIALS.length * STRIDE);
  MATERIALS.forEach((name, index) => {
    const key = keys[name].map((c) => hex(c));
    for (let t = 0; t < TONES; t++) {
      const at = (t / (TONES - 1)) * 3;
      const lo = Math.min(2, Math.floor(at));
      colors[index * STRIDE + t] = packColor(mix(key[lo], key[lo + 1], at - lo));
    }
    // Selective outline: the material's darkest tone pulled towards the ink colour.
    colors[index * STRIDE + LINE] = packColor(mix(key[0], ink, name === "outline" ? 0 : dark ? 0.62 : 0.5));
  });
  const rim = dark ? packColor(hex("#a7acd0", 64)) : 0;
  return { theme, colors, rim };
}

// ---------------------------------------------------------------------------------------------
// Shapes (design units)

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47);
const LIGHT = (() => {
  const [x, y, z] = [-0.5, -0.68, 0.55];
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
})();

type Box = [number, number, number, number];
type Test = ((x: number, y: number) => number | undefined) & { box?: Box };

type Shape = {
  z: number;
  part: number;
  mat: number;
  /** Fixed tone 0..6 instead of shading. */
  tone?: number;
  shade?: boolean;
  /** Only draw where this part already is (belly on body, face on head). */
  clip?: number;
  /** Decals keep the underlying part id, so they never create outlines. */
  decal?: boolean;
  outline?: boolean;
  /** Ignore the body transform (particles float in screen space). */
  screen?: boolean;
  /** Ordered-dither coverage 0..1 (soft blush). */
  coverage?: number;
  fur?: boolean;
  test: Test;
};

type Frame = { color: Int16Array; part: Int16Array; z: Float32Array; result: Int16Array };

function newFrame(): Frame {
  return { color: new Int16Array(W * H), part: new Int16Array(W * H), z: new Float32Array(W * H), result: new Int16Array(W * H) };
}

function lightOf(u: number, v: number): number {
  const d = u * u + v * v;
  const nz = Math.sqrt(Math.max(0, 1 - d));
  return u * LIGHT[0] + v * LIGHT[1] + nz * LIGHT[2];
}

function hash(a: number, b: number, c: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Smooth value noise in 0..1. */
function vnoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

const withBox = (test: Test, x0: number, y0: number, x1: number, y1: number): Test => {
  test.box = [x0, y0, x1, y1];
  return test;
};

/** Ellipse with optional low-frequency wobble (`fluff`) and high-frequency fur fuzz. */
function ellipse(cx: number, cy: number, rx: number, ry: number, rot = 0, fluff = 0, seed = 0, fuzz = 0): Test {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ext = Math.max(rx, ry) * (1 + fluff + fuzz) + 0.6;
  return withBox((x: number, y: number): number | undefined => {
    const dx = x - cx;
    const dy = y - cy;
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    let u = lx / rx;
    let v = ly / ry;
    let d = u * u + v * v;
    if (d > (1 + fluff + fuzz) ** 2) return undefined;
    if (fluff || fuzz) {
      const angle = Math.atan2(ly, lx);
      const r = 1 + fluff * (Math.sin(angle * 7 + seed) * 0.6 + Math.sin(angle * 13 + seed * 2.1) * 0.4) +
        fuzz * (Math.sin(angle * 29 + seed * 3) * 0.55 + Math.sin(angle * 43 + seed * 1.3) * 0.45);
      d /= r * r;
      u /= r;
      v /= r;
    }
    if (d > 1) return undefined;
    return lightOf(u, v);
  }, cx - ext, cy - ext, cx + ext, cy + ext);
}

function capsule(ax: number, ay: number, bx: number, by: number, r: number): Test {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy || 1;
  return withBox((x: number, y: number): number | undefined => {
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len2));
    const dx = x - (ax + vx * t);
    const dy = y - (ay + vy * t);
    if (dx * dx + dy * dy > r * r) return undefined;
    return lightOf(dx / r, dy / r);
  }, Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.max(ax, bx) + r, Math.max(ay, by) + r);
}

function roundRect(cx: number, cy: number, w: number, h: number, radius: number, rot: number): Test {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ext = Math.hypot(w, h) / 2 + 0.5;
  return withBox((x: number, y: number): number | undefined => {
    const dx = x - cx;
    const dy = y - cy;
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    const qx = Math.abs(lx) - w / 2 + radius;
    const qy = Math.abs(ly) - h / 2 + radius;
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
    if (outside > 0) return undefined;
    return lightOf((lx / w) * 1.2, (ly / h) * 1.2);
  }, cx - ext, cy - ext, cx + ext, cy + ext);
}

/** Partial ring (sound waves, closed eyes), angle range in radians, `width` = half line width. */
function arc(cx: number, cy: number, radius: number, from: number, to: number, width = 0.6): Test {
  const ext = radius + width + 0.5;
  return withBox((x: number, y: number): number | undefined => {
    const dx = x - cx;
    const dy = y - cy;
    if (Math.abs(Math.hypot(dx, dy) - radius) > width) return undefined;
    const a = Math.atan2(dy, dx);
    return a >= from && a <= to ? 0.5 : undefined;
  }, cx - ext, cy - ext, cx + ext, cy + ext);
}

function union(...tests: Test[]): Test {
  const boxes = tests.map((t) => t.box!);
  return withBox((x, y) => {
    for (const test of tests) {
      const v = test(x, y);
      if (v !== undefined) return v;
    }
    return undefined;
  }, Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])));
}

function star(cx: number, cy: number, r: number, spin = 0): Test {
  return withBox((x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const a = Math.atan2(dy, dx) + Math.PI / 2 + spin;
    const edge = r * (0.42 + 0.58 * Math.abs(Math.cos(a * 2.5)) ** 2.2);
    const d = Math.hypot(dx, dy);
    return d <= edge ? 0.7 - (dy / r) * 0.4 - (d / r) * 0.3 : undefined;
  }, cx - r, cy - r, cx + r, cy + r);
}

function heart(cx: number, cy: number, s: number): Test {
  return withBox((x, y) => {
    const u = (x - cx) / s;
    const v = -(y - cy) / s + 0.25;
    const f = (u * u + v * v - 1) ** 3 - u * u * v * v * v;
    return f <= 0 ? lightOf(Math.max(-1, Math.min(1, u * 0.6)), Math.max(-1, Math.min(1, -v * 0.6))) : undefined;
  }, cx - s * 1.3, cy - s * 1.4, cx + s * 1.3, cy + s * 1.4);
}

function zLetter(cx: number, cy: number, s: number): Test {
  const w = 0.28 * s + 0.25;
  return union(capsule(cx - s, cy - s, cx + s, cy - s, w), capsule(cx + s, cy - s, cx - s, cy + s, w), capsule(cx - s, cy + s, cx + s, cy + s, w));
}

function drop(cx: number, cy: number, r: number): Test {
  const round = ellipse(cx, cy + r * 0.35, r, r);
  return withBox((x, y) => {
    const v = round(x, y);
    if (v !== undefined) return v;
    const tip = cy - r * 1.5;
    const k = (y - tip) / (cy + r * 0.35 - tip);
    return k >= 0 && k <= 1 && Math.abs(x - cx) <= r * k ? lightOf(((x - cx) / r) * 0.8, -0.4) : undefined;
  }, cx - r - 0.5, cy - r * 1.6, cx + r + 0.5, cy + r * 1.5);
}

/** Two-turn spiral (dizzy eyes). */
function spiral(cx: number, cy: number, r: number, phase: number, width = 0.42): Test {
  return withBox((x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.hypot(dx, dy);
    if (d > r + width) return undefined;
    const a = (Math.atan2(dy, dx) + phase + Math.PI * 4) % (Math.PI * 2);
    for (let turn = 0; turn < 2; turn++) {
      const target = ((a / (Math.PI * 2)) + turn) * (r / 2);
      if (Math.abs(d - target) <= width) return 0.3;
    }
    return undefined;
  }, cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1);
}

let partCounter = 0;
const nextPart = () => ++partCounter;
/** Legacy four-step tone (0..3) to the seven-step ramp. */
const T = (tone: number) => tone * 2;

/** Builds the list of shapes for a pose. Coordinates are relative to the feet at (CX, G0). */
function buildShapes(pose: Pose, time: number): Shape[] {
  partCounter = 0;
  const shapes: Shape[] = [];
  const add = (shape: Shape) => { shapes.push(shape); return shape.part; };
  const G = G0;
  const sit = pose.sit;
  const turn = pose.turn;
  const fur = MAT.fur;

  // Body.
  const bodyY = G - 17 + 3.5 * sit;
  const body = add({ z: 2, part: nextPart(), mat: fur, shade: true, outline: true, fur: true,
    test: ellipse(CX + turn * 0.8, bodyY, 13 * (1 + 0.06 * sit), 14 * (1 - 0.1 * sit), 0, 0.022, 3, 0.012) });
  add({ z: 2.1, part: body, mat: MAT.light, shade: true, clip: body, decal: true, fur: true,
    test: ellipse(CX + turn * 2.6, bodyY + 2.5, 8.6, 10, 0, 0.05, 1, 0.035) });

  // Feet: forward and outward when sitting, lifted and striding when walking.
  const footSpread = 7 + 2.8 * sit;
  for (const side of [-1, 1]) {
    const lift = side < 0 ? pose.legL : pose.legR;
    const stride = side < 0 ? pose.strideL : pose.strideR;
    const fx = CX + side * footSpread + stride + turn * 1.5;
    const part = add({ z: 3, part: nextPart(), mat: fur, shade: true, outline: true, fur: true,
      test: ellipse(fx, G - 2.7 - lift + 0.4 * sit, 5.3 + 0.6 * sit, 3.3, 0, 0.03, side, 0.01) });
    add({ z: 3.1, part, mat: MAT.light, tone: 2, clip: part, decal: true,
      test: ellipse(fx, G - 1.5 - lift + 0.4 * sit, 3.2, 1.2) });
    // Toe pads.
    for (const toe of [-1.6, 0, 1.6]) {
      add({ z: 3.2, part, mat: MAT.nose, tone: 3, clip: part, decal: true,
        test: ellipse(fx + toe, G - 1 - lift + 0.4 * sit, 0.55, 0.45) });
    }
  }

  // Head with ears and face.
  const hx = CX + pose.headX + turn * 1.5;
  const hy = G - 39 + pose.headY + 3 * sit;
  const tilt = pose.tilt;
  const rotate = (dx: number, dy: number): [number, number] => {
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    return [hx + dx * c - dy * s, hy + dx * s + dy * c];
  };
  const earWiggle = time * 3;
  for (const side of [-1, 1]) {
    const droop = side < 0 ? pose.earL : pose.earR;
    const far = side * turn < 0 ? 1 - Math.abs(turn) * 0.18 : 1;
    const angle = side * (0.55 + droop) - Math.PI / 2;
    const dist = 17.5;
    const [ex, ey] = rotate(Math.cos(angle) * dist * 0.92 + turn * 2.5, Math.sin(angle) * dist * 0.72 + 2);
    const r = 10.2 * pose.perk * far;
    const part = add({ z: 1, part: nextPart(), mat: fur, shade: true, outline: true, fur: true,
      test: ellipse(ex, ey, r, r, tilt + droop * side, 0.06, side * 2 + earWiggle * 0.05, 0.045) });
    // Pale inner ear with long tufts of hair.
    add({ z: 1.1, part, mat: MAT.light, shade: true, clip: part, decal: true, fur: true,
      test: ellipse(ex + side * 1.6, ey - 0.6, r * 0.7, r * 0.66, tilt, 0.05, side * 9, 0.16) });
    add({ z: 1.2, part, mat: MAT.inner, shade: true, clip: part, decal: true,
      test: ellipse(ex + side * 0.6, ey + 0.8, r * 0.34, r * 0.34, tilt, 0.08, side * 5) });
  }
  const head = add({ z: 5, part: nextPart(), mat: fur, shade: true, outline: true, fur: true,
    test: ellipse(hx, hy, 18, 15, tilt, 0.016, 7, 0.01) });
  // Fluffy tuft on top.
  for (const [dx, lean, len] of [[-2.4, -0.55, 2.6], [-0.4, -0.1, 3.3], [1.6, 0.3, 3], [3.3, 0.7, 2.3]]) {
    const [tx, ty] = rotate(dx + turn * 2, -14.4);
    add({ z: 5, part: head, mat: fur, shade: true, outline: true,
      test: ellipse(tx, ty, 1.15, len, tilt + lean + pose.tuft) });
  }
  // Light muzzle, chin and cheeks.
  {
    const [cx, cy] = rotate(turn * 3.2, 8.6);
    add({ z: 5.1, part: head, mat: MAT.light, shade: true, clip: head, decal: true, fur: true,
      test: ellipse(cx, cy, 10, 5.6, tilt, 0.08, 2, 0.05) });
  }
  // Blush.
  for (const side of [-1, 1]) {
    const [bx, by] = rotate(side * 11.5 + turn * 3.4, 5.6);
    add({ z: 5.2, part: head, mat: MAT.blush, shade: true, clip: head, decal: true, test: ellipse(bx, by, 2.6, 1.45, tilt) });
  }
  // Eyes.
  const faceShift = turn * 3.6;
  for (const side of [-1, 1]) {
    const [ex, ey] = rotate(side * 7.8 + faceShift + pose.lookX * 1.4, -0.8 + pose.lookY * 1.1);
    addEye(shapes, pose, ex, ey, side, head, time);
  }
  // Brows for sad or worried faces.
  if (pose.brow > 0.05) {
    for (const side of [-1, 1]) {
      const [bx, by] = rotate(side * 7.6 + faceShift, -5.4 - pose.brow * 0.5);
      add({ z: 5.4, part: head, mat: MAT.fur, tone: 0, clip: head, decal: true,
        test: capsule(bx - side * 2.2, by + 1.1 * pose.brow, bx + side * 1.6, by - 0.6 * pose.brow, 0.5) });
    }
  }
  // Big koala nose with a glossy highlight.
  {
    const [nx, ny] = rotate(turn * 5.2, 4.2);
    add({ z: 5.5, part: nextPart(), mat: MAT.nose, shade: true, outline: false,
      test: ellipse(nx, ny, 4.9 - Math.abs(turn) * 0.6, 5.8, tilt) });
    add({ z: 5.6, part: head, mat: MAT.nose, tone: 6, decal: true, test: ellipse(nx - 1.7, ny - 2.7, 1.05, 1.5, tilt - 0.3) });
    add({ z: 5.6, part: head, mat: MAT.white, tone: 0, decal: true, test: ellipse(nx - 1.9, ny - 3, 0.42, 0.55, tilt - 0.3) });
    for (const side of [-1, 1]) {
      add({ z: 5.6, part: head, mat: MAT.nose, tone: 0, decal: true, test: ellipse(nx + side * 1.7, ny + 3.4, 0.7, 0.5, tilt) });
    }
  }
  // Mouth.
  {
    const [mx, my] = rotate(turn * 5.2, 11.6);
    addMouth(shapes, pose, mx, my, head);
  }

  // Arms (paw positions are relative to the feet point).
  const shoulderY = G - 25 + 3 * sit;
  const armZ = pose.armsFront > 0.5 ? 7 : 4;
  for (const side of [-1, 1]) {
    const sx = CX + side * 9 + turn * 1.2;
    const px = CX + (side < 0 ? pose.pawLX : pose.pawRX);
    const py = G + (side < 0 ? pose.pawLY : pose.pawRY);
    const part = add({ z: armZ, part: nextPart(), mat: fur, shade: true, outline: true, fur: true,
      test: capsule(sx, shoulderY, px, py, 3.5) });
    add({ z: armZ, part, mat: fur, shade: true, outline: true, fur: true, test: ellipse(px, py, 3.9, 3.7, 0, 0, side, 0.03) });
    const dx = px - sx;
    const dy = py - shoulderY;
    const len = Math.hypot(dx, dy) || 1;
    const cx = px + (dx / len) * 1.8;
    const cy = py + (dy / len) * 1.8;
    add({ z: armZ + 0.1, part, mat: MAT.light, tone: 1, clip: part, decal: true, test: ellipse(cx, cy, 2, 1.8) });
    // Little claws at the tip.
    for (const k of [-1, 0, 1]) {
      const nx = -dy / len;
      const ny = dx / len;
      add({ z: armZ + 0.2, part, mat: MAT.nose, tone: 2, clip: part, decal: true,
        test: ellipse(px + (dx / len) * 3.2 + nx * k * 1.25, py + (dy / len) * 3.2 + ny * k * 1.25, 0.42, 0.42) });
    }
  }

  // Phone.
  if (pose.phone !== "none") {
    const px = CX + pose.phoneX;
    const py = G + pose.phoneY;
    const part = add({ z: pose.phone === "ear" ? 6 : 6.5, part: nextPart(), mat: MAT.phone, shade: true, outline: true,
      test: roundRect(px, py, 8, 12.5, 2.2, pose.phoneRot) });
    add({ z: 6.6, part, mat: MAT.screen, tone: pose.glow > 0.5 ? 6 : 2 + Math.round(pose.glow * 2), clip: part, decal: true,
      test: roundRect(px, py - 0.6, 5, 7.6, 0.8, pose.phoneRot) });
    add({ z: 6.65, part, mat: MAT.white, tone: 0, clip: part, decal: true, coverage: 0.35,
      test: roundRect(px - 1.2, py - 2.4, 1.2, 3.2, 0.5, pose.phoneRot + 0.5) });
    if (pose.phone === "front") {
      // Paws hold the phone on both sides: draw them above it.
      for (const side of [-1, 1]) {
        add({ z: 7, part: nextPart(), mat: fur, shade: true, outline: true, fur: true,
          test: ellipse(px + side * 4.6, py + 2, 3.4, 3.3, 0, 0, side, 0.03) });
      }
    }
  }

  // Particles in screen space.
  for (const particle of pose.particles) addParticle(shapes, particle, time);
  return shapes;
}

function addEye(shapes: Shape[], pose: Pose, ex: number, ey: number, side: number, head: number, time: number) {
  const add = (shape: Shape) => shapes.push(shape);
  const base = { z: 5.3, part: head, clip: head, decal: true } as const;
  const blink = pose.eyes === "closed" ? 1 : pose.blink;
  if (pose.eyes === "dizzy") {
    add({ ...base, mat: MAT.eye, tone: 0, test: spiral(ex, ey, 2.6, time * 9 * side) });
    return;
  }
  if (pose.eyes === "happy") {
    add({ ...base, mat: MAT.eye, tone: 1, test: arc(ex, ey + 1.6, 2.5, -Math.PI * 0.92, -Math.PI * 0.08, 0.5) });
    return;
  }
  if (blink > 0.72) {
    // Closed: a soft downward curve with lashes.
    add({ ...base, mat: MAT.eye, tone: 1, test: arc(ex, ey - 1.3, 2.4, Math.PI * 0.14, Math.PI * 0.86, 0.48) });
    add({ ...base, mat: MAT.eye, tone: 1, test: capsule(ex + side * 2.1, ey - 0.3, ex + side * 2.9, ey - 0.9, 0.3) });
    return;
  }
  const wide = pose.eyes === "wide" ? 1.22 : 1;
  const rx = 1.9 * wide;
  const ry = Math.max(0.7, 2.55 * wide * (1 - blink));
  // Glossy bead: darker at the top, a cool reflection towards the bottom.
  const bead = ellipse(ex, ey, rx, ry);
  add({ ...base, mat: MAT.eye, test: withBox((x, y) => {
    if (bead(x, y) === undefined) return undefined;
    return (y - ey) / ry;
  }, ex - rx - 1, ey - ry - 1, ex + rx + 1, ey + ry + 1) });
  // Tone from the vertical position (set below in the rasteriser via `shade` = false, tone mapped here).
  shapes[shapes.length - 1].tone = undefined;
  shapes[shapes.length - 1].shade = true;
  if (ry > 1.4) {
    add({ ...base, z: 5.35, mat: MAT.white, tone: 0, test: ellipse(ex - 0.65 * wide, ey - 1.05 * wide, 0.78, 0.72) });
    add({ ...base, z: 5.35, mat: MAT.white, tone: 0, coverage: 0.75, test: ellipse(ex + 0.85 * wide, ey + 1.15 * wide, 0.42, 0.42) });
  }
  if (pose.eyes === "sad") {
    // Upper lid cut diagonally.
    add({ ...base, z: 5.36, mat: MAT.fur, tone: 4, test: withBox((x, y) => (y < ey - 0.4 + (x - ex) * side * -0.55 && Math.hypot(x - ex, y - ey) < 3.2 ? 0 : undefined),
      ex - 3.5, ey - 3.5, ex + 3.5, ey + 3.5) });
  }
}

function addMouth(shapes: Shape[], pose: Pose, mx: number, my: number, head: number) {
  const base = { z: 5.6, part: head, clip: head, decal: true } as const;
  const open = Math.max(0, Math.min(1, pose.open));
  switch (pose.mouth) {
    case "open":
    case "grin": {
      const rx = (pose.mouth === "grin" ? 2.8 : 1.6) + 1.1 * open;
      const ry = 0.9 + 2.4 * open;
      shapes.push({ ...base, mat: MAT.mouth, tone: 2, test: ellipse(mx, my + ry * 0.4, rx, ry) });
      if (open > 0.3) shapes.push({ ...base, z: 5.65, mat: MAT.tongue, shade: true, test: ellipse(mx, my + ry * 0.9, rx * 0.65, ry * 0.45) });
      break;
    }
    case "o":
      shapes.push({ ...base, mat: MAT.mouth, tone: 2, test: ellipse(mx, my + 1, 1.3 + open, 1.5 + open * 1.2) });
      break;
    case "flat":
      shapes.push({ ...base, mat: MAT.mouth, tone: 0, test: capsule(mx - 1.6, my + 0.5, mx + 1.6, my + 0.5, 0.45) });
      break;
    case "frown":
      shapes.push({ ...base, mat: MAT.mouth, tone: 0, test: arc(mx, my + 3, 2.6, -Math.PI * 0.8, -Math.PI * 0.2, 0.45) });
      break;
    default:
      shapes.push({ ...base, mat: MAT.mouth, tone: 0, test: arc(mx, my - 1.2, 2.5, Math.PI * 0.2, Math.PI * 0.8, 0.45) });
  }
}

function addParticle(shapes: Shape[], particle: Particle, time: number) {
  const z = 9;
  const base = { z, part: nextPart(), screen: true, outline: true } as const;
  const x = CX + particle.x;
  const y = G0 + particle.y;
  const size = particle.size ?? 1;
  switch (particle.kind) {
    case "z": shapes.push({ ...base, mat: MAT.zz, tone: 4, test: zLetter(x, y, 1.3 + size * 1.2) }); break;
    case "star": shapes.push({ ...base, mat: MAT.star, shade: true,
      test: star(x, y, (size > 0.7 ? 2.8 : 1.8) * (0.85 + 0.15 * Math.sin(time * 14 + (particle.phase ?? 0) * 2)), time * 2) }); break;
    case "heart": shapes.push({ ...base, mat: MAT.heart, shade: true, test: heart(x, y, size > 0.7 ? 2.6 : 1.8) }); break;
    case "tear": shapes.push({ ...base, mat: MAT.tear, shade: true, outline: false, test: drop(x, y, 1.05) }); break;
    case "sweat": shapes.push({ ...base, mat: MAT.tear, shade: true, test: drop(x, y, 1.3) }); break;
    case "dot": shapes.push({ ...base, mat: MAT.zz, tone: 2, outline: false, test: ellipse(x, y, 0.9 * size, 0.9 * size) }); break;
    case "wave": {
      const r = 2 + size * 7;
      shapes.push({ ...base, mat: MAT.wave, tone: size > 0.7 ? 2 : 4, outline: false, test: arc(x, y, r, -0.9, 0.9, 0.55) });
      break;
    }
    case "ring": {
      const r = 2 + size * 4;
      const dir = particle.phase ?? 1;
      shapes.push({ ...base, mat: MAT.wave, tone: 3, outline: false,
        test: dir > 0 ? arc(x, y, r, -0.8, 0.8, 0.55) : withBox((px, py) => {
          const d = Math.hypot(px - x, py - y);
          const a = Math.atan2(py - y, px - x);
          return Math.abs(d - r) <= 0.55 && (a > Math.PI - 0.8 || a < -Math.PI + 0.8) ? 0.5 : undefined;
        }, x - r - 1, y - r - 1, x + r + 1, y + r + 1) });
      break;
    }
  }
}

/**
 * Rasterises a pose into palette indices (`frame.result`; -1 = transparent, AA flag = partial
 * corner pixel). Deterministic for equal inputs, independent of the theme.
 */
export function rasterKoala(pose: Pose, time = 0, frame: Frame = newFrame()): Int16Array {
  const shapes = buildShapes(pose, time).sort((a, b) => a.z - b.z);
  const { color, part, z, result } = frame;
  color.fill(-1);
  part.fill(0);
  z.fill(-1);
  const cosR = Math.cos(-pose.rot);
  const sinR = Math.sin(-pose.rot);
  const outline = new Uint8Array(shapes.length + 2);
  const boxes = shapes.map((s) => s.test.box);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const ux = (px + 0.5) / U;
      const uy = (py + 0.5) / U;
      // Inverse of: squash around the feet, rotate around the pivot, translate.
      let bx = ux - pose.x - CX;
      let by = uy - pose.y - PIVOT_Y;
      const rx = bx * cosR - by * sinR + CX;
      const ry = bx * sinR + by * cosR + PIVOT_Y;
      bx = (rx - CX) / pose.sx + CX;
      by = (ry - G0) / pose.sy + G0;
      const bayer = BAYER[(px & 3) + (py & 3) * 4];
      for (let s = 0; s < shapes.length; s++) {
        const shape = shapes[s];
        const sx = shape.screen ? ux : bx;
        const sy = shape.screen ? uy : by;
        const box = boxes[s];
        if (box && (sx < box[0] || sy < box[1] || sx > box[2] || sy > box[3])) continue;
        if (shape.clip !== undefined && part[i] !== shape.clip) continue;
        const light = shape.test(sx, sy);
        if (light === undefined) continue;
        if (shape.coverage !== undefined && bayer + 0.5 > shape.coverage) continue;
        let tone = shape.tone ?? 4;
        if (shape.shade) {
          let t = ((light + 0.38) / 1.38) * (TONES - 1) + bayer * 0.42;
          if (shape.fur) {
            // Strands: stretched noise along the fur plus sparse dark flecks.
            const strand = vnoise(sx * 3.2 + sy * 0.4, sy * 0.7, shape.part) - 0.5;
            const clump = vnoise(sx * 0.9, sy * 0.9, shape.part + 31) - 0.5;
            t += strand * 1.1 + clump * 0.8;
            if (hash(px, py, shape.part) < 0.012) t -= 1;
          }
          tone = Math.max(0, Math.min(TONES - 1, Math.round(t)));
        }
        color[i] = shape.mat * STRIDE + tone;
        if (!shape.decal) {
          part[i] = shape.part;
          z[i] = shape.z;
          if (shape.outline) outline[shape.part] = 1;
        }
      }
    }
  }
  result.set(color);
  const lineOf = (c: number) => {
    const mat = (c / STRIDE) | 0;
    const tone = c % STRIDE;
    // Selout: lit edges get a dark tone of the material, shaded edges its outline shade.
    return mat * STRIDE + (tone >= 5 ? 1 : LINE);
  };
  // Inner outlines where a part overlaps one further back.
  for (let i = 0; i < W * H; i++) {
    const p = part[i];
    if (!p || !outline[p]) continue;
    const x = i % W;
    const y = (i / W) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
      if (j < 0) continue;
      const q = part[j];
      if (q && q !== p && z[j] < z[i] - 0.45) { result[i] = ((color[i] / STRIDE) | 0) * STRIDE + LINE; break; }
    }
  }
  // Outer silhouette.
  const outer = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (color[i] >= 0) continue;
    const x = i % W;
    const y = (i / W) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
      if (j < 0 || color[j] < 0 || !(outline[part[j]] || part[j] === 0)) continue;
      result[i] = lineOf(color[j]);
      outer[i] = 1;
      break;
    }
  }
  // Corner anti-aliasing: an empty pixel tucked into a step of the outline gets a partial pixel.
  for (let i = 0; i < W * H; i++) {
    if (result[i] >= 0) continue;
    const x = i % W;
    const y = (i / W) | 0;
    const l = x > 0 && outer[i - 1] ? i - 1 : -1;
    const r = x < W - 1 && outer[i + 1] ? i + 1 : -1;
    const u = y > 0 && outer[i - W] ? i - W : -1;
    const d = y < H - 1 && outer[i + W] ? i + W : -1;
    const h = l >= 0 ? l : r;
    const v = u >= 0 ? u : d;
    if (h >= 0 && v >= 0) result[i] = (result[h] | AA);
  }
  return result;
}

/** Maps palette indices to colours; the dark theme adds a faint rim around the silhouette. */
export function colorizeKoala(indices: Int16Array, palette: KoalaPalette, out: Uint32Array) {
  for (let i = 0; i < W * H; i++) {
    const c = indices[i];
    if (c < 0) out[i] = 0;
    else if (c & AA) {
      const base = palette.colors[c & ~AA];
      out[i] = ((base & 0xffffff) | (0x78 << 24)) >>> 0;
    } else out[i] = palette.colors[c];
  }
  if (!palette.rim) return;
  for (let i = 0; i < W * H; i++) {
    if (indices[i] >= 0) continue;
    const x = i % W;
    const y = (i / W) | 0;
    const near = (j: number) => indices[j] >= 0 && !(indices[j] & AA);
    if ((x > 0 && near(i - 1)) || (x < W - 1 && near(i + 1)) || (y > 0 && near(i - W)) || (y < H - 1 && near(i + W))) out[i] = palette.rim;
  }
}

export function renderKoala(out: Uint32Array, pose: Pose, palette: KoalaPalette, time = 0, frame: Frame = newFrame()) {
  colorizeKoala(rasterKoala(pose, time, frame), palette, out);
}

export function createFrameBuffers() {
  return newFrame();
}

// ---------------------------------------------------------------------------------------------
// Animation authoring. Clips are functions of time; the build script samples them into sprite
// sheets (scripts/build-koala-sprites.mjs). Looping clips only use frequencies that fit their loop
// length, so the baked loops are seamless.

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const TAU = Math.PI * 2;
const easeOutCubic = (t: number) => 1 - (1 - clamp(t)) ** 3;
const easeInOut = (t: number) => { const x = clamp(t); return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2; };
const easeOutBack = (t: number) => { const x = clamp(t); const c = 1.9; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
/** Eyelid curve for a blink starting at `at` seconds into a loop of `length`. */
const blinkAt = (t: number, length: number, at: number) => {
  const k = ((t % length) - at) / 0.16;
  return k > 0 && k < 1 ? Math.sin(k * Math.PI) : 0;
};

type Clip = {
  /** Loop length or one-shot duration in seconds. */
  length: number;
  loop: boolean;
  /** Frames per second when baked. */
  fps: number;
  pose(p: Pose, t: number): void;
};

const rest = (p: Pose) => { p.pawLX = -10; p.pawLY = -13; p.pawRX = 10; p.pawRY = -13; };
const breathe = (p: Pose, t: number, period = 2, amount = 1) => {
  const b = Math.sin((t * TAU) / period);
  p.sy *= 1 + 0.016 * b * amount;
  p.sx *= 1 - 0.011 * b * amount;
  p.headY += 0.5 * b * amount;
  p.pawLY += 0.35 * b * amount;
  p.pawRY += 0.35 * b * amount;
};
const sitPose = (p: Pose, amount = 1) => {
  p.sit = amount;
  p.pawLX = lerp(-10, -8.5, amount); p.pawLY = -13 + 4 * amount; p.pawRX = lerp(10, 8.5, amount); p.pawRY = -13 + 4 * amount;
};

export const CLIP_NAMES = ["idle", "look", "curious", "walk", "sitDown", "sit", "yawn", "sleep", "happy", "wave",
  "calling", "ringing", "talking", "ended", "fall", "grabbed", "land", "dizzy", "getup", "coverIn", "cover", "wobble"] as const;
export type ClipName = typeof CLIP_NAMES[number];

export const CLIPS: Record<ClipName, Clip> = {
  idle: {
    length: 4, loop: true, fps: 24,
    pose(p, t) {
      rest(p);
      breathe(p, t);
      p.x += Math.sin((t * TAU) / 4) * 0.6;
      p.tilt = Math.sin((t * TAU) / 4) * 0.04;
      p.tuft = Math.sin((t * TAU) / 2) * 0.1;
      p.lookX = Math.sin((t * TAU) / 4) * 0.2;
      p.blink = blinkAt(t, 4, 2.9);
    },
  },
  look: {
    length: 3.2, loop: false, fps: 24,
    pose(p, t) {
      rest(p);
      breathe(p, t);
      const sway = t < 0.4 ? 0 : t < 1.3 ? -easeInOut((t - 0.4) / 0.6) : t < 2.2 ? -1 + 2 * easeInOut((t - 1.3) / 0.7) : 1 - easeInOut((t - 2.2) / 0.8);
      p.turn = sway * 0.85;
      p.lookX = sway;
      p.tilt = -sway * 0.08;
      p.perk = 1.04;
      p.blink = blinkAt(t, 3.2, 1.25);
    },
  },
  curious: {
    length: 2, loop: true, fps: 24,
    pose(p, t) {
      rest(p);
      breathe(p, t, 1);
      p.perk = 1.07;
      p.tilt = 0.12 + 0.06 * Math.sin((t * TAU) / 2);
      p.eyes = "wide";
      p.mouth = "o";
      p.open = 0.15;
      p.pawRX = 9; p.pawRY = -17;
      p.lookY = -0.3;
      p.blink = blinkAt(t, 2, 1.4);
    },
  },
  walk: {
    length: 0.625, loop: true, fps: 30,
    pose(p, t) {
      const phase = (t * TAU) / 0.625;
      const s = Math.sin(phase);
      const c = Math.cos(phase);
      p.turn = 0.78;
      p.y -= Math.abs(s) * 1.8;
      p.sy *= 1 + 0.04 * Math.cos(phase * 2);
      p.sx *= 1 - 0.03 * Math.cos(phase * 2);
      p.legL = Math.max(0, s) * 3.4;
      p.legR = Math.max(0, -s) * 3.4;
      p.strideL = c * 2.4;
      p.strideR = -c * 2.4;
      p.pawLX = -8.5 - s * 2.6; p.pawLY = -13 + Math.abs(s) * 0.9;
      p.pawRX = 11.5 + s * 2.6; p.pawRY = -13 + Math.abs(s) * 0.9;
      p.headY += Math.abs(c) * 0.7;
      p.tilt = 0.05 * s;
      p.lookX = 0.6;
      p.tuft = -0.3 - 0.15 * Math.abs(s);
      p.earL = p.earR = 0.12 * Math.abs(c);
    },
  },
  sitDown: {
    length: 0.5, loop: false, fps: 30,
    pose(p, t) {
      const k = easeOutBack(t / 0.45);
      sitPose(p, k);
      p.sy *= 1 - Math.sin(clamp(t / 0.5) * Math.PI) * 0.06;
      p.earL = p.earR = Math.sin(clamp(t / 0.5) * Math.PI) * 0.25;
    },
  },
  sit: {
    length: 4, loop: true, fps: 24,
    pose(p, t) {
      sitPose(p, 1);
      breathe(p, t, 4, 1.3);
      p.tilt = Math.sin((t * TAU) / 4) * 0.05;
      p.blink = blinkAt(t, 4, 3.1);
    },
  },
  yawn: {
    length: 2.6, loop: false, fps: 30,
    pose(p, t) {
      sitPose(p, 1);
      const open = t < 0.5 ? easeInOut(t / 0.5) * 0.4 : t < 1.7 ? 0.4 + easeOutCubic((t - 0.5) / 0.6) * 0.6 : 1 - easeInOut((t - 1.7) / 0.7);
      const stretch = t > 0.6 && t < 1.8 ? Math.sin(((t - 0.6) / 1.2) * Math.PI) : 0;
      p.mouth = "open";
      p.open = open;
      p.eyes = open > 0.45 ? "closed" : "open";
      p.blink = clamp(open * 1.2);
      p.headY -= stretch * 1.5;
      p.tilt = -0.12 * stretch;
      p.sy *= 1 + 0.07 * stretch;
      p.sx *= 1 - 0.05 * stretch;
      p.pawLX = lerp(-8.5, -15, stretch); p.pawLY = lerp(-9, -45, stretch);
      p.pawRX = lerp(8.5, 15, stretch); p.pawRY = lerp(-9, -45, stretch);
      p.armsFront = stretch > 0.3 ? 1 : 0;
      p.earL = p.earR = -0.18 * stretch;
    },
  },
  sleep: {
    length: 4, loop: true, fps: 24,
    pose(p, t) {
      sitPose(p, 1);
      const b = Math.sin((t * TAU) / 4);
      p.sy *= 1 + 0.03 * b;
      p.sx *= 1 - 0.02 * b;
      p.headY += 2.4 + b * 0.8;
      p.tilt = 0.14;
      p.eyes = "closed";
      p.mouth = b > 0.5 ? "o" : "flat";
      p.open = 0.15;
      p.earL = p.earR = 0.25;
      p.particles = [0, 1].map((i) => {
        const life = ((t / 2 + i / 2) % 1);
        return { kind: "z" as const, x: 14 + life * 9 + Math.sin(life * 6 + i) * 1.5, y: -52 - life * 15, size: life };
      }).filter((z) => z.size > 0.08 && z.size < 0.92);
    },
  },
  happy: {
    length: 1.05, loop: false, fps: 30,
    pose(p, t) {
      p.eyes = "happy";
      p.mouth = "grin";
      p.open = 0.55;
      if (t < 0.14) {
        const k = easeOutCubic(t / 0.14);
        p.sy *= 1 - 0.15 * k; p.sx *= 1 + 0.13 * k;
        rest(p);
        p.earL = p.earR = 0.2 * k;
      } else if (t < 0.56) {
        const k = (t - 0.14) / 0.42;
        p.y -= Math.sin(k * Math.PI) * 2;
        const stretch = 1 - k;
        p.sy *= 1 + 0.05 * stretch; p.sx *= 1 - 0.04 * stretch;
        p.pawLX = -15; p.pawLY = -36 - Math.sin(k * Math.PI) * 2; p.pawRX = 15; p.pawRY = -36 - Math.sin(k * Math.PI) * 2;
        p.armsFront = 1;
        p.legL = p.legR = 1.5;
        p.earL = p.earR = -0.25 * Math.cos(k * Math.PI);
      } else {
        const k = (t - 0.56) / 0.49;
        const wobble = Math.exp(-k * 5) * Math.cos(k * 18);
        p.sy *= 1 - 0.17 * wobble; p.sx *= 1 + 0.14 * wobble;
        rest(p);
        p.earL = p.earR = 0.3 * wobble;
      }
      if (t > 0.2) {
        const life = clamp((t - 0.2) / 0.85);
        p.particles = [{ kind: "heart", x: 15 + Math.sin(life * 5) * 2, y: -50 - life * 12, size: life < 0.75 ? 1 : 0.5 }];
      }
    },
  },
  wave: {
    length: 2, loop: true, fps: 30,
    pose(p, t) {
      rest(p);
      breathe(p, t, 1);
      const w = Math.sin(t * TAU * 2);
      p.pawRX = 16 + w * 3.4;
      p.pawRY = -40 + Math.abs(w) * 1.5;
      p.armsFront = 1;
      p.tilt = -0.07 + w * 0.02;
      p.mouth = "grin";
      p.open = 0.35 + 0.1 * Math.sin(t * Math.PI);
      p.eyes = t % 2 < 1 ? "happy" : "open";
      p.y -= Math.max(0, Math.sin(t * TAU)) * 0.9;
      p.earR = -0.1 * w;
    },
  },
  calling: {
    length: 3.2, loop: true, fps: 24,
    pose(p, t) {
      breathe(p, t, 1.6);
      p.pawLX = -10; p.pawLY = -13;
      p.pawRX = 15.5; p.pawRY = -38;
      p.armsFront = 1;
      p.phone = "ear"; p.phoneX = 17.5; p.phoneY = -42; p.phoneRot = -0.32;
      p.tilt = 0.13 + Math.sin((t * TAU) / 3.2) * 0.03;
      p.lookX = -0.4 + Math.sin((t * TAU) / 3.2) * 0.3;
      p.lookY = -0.35;
      p.perk = 1.05;
      p.earR = -0.12;
      const hello = (t % 3.2) < 0.9;
      p.mouth = hello ? "open" : "smile";
      p.open = hello ? 0.25 + Math.abs(Math.sin(t * 9)) * 0.35 : 0;
      p.legL = Math.max(0, Math.sin((t * TAU) / 0.8)) * 1.6;
      p.glow = (t / 0.4) % 1 < 0.5 ? 1 : 0;
      p.blink = blinkAt(t, 3.2, 2.4);
      p.particles = [0, 1, 2].map((i) => ({ kind: "wave" as const, x: 24, y: -45, size: (t * 1.25 + i / 3) % 1 }))
        .filter((w) => w.size > 0.12);
    },
  },
  ringing: {
    length: 1.25, loop: true, fps: 30,
    pose(p, t) {
      const burst = t < 0.8;
      const jitter = burst ? Math.sign(Math.sin(t * 70)) * 0.9 : 0;
      p.phone = "front"; p.phoneX = jitter; p.phoneY = -20; p.phoneRot = burst ? Math.sin(t * 50) * 0.12 : 0;
      p.pawLX = -5.5 + jitter; p.pawLY = -18; p.pawRX = 5.5 + jitter; p.pawRY = -18;
      p.glow = burst ? (Math.floor(t * 8) % 2 ? 1 : 0.5) : 0;
      p.eyes = burst ? "wide" : "open";
      p.mouth = "o"; p.open = burst ? 0.5 : 0.2;
      p.perk = burst ? 1.08 : 1;
      const hop = burst ? Math.abs(Math.sin(t * 14)) : 0;
      p.y -= hop * 1.6;
      p.sy *= 1 - hop * 0.035; p.sx *= 1 + hop * 0.03;
      p.earL = burst ? Math.sin(t * 20) * 0.14 : 0;
      p.earR = burst ? -Math.sin(t * 20) * 0.14 : 0;
      if (!burst) p.blink = blinkAt(t, 1.25, 1.0);
      p.particles = burst ? [
        { kind: "ring", x: 0, y: -20, size: t / 0.8, phase: 1 },
        { kind: "ring", x: 0, y: -20, size: t / 0.8, phase: -1 },
      ] : [];
    },
  },
  talking: {
    length: 4, loop: true, fps: 25,
    pose(p, t) {
      breathe(p, t, 2);
      const talking = t < 2.8;
      const syllable = Math.abs(Math.sin(t * TAU * 2.5)) * 0.8 + Math.max(0, Math.sin(t * TAU * 3.5)) * 0.35;
      p.mouth = talking ? "open" : "smile";
      p.open = talking ? clamp(syllable) : 0;
      p.headY += Math.sin(t * Math.PI) * 0.6;
      p.tilt = Math.sin((t * TAU) / 4) * 0.08;
      p.pawLX = -10; p.pawLY = -13;
      p.pawRX = 11 + Math.sin((t * TAU) / 4) * 3; p.pawRY = -19 + Math.sin(t * TAU * 0.75) * 4;
      p.lookX = Math.sin((t * TAU) / 4) * 0.4;
      if (!talking) {
        p.eyes = t > 3.3 ? "happy" : "open";
        p.earL = -0.12 * Math.max(0, Math.sin(t * TAU * 2));
      }
      p.blink = blinkAt(t, 4, 1.6);
    },
  },
  ended: {
    length: 2.8, loop: true, fps: 24,
    pose(p, t) {
      const sigh = Math.sin((t * TAU) / 2.8);
      p.sy *= 1 + 0.022 * sigh;
      p.headY += 3 + sigh * 0.5;
      p.tilt = -0.08;
      p.earL = 0.55; p.earR = 0.55;
      p.eyes = "sad"; p.brow = 1; p.mouth = "frown";
      p.lookY = 0.6;
      p.phone = "low"; p.phoneX = 0; p.phoneY = -10; p.phoneRot = 0.2; p.glow = 0;
      p.pawLX = -4.5; p.pawLY = -9; p.pawRX = 4.5; p.pawRY = -9;
      p.armsFront = 1;
      p.blink = blinkAt(t, 2.8, 2.55);
      const tear = t / 2.8;
      if (tear > 0.15 && tear < 0.92) {
        p.particles = [{ kind: "tear", x: -9, y: -36 + easeInOut((tear - 0.15) / 0.77) * 9, size: 1 }];
      }
    },
  },
  fall: {
    length: 0.5, loop: true, fps: 30,
    pose(p, t) {
      p.eyes = "wide"; p.mouth = "o"; p.open = 0.8;
      const f = Math.sin(t * TAU * 4);
      p.pawLX = -15 + f * 2; p.pawLY = -40 + f * 3;
      p.pawRX = 15 - f * 2; p.pawRY = -40 - f * 3;
      p.armsFront = 1;
      p.legL = 2 + Math.max(0, f) * 3; p.legR = 2 + Math.max(0, -f) * 3;
      p.strideL = f * 2; p.strideR = -f * 2;
      p.sy *= 1.07; p.sx *= 0.95;
      p.perk = 1.1;
      p.earL = Math.sin(t * TAU * 4) * 0.22; p.earR = -Math.sin(t * TAU * 4) * 0.22;
      p.particles = [{ kind: "sweat", x: -18, y: -58 + Math.sin(t * TAU * 2) * 2 }];
    },
  },
  grabbed: {
    length: 1, loop: true, fps: 30,
    pose(p, t) {
      p.eyes = "wide";
      p.mouth = "o"; p.open = 0.35 + 0.1 * Math.sin(t * TAU);
      p.pawLX = -14; p.pawLY = -44; p.pawRX = 14; p.pawRY = -44;
      p.armsFront = 1;
      const kick = Math.sin(t * TAU * 2);
      p.legL = 1 + Math.max(0, kick) * 2.4; p.legR = 1 + Math.max(0, -kick) * 2.4;
      p.strideL = kick; p.strideR = -kick;
      p.sy *= 1.07; p.sx *= 0.95;
      p.perk = 1.08;
      p.earL = 0.1 * Math.sin(t * TAU * 2); p.earR = -0.1 * Math.sin(t * TAU * 2);
      p.blink = blinkAt(t, 1, 0.7) * 0;
    },
  },
  land: {
    length: 0.5, loop: false, fps: 30,
    pose(p, t) {
      const k = t / 0.5;
      const wobble = Math.exp(-k * 4) * Math.cos(k * 14);
      p.sy *= 1 - 0.24 * wobble; p.sx *= 1 + 0.2 * wobble;
      p.eyes = k < 0.4 ? "closed" : "open";
      p.mouth = "flat";
      rest(p);
      p.pawLY += 3 * wobble; p.pawRY += 3 * wobble;
      p.earL = p.earR = 0.4 * wobble;
    },
  },
  dizzy: {
    length: 1.5, loop: true, fps: 30,
    pose(p, t) {
      sitPose(p, 1);
      const a = (t * TAU) / 1.5;
      p.eyes = "dizzy"; p.mouth = "frown";
      p.headX = Math.sin(a) * 1.6;
      p.headY += 1 + Math.cos(a) * 0.8;
      p.tilt = Math.sin(a) * 0.13;
      p.earL = 0.3 + Math.sin(a) * 0.15; p.earR = 0.3 - Math.sin(a) * 0.15;
      p.particles = [0, 1, 2].map((i) => {
        const b = a + (i * TAU) / 3;
        return { kind: "star" as const, x: Math.cos(b) * 15 + p.headX, y: -56 + Math.sin(b) * 3.5, size: Math.sin(b) > 0 ? 1 : 0.5, phase: i };
      });
    },
  },
  getup: {
    length: 1.3, loop: false, fps: 30,
    pose(p, t) {
      const up = easeOutBack(t / 0.45);
      sitPose(p, 1 - clamp(up));
      if (t >= 0.45) rest(p);
      const shake = t > 0.45 ? Math.exp(-(t - 0.45) * 3.5) * Math.sin((t - 0.45) * 30) : 0;
      p.turn = shake * 0.7;
      p.tilt = shake * 0.08;
      p.earL = shake * 0.4; p.earR = -shake * 0.4;
      p.eyes = t > 0.45 && t < 0.9 ? "closed" : "open";
      p.sy *= 1 + (t < 0.45 ? -0.07 * (1 - up) : 0);
    },
  },
  coverIn: {
    length: 0.35, loop: false, fps: 30,
    pose(p, t) {
      const ease = easeOutBack(t / 0.35);
      rest(p);
      p.pawLX = lerp(-10, -7.8, ease); p.pawLY = lerp(-13, -39.5, ease);
      p.pawRX = lerp(10, 7.8, ease); p.pawRY = lerp(-13, -39.5, ease);
      p.armsFront = ease > 0.45 ? 1 : 0;
      p.headY += 0.8 * ease;
      p.earL = p.earR = -0.1 * ease;
      p.eyes = ease > 0.6 ? "closed" : "open";
    },
  },
  cover: {
    length: 3, loop: true, fps: 24,
    pose(p, t) {
      breathe(p, t, 1.5);
      const peek = t > 2 && t < 2.7 ? Math.sin(((t - 2) / 0.7) * Math.PI) : 0;
      p.pawLX = -7.8; p.pawLY = -39.5;
      p.pawRX = 7.8 + peek * 3.5; p.pawRY = -39.5 + peek * 5.5;
      p.armsFront = 1;
      p.headY += 0.8;
      p.tilt = -0.05 + Math.sin((t * TAU) / 3) * 0.04;
      p.earL = p.earR = -0.1;
      p.mouth = peek > 0.3 ? "grin" : "smile";
      p.open = peek * 0.3;
      p.eyes = peek > 0.3 ? "open" : "closed";
      p.lookX = -0.4;
    },
  },
  wobble: {
    length: 0.5, loop: true, fps: 30,
    pose(p, t) {
      rest(p);
      const w = Math.sin(t * TAU * 2);
      p.pawLX = -15; p.pawLY = -30 + w * 4;
      p.pawRX = 15; p.pawRY = -30 - w * 4;
      p.armsFront = 1;
      p.eyes = "wide"; p.mouth = "o"; p.open = 0.45;
      p.tilt = w * 0.05;
      p.earL = w * 0.2; p.earR = -w * 0.2;
    },
  },
};

/**
 * Samples a clip into poses for baking. Ears and tuft get spring-driven secondary motion from the
 * head's acceleration; looping clips are simulated for one extra loop first so the springs settle
 * into a seamless cycle.
 */
export function sampleClip(name: ClipName): Pose[] {
  const clip = CLIPS[name];
  const frames = Math.max(1, Math.round(clip.length * clip.fps));
  const dt = clip.length / frames;
  const warm = clip.loop ? frames : 0;
  const springs = { l: 0, r: 0, vl: 0, vr: 0, tuft: 0, vt: 0 };
  let prev: { x: number; y: number; vx: number; vy: number } | undefined;
  const poses: Pose[] = [];
  for (let i = -warm; i < frames; i++) {
    const t = ((i % frames) + frames) % frames * dt;
    const pose = basePose();
    clip.pose(pose, clip.loop ? t : i * dt);
    const hx = pose.headX + pose.x;
    const hy = pose.headY + pose.y;
    const vx = prev ? (hx - prev.x) / dt : 0;
    const vy = prev ? (hy - prev.y) / dt : 0;
    const ax = prev ? (vx - prev.vx) / dt : 0;
    const ay = prev ? (vy - prev.vy) / dt : 0;
    prev = { x: hx, y: hy, vx, vy };
    // Integrate the springs with small sub-steps for stability.
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const h = dt / steps;
      const push = clamp(ay * 0.0012, -2, 2);
      const step = (pos: number, vel: number, target: number, force: number) => {
        const acc = (target - pos) * 170 - vel * 12 + force;
        const v = vel + acc * h;
        return [pos + v * h, v];
      };
      [springs.l, springs.vl] = step(springs.l, springs.vl, pose.earL, push * 30 - ax * 0.015);
      [springs.r, springs.vr] = step(springs.r, springs.vr, pose.earR, push * 30 + ax * 0.015);
      [springs.tuft, springs.vt] = step(springs.tuft, springs.vt, pose.tuft, -ax * 0.05);
    }
    if (i < 0) continue;
    pose.earL = clamp(springs.l, -0.6, 0.9);
    pose.earR = clamp(springs.r, -0.6, 0.9);
    pose.tuft = clamp(springs.tuft, -0.8, 0.8);
    poses.push(pose);
  }
  return poses;
}
