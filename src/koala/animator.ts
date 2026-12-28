/**
 * Animation state machine of the koala, in the style of a 2D engine's animator. Game code sets
 * parameters (held, airborne, covering, call, speaking, moving, sleeping), queues reactions and
 * sends physics events (swing, drop, fly, hit, land). The animator plays the clip graph from the
 * art manifest with hard cuts, as pixel art does:
 *
 * - one-shots follow their `next` clip (the importer verified which follow-ups continue the pose
 *   pixel for pixel); loops are left at frames that match their rest pose, waiting a moment for the
 *   next one where that is cheap; events that must feel immediate (grab, password, wake, phone)
 *   cut right away;
 * - priorities: held > airborne / landing chain > covering > call > reaction > speaking > walking >
 *   sleeping > idle; phone, password and direct interaction always win over idle interludes;
 * - idle interludes are drawn at random (exponential waits) within the manifest's trigger hints:
 *   eligible after that many seconds of accumulated idle time, never twice within the cooldown,
 *   never on a fixed beat. Combinations: a long quiet spell nods off with the doze-jolt before the
 *   koala falls asleep; a long hold ends in the rare struggle;
 * - everything runs from the animation clock in `step`; there are no timers that could fire into a
 *   state that has moved on.
 */
import { koalaMotionPaused } from "../motion";
import { CLIP_NAMES, clipDuration, clipInfo, timeOf, type ClipName } from "./atlas";
import { KoalaSprite, setAwake, type PlayOptions, type Tickable } from "./sprite";

export type CallMode = "out" | "in" | "talking";
export type Reaction = "happy" | "yes" | "no";
export type Edge = "left" | "right" | "up" | "down";

export type KoalaParams = {
  /** Picked up by the pointer. */
  held: boolean;
  /** In the air (released, thrown or knocked off by a window move); physics events drive the clips. */
  airborne: boolean;
  /** Password field focused: covers its eyes. */
  covering: boolean;
  /** Phone: ringing out, ringing in, or talking. */
  call: CallMode | undefined;
  /** Agent speech loop with the thought bubble. */
  speaking: boolean;
  moving: boolean;
  sleeping: boolean;
};

type Goal = "cover" | "call-out" | "call-in" | "talking" | Reaction | "agent-speak" | "walk" | "sleep" | "idle";

const HANG = new Set<ClipName>(["grabbed", "grabbed-left", "grabbed-right", "grabbed-struggle"]);
const AIR = new Set<ClipName>([
  "fall-start", "fall-start-left", "fall-start-right", "fall",
  "throw-left", "throw-right", "throw-up", "throw-down",
  "impact-left", "impact-right", "impact-up", "impact-left-exit", "impact-right-exit", "impact-up-exit",
]);
/** Landing and recovery on the ground; only grabbing or a new flight interrupts it. */
const RECOVER = new Set<ClipName>(["land", "dizzy", "getup", "impact-down", "impact-down-exit"]);
const REACTIONS = new Set<ClipName>(["happy", "yes", "no"]);
const INTERLUDES = CLIP_NAMES.filter((name) => clipInfo(name).trigger?.event === "idle" && !clipInfo(name).loop);
const START: Record<"out" | "in", ClipName> = { out: "call-out-start", in: "call-in-start" };
const RING: Record<"out" | "in", ClipName> = { out: "call-out", in: "call-in" };
const ACCEPT: Record<"out" | "in", ClipName> = { out: "call-out-accepted", in: "call-in-accepted" };

/** How long a loop may run on to reach a clean exit frame before it is cut. */
const EXIT_WAIT = 0.35;
const REACTION_LIFETIME = 1.5;
const DIZZY_TIME = 1.6;
/** User inactivity before the koala dozes off (manifest: sleep trigger hint). */
const SLEEP_AFTER = clipInfo("sleep").trigger?.min ?? 300;

const motionListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  const notify = () => { for (const listener of motionListeners) listener(); };
  window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", notify);
  new MutationObserver(notify).observe(document.documentElement, { attributes: true, attributeFilter: ["data-reduce-motion"] });
}

