/**
 * Canvas view of the koala, drawn from the shared atlas like a 2D engine draws a sprite:
 *
 * - the canvas preserves the original pixel grid with smoothing off and `image-rendering: pixelated`.
 *   Views normally use whole device pixels, and compact pets fit an explicitly selected window size;
 * - authored clip seams play as pixel-exact cuts. Pet views can ease between unrelated poses;
 * - while a clip's sheet is still loading, the previous clip keeps playing instead of freezing;
 * - one shared requestAnimationFrame ticker drives every view; a view redraws only when its frame
 *   changed, sleeps while offscreen (IntersectionObserver) or while the document is hidden,
 *   and the ticker stops when nothing is awake.
 */
import { CELL, clipDuration, frameAt, onAtlasChange, sheet, clipInfo, seamless, type ClipName } from "./atlas";
import { prefersReducedMotion } from "../motion";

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
  fitDown?: boolean;
  easePoses?: boolean;
};

export type PlayOptions = { time?: number; rate?: number; facing?: number; snap?: boolean };
type Layer = { clip: ClipName; time: number; rate: number; facing: number };
type Decoration = (ctx: CanvasRenderingContext2D, elapsed: number, reduced: boolean) => void;
export type SpriteStage = {
  x?: number;
  y?: number;
  tilt?: number;
  stretch?: number;
  back?(ctx: CanvasRenderingContext2D): void;
  front?(ctx: CanvasRenderingContext2D): void;
};
type StageDirector = (elapsed: number) => SpriteStage;
const easeSeconds = 0.12;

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
  private outgoing: Layer | undefined;
  private easeTime = 0;
  private decoration?: Decoration;
  private decorationTime = 0;
  private fadingDecoration?: { paint: Decoration; time: number };
  private interactivePixels?: Uint8ClampedArray<ArrayBufferLike>;
  private hitCanvas?: HTMLCanvasElement;
  private bodyPoseKey = "";
  private stage?: StageDirector;
  private stageSeconds = 0;
  private displayedStage?: SpriteStage;
  onBodyFrame?: () => void;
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

  /** Reversed clips start at their end. */
  play(clip: ClipName, options: PlayOptions = {}) {
    const rate = options.rate ?? 1;
    const previous = sheet(this.current.clip) ? this.current : this.fallback;
    const ease = this.options.easePoses && !options.snap && !prefersReducedMotion();
    this.outgoing = ease && previous && !seamless(previous.clip, clip) ? { ...previous } : undefined;
    this.easeTime = 0;
    if (!sheet(clip)) this.fallback = previous;
    else this.fallback = undefined;
    this.current = { clip, rate, facing: options.facing ?? 1, time: options.time ?? (rate < 0 ? clipDuration(clip) - 1e-4 : 0) };
  }

  decorate(decoration?: Decoration) {
    this.fadingDecoration = this.decoration && !prefersReducedMotion()
      ? { paint: this.decoration, time: this.decorationTime } : undefined;
    this.decoration = decoration;
    this.decorationTime = 0;
    this.invalidate();
  }

  direct(stage?: StageDirector) {
    this.stage = stage;
    this.stageSeconds = 0;
    this.interactivePixels = undefined;
    this.invalidate();
  }

  /** Hit test the atlas body, excluding the transparent padding and animated accents. */
  hits(clientX: number, clientY: number): boolean {
    const box = this.canvas.getBoundingClientRect();
    const x = Math.floor((clientX - box.left) * this.canvas.width / box.width);
    const y = Math.floor((clientY - box.top) * this.canvas.height / box.height);
    if (x < 0 || y < 0 || x >= this.canvas.width || y >= this.canvas.height || !box.width || !box.height) return false;
    if (!this.interactivePixels) {
      // Draw just the pose to a separate buffer so a floating accent never intercepts a click.
      const current = sheet(this.current.clip) ? this.current : this.fallback;
      const image = current && sheet(current.clip);
      if (!current || !image) return false;
      const hit = this.hitCanvas ??= document.createElement("canvas");
      if (hit.width !== this.canvas.width) hit.width = this.canvas.width;
      if (hit.height !== this.canvas.height) hit.height = this.canvas.height;
      const ctx = hit.getContext("2d", { willReadFrequently: true })!;
      ctx.resetTransform();
      ctx.clearRect(0, 0, hit.width, hit.height);
      this.blit(ctx, image, current, frameAt(current.clip, current.time), this.displayedStage);
      this.interactivePixels = ctx.getImageData(0, 0, hit.width, hit.height).data;
    }
    return this.interactivePixels[(y * this.canvas.width + x) * 4 + 3]! > 40;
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
    if (!this.fallback && this.outgoing) {
      this.easeTime += dt;
      if (this.easeTime >= easeSeconds) this.outgoing = undefined;
    }
    this.decorationTime += dt;
    if (this.stage) this.stageSeconds += dt;
    if (this.decorationTime >= easeSeconds) this.fadingDecoration = undefined;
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
    const reduced = Boolean(this.stage || this.decoration || this.fadingDecoration || this.outgoing) && prefersReducedMotion();
    const stageFrame = this.stage && !reduced ? Math.floor(this.stageSeconds * 60) : undefined;
    const stage = stageFrame === undefined ? undefined : this.stage?.(stageFrame / 60);
    this.displayedStage = stage;
    const poseKey = `${cur.clip}|${frame}|${cur.facing}|${this.canvas.width}|${stage?.x ?? 0}|${stage?.y ?? 0}|${stage?.tilt ?? 0}|${stage?.stretch ?? 1}`;
    const newPose = poseKey !== this.bodyPoseKey;
    if (newPose) {
      this.bodyPoseKey = poseKey;
      this.interactivePixels = undefined;
    }
    const outgoing = !reduced && cur === this.current && this.outgoing;
    const effectFrame = (this.decoration || this.fadingDecoration) && !reduced ? Math.floor(this.decorationTime * 30) : 0;
    const key = `${poseKey}|${reduced}|${effectFrame}|${stageFrame ?? ""}|${outgoing ? this.easeTime : ""}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.imageSmoothingEnabled = false;
    if (outgoing && !stage) {
      const old = sheet(outgoing.clip);
      if (old) {
        const t = Math.min(1, this.easeTime / easeSeconds);
        const progress = t * t * (3 - 2 * t);
        ctx.globalAlpha = 1 - progress;
        this.blit(ctx, old, outgoing, frameAt(outgoing.clip, outgoing.time));
        // Weighted premultiplied pixels keep the opacity of matching body pixels stable.
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = progress;
      }
    }
    if (stage?.back) this.paintStage(ctx, stage.back);
    this.blit(ctx, image, cur, frame, stage);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    if (stage?.front) this.paintStage(ctx, stage.front);
    if (this.decoration || this.fadingDecoration) {
      ctx.setTransform(1, 0, 0, 1, -this.crop[0], -this.crop[1]);
      if (this.fadingDecoration && !reduced) {
        ctx.globalAlpha = Math.max(0, 1 - this.decorationTime / easeSeconds);
        this.fadingDecoration.paint(ctx, this.fadingDecoration.time, false);
      }
      ctx.globalAlpha = 1;
      this.decoration?.(ctx, effectFrame / 30, reduced);
      ctx.globalAlpha = 1;
    }
    if (newPose) this.onBodyFrame?.();
  }

  private paintStage(ctx: CanvasRenderingContext2D, paint: (ctx: CanvasRenderingContext2D) => void) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, -this.crop[0], -this.crop[1]);
    paint(ctx);
    ctx.restore();
  }

  private blit(ctx: CanvasRenderingContext2D, image: ImageBitmap, layer: Layer, frame: number, stage?: SpriteStage) {
    const [cx, cy, cw] = this.crop;
    const info = clipInfo(layer.clip);
    const [bx, by, bw, bh] = info.box;
    const sx = (frame % info.columns) * bw;
    const sy = Math.floor(frame / info.columns) * bh;
    // Mirror around the cell's centre line (the crop is symmetric).
    ctx.setTransform(layer.facing, 0, 0, 1, layer.facing < 0 ? cw : 0, 0);
    if (stage) {
      ctx.translate(cw / 2 + (stage.x ?? 0) * layer.facing, 232 - cy + (stage.y ?? 0));
      ctx.rotate((stage.tilt ?? 0) * layer.facing);
      ctx.scale(1, stage.stretch ?? 1);
      ctx.translate(-cw / 2, cy - 232);
    }
    ctx.drawImage(image, sx, sy, bw, bh, bx - cx, by - cy, bw, bh);
  }

  /** Whole device pixels per sprite pixel by default, with opt-in scaling for compact pets. */
  applyScale() {
    const dpr = window.devicePixelRatio || 1;
    const [, , cw, ch] = this.crop;
    let res: number;
    if (this.options.scale === "fit") {
      const box = this.host.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const room = Math.min((box.width * dpr) / cw, (box.height * dpr) / ch);
      res = this.options.fitDown ? Math.min(room, (this.options.maxScale ?? 2) * dpr)
        : Math.max(1, Math.min(Math.floor(room), Math.round((this.options.maxScale ?? 2) * dpr)));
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
