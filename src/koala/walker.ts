/**
 * The koala on the sign-in screen: a small physics body with a wander brain, driving the animator.
 *
 * - drops in from above, strolls along the bottom edge (walk speed matched to the paw contacts of
 *   the walk cycle) and idles with scattered interludes; dozes off after a long quiet spell;
 * - can be picked up by the scruff: hangs, swings like a pendulum when dragged sideways, protests
 *   now and then, and falls (towards the side it was moving) when let go;
 * - moving the window throws it: the world keeps its inertia, so it flies through the window
 *   opposite to the move, hits the edge it flies at (the cell's edge anchor meets the window edge
 *   exactly when the impact clip starts), slides off and falls, or ends dizzy on the floor;
 * - covers its eyes while the password field has focus (only the focus state is read, never the
 *   field's value).
 *
 * The art supplies the poses; the walker only translates the sprite, snapped to device pixels. It is
 * drawn above the page; over the sign-in card it lets clicks through and walks out of the card's way.
 */
import { prefersReducedMotion } from "../motion";
import { KoalaAnimator, type Edge } from "./animator";
import { CELL, CLIP_NAMES, GROUND, clipInfo, prefetch, sheet, type ClipName } from "./atlas";
import { KoalaSprite, setAwake, type Tickable } from "./sprite";

export type WalkerOptions = {
  password?: HTMLInputElement | null;
  /** Desktop bridge for window move events; without it the walker polls screenX/screenY. */
  onWindowMove?: (handler: ((x: number, y: number) => void) | undefined) => void;
};

/** CSS pixels per sprite pixel the walker aims for (rounded to whole device pixels). */
const SCALE = 0.8;
const GRAVITY = 2400;
/** Walk speed in sprite pixels per second: the walk cycle (12 frames at 24 fps) covers 60 px. */
const WALK_SPEED = 120;
/** Body box inside the cell (sprite pixels) for walls, hit tests and the card overlap. */
const BODY = { left: 53, right: 203, top: 59 };
/** Where the pointer holds the koala (scruff), in cell coordinates. */
const GRAB_POINT = { x: 128, y: 44 };
/** A window move this fast (px/s), or this far within a short time (px), throws the koala. */
const JOLT_SPEED = 700;
const JOLT_DISTANCE = 36;
const FLIGHT_SPEED = { min: 1000, max: 2600 };
/** No wandering after this long without user activity, so the koala can doze off. */
const QUIET_AFTER = 30;
/** Physics runs at a fixed rate, independent of the display's refresh rate (60, 120, 144 Hz …). */
const STEP = 1 / 120;
const MAX_STEPS = 12;
/** Sheets the entrance needs before the koala appears (it never pops in half-loaded). */
const ENTRANCE: ClipName[] = ["fall", "land", "getup", "idle"];

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const edgeAnchor = (edge: Edge) => clipInfo(`impact-${edge}` as ClipName).edge ?? {};

type Mode = "ground" | "held" | "air" | "flight" | "pinned";
type Brain = { kind: "idle" | "walk"; until: number; target?: number };
type Flight = { edge: Edge; speed: number; from: number; arc: number; base: number };

export class KoalaWalker implements Tickable {
  readonly stage: HTMLDivElement;
  private readonly sprite: KoalaSprite;
  private readonly animator: KoalaAnimator;
  /** Top-left corner of the cell in CSS pixels. */
  private x = 0;
  private y = 0;
  private vx = 0;
  private vy = 0;
  private mode: Mode = "ground";
  private flight: Flight | undefined;
  private pinned: Edge | undefined;
  private hardLanding = false;
  private clock = 0;
  private activity = 0;
  private brain: Brain = { kind: "idle", until: 1.5 };
  private pointer = { x: -1e4, y: -1e4, vx: 0 };
  private pending: { x: number; y: number; t: number } | undefined;
  private clicks = 0;
  private samples: { x: number; y: number; t: number }[] = [];
  private win: { x: number; y: number; t: number; moves: { dx: number; dy: number; t: number }[] } | undefined;
  private polling = true;
  private overCard = false;
  private ready = false;
  private accumulator = 0;
  private view = { w: 0, h: 0 };
  private card: DOMRect | undefined;
  private cardAt = -1;
  private shown = { mode: "", air: false, over: false, transform: "" };
  private readonly cleanup: (() => void)[] = [];