export type AnimatorOptions = {
  /** Idle interludes and dozing off after the manifest's idle time. */
  interludes?: boolean;
  /** Ticked by a driver (the walker) instead of its own visibility-aware ticker. */
  driven?: boolean;
};

export class KoalaAnimator implements Tickable {
  readonly params: KoalaParams = {
    held: false, airborne: false, covering: false, call: undefined, speaking: false, moving: false, sleeping: false,
  };
  /** Facing of the walk cycle (drawn facing right). */
  facing = 1;
  private reaction: { name: Reaction; until: number } | undefined;
  private clock = 0;
  /** Consecutive seconds spent idling (interlude eligibility). */
  private idleTime = 0;
  /** Last user activity (sleep). */
  private activeAt = 0;
  private lastPlayed = new Map<ClipName, number>();
  private interludeEnd = -Infinity;
  private heldSince = 0;
  private dizzySince = 0;
  private landDizzy = true;
  private visible = true;
  private directedAct = false;
  private readonly motionChange = () => this.wake();
  /** Called after each clip change. */
  onClip?: (clip: ClipName) => void;
  onStep?: (seconds: number) => void;
  onMotionReduced?: () => void;

  constructor(readonly sprite: KoalaSprite, private readonly options: AnimatorOptions = {}) {
    sprite.play("idle");
    motionListeners.add(this.motionChange);
    if (!options.driven) {
      sprite.watchVisibility((visible) => {
        this.visible = visible;
        this.wake();
      });
    }
    this.wake();
    this.render();
  }

  get current(): ClipName {
    return this.sprite.clip;
  }

  set(changes: Partial<KoalaParams>) {
    const wasHeld = this.params.held;
    let changed = false;
    for (const [key, value] of Object.entries(changes) as [keyof KoalaParams, never][]) {
      if (this.params[key] !== value) {
        this.params[key] = value;
        changed = true;
      }
    }
    if (changes.held && !wasHeld) this.heldSince = this.clock;
    if (changed) this.wake();
  }

  /** Back to the rest pose at once, all parameters cleared (e.g. when its view was hidden). */
  reset() {
    Object.assign(this.params, { held: false, airborne: false, covering: false, call: undefined, speaking: false, moving: false, sleeping: false });
    this.reaction = undefined;
    this.idleTime = 0;
    this.activeAt = this.clock;
    this.enter("idle", { snap: true });
    this.render();
  }

  /** One-shot reaction from idle; dropped if something more important keeps it from playing soon. */
  react(name: Reaction) {
    this.reaction = { name, until: this.clock + REACTION_LIFETIME };
    this.nudge();
  }

  clearReaction() {
    this.reaction = undefined;
  }

  idleGesture(clip: "idle-blink" | "idle-ear-twitch" | "look-around") {
    if (this.goal() === "idle" && !koalaMotionPaused()) this.play(clip);
  }

  setDirectedAct(active: boolean) {
    this.directedAct = active;
    if (active && INTERLUDES.includes(this.current)) this.rest();
  }

  /** User activity: postpones dozing off and wakes a sleeping koala. */
  nudge() {
    this.idleTime = 0;
    this.activeAt = this.clock;
    this.wake();
  }

  /** Joins or leaves the shared ticker; reduced motion shows a still pose of the target state. */
  wake() {
    if (koalaMotionPaused()) {
      setAwake(this, false);
      this.onMotionReduced?.();
      const still = this.stillFor(this.goal());
      const info = clipInfo(still);
      const time = timeOf(still, info.loopRange?.[0] ?? (still === "happy" || still === "yes" || still === "no"
        ? Math.floor(info.frames / 3) : 0));
      if (this.sprite.clip !== still || this.sprite.time !== time) {
        this.sprite.play(still, { time, snap: true });
        this.onClip?.(still);
      }
      this.sprite.invalidate();
      return;
    }
    if (this.options.driven) return;
    // The observer reports late when a hidden view (the call panel) is shown together with a state
    // change: a rendered canvas counts as visible right away.
    const canvas = this.sprite.canvas;
    setAwake(this, canvas.isConnected && this.visible);
  }

