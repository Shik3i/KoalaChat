/**
 * KoalaChat's pixel koala. The sprite sheet (public/koala/koala-sprites.png) is drawn by
 * scripts/build-koala-sprites.mjs; src/koala.css maps each state to its row and frame count and
 * steps through the frames. With reduced motion the CSS shows the first frame only and the pet
 * stops reacting.
 */
import type { ActiveCallState } from "./connector";
import { prefersReducedMotion } from "./motion";

export type KoalaState = "idle" | "sleep" | "happy" | "wave" | "calling" | "ringing" | "talking" | "ended";

/** A decorative koala sprite; the surrounding control or status text carries the meaning. */
export function createKoala(state: KoalaState, className = ""): HTMLSpanElement {
  const koala = document.createElement("span");
  koala.className = className ? `koala ${className}` : "koala";
  koala.dataset.koala = state;
  koala.setAttribute("aria-hidden", "true");
  return koala;
}

export function setKoalaState(koala: HTMLElement, state: KoalaState) {
  if (koala.dataset.koala !== state) koala.dataset.koala = state;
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
  /** Short happy hop, e.g. for a new message. */
  react(): void;
  /** Feed the total unread count; the pet hops when it grows. */
  noticeUnread(total: number): void;
  dispose(): void;
};

const sleepAfterMs = 60_000;
const reactMs = 1_400;

/**
 * Binds the pet button: idles and blinks, falls asleep after a minute without input, wakes on
 * activity and hops when clicked or when new messages arrive.
 */
export function bindKoalaPet(button: HTMLButtonElement): KoalaPet {
  const sprite = button.querySelector<HTMLElement>(".koala") ?? button.appendChild(createKoala("idle"));
  let enabled = true;
  let asleep = false;
  let reactTimer: number | undefined;
  let sleepTimer: number | undefined;
  let lastUnread = -1;

  const rest = () => setKoalaState(sprite, asleep ? "sleep" : "idle");
  const scheduleSleep = () => {
    clearTimeout(sleepTimer);
    sleepTimer = window.setTimeout(() => {
      asleep = true;
      if (reactTimer === undefined) rest();
    }, sleepAfterMs);
  };
  const play = (state: KoalaState) => {
    if (!enabled || prefersReducedMotion()) return;
    clearTimeout(reactTimer);
    setKoalaState(sprite, state);
    reactTimer = window.setTimeout(() => {
      reactTimer = undefined;
      rest();
    }, reactMs);
  };
  const activity = () => {
    if (asleep) {
      asleep = false;
      if (reactTimer === undefined) rest();
    }
    scheduleSleep();
  };
  const events = ["pointerdown", "keydown", "wheel"] as const;
  for (const name of events) window.addEventListener(name, activity, { passive: true });
  button.addEventListener("click", () => {
    asleep = false;
    scheduleSleep();
    play("happy");
  });
  scheduleSleep();

  return {
    setEnabled(next) {
      if (enabled === next) return;
      enabled = next;
      if (!next) {
        clearTimeout(reactTimer);
        reactTimer = undefined;
        rest();
      }
    },
    react() {
      play("happy");
    },
    noticeUnread(total) {
      if (lastUnread >= 0 && total > lastUnread) play("happy");
      lastUnread = total;
    },
    dispose() {
      clearTimeout(reactTimer);
      clearTimeout(sleepTimer);
      for (const name of events) window.removeEventListener(name, activity);
    },
  };
}