  constructor(private readonly options: WalkerOptions = {}) {
    this.stage = document.createElement("div");
    this.stage.className = "koala-stage";
    this.stage.setAttribute("aria-hidden", "true");
    const body = document.createElement("div");
    body.className = "koala-walker";
    this.stage.append(body);
    document.body.append(this.stage);
    this.sprite = new KoalaSprite(body, { scale: SCALE });
    this.animator = new KoalaAnimator(this.sprite, { driven: true, interludes: true });
    this.animator.onClip = (clip) => {
      this.stage.dataset.clip = clip;
    };
    this.measure();
    const resize = new ResizeObserver(() => this.measure());
    resize.observe(this.stage);
    this.cleanup.push(() => resize.disconnect());

    this.x = clamp(this.width * 0.12, this.minX, this.maxX);
    if (prefersReducedMotion()) {
      this.y = this.floorY;
      this.animator.wake();
    } else {
      // Entrance: drops in from above the window and lands softly.
      this.y = -CELL * this.s;
      this.mode = "air";
      this.vy = 150;
      this.animator.set({ airborne: true });
    }

    const on = <K extends keyof WindowEventMap>(target: Window, name: K, handler: (event: WindowEventMap[K]) => void) => {
      target.addEventListener(name, handler as EventListener, { passive: true });
      this.cleanup.push(() => target.removeEventListener(name, handler as EventListener));
    };
    on(window, "pointermove", (event) => {
      const dt = Math.max(0.004, (event.timeStamp - (this.samples.at(-1)?.t ?? event.timeStamp - 16)) / 1000);
      this.pointer.vx += ((event.clientX - this.pointer.x) / dt - this.pointer.vx) * 0.35;
      this.pointer.x = event.clientX;
      this.pointer.y = event.clientY;
      this.samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
      while (this.samples.length > 2 && event.timeStamp - this.samples[0].t > 90) this.samples.shift();
      this.active();
      if (this.pending && Math.hypot(event.clientX - this.pending.x, event.clientY - this.pending.y) > 5) this.grab();
    });
    on(window, "keydown", () => this.active());
    on(window, "pointerup", (event) => this.release(event));
    on(window, "pointercancel", () => this.letGo());
    // Focus lost mid-drag (Alt+Tab, a dialog): let go instead of sticking to a pointer that is gone.
    on(window, "blur", () => this.letGo());
    on(window, "resize", () => {
      this.measure();
      this.keepInside();
    });
    body.addEventListener("pointerdown", (event) => this.press(event));
    // No text selection or native image drag while handling the koala.
    body.addEventListener("mousedown", (event) => event.preventDefault());
    const noSelect = (event: Event) => {
      if (this.mode === "held") event.preventDefault();
    };
    document.addEventListener("selectstart", noSelect);
    this.cleanup.push(() => document.removeEventListener("selectstart", noSelect));

    const password = options.password;
    if (password) {
      // Only the focus state: the mascot never sees what is typed.
      const cover = () => this.animator.set({ covering: document.activeElement === password });
      password.addEventListener("focus", cover);
      password.addEventListener("blur", cover);
      this.cleanup.push(() => {
        password.removeEventListener("focus", cover);
        password.removeEventListener("blur", cover);
      });
      cover();
    }
    if (options.onWindowMove) {
      this.polling = false;
      options.onWindowMove((x, y) => this.windowMoved(x, y));
      this.cleanup.push(() => options.onWindowMove?.(undefined));
    }
    this.place();
    if (!prefersReducedMotion()) {
      this.sprite.canvas.style.visibility = "hidden";
      setAwake(this, true);
      prefetch([...ENTRANCE, "walk-start", "walk", "walk-stop", "idle-blink", "cover-eyes", "cover-eyes-exit", "grabbed", "fall-start", "dizzy"]);
      // Everything the sign-in koala can play; phone and agent clips stay unloaded here.
      prefetch(CLIP_NAMES.filter((clip) => !/^(call-|talking|hangup|agent-)/.test(clip)));
    }
  }

  /** Visible area (the fixed stage: viewport without scrollbars), read once per resize. */
  private measure() {
    this.view = { w: this.stage.clientWidth || innerWidth, h: this.stage.clientHeight || innerHeight };
  }

