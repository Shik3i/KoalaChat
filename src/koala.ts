/**
 * KoalaChat's pixel koala: the public entry for the app. The hand-drawn sprite sheets are imported
 * by scripts/build-koala-sprites.mjs; src/koala/sprite.ts draws them, src/koala/animator.ts is the
 * animation state machine and src/koala/walker.ts the sign-in koala.
 * Markup stays `span.koala[data-koala]` (decorative, aria-hidden); a canvas inside does the drawing.
 */
import type { ActiveCallState } from "./connector";
import { prefersReducedMotion } from "./motion";
import { KoalaAnimator, type Reaction } from "./koala/animator";
import { clipInfo, prefetch } from "./koala/atlas";
import { KoalaSprite, type Crop, type SpriteOptions } from "./koala/sprite";
import { KoalaWalker, type WalkerOptions } from "./koala/walker";

export type KoalaState = "idle" | "sleep" | "happy" | "yes" | "no" | "speaking" | "calling" | "ringing" | "talking" | "ended";

/** Part of the cell the static views show: the standing koala with a little room (symmetric). */
const VIEW_CROP: Crop = [36, 20, 184, 220];

const actors = new WeakMap<HTMLElement, KoalaAnimator>();

function spriteOptions(koala: HTMLElement): SpriteOptions {
  if (koala.closest(".call-koala")) return { scale: "fit", maxScale: 1, crop: VIEW_CROP };
  if (koala.classList.contains("koala-large")) return { scale: 1, crop: VIEW_CROP };
  return { scale: 0.5, crop: VIEW_CROP };
}

/** Attaches the canvas and animator to a `span.koala` (also static markup); idempotent. */
export function upgradeKoala(koala: HTMLElement): KoalaAnimator {
  let actor = actors.get(koala);
  if (!actor) {
    koala.classList.add("koala-live");
    actor = new KoalaAnimator(new KoalaSprite(koala, spriteOptions(koala)), { interludes: true });
    // The playing clip, for tests and debugging (`data-koala` is the requested state).
    actor.onClip = (clip) => {
      koala.dataset.clip = clip;
    };
    actors.set(koala, actor);
    // The phone clips must be ready when a call starts: a call view loads them up front.
    if (koala.closest(".call-koala")) {
      prefetch(["call-out-start", "call-out", "call-in-start", "call-in", "call-out-accepted", "call-in-accepted", "talking", "hangup"]);
    }
    apply(koala, actor, (koala.dataset.koala as KoalaState) || "idle");
  }
  return actor;
}

function apply(koala: HTMLElement, actor: KoalaAnimator, state: KoalaState) {
  if (state === "happy" || state === "yes" || state === "no") {
    actor.react(state);
    return;
  }
  actor.set({
    call: state === "calling" ? "out" : state === "ringing" ? "in" : state === "talking" ? "talking" : undefined,
    sleeping: state === "sleep",
    speaking: state === "speaking",
  });
  showBubble(koala, actor, state === "speaking");
}

/** The agent's thought bubble: a separate element at the speech clip's overlay anchor. */
const bubbles = new Map<HTMLElement, () => void>();
if (typeof window !== "undefined") {
  // Display scale changes resize the sprite: keep the bubble on its anchor.
  window.addEventListener("resize", () => {
    for (const place of bubbles.values()) place();
  });
}

function showBubble(koala: HTMLElement, actor: KoalaAnimator, on: boolean) {
  let bubble = koala.querySelector<HTMLElement>(".koala-bubble");
  if (!on) {
    bubble?.remove();
    bubbles.delete(koala);
    return;
  }
  if (!bubble) {
    bubble = document.createElement("span");
    bubble.className = "koala-bubble";
    bubble.innerHTML = "<i></i><i></i><i></i>";
    koala.append(bubble);
  }
  const place = () => {
    const anchor = clipInfo("agent-speak").overlay ?? { x: 128, y: 48 };
    const canvas = actor.sprite.canvas;
    const point = actor.sprite.pointInView(anchor.x, anchor.y);
    bubble!.style.left = `${canvas.offsetLeft + point.x}px`;
    bubble!.style.top = `${canvas.offsetTop + point.y}px`;
  };
  bubbles.set(koala, place);
  place();
  requestAnimationFrame(place);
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
  apply(koala, upgradeKoala(koala), state);
}

/** Snaps a koala back to its rest pose without playing a transition (its view was just hidden). */
export function disposeKoala(koala: HTMLElement | null | undefined) {
  if (!koala) return;
  const actor = actors.get(koala);
  if (actor) {
    actor.dispose();
    actors.delete(koala);
  }
}

export function resetKoala(koala: HTMLElement) {
  koala.dataset.koala = "idle";
  const actor = actors.get(koala);
  if (!actor) return;
  showBubble(koala, actor, false);
  actor.reset();
}

/**
 * Which animation the call panel shows while there is no video picture. In a 1:1 call "connecting"
 * follows the answer (accepted locally, or m.call.answer received), so the koala takes the call
 * (accept clip once, then talking); a group call is "connecting" while nobody has joined yet.
 */
export function callKoalaState(call: Pick<ActiveCallState, "phase" | "direction" | "group">): KoalaState {
  if (call.phase === "ringing") return call.direction === "incoming" ? "ringing" : "calling";
  if (call.phase === "connecting") return call.group ? "calling" : "talking";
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
  /** One-shot reaction: happy jump (default), nod (yes) or head shake (no). */
  react(reaction?: Reaction): void;
  /** Feed the total unread count; the pet jumps when it grows. */
  noticeUnread(total: number): void;
  /** Agent speech: speech loop plus thought bubble while `on`. */
  speak(on: boolean): void;
  dispose(): void;
};

/**
 * Binds the pet button: idles with scattered interludes, dozes off after the manifest's idle time,
 * wakes on activity, jumps for joy when clicked or when new messages arrive, and talks while an
 * agent (the AI assistant) is streaming an answer.
 */
export function bindKoalaPet(button: HTMLButtonElement): KoalaPet {
  const sprite = button.querySelector<HTMLElement>(".koala") ?? button.appendChild(createKoala("idle"));
  const actor = upgradeKoala(sprite);
  prefetch(["idle-blink", "idle-ear-twitch", "happy", "yes", "no", "agent-speak", "sleep", "wake"]);
  let enabled = true;
  let lastUnread = -1;
  let clicks = 0;

  const play = (reaction: Reaction = "happy") => {
    if (!enabled || prefersReducedMotion()) return;
    actor.react(reaction);
  };
  const activity = () => actor.nudge();
  const events = ["pointerdown", "keydown", "wheel"] as const;
  for (const name of events) window.addEventListener(name, activity, { passive: true });
  // Clicks take turns: a happy hop, a nod, a head shake.
  const click = () => play((["happy", "yes", "no"] as const)[clicks++ % 3]);
  button.addEventListener("click", click);

  return {
    setEnabled(next) {
      enabled = next;
    },
    react: play,
    noticeUnread(total) {
      if (lastUnread >= 0 && total > lastUnread) play();
      lastUnread = total;
    },
    speak(on) {
      setKoalaState(sprite, on ? "speaking" : "idle");
    },
    dispose() {
      for (const name of events) window.removeEventListener(name, activity);
      button.removeEventListener("click", click);
      actor.dispose();
    },
  };
}

/** The roaming koala of the sign-in screen; dispose when leaving the screen. */
export function mountLoginKoala(options: WalkerOptions): { dispose(): void } {
  return new KoalaWalker(options);
}
