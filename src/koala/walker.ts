/**
 * The koala on the sign-in screen: a small physics body with a wander brain.
 *
 * - drops in from above, then strolls along the bottom edge, stops, looks around, sits, yawns and
 *   falls asleep when nobody moves the mouse for a while;
 * - turns towards the pointer and gets curious when it comes close; a click makes it jump for joy;
 * - can be grabbed, dragged and thrown: gravity, wall and floor bounces, tumbling, a squash on
 *   impact and dizziness after a hard landing;
 * - covers its eyes while the password field has focus;
 * - shaking the window (desktop: window move events through the preload bridge, web: polling
 *   screenX/screenY) knocks it off its feet; the world keeps its inertia while the window moves.
 *
 * It is drawn above the page. Over the sign-in card it turns translucent and lets clicks through
 * (the form stays usable and readable) and walks out of the card's way.
 */
import { prefersReducedMotion } from "../motion";
import { KoalaAnimator } from "./animator";
import { ATLAS, prefetch } from "./atlas";
import type { ClipName } from "./engine";
import { KoalaSprite, setAwake, type Tickable } from "./sprite";

export type WalkerOptions = {
  password?: HTMLInputElement | null;
  /** Desktop bridge for window move events; without it the walker polls screenX/screenY. */
  onWindowMove?: (handler: ((x: number, y: number) => void) | undefined) => void;
};

/** Margin around the frame (design units) and target size (CSS pixels per design unit). */
const PAD = 14;
const SCALE = 2.8;
const GRAVITY = 2600;
/** Half width of the koala's body in sprite pixels, for wall collisions and hit tests. */
const BODY_HALF = 24;
const BODY_HEIGHT = 64;
const WALK_SPEED = 26;

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

type Brain = { kind: "idle" | "walk" | "sit" | "look"; until: number; target?: number };

export class KoalaWalker implements Tickable {
  readonly stage: HTMLDivElement;
  private readonly sprite: KoalaSprite;
  private readonly animator: KoalaAnimator;
  private x = 0;
  private y = 0;
  private vx = 0;
  private vy = 0;
  private spin = 0;
  private rot = 0;
  private squash = 0;
  private squashVel = 0;
  private hop = -1;
  private grounded = true;
  private grabbed = false;
  private grab = { dx: 0, dy: 0, samples: [] as { x: number; y: number; t: number }[], startX: 0, startY: 0, startT: 0 };
  private impact = 0;
  private dizzyUntil = 0;
  private shakenUntil = 0;
  private clock = 0;
  private brain: Brain = { kind: "idle", until: 1.2 };
  private pointer = { x: -1e4, y: -1e4, t: 0 };
  private win: { x: number; y: number; t: number; vx: number; vy: number; flips: number[] } | undefined;
  private polling = true;
  private entrance = false;
  private overCard = false;
  private readonly cleanup: (() => void)[] = [];

  constructor(private readonly options: WalkerOptions = {}) {
    this.stage = document.createElement("div");
    this.stage.className = "koala-stage";
    this.stage.setAttribute("aria-hidden", "true");
    const body = document.createElement("div");
    body.className = "koala-walker";
    this.stage.append(body);
    document.body.append(this.stage);
    this.sprite = new KoalaSprite(body, { scale: SCALE, pad: PAD });
    this.animator = new KoalaAnimator(this.sprite, { driven: true, fidget: true });

    const width = innerWidth;
    this.x = clamp(width * 0.16, this.half, width - this.half);
    if (prefersReducedMotion()) {
      this.y = this.floor;
      this.animator.wake();
      this.place();
    } else {
      // Entrance: drops in from above the window.
      this.y = -40;
      this.entrance = true;
      this.grounded = false;
      this.vy = 200;
      this.spin = 1.5;
    }

    const on = <K extends keyof WindowEventMap>(target: Window | HTMLElement, name: K, handler: (event: WindowEventMap[K]) => void) => {
      target.addEventListener(name, handler as EventListener, { passive: true });
      this.cleanup.push(() => target.removeEventListener(name, handler as EventListener));
    };
    on(window, "pointermove", (event) => {
      this.pointer = { x: event.clientX, y: event.clientY, t: this.clock };
      if (this.grabbed) this.drag(event);
    });
    on(window, "pointerup", (event) => this.release(event));
    on(window, "pointercancel", (event) => this.release(event));
    on(window, "resize", () => {
      this.x = clamp(this.x, this.half, innerWidth - this.half);
      if (this.grounded) this.y = this.floor;
    });
    body.addEventListener("pointerdown", (event) => this.pick(event));
    // No text selection or native image drag while handling the koala.
    body.addEventListener("mousedown", (event) => event.preventDefault());
    const noSelect = (event: Event) => {
      if (this.grabbed) event.preventDefault();
    };
    document.addEventListener("selectstart", noSelect);
    this.cleanup.push(() => document.removeEventListener("selectstart", noSelect));

    const password = options.password;
    if (password) {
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
      setAwake(this, true);
      prefetch(Object.keys(ATLAS.clips) as ClipName[]);
    }
  }