  /** Visible area: the fixed stage, i.e. the viewport without scrollbars. */
  private get width() {
    return this.view.w;
  }
  private get height() {
    return this.view.h;
  }
  /** CSS pixels per sprite pixel. */
  private get s() {
    return this.sprite.displayScale;
  }
  private get floorY() {
    return this.height - GROUND * this.s;
  }
  private get minX() {
    return -BODY.left * this.s;
  }
  private get maxX() {
    return this.width - BODY.right * this.s;
  }
  /** Cell position at which an edge's impact anchor touches that window edge. */
  private anchor(edge: Edge): number {
    const a = edgeAnchor(edge);
    const s = this.s;
    if (edge === "left") return -(a.x ?? 45) * s;
    if (edge === "right") return this.width - (a.x ?? 210) * s;
    if (edge === "up") return -(a.y ?? 40) * s;
    return this.height - ((a.y ?? GROUND - 1) + 1) * s;
  }

  tick(dt: number) {
    if (!this.stage.isConnected || (this.options.password && !this.options.password.isConnected)) {
      this.dispose();
      return;
    }
    if (!this.ready) {
      // Appear only once the entrance clips are decoded, then start the clock.
      if (!ENTRANCE.every((clip) => sheet(clip))) return;
      this.ready = true;
      this.sprite.canvas.style.visibility = "";
    }
    if (this.polling) this.windowMoved(window.screenX, window.screenY);
    // Fixed-step simulation; the animation clock advances with the real frame time.
    this.accumulator = Math.min(this.accumulator + dt, STEP * MAX_STEPS);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      this.simulate(STEP);
    }
    this.animator.step(dt);
    this.place();
    this.animator.render();
  }

  private simulate(dt: number) {
    this.clock += dt;
    if (this.pending && this.clock - this.pending.t > 0.18) this.grab();
    switch (this.mode) {
      case "held": this.hold(dt); break;
      case "air": this.fall(dt); break;
      case "flight": this.fly(dt); break;
      case "pinned": this.pin(); break;
      default: this.wander(dt);
    }
  }

  private active() {
    this.activity = this.clock;
    this.animator.nudge();
  }

  // ---- Physics ------------------------------------------------------------------------------------

  /** Ballistic fall with gravity; side walls and ceiling stop it, the floor lands it. */
  private fall(dt: number) {
    this.vy += GRAVITY * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    if (this.x < this.minX || this.x > this.maxX) {
      this.x = clamp(this.x, this.minX, this.maxX);
      this.vx = -this.vx * 0.4;
    }
    const top = this.anchor("up");
    if (this.y < top) {
      this.y = top;
      this.vy = Math.max(0, this.vy);
    }
    const h = this.floorY - this.y;
    if (h <= 0) {
      this.y = this.floorY;
      this.mode = "ground";
      this.animator.set({ airborne: false });
      this.animator.land(this.hardLanding || this.vy > 1500);
      this.hardLanding = false;
      this.vx = this.vy = 0;
      this.brain = { kind: "idle", until: this.clock + rand(1.5, 3) };
      return;
    }
    this.animator.falling((-this.vy + Math.sqrt(this.vy * this.vy + 2 * GRAVITY * h)) / GRAVITY);
  }

  /** Thrown along one axis at constant speed; the throw pose is timed to the contact. */
  private fly(dt: number) {
    const f = this.flight!;
    const horizontal = f.edge === "left" || f.edge === "right";
    const target = this.anchor(f.edge);
    const sign = f.edge === "left" || f.edge === "up" ? -1 : 1;
    let pos = horizontal ? this.x : this.y;
    pos += sign * f.speed * dt;
    const remaining = Math.max(0, (target - pos) * sign);
    if (horizontal) {
      // A low arc over the floor; the perpendicular axis never leaves the window.
      const total = Math.abs(target - f.from) || 1;
      const progress = clamp(1 - remaining / total, 0, 1);
      this.y = clamp(f.base - Math.sin(progress * Math.PI) * f.arc, this.anchor("up"), this.floorY);
    }
    if (remaining <= 0) {
      if (horizontal) this.x = target;
      else this.y = target;
      this.contact(f.edge);
      return;
    }
    if (horizontal) this.x = pos;
    else this.y = pos;
    this.animator.flying(remaining / f.speed);
  }

  private contact(edge: Edge) {
    this.flight = undefined;
    this.animator.hit(edge);
    if (edge === "down") {
      // On the floor: impact, then dizzy and up again.
      this.mode = "ground";
      this.y = this.floorY;
      this.animator.set({ airborne: false });
      this.brain = { kind: "idle", until: this.clock + 4 };
    } else {
      this.mode = "pinned";
      this.pinned = edge;
    }
  }

  /** Squashed against an edge until the exit clip lets go into the fall. */
  private pin() {
    const edge = this.pinned!;
    if (edge === "left" || edge === "right") this.x = this.anchor(edge);
    else this.y = this.anchor(edge);
    this.keepPerpendicular(edge);
    if (this.animator.current === "fall") {
      this.mode = "air";
      this.pinned = undefined;
      this.vx = edge === "left" ? 90 : edge === "right" ? -90 : 0;
      this.vy = 0;
      this.hardLanding = true;
    }
  }

  private keepPerpendicular(edge: Edge) {
    if (edge === "left" || edge === "right") this.y = clamp(this.y, this.anchor("up"), this.floorY);
    else this.x = clamp(this.x, this.minX, this.maxX);
  }

  /** Window moved by the user: inertia keeps the koala in place in the world; a jolt throws it. */
  private windowMoved(x: number, y: number) {
    const now = performance.now() / 1000;
    const last = this.win;
    if (!last) {
      this.win = { x, y, t: now, moves: [] };
      return;
    }
    const dx = x - last.x;
    const dy = y - last.y;
    if (!dx && !dy) return;
    const dt = Math.max(1 / 240, now - last.t);
    const moves = last.moves.filter((m) => now - m.t < 0.15);
    moves.push({ dx, dy, t: now });
    this.win = { x, y, t: now, moves };
    if (prefersReducedMotion() || this.mode === "held") return;
    if (this.mode === "air") {
      // The world stays put while the window moves around the falling koala.
      this.x = clamp(this.x - dx, this.minX, this.maxX);
      this.y = Math.min(this.y - dy, this.floorY);
    } else if (this.mode === "flight") {
      // Same for the flight, along its axis only; never past the edge it flies at.
      const f = this.flight!;
      if (f.edge === "left") this.x = Math.max(this.x - dx, this.anchor("left"));
      else if (f.edge === "right") this.x = Math.min(this.x - dx, this.anchor("right"));
      else if (f.edge === "up") this.y = Math.max(this.y - dy, this.anchor("up"));
      else this.y = Math.min(this.y - dy, this.anchor("down"));
    }
    const sx = moves.reduce((sum, m) => sum + m.dx, 0);
    const sy = moves.reduce((sum, m) => sum + m.dy, 0);
    const speed = Math.hypot(dx, dy) / dt;
    if (speed < JOLT_SPEED && Math.hypot(sx, sy) < JOLT_DISTANCE) return;
    if (this.mode === "pinned") return;
    // The koala moves opposite to the window; the stronger axis decides the edge it flies at.
    const edge: Edge = Math.abs(sx) >= Math.abs(sy) ? (sx > 0 ? "left" : "right") : (sy > 0 ? "up" : "down");
    if (this.mode === "flight" && this.flight?.edge === edge) return;
    this.win.moves = [];
    this.launch(edge, clamp(Math.max(speed, Math.hypot(sx, sy) / 0.15) * 0.8, FLIGHT_SPEED.min, FLIGHT_SPEED.max));
  }

  private launch(edge: Edge, speed: number) {
    const horizontal = edge === "left" || edge === "right";
    this.keepPerpendicular(edge);
    const from = horizontal ? this.x : this.y;
    const distance = Math.abs(this.anchor(edge) - from);
    this.flight = { edge, speed, from, base: this.y, arc: Math.min(70 * this.s, distance * 0.18) };
    this.mode = "flight";
    this.pending = undefined;
    this.brain = { kind: "idle", until: Infinity };
    this.animator.set({ airborne: true, moving: false });
    this.animator.fly(edge, distance / speed);
    this.active();
  }

  private keepInside() {
    if (this.mode === "ground") this.y = this.floorY;
    this.x = clamp(this.x, Math.min(this.minX, this.anchor("left")), Math.max(this.maxX, this.anchor("right")));
    if (this.y > this.floorY) this.y = this.floorY;
  }

  // ---- Brain --------------------------------------------------------------------------------------

  private wander(dt: number) {
    this.y = this.floorY;
    const clip = this.animator.current;
    const free = clip === "idle" || clip === "walk-start" || clip === "walk" || clip === "walk-stop" || clipInfo(clip).trigger?.event === "idle";
    const p = this.animator.params;
    if (!free || p.covering || p.call) {
      if (p.moving) this.animator.set({ moving: false });
      if (this.brain.kind === "walk") this.brain = { kind: "idle", until: this.clock + rand(1, 2) };
      return;
    }
    const quiet = this.clock - this.activity > QUIET_AFTER && this.clock > QUIET_AFTER;
    if (this.overCard && this.brain.kind !== "walk") {
      const exit = this.exitTarget();
      if (exit !== undefined) this.brain = { kind: "walk", target: exit, until: this.clock + 15 };
    }
    if (this.brain.kind === "walk" && this.brain.target !== undefined && clip === "walk") {
      const dx = this.brain.target - this.x;
      const step = WALK_SPEED * this.s * dt;
      if (Math.abs(dx) <= step || this.clock > this.brain.until) {
        if (Math.abs(dx) <= step) this.x += dx;
        this.brain = { kind: "idle", until: this.clock + rand(2, 6) };
      } else this.x += Math.sign(dx) * step;
    }
    if (this.brain.kind === "walk" && this.brain.target !== undefined) this.animator.facing = Math.sign(this.brain.target - this.x) || 1;
    this.animator.set({ moving: this.brain.kind === "walk" });
    if (this.clock >= this.brain.until && !(quiet && !this.overCard)) this.think();
  }

  /** Nearest spot beside the sign-in card, if the window has room there. */
  private exitTarget(): number | undefined {
    const card = document.querySelector(".login")?.getBoundingClientRect();
    if (!card) return undefined;
    const s = this.s;
    const left = card.left - BODY.right * s - 8;
    const right = card.right - BODY.left * s + 8;
    const options = [left >= this.minX ? left : undefined, right <= this.maxX ? right : undefined].filter((x): x is number => x !== undefined);
    if (!options.length) return undefined;
    return options.reduce((a, b) => (Math.abs(a - this.x) <= Math.abs(b - this.x) ? a : b));
  }

  private think() {
    const s = this.s;
    if (Math.random() < 0.45) {
      // Prefer spots beside the sign-in card, where the koala stays visible.
      const card = document.querySelector(".login")?.getBoundingClientRect();
      const spans: [number, number][] = [];
      if (card) {
        if (card.left - BODY.right * s - 8 > this.minX) spans.push([this.minX, card.left - BODY.right * s - 8]);
        if (card.right - BODY.left * s + 8 < this.maxX) spans.push([card.right - BODY.left * s + 8, this.maxX]);
      }
      if (!spans.length) spans.push([this.minX, this.maxX]);
      const [a, b] = spans[Math.floor(Math.random() * spans.length)];
      const target = rand(a, b);
      if (Math.abs(target - this.x) > 40 * s) {
        this.brain = { kind: "walk", target, until: this.clock + Math.abs(target - this.x) / (WALK_SPEED * s) + 2 };
        return;
      }
    }
    this.brain = { kind: "idle", until: this.clock + rand(3, 8) };
  }

  // ---- Interaction --------------------------------------------------------------------------------

  private hit(event: PointerEvent) {
    const lx = (event.clientX - this.x) / this.s;
    const ly = (event.clientY - this.y) / this.s;
    const top = this.mode === "air" ? 20 : BODY.top - 25;
    return lx > BODY.left - 4 && lx < BODY.right + 4 && ly > top && ly < GROUND + 2;
  }

  private press(event: PointerEvent) {
    if (prefersReducedMotion() || event.button !== 0 || this.mode === "flight" || this.mode === "pinned" || !this.hit(event)) return;
    event.preventDefault();
    this.pending = { x: event.clientX, y: event.clientY, t: this.clock };
    // Keep receiving the pointer while dragging past the koala or out of the window.
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {}
    this.pointer.x = event.clientX;
    this.pointer.y = event.clientY;
    this.pointer.vx = 0;
    this.samples = [{ x: event.clientX, y: event.clientY, t: event.timeStamp }];
    this.active();
  }

  /** Held long enough or dragged: picked up by the scruff. */
  private grab() {
    if (!this.pending) return;
    this.pending = undefined;
    this.mode = "held";
    this.flight = undefined;
    this.pinned = undefined;
    this.brain = { kind: "idle", until: Infinity };
    this.animator.set({ held: true, airborne: false, moving: false });
  }

  private hold(dt: number) {
    // The scruff eases under the pointer; the art does the swinging.
    const tx = this.pointer.x - GRAB_POINT.x * this.s;
    const ty = this.pointer.y - GRAB_POINT.y * this.s;
    const k = 1 - Math.exp(-22 * dt);
    this.x += (tx - this.x) * k;
    this.y += (Math.min(ty, this.floorY) - this.y) * k;
    this.pointer.vx *= Math.exp(-10 * dt);
    // The body lags behind the pointer: dragging right swings it out to the left.
    if (this.pointer.vx > 450) this.animator.swing("left");
    else if (this.pointer.vx < -450) this.animator.swing("right");
  }

  /** Lost the pointer: a pending click is dropped, a held koala falls straight down. */
  private letGo() {
    this.pending = undefined;
    if (this.mode !== "held") return;
    this.vx = this.vy = 0;
    this.mode = "air";
    this.hardLanding = false;
    this.animator.set({ held: false, airborne: true });
    this.animator.drop(undefined);
  }

  private release(event: PointerEvent) {
    if (this.pending) {
      // A click: a happy hop, a nod or a head shake in turn.
      this.pending = undefined;
      this.animator.react((["happy", "yes", "no"] as const)[this.clicks++ % 3]);
      return;
    }
    if (this.mode !== "held") return;
    const first = this.samples[0] ?? { x: event.clientX, y: event.clientY, t: event.timeStamp };
    const span = Math.max(16, event.timeStamp - first.t) / 1000;
    const recent = event.timeStamp - (this.samples.at(-1)?.t ?? 0) < 80;
    this.vx = recent ? clamp((event.clientX - first.x) / span, -2400, 2400) : 0;
    this.vy = recent ? clamp((event.clientY - first.y) / span, -2400, 2400) : 0;
    const swinging = this.animator.current;
    const side = Math.abs(this.vx) > 300 ? (this.vx < 0 ? "left" : "right")
      : swinging === "grabbed-left" ? "left" : swinging === "grabbed-right" ? "right" : undefined;
    this.mode = "air";
    this.hardLanding = false;
    this.animator.set({ held: false, airborne: true });
    this.animator.drop(side);
  }

  // ---- Output -------------------------------------------------------------------------------------

  private place() {
    // Sub-pixel motion every frame, snapped to whole device pixels so the sprite stays crisp.
    const dpr = window.devicePixelRatio || 1;
    const transform = `translate3d(${Math.round(this.x * dpr) / dpr}px, ${Math.round(this.y * dpr) / dpr}px, 0)`;
    // The card moves only on layout changes: re-read it a few times a second, not every frame.
    if (this.clock - this.cardAt > 0.25 || this.cardAt < 0) {
      this.card = document.querySelector(".login")?.getBoundingClientRect();
      this.cardAt = this.clock;
    }
    const card = this.card;
    const s = this.s;
    this.overCard = Boolean(card && this.mode !== "held" && this.x + BODY.right * s > card.left && this.x + BODY.left * s < card.right &&
      this.y + GROUND * s > card.top && this.y + BODY.top * s < card.bottom);
    // DOM writes only on change (no style recalculation for a koala standing still).
    const shown = this.shown;
    if (transform !== shown.transform) this.sprite.canvas.style.transform = shown.transform = transform;
    if (this.mode !== shown.mode) this.stage.dataset.mode = shown.mode = this.mode;
    const air = this.mode !== "ground";
    if (air !== shown.air) {
      shown.air = air;
      if (air) this.stage.dataset.air = "true";
      else delete this.stage.dataset.air;
    }
    if (this.overCard !== shown.over) {
      shown.over = this.overCard;
      if (this.overCard) this.stage.dataset.over = "true";
      else delete this.stage.dataset.over;
    }
  }

  dispose() {
    setAwake(this, false);
    for (const undo of this.cleanup.splice(0)) undo();
    this.animator.dispose();
    this.stage.remove();
  }
}
