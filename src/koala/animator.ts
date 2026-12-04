/**
 * Animation state machine of the koala, in the style of a 2D engine's animator: game code sets
 * parameters (grounded, moving, grabbed, covering, …) and fires triggers (happy, land, …); the
 * animator picks the state with the highest priority, routes through entry clips (sit down, get up,
 * cover eyes), lets one-shot clips finish unless something more important happens, and cross-fades
 * every switch on the sprite.
 */
import { prefersReducedMotion } from "../motion";
import { clipDuration } from "./atlas";
import type { ClipName } from "./engine";
import { KoalaSprite, setAwake, type Tickable } from "./sprite";

export type KoalaMode = "calling" | "ringing" | "talking" | "ended" | "wave" | "sleep" | "sit";
export type KoalaParams = {
  /** Fixed pose shown while nothing more important happens (call states, greeting, …). */
  mode: KoalaMode | undefined;
  grounded: boolean;
  grabbed: boolean;
  moving: boolean;
  covering: boolean;
  dizzy: boolean;
  shaken: boolean;
  sitting: boolean;
  sleeping: boolean;
  curious: boolean;
};
export type KoalaTrigger = "happy" | "wave" | "look" | "yawn" | "land";

const PRIORITY: Record<ClipName, number> = {
  idle: 0, sit: 0, sleep: 0, look: 1, curious: 1, walk: 1, sitDown: 2, yawn: 2,
  calling: 3, ringing: 3, talking: 3, ended: 3, wave: 4, happy: 5, coverIn: 5, cover: 5,
  dizzy: 6, getup: 6, wobble: 6, land: 7, fall: 8, grabbed: 9,
};
/** Clips that play once and then hand over. */
const ONCE = new Set<ClipName>(["look", "sitDown", "yawn", "happy", "land", "getup", "coverIn"]);
/** Clips drawn sitting; leaving them for a standing clip goes through "getup". */
const SEATED = new Set<ClipName>(["sitDown", "sit", "sleep", "yawn", "dizzy"]);
/** Clips that cut in directly from anywhere. */
const DIRECT = new Set<ClipName>(["fall", "grabbed", "land", "wobble", "dizzy"]);
const TRIGGER_LIFETIME = 1.6;

function fadeFor(from: ClipName, to: ClipName): number {
  if (to === "land") return 0;
  if (to === "fall" || to === "grabbed" || to === "wobble" || to === "happy") return 0.07;
  if (from === "land") return 0.06;
  if (from === "walk" || to === "walk") return 0.1;
  return 0.14;
}

export class KoalaAnimator implements Tickable {
  readonly params: KoalaParams = {
    mode: undefined, grounded: true, grabbed: false, moving: false, covering: false,
    dizzy: false, shaken: false, sitting: false, sleeping: false, curious: false,
  };
  private triggers = new Map<KoalaTrigger, number>();
  private state: ClipName;
  private stateTime = 0;
  private onceLength = 0;
  private clock = 0;
  private visible = true;
  private nextFidget = 0;
  /** Called after each state change. */
  onState?: (state: ClipName) => void;

  constructor(readonly sprite: KoalaSprite, private readonly options: { fidget?: boolean; driven?: boolean } = {}) {
    this.state = this.select();
    sprite.play(this.state, 0);
    this.scheduleFidget();
    if (!options.driven) {
      sprite.watchVisibility((visible) => {
        this.visible = visible;
        this.wake();
      });
    }
    this.render();
  }

  get current(): ClipName {
    return this.state;
  }

  set(changes: Partial<KoalaParams>) {
    let changed = false;
    for (const [key, value] of Object.entries(changes) as [keyof KoalaParams, never][]) {
      if (this.params[key] !== value) {
        this.params[key] = value;
        changed = true;
      }
    }
    if (changed) this.wake();
  }

  trigger(name: KoalaTrigger) {
    this.triggers.set(name, this.clock + TRIGGER_LIFETIME);
    this.wake();
  }