  /** CSS pixels per design unit as displayed. */
  private get scale() {
    return this.sprite.displayScale * ATLAS.unit;
  }
  private get half() {
    return BODY_HALF * this.scale;
  }
  private get floor() {
    return innerHeight - 4;
  }

  tick(dt: number) {
    if (!this.stage.isConnected || (this.options.password && !this.options.password.isConnected)) {
      this.dispose();
      return;
    }
    this.clock += dt;
    if (this.polling) this.windowMoved(window.screenX, window.screenY);
    if (this.grabbed) this.followPointer(dt);
    else if (!this.grounded) this.fly(dt);
    else this.walk(dt);
    this.settle(dt);
    this.animator.set({
      grounded: this.grounded || this.grabbed,
      grabbed: this.grabbed,
      dizzy: this.clock < this.dizzyUntil,
      shaken: this.grounded && !this.grabbed && this.clock < this.shakenUntil,
    });
    this.animator.step(dt);
    this.place();
    this.animator.render();
  }

  // ---- Physics --------------------------------------------------------------------------------

  private fly(dt: number) {
    this.vy += GRAVITY * dt;
    this.vx *= Math.exp(-0.25 * dt);
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.spin *= Math.exp(-0.4 * dt);
    this.rot += this.spin * dt;
    this.impact = Math.max(this.impact, this.vy);
    const minX = this.half;
    const maxX = innerWidth - this.half;
    if (this.x < minX || this.x > maxX) {
      this.x = clamp(this.x, minX, maxX);
      this.vx = -this.vx * 0.55;
      this.spin = -this.spin * 0.7 + this.vy * 0.002;
      this.kickSquash(Math.abs(this.vx) / 6000);
    }
    const top = BODY_HEIGHT * this.scale;
    if (this.y < top && this.vy < 0) {
      this.y = top;
      this.vy = -this.vy * 0.4;
    }
    if (this.y >= this.floor) {
      this.y = this.floor;
      const tumbled = Math.abs(wrapAngle(this.rot)) > 1.1;
      if (this.vy > 650 && !tumbled) {
        // Bounce once or twice before settling.
        this.kickSquash(Math.min(0.26, this.vy / 5000));
        this.vy = -this.vy * 0.3;
        this.vx *= 0.7;
        this.spin = this.vx * 0.003;
        return;
      }
      this.grounded = true;
      this.vy = 0;
      this.spin = 0;
      if (!this.entrance && (this.impact > 1500 || tumbled)) this.dizzyUntil = this.clock + 2.6;
      this.impact = 0;
      this.animator.trigger("land");
      if (this.entrance) {
        this.entrance = false;
        this.animator.trigger("wave");
      }
      this.brain = { kind: "idle", until: this.clock + rand(1.2, 2.4) };
    }
  }

  /** Spring the runtime squash back and straighten up after landing. */
  private settle(dt: number) {
    const acc = -this.squash * 520 - this.squashVel * 16;
    this.squashVel += acc * dt;
    this.squash += this.squashVel * dt;
    if (this.grounded || this.grabbed) this.rot = wrapAngle(this.rot) * Math.exp(-(this.grabbed ? 6 : 16) * dt);
    if (Math.abs(this.rot) < 0.01) this.rot = 0;
    if (this.hop >= 0) {
      this.hop += dt;
      if (this.hop > 0.6) this.hop = -1;
    }
  }

  private kickSquash(amount: number) {
    this.squash = Math.max(this.squash, amount);
    this.squashVel = 0;
  }

  // ---- Brain ----------------------------------------------------------------------------------