  tick(dt: number) {
    if (!this.sprite.canvas.isConnected) {
      setAwake(this, false);
      return;
    }
    this.step(dt);
    this.render();
  }

  render() {
    this.sprite.draw();
  }

  // ---- Physics events (sent by the walker) ---------------------------------------------------------

  /** Pendulum swing while held: the body lags behind the pointer, so moving right swings it left. */
  swing(side: "left" | "right") {
    if (!this.params.held || this.sprite.clip !== "grabbed") return;
    // Swings start and end on the hanging pose; wait for it unless it is far away.
    if (this.atExit() || this.exitWait(0.1) === "cut") this.enter(side === "left" ? "grabbed-left" : "grabbed-right");
  }

  /** Let go: the fall starts towards the side the body is moving to (or straight down). */
  drop(side: "left" | "right" | undefined) {
    this.enter(side === "left" ? "fall-start-left" : side === "right" ? "fall-start-right" : "fall-start");
  }

  /** Thrown towards an edge by a window move; the throw pose is reached when it hits `flightTime` later. */
  fly(edge: Edge, flightTime: number) {
    const clip = `throw-${edge}` as ClipName;
    const time = Math.max(0, clipDuration(clip) - flightTime);
    if (this.sprite.clip === clip) this.sprite.seek(Math.max(this.sprite.time, time), 1);
    else this.enter(clip, { time });
  }

  /** Keeps the throw on schedule while the window keeps moving: never later than the contact. */
  flying(remaining: number) {
    const clip = this.sprite.clip;
    if (!clip.startsWith("throw-")) return;
    const time = clipDuration(clip) - remaining;
    if (time > this.sprite.time) this.sprite.seek(time, 1);
  }

  /** Contact with a window edge: the impact's first frame continues the throw's last. */
  hit(edge: Edge) {
    this.enter(`impact-${edge}` as ClipName);
  }

  /** Keeps the fall loop phased so its first frame (= the landing's first frame) meets the floor. */
  falling(timeToImpact: number) {
    if (this.sprite.clip !== "fall") return;
    const length = clipDuration("fall");
    const want = (((-timeToImpact) % length) + length) % length;
    let off = Math.abs(want - (this.sprite.time % length));
    off = Math.min(off, length - off);
    if (off > 1.5 / clipInfo("fall").fps) this.sprite.seek(want);
  }

  /** Touchdown; a hard landing ends dizzy, a soft one gets up right away. */
  land(dizzy: boolean) {
    this.landDizzy = dizzy;
    this.enter("land");
  }

  // ---- State machine -------------------------------------------------------------------------------

  /** Advances the state machine and the sprite; used directly by drivers such as the walker. */
  step(dt: number) {
    if (koalaMotionPaused()) return;
    this.clock += dt;
    const clip = this.sprite.clip;
    const time = this.sprite.time;
    this.sprite.advance(dt);
    const loopSeconds = clip === "idle" || clip === "grabbed" ? clipDuration(clip) : 0;
    const loopEnded = loopSeconds > 0 &&
      Math.floor(time / loopSeconds) < Math.floor(this.sprite.time / loopSeconds);
    if (this.reaction && this.reaction.until < this.clock) this.reaction = undefined;
    const goal = this.goal();
    // Busy (walking, reacting, on the phone, …) is not quiet: the doze-off count starts afterwards.
    if (this.params.held || this.params.airborne || (goal !== "idle" && goal !== "sleep")) {
      this.activeAt = this.clock;
      this.idleTime = 0;
    }
    this.decide(goal, dt, loopEnded ? loopSeconds : 0);
    this.onStep?.(dt);
  }

  private get drowsy(): boolean {
    return Boolean(this.options.interludes) && this.clock - this.activeAt >= SLEEP_AFTER;
  }

  private goal(): Goal {
    const p = this.params;
    if (p.covering) return "cover";
    if (p.call === "out") return "call-out";
    if (p.call === "in") return "call-in";
    if (p.call === "talking") return "talking";
    if (this.reaction) return this.reaction.name;
    if (p.speaking) return "agent-speak";
    if (p.moving) return "walk";
    if (p.sleeping || this.drowsy) return "sleep";
    return "idle";
  }