  /** Joins or leaves the shared ticker; reduced motion shows a still frame of the target state. */
  wake() {
    if (prefersReducedMotion()) {
      setAwake(this, false);
      this.triggers.clear();
      const target = this.select();
      if (target !== this.state || this.sprite.time !== 0) {
        this.state = target;
        this.sprite.play(target, 0);
      }
      this.sprite.draw();
      return;
    }
    if (!this.options.driven) setAwake(this, this.visible && this.sprite.canvas.isConnected);
  }

  tick(dt: number) {
    if (!this.sprite.canvas.isConnected) {
      setAwake(this, false);
      return;
    }
    this.step(dt);
    this.render();
  }

  /** Advances the state machine and the sprite; used directly by drivers such as the walker. */
  step(dt: number) {
    this.clock += dt;
    this.stateTime += dt;
    for (const [name, until] of this.triggers) if (until < this.clock) this.triggers.delete(name);
    this.fidget();
    const target = this.select();
    const finished = this.onceLength > 0 && this.stateTime >= this.onceLength;
    if (target !== this.state) {
      const busy = this.onceLength > 0 && !finished && PRIORITY[target] <= PRIORITY[this.state];
      if (!busy) this.enter(this.route(this.state, target));
    } else if (finished) {
      // A one-shot that is still the target (wave greeting): keep playing it as a loop.
      this.onceLength = 0;
    }
    this.sprite.advance(dt);
  }

  render() {
    this.sprite.draw();
  }

  private enter(state: ClipName, once?: number) {
    const from = this.state;
    this.state = state;
    this.stateTime = 0;
    for (const name of ["happy", "wave", "look", "yawn", "land"] as const) {
      if (state === name) this.triggers.delete(name);
    }
    this.onceLength = once ?? (ONCE.has(state) ? clipDuration(state) : state === "wave" && this.params.mode !== "wave" ? 2 : 0);
    this.sprite.play(state, fadeFor(from, state));
    this.scheduleFidget();
    this.onState?.(state);
  }

  private route(from: ClipName, target: ClipName): ClipName {
    if (DIRECT.has(target)) return target;
    if (target === "cover") return from === "cover" || from === "coverIn" ? "cover" : "coverIn";
    const seatedTarget = target === "sit" || target === "sleep" || target === "yawn";
    if (seatedTarget && !SEATED.has(from)) return "sitDown";
    if (!seatedTarget && SEATED.has(from)) return "getup";
    return target;
  }

  /** The state the parameters ask for, highest priority first. */
  private select(): ClipName {
    const p = this.params;
    const has = (name: KoalaTrigger) => this.triggers.has(name);
    if (p.grabbed) return "grabbed";
    if (!p.grounded) return "fall";
    if (has("land")) return "land";
    if (p.dizzy) return "dizzy";
    if (p.shaken) return "wobble";
    if (p.covering) return "cover";
    if (has("happy")) return "happy";
    if (p.mode && p.mode !== "sit" && p.mode !== "sleep") return p.mode;
    if (has("wave")) return "wave";
    if (p.moving) return "walk";
    if (p.sleeping || p.mode === "sleep") return "sleep";
    const seated = p.sitting || p.mode === "sit";
    if (seated && has("yawn")) return "yawn";
    if (seated) return "sit";
    if (has("look")) return "look";
    if (p.curious) return "curious";
    return "idle";
  }

  private scheduleFidget() {
    this.nextFidget = this.clock + 5 + Math.random() * 6;
  }

  /** Small idle variations so a koala left alone never looks frozen. */
  private fidget() {
    if (!this.options.fidget || this.clock < this.nextFidget) return;
    this.scheduleFidget();
    if (this.state === "idle") this.trigger(Math.random() < 0.8 ? "look" : "wave");
    else if (this.state === "sit") this.trigger("yawn");
  }

  dispose() {
    setAwake(this, false);
    this.sprite.dispose();
  }
}