  private walk(dt: number) {
    const state = this.animator.current;
    const busy = !["idle", "walk", "sit", "sleep", "look", "curious"].includes(state);
    const near = Math.hypot(this.pointer.x - this.x, this.pointer.y - (this.y - 40 * this.scale));
    const pointerRecent = this.clock - this.pointer.t < 2.5;
    const sleepy = this.clock - this.pointer.t > 45 && this.clock > 45;
    this.animator.set({ curious: pointerRecent && near < 150 && this.brain.kind !== "walk" });
    if (busy) {
      this.animator.set({ moving: false });
      return;
    }
    if (sleepy && this.brain.kind !== "sit") this.brain = { kind: "sit", until: Infinity };
    this.animator.set({ sleeping: sleepy });
    if (!sleepy && this.brain.until === Infinity) this.brain.until = this.clock;

    if (this.overCard && this.brain.kind !== "walk" && this.clock > 0.5) {
      const exit = this.exitTarget();
      if (exit !== undefined) this.brain = { kind: "walk", target: exit, until: this.clock + 12 };
    }
    if (this.brain.kind === "walk" && this.brain.target !== undefined) {
      const dx = this.brain.target - this.x;
      const speed = WALK_SPEED * this.scale;
      if (Math.abs(dx) < 3 || this.clock > this.brain.until) {
        this.brain = { kind: "idle", until: this.clock + rand(1, 3) };
      } else {
        this.sprite.facing = Math.sign(dx);
        this.x += Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
      }
    } else if (pointerRecent && near < 320 && !this.animator.params.sitting) {
      this.sprite.facing = this.pointer.x < this.x ? -1 : 1;
    }
    this.animator.set({ moving: this.brain.kind === "walk", sitting: this.brain.kind === "sit" });
    if (this.clock >= this.brain.until) this.think();
  }

  /** Nearest spot beside the sign-in card, if the window has room there. */
  private exitTarget(): number | undefined {
    const card = document.querySelector(".login")?.getBoundingClientRect();
    if (!card) return undefined;
    const left = card.left - this.half;
    const right = card.right + this.half;
    const options = [left >= this.half ? left : undefined, right <= innerWidth - this.half ? right : undefined]
      .filter((x): x is number => x !== undefined);
    if (!options.length) return undefined;
    return options.reduce((a, b) => (Math.abs(a - this.x) <= Math.abs(b - this.x) ? a : b));
  }

  private think() {
    const roll = Math.random();
    const width = innerWidth;
    if (roll < 0.45) {
      // Prefer spots beside the sign-in card, where the koala stays visible.
      const card = document.querySelector(".login")?.getBoundingClientRect();
      let target = rand(this.half, width - this.half);
      if (card && Math.random() < 0.75) {
        const left = card.left - this.half * 1.2;
        const right = width - card.right - this.half * 1.2;
        if (left > this.half || right > this.half) {
          target = (right > left ? Math.random() < 0.3 : Math.random() < 0.7) && left > this.half
            ? rand(this.half, card.left - this.half)
            : right > this.half ? rand(card.right + this.half, width - this.half) : rand(this.half, card.left - this.half);
        }
      }
      const distance = Math.abs(target - this.x);
      this.brain = { kind: "walk", target, until: this.clock + distance / (WALK_SPEED * this.scale) + 2 };
    } else if (roll < 0.65) {
      this.brain = { kind: "sit", until: this.clock + rand(5, 11) };
    } else if (roll < 0.8) {
      this.animator.trigger("look");
      this.brain = { kind: "look", until: this.clock + 3.4 };
    } else {
      this.brain = { kind: "idle", until: this.clock + rand(2, 5) };
    }
  }

  // ---- Interaction ----------------------------------------------------------------------------

  private hit(event: PointerEvent) {
    const box = this.sprite.canvas.getBoundingClientRect();
    const margin = this.sprite.margin / ATLAS.unit;
    const lx = (event.clientX - box.left) / this.scale - margin - 36;
    const ly = (event.clientY - box.top) / this.scale - margin;
    return Math.abs(lx) < BODY_HALF + 6 && ly > 0 && ly < 72;
  }

  private pick(event: PointerEvent) {
    if (prefersReducedMotion() || event.button !== 0 || !this.hit(event)) return;
    event.preventDefault();
    this.grabbed = true;
    this.grounded = false;
    this.animator.set({ moving: false, sitting: false, sleeping: false });
    this.brain = { kind: "idle", until: Infinity };
    this.grab = {
      dx: this.x - event.clientX, dy: this.y - event.clientY,
      samples: [{ x: event.clientX, y: event.clientY, t: performance.now() }],
      startX: event.clientX, startY: event.clientY, startT: performance.now(),
    };
    this.stage.dataset.air = "true";
  }

  private drag(event: PointerEvent) {
    const now = performance.now();
    this.grab.samples.push({ x: event.clientX, y: event.clientY, t: now });
    while (this.grab.samples.length > 2 && now - this.grab.samples[0].t > 90) this.grab.samples.shift();
  }

  private followPointer(dt: number) {
    // Held by the scruff: the grab point eases towards the head, the body swings below it.
    this.grab.dx *= Math.exp(-6 * dt);
    this.grab.dy += (54 * this.scale - this.grab.dy) * (1 - Math.exp(-6 * dt));
    const tx = this.pointer.x + this.grab.dx;
    const ty = this.pointer.y + this.grab.dy;
    const px = this.x;
    this.x += (tx - this.x) * (1 - Math.exp(-24 * dt));
    this.y += (ty - this.y) * (1 - Math.exp(-24 * dt));
    const swing = clamp((this.x - px) / Math.max(dt, 0.001) / 2500, -0.5, 0.5);
    this.rot += (-swing - this.rot) * (1 - Math.exp(-8 * dt));
  }

