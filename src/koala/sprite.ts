/**
 * Canvas view of the koala, drawn from the shared atlas like a 2D engine draws a sprite:
 *
 * - the canvas is kept at logical (sprite) resolution with smoothing off and scaled by CSS with
 *   `image-rendering: pixelated` to a whole number of device pixels per sprite pixel, so pixels stay
 *   square and crisp on any display scale;
 * - flip, rotation and squash are applied at logical resolution (nearest neighbour), so even a
 *   tumbling koala stays pixel art;
 * - clip changes cross-fade: the outgoing pose fades out under the incoming one;
 * - one shared requestAnimationFrame ticker drives every view; a view redraws only when its frame,
 *   transform or fade changed, sleeps while offscreen (IntersectionObserver) or while the document is
 *   hidden, and the ticker stops when nothing is awake.
 */
import { prefersReducedMotion } from "../motion";
import { ATLAS, FRAME, clipInfo, currentTheme, frameAt, onAtlasChange, sheet } from "./atlas";
import type { ClipName } from "./engine";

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

export type SpriteOptions = {
  /**
   * Target CSS pixels per design unit (the koala is 72 units tall and wide), rounded so every sprite
   * pixel covers a whole number of device pixels; or "fit" to fill the host box.
   */
  scale?: number | "fit";
  /** Largest scale in fit mode (CSS pixels per design unit). */
  maxScale?: number;
  /** Transparent margin in design units around the frame, room for rotation and particles. */
  pad?: number;
};

type Layer = { clip: ClipName; time: number };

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
  private readonly size: number;
  private readonly pad: number;
  private current: Layer = { clip: "idle", time: 0 };
  private previous: Layer | undefined;
  private fade = 0;
  private fadeLength = 0;
  /** Horizontal facing: 1 = as drawn, -1 = mirrored. */
  facing = 1;
  rotation = 0;
  squashX = 1;
  squashY = 1;
  private drawn = "";
  private resize?: ResizeObserver;
  private readonly releaseAtlas: () => void;

  constructor(private readonly host: HTMLElement, private readonly options: SpriteOptions = {}) {
    this.pad = Math.round((options.pad ?? 0) * ATLAS.unit);
    this.size = FRAME + this.pad * 2;
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = this.size;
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

  /** Switches clip, cross-fading over `fade` seconds (0 = cut). */
  play(clip: ClipName, fade = 0.12, time = 0) {
    if (fade > 0 && !prefersReducedMotion()) {
      this.previous = { ...this.current };
      this.fade = 0;
      this.fadeLength = fade;
    } else this.previous = undefined;
    this.current = { clip, time };
  }

  /** Advances clip time; the fading-out clip keeps playing so the blend stays in motion. */
  advance(dt: number) {
    this.current.time += dt;
    if (this.previous) {
      this.previous.time += dt;
      this.fade += dt;
      if (this.fade >= this.fadeLength) this.previous = undefined;
    }
  }

  invalidate() {
    this.drawn = "";
    this.draw();
  }

  /** Draws the current state if anything visible changed. */
  draw() {
    const theme = currentTheme();
    const image = sheet(theme, this.current.clip);
    // While a clip's sheet is still loading, keep showing what is on the canvas.
    if (!image) return;
    const frame = frameAt(this.current.clip, this.current.time);
    const prevImage = this.previous ? sheet(theme, this.previous.clip) : null;
    const prevFrame = this.previous && prevImage ? frameAt(this.previous.clip, this.previous.time) : -1;
    const blend = prevFrame >= 0 ? Math.round((1 - this.fade / this.fadeLength) * 12) : 0;
    const key = `${theme}|${this.current.clip}|${frame}|${this.previous?.clip}|${prevFrame}|${blend}|${this.facing}|` +
      `${this.rotation.toFixed(3)}|${this.squashX.toFixed(3)}|${this.squashY.toFixed(3)}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.size, this.size);
    ctx.imageSmoothingEnabled = false;
    if (prevImage && prevFrame >= 0 && blend > 0) {
      ctx.globalAlpha = blend / 12;
      this.blit(prevImage, this.previous!.clip, prevFrame);
    }
    ctx.globalAlpha = 1;
    this.blit(image, this.current.clip, frame);
  }

  private blit(image: HTMLImageElement, clip: ClipName, frame: number) {
    const ctx = this.ctx;
    const pivotY = this.pad + ATLAS.ground;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Squash and stretch around the feet, rotation around the belly, flip around the centre line.
    ctx.translate(this.size / 2, pivotY);
    ctx.scale(this.squashX * this.facing, this.squashY);
    if (this.rotation) {
      const pivot = 27 * ATLAS.unit;
      ctx.translate(0, -pivot);
      ctx.rotate(this.rotation * this.facing);
      ctx.translate(0, pivot);
    }
    const columns = clipInfo(clip).columns;
    const sx = (frame % columns) * FRAME;
    const sy = Math.floor(frame / columns) * FRAME;
    ctx.drawImage(image, sx, sy, FRAME, FRAME, -FRAME / 2, -ATLAS.ground, FRAME, FRAME);
  }

  /** Whole device pixels per sprite pixel, so the upscale never blurs or distorts pixels. */
  applyScale() {
    const dpr = window.devicePixelRatio || 1;
    let devicePx: number;
    if (this.options.scale === "fit") {
      const box = this.host.getBoundingClientRect();
      const room = Math.min(box.width, box.height) * dpr;
      const most = Math.max(1, Math.round(((this.options.maxScale ?? 4) * dpr) / ATLAS.unit));
      devicePx = Math.max(1, Math.min(Math.floor(room / this.size), most));
    } else {
      devicePx = Math.max(1, Math.round(((this.options.scale ?? 2) * dpr) / ATLAS.unit));
    }
    const css = `${(this.size * devicePx) / dpr}px`;
    if (this.canvas.style.width !== css) {
      this.canvas.style.width = css;
      this.canvas.style.height = css;
    }
  }

  /** CSS pixels per sprite pixel as currently displayed. */
  get displayScale(): number {
    return (parseFloat(this.canvas.style.width) || this.size) / this.size;
  }
  get box(): number {
    return this.size;
  }
  /** Margin around the frame in sprite pixels. */
  get margin(): number {
    return this.pad;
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