  private decide(goal: Goal, dt: number, completedLoop: number) {
    const s = this.sprite;
    const c = s.clip;
    const p = this.params;

    if (p.held) {
      if (!HANG.has(c)) this.enter("grabbed");
      else if (c !== "grabbed") {
        if (s.finished) this.enter("grabbed");
      } else if (completedLoop) this.maybeStruggle(completedLoop);
      return;
    }
    if (p.airborne) {
      const flying = AIR.has(c) || c === "impact-down" || c === "impact-down-exit";
      if (!flying) this.enter(HANG.has(c) ? "fall-start" : "fall");
      else if (s.finished && !clipInfo(c).hold) this.follow(c);
      return;
    }
    if (AIR.has(c)) {
      // Back on the ground without a landing event (e.g. the window grew under it).
      this.enter("land");
      return;
    }
    if (HANG.has(c)) {
      this.rest();
      return;
    }
    if (RECOVER.has(c)) {
      // Focusing a password/PIN field interrupts recovery immediately for privacy charm.
      if (goal === "cover") {
        this.enter("cover-eyes");
        return;
      }
      if (c === "dizzy") {
        if (this.clock - this.dizzySince >= DIZZY_TIME && this.atExit()) this.enter("getup");
      } else if (s.finished) {
        if (c === "land") this.enter(this.landDizzy ? "dizzy" : "getup");
        else if (c === "getup") this.rest();
        else this.follow(c);
      }
      return;
    }

    switch (c) {
      case "cover-eyes":
        return this.coverEyes(goal);
      case "cover-eyes-exit":
        // Covering again while the paws come down: the exit plays back up (its first frame is the
        // covered pose), then the cover holds; letting go again turns it forward once more.
        if (goal === "cover") {
          if (s.rate > 0) s.seek(s.time, -1);
          if (s.finished) this.enter("cover-eyes", { time: clipDuration("cover-eyes") });
        } else {
          if (s.rate < 0) s.seek(s.time, 1);
          if (s.finished) this.rest();
        }
        return;
      case "call-out-start":
      case "call-in-start":
        return this.callStart(c === "call-out-start" ? "out" : "in", goal);
      case "call-out":
      case "call-in":
        return this.ringing(c === "call-out" ? "out" : "in", goal);
      case "call-out-accepted":
      case "call-in-accepted":
        // The accept animation runs exactly once, whatever happens to the call meanwhile.
        if (s.finished) this.enter("talking");
        return;
      case "talking":
        // The hang-up starts from the talking rest pose; waiting for it beats a visible jump.
        if (goal !== "talking") this.leaveLoop("hangup", 1.2);
        return;
      case "hangup":
        if (s.finished) this.rest();
        return;
      case "agent-speak":
        if (goal === "call-in" || goal === "call-out" || goal === "cover") this.enterGoal(goal);
        else if (goal !== "agent-speak") this.leaveLoop("idle", EXIT_WAIT);
        return;
      case "sleep":
        if (goal === "sleep") return;
        // Woken during the settling-in: back up; once asleep: the wake clip, right away.
        if (s.frame < (clipInfo("sleep").loopRange?.[0] ?? 0)) this.rest();
        else this.enter("wake");
        return;
      case "wake":
        if (goal === "sleep") this.enter("sleep", { time: timeOf("sleep", clipInfo("sleep").loopRange?.[0] ?? 0) });
        else if (goal === "cover" || goal === "call-in" || goal === "call-out" || goal === "talking") this.enterGoal(goal);
        else if (s.finished) this.rest();
        return;
      case "walk-start":
        if (goal !== "walk") {
          if (goal === "idle") s.seek(s.time, -1);
          else this.enterGoal(goal);
          if (goal === "idle" && s.finished) this.rest();
        } else if (s.rate < 0) s.seek(s.time, 1);
        else if (s.finished) this.enter("walk", { facing: s.facing });
        return;
      case "walk-stop":
        if (goal === "walk") this.enterGoal(goal);
        else if (goal !== "idle") this.enterGoal(goal);
        else if (s.finished) this.rest();
        return;
      case "walk":
        if (goal === "walk") {
          if (s.facing !== this.facing) s.facingNow = this.facing;
        } else if (goal === "idle") {
          if (this.exitWait(0.5) !== "wait") this.enter("walk-stop", { facing: s.facing });
        } else this.enterGoal(goal);
        return;
      case "idle":
        this.idleTime += dt;
        if (goal === "idle") {
          if (!this.directedAct) this.interlude(completedLoop);
          return;
        }
        if (goal === "sleep" && this.dozeFirst()) return;
        // Wanted things cut in at once; only falling asleep waits for a matching breath.
        if (goal === "sleep" && !this.atExit()) return;
        return this.enterGoal(goal);
    }
    // Reactions and interludes: more important goals interrupt them, otherwise they finish.
    if (INTERLUDES.includes(c)) this.idleTime += dt;
    const interrupt = INTERLUDES.includes(c)
      ? goal !== "idle" && !(goal === "sleep" && c === "idle-doze-jolt")
      : goal === "cover" || goal === "call-out" || goal === "call-in" || goal === "talking";
    if (interrupt) this.enterGoal(goal);
    else if (s.finished) this.rest();
  }

