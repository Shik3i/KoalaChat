import type { KoalaActivity, PetAct } from "../../desktop/pet-contract.cjs";
import { koalaMotionPaused } from "../motion";
import { KoalaAnimator } from "./animator";
import { prefetch } from "./atlas";
import { nextPetAct, petActs, petActSeconds, travelFacing } from "./pet-acts";
import { directPetAct } from "./pet-choreography";
import { drawPetEffect, PET_PHRASE_SECONDS, PET_VARIANTS } from "./pet-effects";
import { KoalaSprite } from "./sprite";

/** Both pet surfaces use the same poses, activity variants and timing. */
export class PetActor {
  readonly sprite: KoalaSprite;
  private readonly animator: KoalaAnimator;
  private readonly variants = new Map<KoalaActivity, number>();
  private current?: KoalaActivity;
  private revision = -1;
  private lastHeld = false;
  private covering = false;
  private act?: PetAct;
  private actTime = 0;
  private idleWait = 0;
  private nextIdle = 12 + Math.random() * 8;
  private repertoire = Math.floor(Math.random() * petActs.length);

  constructor(private readonly host: HTMLElement, private readonly ambient = true) {
    this.sprite = new KoalaSprite(host, { scale: "fit", crop: [23, 14, 210, 240], fitDown: true, easePoses: true });
    this.animator = new KoalaAnimator(this.sprite, { interludes: true });
    this.animator.onClip = (clip) => { host.dataset.clip = clip; };
    this.animator.onStep = (seconds) => this.advanceAct(seconds);
    this.animator.onMotionReduced = () => this.setAct(undefined);
    prefetch(["idle", "idle-blink", "idle-ear-twitch", "agent-speak", "yes", "happy", "no", "grabbed"]);
  }

  set(activity: KoalaActivity, revision = 0, held = false, fixedVariant?: number) {
    if (this.current === activity && this.revision === revision && this.lastHeld === held && fixedVariant === undefined) return;
    const changed = this.current !== activity || this.revision !== revision || fixedVariant !== undefined;
    const release = this.lastHeld && !held;
    this.current = activity;
    this.revision = revision;
    this.lastHeld = held;
    this.host.dataset.activity = activity;
    if (activity !== "idle" || held) {
      this.idleWait = 0;
      this.setAct(undefined);
    }
    if (release) this.animator.reset();
    if (changed) this.animator.clearReaction();
    this.animator.set({
      held, covering: this.covering, sleeping: activity === "sleep", speaking: activity === "speaking", moving: activity === "walking",
      call: activity === "ringing" ? "in" : activity === "calling" ? "out" : undefined,
    });
    this.animator.nudge();
    if (changed) {
      const variant = fixedVariant ?? ((this.variants.get(activity) ?? PET_VARIANTS - 1) + 1) % PET_VARIANTS;
      this.variants.set(activity, variant);
      if (activity === "idle" && fixedVariant !== undefined) {
        this.animator.idleGesture((["idle-blink", "idle-ear-twitch", "look-around"] as const)[variant]!);
      }
      if (activity === "happy") this.animator.react((["happy", "yes", "happy"] as const)[variant]!);
      if (activity === "alert" || activity === "listening") this.animator.react(variant === 1 ? "no" : "yes");
    }
    const initial = this.variants.get(activity) ?? 0;
    this.sprite.decorate(held || activity === "idle" ? undefined : (ctx, time, reduced) => {
      const repeating = activity !== "happy" && activity !== "alert" && fixedVariant === undefined;
      const phrase = repeating && !reduced ? Math.floor(time / PET_PHRASE_SECONDS) : 0;
      const localTime = repeating ? time % PET_PHRASE_SECONDS : time;
      if (!reduced) {
        const inOpacity = Math.min(1, localTime / .18);
        const outOpacity = repeating ? Math.min(1, (PET_PHRASE_SECONDS - localTime) / .2) : 1;
        ctx.globalAlpha *= inOpacity * outOpacity;
      }
      drawPetEffect(ctx, activity, (initial + phrase) % PET_VARIANTS, localTime, reduced);
    });
  }

  swing(side: "left" | "right") {
    if (!koalaMotionPaused()) this.animator.swing(side);
  }

  setCovering(covering: boolean) {
    if (this.covering === covering) return;
    this.covering = covering;
    if (covering) {
      this.idleWait = 0;
      this.setAct(undefined);
    }
    this.animator.set({ covering });
  }

  setAct(act: PetAct | undefined) {
    if (act && (this.current !== "idle" || this.lastHeld || this.covering || koalaMotionPaused())) return;
    const previous = this.act;
    if (previous?.name === act?.name && previous?.variant === act?.variant && previous?.facing === act?.facing) return;
    this.act = act;
    this.animator.setDirectedAct(Boolean(act));
    this.actTime = 0;
    this.idleWait = 0;
    this.nextIdle = 14 + Math.random() * 13;
    if (!act) {
      delete this.host.dataset.act;
      delete this.host.dataset.actVariant;
      this.sprite.direct();
      this.animator.set({ moving: false });
      return;
    }
    this.host.dataset.act = act.name;
    this.host.dataset.actVariant = String(act.variant + 1);
    const duration = petActSeconds(act.name);
    this.sprite.direct((seconds) => directPetAct(act, Math.min(1, seconds / duration)));
  }

  private advanceAct(seconds: number) {
    const act = this.act;
    if (act) {
      this.actTime += seconds;
      const progress = this.actTime / petActSeconds(act.name);
      if (progress >= 1) this.setAct(undefined);
      else if (act.name === "explore") {
        this.animator.facing = travelFacing(progress, act.facing);
        this.animator.set({ moving: (progress > .10 && progress < .35) || (progress > .61 && progress < .88) });
      }
    } else if (this.ambient && this.current === "idle" && !this.lastHeld && !this.covering && this.animator.current === "idle") {
      this.idleWait += seconds;
      if (this.idleWait >= this.nextIdle) {
        const next = nextPetAct(this.repertoire++);
        this.setAct({ ...next, facing: next.variant === 1 ? -1 : 1, traveling: false });
      }
    }
  }

  dispose() {
    this.animator.dispose();
  }
}
