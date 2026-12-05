/**
 * Canvas view of the koala, drawn from the shared atlas like a 2D engine draws a sprite:
 *
 * - the hand-drawn cells are shown at a whole number (at least one) of device pixels per sprite
 *   pixel with smoothing off and `image-rendering: pixelated`: every pixel keeps its palette colour
 *   and stays crisp on any display scale;
 * - clips play forwards or backwards and switch with a hard cut, as pixel art does: no blending,
 *   so no in-between colours, ghosting or shimmer; the animator times the cuts to matching frames;
 * - while a clip's sheet is still loading, the previous clip keeps playing instead of freezing;
 * - one shared requestAnimationFrame ticker drives every view; a view redraws only when its frame
 *   changed, sleeps while offscreen (IntersectionObserver) or while the document is hidden,
 *   and the ticker stops when nothing is awake.
 */
import { CELL, clipDuration, frameAt, onAtlasChange, sheet, clipInfo, type ClipName } from "./atlas";

export type Tickable = { tick(dt: number, now: number): void };

const awake = new Set<Tickable>();
let raf = 0;
let last = 0;

function loop(now: number) {
  raf = 0;
  if (document.hidden) return;
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
  last = now;
  for (const item of [...awake]) item.tick(dt, now);
  if (awake.size) raf = requestAnimationFrame(loop);
}
function kick() {
  if (!raf && awake.size && !document.hidden) {
    last = 0;
    raf = requestAnimationFrame(loop);
  }
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", kick);

/** Adds or removes an object from the shared animation ticker. */
export function setAwake(item: Tickable, on: boolean) {
  if (on) {
    awake.add(item);
    kick();
  } else awake.delete(item);
}

let visibility: IntersectionObserver | undefined;
const visibilityTargets = new WeakMap<Element, (visible: boolean) => void>();
function observeVisibility(element: Element, callback: (visible: boolean) => void) {
  visibility ??= new IntersectionObserver((entries) => {
    for (const entry of entries) visibilityTargets.get(entry.target)?.(entry.isIntersecting);
  });
  visibilityTargets.set(element, callback);
  visibility.observe(element);
}
function unobserveVisibility(element: Element) {
  visibility?.unobserve(element);
  visibilityTargets.delete(element);
}

/** Part of the cell a view shows, in sprite pixels: x, y, width, height. */
export type Crop = [number, number, number, number];

export type SpriteOptions = {
  /** Target CSS pixels per sprite pixel (rounded to whole device pixels), or "fit" to the host box. */
  scale?: number | "fit";
  /** Largest scale in fit mode (CSS pixels per sprite pixel). */
  maxScale?: number;
  /** Shown part of the cell; default the whole cell. Keep it symmetric around x = CELL / 2. */
  crop?: Crop;
};

export type PlayOptions = { time?: number; rate?: number; facing?: number };
type Layer = { clip: ClipName; time: number; rate: number; facing: number };

const sprites = new Set<KoalaSprite>();
if (typeof window !== "undefined") {
  // Display scale changes (zoom, moving the window to another monitor) arrive as resize events.
  window.addEventListener("resize", () => {
    for (const sprite of sprites) sprite.applyScale();
  });
}

export class KoalaSprite {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  readonly crop: Crop;
  private current: Layer = { clip: "idle", time: 0, rate: 1, facing: 1 };
  /** Shown while the current clip's sheet loads. */
  private fallback: Layer | undefined;
  private drawn = "";
  private resize?: ResizeObserver;
  private readonly releaseAtlas: () => void;

  constructor(readonly host: HTMLElement, private readonly options: SpriteOptions = {}) {
    this.crop = options.crop ?? [0, 0, CELL, CELL];
    this.canvas = document.createElement("canvas");
    this.canvas.className = "koala-canvas";
    this.ctx = this.canvas.getContext("2d")!;
    host.append(this.canvas);
    this.applyScale();
    if (options.scale === "fit") {
      this.resize = new ResizeObserver(() => this.applyScale());
      this.resize.observe(host);
    }
    this.releaseAtlas = onAtlasChange(() => this.invalidate());
    sprites.add(this);
  }

  get clip(): ClipName {
    return this.current.clip;
  }
  get time(): number {
    return this.current.time;
  }
  get rate(): number {
    return this.current.rate;
  }
  get facing(): number {
    return this.current.facing;
  }
  get frame(): number {
    return frameAt(this.current.clip, this.current.time);
  }
  /** One-shot clip played to its end (or back to its start when reversed). */
  get finished(): boolean {
    const { clip, time, rate } = this.current;
    if (clipInfo(clip).loop) return false;
    return rate < 0 ? time <= 0 : time >= clipDuration(clip);
  }

  /** Switches clip (a cut); reversed clips start at their end. */
  play(clip: ClipName, options: PlayOptions = {}) {
    const rate = options.rate ?? 1;
    if (!sheet(clip)) this.fallback = sheet(this.current.clip) ? { ...this.current } : this.fallback;
    else this.fallback = undefined;
    this.current = { clip, rate, facing: options.facing ?? 1, time: options.time ?? (rate < 0 ? clipDuration(clip) - 1e-4 : 0) };
  }

  /** Jumps within the current clip (e.g. to phase a loop or to resume a reversed clip). */
  seek(time: number, rate = this.current.rate) {
    this.current.time = time;
    this.current.rate = rate;
  }

  set facingNow(facing: number) {
    this.current.facing = facing;
  }

  /** Advances clip time (and the stand-in clip while the current sheet loads). */
  advance(dt: number) {
    const cur = this.current;
    cur.time += dt * cur.rate;
    if (!clipInfo(cur.clip).loop) cur.time = Math.min(clipDuration(cur.clip), Math.max(0, cur.time));
    if (this.fallback) {
      this.fallback.time += dt * this.fallback.rate;
      if (!clipInfo(this.fallback.clip).loop) this.fallback.time = Math.min(clipDuration(this.fallback.clip), Math.max(0, this.fallback.time));
    }
  }

  invalidate() {
    this.drawn = "";
    this.draw();
  }

  /** Draws the current state if anything visible changed. */
  draw() {
    let cur = this.current;
    let image = sheet(cur.clip);
    if (!image) {
      // Keep the previous clip moving until the new sheet is decoded.
      if (!this.fallback || !(image = sheet(this.fallback.clip))) return;
      cur = this.fallback;
    } else this.fallback = undefined;
    const frame = frameAt(cur.clip, cur.time);
    const key = `${cur.clip}|${frame}|${cur.facing}|${this.canvas.width}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.imageSmoothingEnabled = false;
    this.blit(ctx, image, cur, frame);
  }

  private blit(ctx: CanvasRenderingContext2D, image: ImageBitmap, layer: Layer, frame: number) {
    const [cx, cy, cw] = this.crop;
    const info = clipInfo(layer.clip);
    const [bx, by, bw, bh] = info.box;
    const sx = (frame % info.columns) * bw;
    const sy = Math.floor(frame / info.columns) * bh;
    // Mirror around the cell's centre line (the crop is symmetric).
    ctx.setTransform(layer.facing, 0, 0, 1, layer.facing < 0 ? cw : 0, 0);
    ctx.drawImage(image, sx, sy, bw, bh, bx - cx, by - cy, bw, bh);
  }

  /** Whole device pixels per sprite pixel (at least one): the art is never resampled. */
  applyScale() {
    const dpr = window.devicePixelRatio || 1;
    const [, , cw, ch] = this.crop;
    let res: number;
    if (this.options.scale === "fit") {
      const box = this.host.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const room = Math.min((box.width * dpr) / cw, (box.height * dpr) / ch);
      res = Math.max(1, Math.min(Math.floor(room), Math.round((this.options.maxScale ?? 2) * dpr)));
    } else res = Math.max(1, Math.round((this.options.scale ?? 1) * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
      this.drawn = "";
    }
    const cssW = `${(cw * res) / dpr}px`;
    const cssH = `${(ch * res) / dpr}px`;
    if (this.canvas.style.width !== cssW || this.canvas.style.height !== cssH) {
      this.canvas.style.width = cssW;
      this.canvas.style.height = cssH;
    }
    this.draw();
  }

  /** CSS pixels per sprite pixel as currently displayed. */
  get displayScale(): number {
    return (parseFloat(this.canvas.style.width) || this.crop[2]) / this.crop[2];
  }

  /** Position of a cell point in CSS pixels relative to the canvas' top-left corner (unmirrored). */
  pointInView(x: number, y: number): { x: number; y: number } {
    const s = this.displayScale;
    return { x: (x - this.crop[0]) * s, y: (y - this.crop[1]) * s };
  }

  /** Calls `callback` whenever the view scrolls in or out of sight. */
  watchVisibility(callback: (visible: boolean) => void) {
    observeVisibility(this.canvas, callback);
  }

  dispose() {
    sprites.delete(this);
    this.releaseAtlas();
    this.resize?.disconnect();
    unobserveVisibility(this.canvas);
    this.canvas.remove();
  }
}
