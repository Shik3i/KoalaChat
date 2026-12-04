/**
 * KoalaChat's pixel koala: the public entry for the app. The art is baked into sprite atlases by
 * scripts/build-koala-sprites.mjs from the rig in src/koala/engine.ts; src/koala/sprite.ts draws it,
 * src/koala/animator.ts is the animation state machine and src/koala/walker.ts the sign-in koala.
 * Markup stays `span.koala[data-koala]` (decorative, aria-hidden); a canvas inside does the drawing.
 */
import type { ActiveCallState } from "./connector";
import { prefersReducedMotion } from "./motion";
import { KoalaAnimator, type KoalaMode } from "./koala/animator";
import { prefetch } from "./koala/atlas";
import { KoalaSprite, type SpriteOptions } from "./koala/sprite";
import { KoalaWalker, type WalkerOptions } from "./koala/walker";

export type KoalaState = "idle" | "sleep" | "happy" | "wave" | "calling" | "ringing" | "talking" | "ended";

const actors = new WeakMap<HTMLElement, KoalaAnimator>();

function spriteOptions(koala: HTMLElement): SpriteOptions {
  if (koala.closest(".call-koala")) return { scale: "fit", maxScale: 3 };
  if (koala.classList.contains("koala-large")) return { scale: 3 };
  if (koala.classList.contains("koala-small")) return { scale: 1 };
  return { scale: 2 };
}

/** Attaches the canvas and animator to a `span.koala` (also static markup); idempotent. */
export function upgradeKoala(koala: HTMLElement): KoalaAnimator {
  let actor = actors.get(koala);
  if (!actor) {
    koala.classList.add("koala-live");
    actor = new KoalaAnimator(new KoalaSprite(koala, spriteOptions(koala)), { fidget: true });
    actors.set(koala, actor);
    apply(actor, (koala.dataset.koala as KoalaState) || "idle");
  }
  return actor;
}

function apply(actor: KoalaAnimator, state: KoalaState) {
  if (state === "happy") {
    actor.trigger("happy");
    return;
  }
  actor.set({ mode: state === "idle" ? undefined : (state as KoalaMode) });
}

/** A decorative koala sprite; the surrounding control or status text carries the meaning. */
export function createKoala(state: KoalaState, className = ""): HTMLSpanElement {
  const koala = document.createElement("span");
  koala.className = className ? `koala ${className}` : "koala";
  koala.dataset.koala = state;
  koala.setAttribute("aria-hidden", "true");
  queueMicrotask(() => upgradeKoala(koala));
  return koala;
}

export function setKoalaState(koala: HTMLElement, state: KoalaState) {
  if (koala.dataset.koala === state && actors.has(koala)) return;
  koala.dataset.koala = state;
  apply(upgradeKoala(koala), state);
}

/** Which animation the call panel shows while there is no video picture. */
export function callKoalaState(call: Pick<ActiveCallState, "phase" | "direction">): KoalaState {
  if (call.phase === "ringing") return call.direction === "incoming" ? "ringing" : "calling";
  if (call.phase === "connecting") return "calling";
  if (call.phase === "connected") return "talking";
  return "ended";
}

/** True when the stream carries a camera or screen picture that is actually arriving. */
export function hasLiveVideo(stream: MediaStream | null | undefined): boolean {
  return Boolean(stream?.getVideoTracks().some((track) => track.readyState === "live" && !track.muted));
}

export type KoalaPet = {
  /** Pet switched on in Settings → Appearance; CSS hides it via `data-koala-pet` on the root. */
  setEnabled(enabled: boolean): void;
  /** Happy jump, e.g. for a new message. */
  react(): void;
  /** Feed the total unread count; the pet jumps when it grows. */
  noticeUnread(total: number): void;
  dispose(): void;
};

const sleepAfterMs = 60_000;

/**
 * Binds the pet button: idles, looks around and waves now and then, sits down and falls asleep
 * after a minute without input, wakes on activity and jumps for joy when clicked or when new
 * messages arrive.
 */
export function bindKoalaPet(button: HTMLButtonElement): KoalaPet {
  const sprite = button.querySelector<HTMLElement>(".koala") ?? button.appendChild(createKoala("idle"));
  const actor = upgradeKoala(sprite);
  prefetch(["look", "wave", "happy", "sitDown", "sleep", "getup"]);
  let enabled = true;
  let sleepTimer: number | undefined;
  let lastUnread = -1;

  const setAsleep = (asleep: boolean) => {
    sprite.dataset.koala = asleep ? "sleep" : "idle";
    actor.set({ mode: asleep ? "sleep" : undefined });
  };
  const scheduleSleep = () => {
    clearTimeout(sleepTimer);
    sleepTimer = window.setTimeout(() => setAsleep(true), sleepAfterMs);
  };
  const play = () => {
    if (!enabled || prefersReducedMotion()) return;
    setAsleep(false);
    actor.trigger("happy");
  };
  const activity = () => {
    if (actor.params.mode === "sleep") setAsleep(false);
    scheduleSleep();
  };
  const events = ["pointerdown", "keydown", "wheel"] as const;
  for (const name of events) window.addEventListener(name, activity, { passive: true });
  const click = () => {
    scheduleSleep();
    play();
  };
  button.addEventListener("click", click);
  scheduleSleep();

  return {
    setEnabled(next) {
      enabled = next;
    },
    react: play,
    noticeUnread(total) {
      if (lastUnread >= 0 && total > lastUnread) play();
      lastUnread = total;
    },
    dispose() {
      clearTimeout(sleepTimer);
      for (const name of events) window.removeEventListener(name, activity);
      button.removeEventListener("click", click);
    },
  };
}

/** The roaming koala of the sign-in screen; dispose when leaving the screen. */
export function mountLoginKoala(options: WalkerOptions): { dispose(): void } {
  return new KoalaWalker(options);
}
