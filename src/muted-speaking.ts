/**
 * TeamSpeak-style "speaking while muted" detector (#101).
 * Pure, DOM-free state machine driven by raw-mic RMS frames (40 ms grid) so all hysteresis,
 * PTT suppression, cooldown, mute-grace and snooze semantics are unit-testable in Node.
 */

export type MutedSpeakingSnooze = "none" | "until-unmute" | "call" | "never";

export type MutedSpeakingState = {
  inCall: boolean;
  muted: boolean;
  deafened: boolean;
  ptt: boolean;
  notifyEnabled: boolean;
  soundEnabled: boolean;
};

export type MutedSpeakingEvent =
  | { type: "speak"; playTone: boolean; at: number }
  | { type: "stop"; durationMs: number; at: number };

const HITS_TO_START = 2;       // ~80–200 ms on 40 ms grid
const RELEASE_MS = 600;        // hold warning briefly after last voiced frame
const TONE_COOLDOWN_MS = 4000; // minimum spacing between reminder tones
const MUTE_GRACE_MS = 300;     // ignore keypress click right after muting
const MIN_FLOOR = 0.008;
const FLOOR_MULTIPLIER = 3.2;
const HARD_MIN_THRESHOLD = 0.022;

export class MutedSpeakingDetector {
  private noiseFloor = MIN_FLOOR;
  private consecutiveHits = 0;
  private active = false;
  private activeSince = 0;
  private lastVoiceAt = 0;
  private lastToneAt = -Infinity;
  private mutedAt = -Infinity;
  private wasMuted = false;
  private wasInCall = false;
  private snooze: MutedSpeakingSnooze = "none";

  get isSpeakingWhileMuted(): boolean {
    return this.active;
  }

  get currentSnooze(): MutedSpeakingSnooze {
    return this.snooze;
  }

  get startedAt(): number {
    return this.activeSince;
  }

  setSnooze(mode: MutedSpeakingSnooze, at = Date.now()): MutedSpeakingEvent | undefined {
    this.snooze = mode;
    if (mode !== "none" && this.active) {
      return this.stop(at);
    }
    return undefined;
  }

  resetNoiseFloor(): void {
    this.noiseFloor = MIN_FLOOR;
    this.consecutiveHits = 0;
  }

  private stop(at: number): MutedSpeakingEvent {
    const durationMs = Math.max(0, at - this.activeSince);
    this.active = false;
    this.activeSince = 0;
    this.consecutiveHits = 0;
    return { type: "stop", durationMs, at };
  }

  /** Updates state transitions (mute/unmute, call start/end) without requiring an audio frame. */
  syncState(state: MutedSpeakingState, at = Date.now()): MutedSpeakingEvent | undefined {
    const effectivelyMuted = state.muted || state.deafened;
    if (this.wasInCall && !state.inCall) {
      if (this.snooze === "call" || this.snooze === "until-unmute") this.snooze = "none";
      this.wasInCall = false;
      this.wasMuted = false;
      this.mutedAt = -Infinity;
      this.consecutiveHits = 0;
      return this.active ? this.stop(at) : undefined;
    }
    this.wasInCall = state.inCall;

    if (effectivelyMuted && !this.wasMuted) {
      this.mutedAt = at;
    } else if (!effectivelyMuted && this.wasMuted) {
      if (this.snooze === "until-unmute") this.snooze = "none";
      this.mutedAt = -Infinity;
      this.consecutiveHits = 0;
    }
    this.wasMuted = effectivelyMuted;

    const eligible = state.inCall && effectivelyMuted && !state.ptt &&
      state.notifyEnabled && this.snooze === "none";
    if (!eligible && this.active) {
      return this.stop(at);
    }
    return undefined;
  }

  /** Feeds one raw-mic RMS frame (linear 0.0–1.0) and emits at most one state transition event. */
  pushRms(rms: number, state: MutedSpeakingState, at = Date.now()): MutedSpeakingEvent | undefined {
    const transition = this.syncState(state, at);
    const effectivelyMuted = state.muted || state.deafened;
    const eligible = state.inCall && effectivelyMuted && !state.ptt &&
      state.notifyEnabled && this.snooze === "none";
    if (!eligible) return transition;

    const level = Number.isFinite(rms) && rms > 0 ? rms : 0;
    const threshold = Math.max(HARD_MIN_THRESHOLD, this.noiseFloor * FLOOR_MULTIPLIER);
    const voiced = level >= threshold;

    if (voiced) {
      this.lastVoiceAt = at;
      this.consecutiveHits += 1;
      if (!this.active && this.consecutiveHits >= HITS_TO_START) {
        this.active = true;
        this.activeSince = at;
        const pastGrace = at - this.mutedAt >= MUTE_GRACE_MS;
        const pastCooldown = at - this.lastToneAt >= TONE_COOLDOWN_MS;
        const playTone = state.soundEnabled && pastGrace && pastCooldown;
        if (playTone) this.lastToneAt = at;
        return { type: "speak", playTone, at };
      }
      return undefined;
    }

    // Adapt noise floor slowly downward/upward during non-speech frames.
    this.noiseFloor = Math.max(MIN_FLOOR, Math.min(0.05, this.noiseFloor * 0.92 + level * 0.08));
    this.consecutiveHits = 0;
    if (this.active && at - this.lastVoiceAt >= RELEASE_MS) {
      return this.stop(at);
    }
    return undefined;
  }
}