  private coverEyes(goal: Goal) {
    const s = this.sprite;
    const info = clipInfo("cover-eyes");
    if (goal === "cover") {
      if (s.rate < 0) s.seek(s.time, 1);
      return;
    }
    if (s.rate < 0) {
      // Let go early: the paws go back down the way they came; frame 0 is the idle pose.
      if (s.finished) this.rest();
      return;
    }
    if (s.frame < (info.pivot ?? 0)) {
      s.seek(s.time, -1);
      return;
    }
    // From a covered pose the exit continues seamlessly. From the half-open peek the exit starts
    // with the paws closing again, so the cut is one pose change, not a jump back and forth.
    this.enter("cover-eyes-exit");
  }

  private callStart(side: "out" | "in", goal: Goal) {
    const s = this.sprite;
    const wanted = goal === "call-out" || goal === "call-in" || goal === "talking";
    if (!wanted) {
      // Rejected or aborted while lifting the phone: put it back down (frame 0 is the idle pose).
      if (s.rate > 0) s.seek(s.time, -1);
      if (s.finished) this.rest();
      return;
    }
    if (s.rate < 0) s.seek(s.time, 1);
    if (!s.finished) return;
    // The start's last frame is the ring loop's and the accept clip's first.
    if (goal === "talking") this.enter(ACCEPT[side]);
    else this.enter(RING[goal === "call-in" ? "in" : "out"]);
  }

  private ringing(side: "out" | "in", goal: Goal) {
    if (goal === `call-${side}`) return;
    if (goal === "talking") return this.leaveLoop(ACCEPT[side], 0.25);
    if (goal === "call-out" || goal === "call-in") {
      this.enter(RING[goal === "call-in" ? "in" : "out"]);
      return;
    }
    // Rejected or aborted: back down through the lifting clip, played backwards.
    if (this.exitWait(0.25) !== "wait") this.enter(START[side], { rate: -1 });
  }

  /** Leaves the current loop at its next clean frame, or cuts if that is too far away. */
  private leaveLoop(to: ClipName, wait = EXIT_WAIT) {
    if (this.exitWait(wait) === "wait") return;
    if (to === "idle") this.rest();
    else this.enter(to);
  }

  private enterGoal(goal: Goal) {
    const clip = this.entryFor(goal);
    if (REACTIONS.has(clip)) this.reaction = undefined;
    this.enter(clip, clip === "walk-start" ? { facing: this.facing } : {});
  }

  private entryFor(goal: Goal): ClipName {
    switch (goal) {
      case "walk": return "walk-start";
      case "cover": return "cover-eyes";
      case "call-out": return "call-out-start";
      case "call-in": return "call-in-start";
      // Joining a call that is already connected: lift the phone, then talk.
      case "talking": return "call-out-start";
      default: return goal;
    }
  }

