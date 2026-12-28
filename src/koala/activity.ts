import type { KoalaActivity } from "../../desktop/pet-contract.cjs";

type PetInputs = {
  locked: boolean;
  quiet: boolean;
  call?: "ringing" | "calling" | "speaking" | "listening";
  recording: boolean;
  thinking: boolean;
  remoteTyping: boolean;
};

const idleMs = 300_000;

/** Persistent signals take precedence over a stale reaction. Timers use wall time in the tray. */
export class KoalaActivityController {
  private inputs: PetInputs = { locked: false, quiet: false, recording: false, thinking: false, remoteTyping: false };
  private typingUntil = 0;
  private pulse?: { activity: "alert" | "happy"; until: number };
  private lastActive = Date.now();
  private current?: KoalaActivity;
  private wasLocked = false;
  private timer?: ReturnType<typeof setTimeout>;
  private revision = 0;
  private disposed = false;

  constructor(private readonly deliver: (activity: KoalaActivity, revision: number, locked: boolean) => void) {}

  set(inputs: Partial<PetInputs>) {
    const changed = (Object.keys(inputs) as (keyof PetInputs)[]).some((key) => this.inputs[key] !== inputs[key]);
    if (!changed) return;
    this.inputs = { ...this.inputs, ...inputs };
    if (this.inputs.locked || this.inputs.call || this.inputs.recording) {
      this.pulse = undefined;
      this.typingUntil = 0;
    }
    if (!this.inputs.locked) this.lastActive = Date.now();
    this.refresh();
  }

  input() {
    if (this.inputs.locked) return;
    this.typingUntil = Date.now() + 950;
    this.nudge();
  }

  clearTyping() {
    this.typingUntil = 0;
    this.refresh();
  }

  react(activity: "alert" | "happy") {
    if (this.inputs.locked || this.inputs.call || this.inputs.recording) return;
    const now = Date.now();
    if (this.pulse?.activity === activity && this.pulse.until > now) return;
    this.pulse = { activity, until: now + (activity === "alert" ? 1350 : 1750) };
    this.lastActive = now;
    if (activity === "happy") this.typingUntil = 0;
    this.refresh();
  }

  nudge() {
    this.lastActive = Date.now();
    this.refresh();
  }

  private refresh() {
    if (this.disposed) return;
    clearTimeout(this.timer);
    const now = Date.now();
    if (this.pulse && this.pulse.until <= now) this.pulse = undefined;
    const { locked, quiet, call, recording, thinking, remoteTyping } = this.inputs;
    const active = locked ? "sleep"
      : call === "ringing" || call === "calling" ? call
      : recording ? "speaking"
      : call ?? this.pulse?.activity ?? (this.typingUntil > now ? "typing" : thinking ? "thinking"
        : remoteTyping ? "listening" : quiet ? "sleep" : now < this.lastActive + idleMs ? "idle" : "sleep");
    if (active !== this.current || locked !== this.wasLocked) {
      this.current = active;
      this.wasLocked = locked;
      this.deliver(active, ++this.revision, locked);
    }
    if (!locked) {
      const next = Math.min(...[this.typingUntil, this.pulse?.until ?? 0, this.lastActive + idleMs].filter((end) => end > now));
      if (Number.isFinite(next)) this.timer = setTimeout(() => this.refresh(), next - now);
    }
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
  }
}