  private release(event: PointerEvent) {
    if (!this.grabbed) return;
    this.grabbed = false;
    const now = performance.now();
    const moved = Math.hypot(event.clientX - this.grab.startX, event.clientY - this.grab.startY);
    if (moved < 6 && now - this.grab.startT < 350) {
      // A click: back on the floor with a happy jump.
      this.grounded = true;
      this.y = this.floor;
      this.rot = 0;
      this.hop = 0;
      this.animator.trigger("happy");
      this.brain = { kind: "idle", until: this.clock + 2 };
      delete this.stage.dataset.air;
      return;
    }
    const first = this.grab.samples[0];
    const span = Math.max(16, now - first.t) / 1000;
    this.vx = clamp((event.clientX - first.x) / span, -3200, 3200);
    this.vy = clamp((event.clientY - first.y) / span, -3200, 3200);
    this.spin = this.vx * 0.006;
    this.impact = 0;
  }

  /** Window moved by the user: inertia keeps the koala in place in the world, shaking throws it. */
  private windowMoved(x: number, y: number) {
    const now = performance.now() / 1000;
    const last = this.win;
    if (!last) {
      this.win = { x, y, t: now, vx: 0, vy: 0, flips: [] };
      return;
    }
    const dx = x - last.x;
    const dy = y - last.y;
    if (!dx && !dy) {
      last.t = now;
      return;
    }
    const dt = Math.max(1 / 240, now - last.t);
    const vx = dx / dt;
    const vy = dy / dt;
    const flips = last.flips.filter((t) => now - t < 0.9);
    if ((Math.sign(vx) !== Math.sign(last.vx) && Math.abs(vx) > 250) || (Math.sign(vy) !== Math.sign(last.vy) && Math.abs(vy) > 250)) {
      flips.push(now);
    }
    this.win = { x, y, t: now, vx, vy, flips };
    if (prefersReducedMotion() || this.grabbed) return;
    if (!this.grounded) {
      // The world stays put while the window moves around the koala.
      this.x -= dx * 0.85;
      this.y -= dy * 0.85;
      this.vx -= vx * 0.08;
      this.vy -= vy * 0.08;
      return;
    }
    const speed = Math.hypot(vx, vy);
    if (speed > 120) this.shakenUntil = this.clock + 0.35;
    if (flips.length >= 2 || speed > 2600 || vy < -1400) {
      // Knocked off its feet.
      this.grounded = false;
      this.vx = clamp(-vx * 0.45 + rand(-120, 120), -1800, 1800);
      this.vy = -rand(650, 950) - Math.max(0, vy) * 0.2;
      this.spin = this.vx * 0.006 + rand(-3, 3);
      this.impact = 0;
      this.brain = { kind: "idle", until: Infinity };
      this.animator.set({ moving: false, sitting: false, sleeping: false });
      this.win.flips = [];
    }
  }

  // ---- Output ---------------------------------------------------------------------------------

  private place() {
    const s = this.scale;
    const px = this.sprite.displayScale;
    const box = this.sprite.box * px;
    const feet = (this.sprite.margin + ATLAS.ground) * px;
    const hop = this.hop >= 0.14 && this.hop <= 0.56 ? Math.sin(((this.hop - 0.14) / 0.42) * Math.PI) * 18 : 0;
    // Sub-pixel motion every frame, snapped to whole device pixels so the sprite stays crisp.
    const dpr = window.devicePixelRatio || 1;
    const left = Math.round((this.x - box / 2) * dpr) / dpr;
    const top = Math.round((this.y - feet - hop) * dpr) / dpr;
    this.sprite.canvas.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    this.sprite.rotation = this.rot;
    this.sprite.squashX = 1 + this.squash * 0.9;
    this.sprite.squashY = 1 - this.squash;
    const air = this.grabbed || !this.grounded;
    if (air) this.stage.dataset.air = "true";
    else delete this.stage.dataset.air;
    const card = document.querySelector(".login")?.getBoundingClientRect();
    const half = this.half * 0.8;
    this.overCard = Boolean(card && !this.grabbed && this.x + half > card.left && this.x - half < card.right &&
      this.y > card.top && this.y - BODY_HEIGHT * s < card.bottom);
    if (this.overCard) this.stage.dataset.over = "true";
    else delete this.stage.dataset.over;
  }

  dispose() {
    setAwake(this, false);
    for (const undo of this.cleanup.splice(0)) undo();
    this.animator.dispose();
    this.stage.remove();
  }
}