  private rest() {
    this.enter("idle");
  }

  /** Follows the clip's `next` (one-shots). */
  private follow(clip: ClipName) {
    const next = clipInfo(clip).next;
    if (!next) return;
    if (next === "idle") this.rest();
    else this.enter(next);
  }

  /** True on a frame where the current loop matches its rest pose. */
  private atExit(): boolean {
    const exits = clipInfo(this.sprite.clip).exits;
    return !exits || exits.includes(this.sprite.frame);
  }

  /** "go" at a clean exit frame, "wait" while the next one is near, "cut" when it is too far. */
  private exitWait(wait: number): "go" | "wait" | "cut" {
    const s = this.sprite;
    const info = clipInfo(s.clip);
    if (!info.exits || info.exits.includes(s.frame)) return "go";
    const [start, end] = info.loopRange ?? [0, info.frames];
    for (let k = 1; k <= wait * info.fps; k++) {
      let f = s.frame + k;
      if (f >= end) f = start + ((f - start) % (end - start));
      if (info.exits.includes(f)) return "wait";
    }
    return "cut";
  }

  private enter(clip: ClipName, options: PlayOptions = {}) {
    if (clip === "dizzy") this.dizzySince = this.clock;
    this.sprite.play(clip, options);
    this.onClip?.(clip);
  }

  // ---- Scattered extras ----------------------------------------------------------------------------

  /** Roll each eligible interlude once when the idle loop completes. */
  private interlude(loopSeconds: number) {
    if (!loopSeconds || !this.options.interludes || this.clock - this.interludeEnd < 2) return;
    let roll: number | undefined;
    for (const name of INTERLUDES) {
      const hint = clipInfo(name).trigger!;
      if (this.idleTime < hint.min || this.clock - (this.lastPlayed.get(name) ?? -Infinity) < hint.cooldown) continue;
      const mean = hint.rare ? 60 : Math.max(4, hint.cooldown * 0.35);
      const probability = -Math.expm1(-loopSeconds / mean);
      roll ??= Math.random();
      if (roll < probability) {
        this.play(name);
        return;
      }
      roll = (roll - probability) / (1 - probability);
    }
  }

  private play(clip: ClipName) {
    this.lastPlayed.set(clip, this.clock);
    this.interludeEnd = this.clock + clipDuration(clip);
    this.enter(clip);
  }

  /** Nodding off first: the doze-jolt plays once before the koala falls asleep. */
  private dozeFirst(): boolean {
    if (!this.options.interludes || this.params.sleeping) return false;
    if (this.clock - (this.lastPlayed.get("idle-doze-jolt") ?? -Infinity) < 30) return false;
    if (!this.atExit()) return true;
    this.play("idle-doze-jolt");
    return true;
  }

  /** A rare protest after hanging for a while. */
  private maybeStruggle(loopSeconds: number) {
    const hint = clipInfo("grabbed-struggle").trigger;
    if (!hint || this.clock - this.heldSince < hint.min) return;
    if (this.clock - (this.lastPlayed.get("grabbed-struggle") ?? -Infinity) < hint.cooldown) return;
    if (Math.random() < -Math.expm1(-loopSeconds / 6)) {
      this.lastPlayed.set("grabbed-struggle", this.clock);
      this.enter("grabbed-struggle");
    }
  }

  /** Pose shown with reduced motion. */
  private stillFor(goal: Goal): ClipName {
    if (this.params.held) return "grabbed";
    if (goal === "cover") return "cover-eyes-exit";
    if (goal === "talking") return "talking";
    if (goal === "call-out") return "call-out";
    if (goal === "call-in") return "call-in";
    if (goal === "sleep") return "sleep";
    if (goal === "agent-speak" || goal === "walk" || REACTIONS.has(goal as ClipName)) return goal as ClipName;
    return "idle";
  }

  dispose() {
    motionListeners.delete(this.motionChange);
    setAwake(this, false);
    this.sprite.dispose();
  }
}
