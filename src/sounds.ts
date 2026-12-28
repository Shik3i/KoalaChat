/** Built-in notification sounds, synthesised locally: no audio files and nothing loaded from the network. */
type Note = [frequency: number, start: number, duration: number];
type Sound = { wave: OscillatorType; notes: Note[] };

const library = {
  chime: { wave: "sine", notes: [[784, 0, 0.14], [1046.5, 0.09, 0.2]] },
  classic: { wave: "sine", notes: [[440, 0, 0.15], [554, 0.19, 0.15], [440, 0.38, 0.15], [554, 0.57, 0.15]] },
  ringtone: { wave: "triangle", notes: [[523, 0, 0.14], [659, 0.14, 0.14], [784, 0.28, 0.18], [659, 0.5, 0.16]] },
  accept: { wave: "sine", notes: [[523, 0, 0.09], [659, 0.08, 0.09], [784, 0.16, 0.18]] },
  busy: { wave: "sine", notes: [[425, 0, 0.22], [425, 0.38, 0.22]] },
  hangup: { wave: "sine", notes: [[659, 0, 0.09], [494, 0.08, 0.1], [392, 0.17, 0.2]] },
  drop: { wave: "sine", notes: [[988, 0, 0.09], [659, 0.08, 0.2]] },
  pop: { wave: "triangle", notes: [[520, 0, 0.07]] },
  marimba: { wave: "triangle", notes: [[523, 0, 0.18], [659, 0.1, 0.18], [784, 0.2, 0.26]] },
  bell: { wave: "sine", notes: [[1318, 0, 0.5], [1976, 0, 0.32]] },
  soft: { wave: "sine", notes: [[587, 0, 0.14], [740, 0.1, 0.18]] },
  sparkle: { wave: "sine", notes: [[880, 0, 0.08], [1175, 0.07, 0.09], [1568, 0.14, 0.18]] },
  wood: { wave: "triangle", notes: [[740, 0, 0.05], [587, 0.06, 0.06]] },
  chord: { wave: "sine", notes: [[440, 0, 0.28], [554, 0.02, 0.28], [659, 0.04, 0.3]] },
  pulse: { wave: "square", notes: [[392, 0, 0.09], [392, 0.16, 0.09]] },
  low: { wave: "triangle", notes: [[330, 0, 0.16], [247, 0.14, 0.24]] },
  micOff: { wave: "sine", notes: [[698, 0, 0.06], [466, 0.07, 0.1]] },
  micOn: { wave: "sine", notes: [[466, 0, 0.06], [698, 0.07, 0.1]] },
  join: { wave: "triangle", notes: [[587, 0, 0.08], [784, 0.07, 0.08], [988, 0.14, 0.16]] },
  leave: { wave: "triangle", notes: [[988, 0, 0.08], [784, 0.07, 0.08], [587, 0.14, 0.16]] },
} satisfies Record<string, Sound>;

export type CustomSound = { id: string; name: string; file: string };
export type SoundId = keyof typeof library | "none" | `custom:${string}`;
export const soundIds: Array<keyof typeof library | "none"> = ["none", ...Object.keys(library) as Array<keyof typeof library>];
const customAudioPattern = /^custom:([a-z0-9]{4,24})$/iu;
let customSoundRegistry = new Map<string, CustomSound>();
const customBufferCache = new Map<string, AudioBuffer>();

export function setCustomSoundLibrary(sounds: ReadonlyArray<CustomSound>) {
  customSoundRegistry = new Map(sounds.map((s) => [`custom:${s.id}`, s]));
  for (const key of [...customBufferCache.keys()]) {
    if (!customSoundRegistry.has(key)) customBufferCache.delete(key);
  }
}

export function getCustomSoundLibrary(): CustomSound[] {
  return [...customSoundRegistry.values()];
}

export function isValidSoundId(value: unknown): value is SoundId {
  if (typeof value !== "string") return false;
  if (value === "none" || Object.hasOwn(library, value)) return true;
  return customAudioPattern.test(value);
}

export const soundEvents = [
  "call", "callAccept", "callBusy", "callEnd", "callMute", "callUnmute", "callJoin", "callLeave", "message", "mention", "error",
] as const;
/** Played on the call's audio output at the call volume, not on the notification output. */
export const callSoundEvents: ReadonlySet<SoundEvent> = new Set(
  ["call", "callAccept", "callBusy", "callEnd", "callMute", "callUnmute", "callJoin", "callLeave"]);
export type SoundEvent = typeof soundEvents[number];
export type SoundChoice = { sound: SoundId; volume: number };
export type SoundSettings = Record<SoundEvent, SoundChoice>;

export const defaultSounds: SoundSettings = {
  call: { sound: "classic", volume: 100 },
  callAccept: { sound: "accept", volume: 100 },
  callBusy: { sound: "busy", volume: 100 },
  callEnd: { sound: "hangup", volume: 100 },
  callMute: { sound: "micOff", volume: 70 },
  callUnmute: { sound: "micOn", volume: 70 },
  callJoin: { sound: "join", volume: 80 },
  callLeave: { sound: "leave", volume: 80 },
  message: { sound: "chime", volume: 100 },
  mention: { sound: "chime", volume: 100 },
  error: { sound: "none", volume: 100 },
};

export function callToneVolume(outputPercent: number, tonePercent: number) {
  return Math.min(100, outputPercent) / 100 * tonePercent / 100;
}

export function parseSounds(value: unknown): SoundSettings {
  const input = value && typeof value === "object" ? value as Record<string, Partial<SoundChoice> | undefined> : {};
  return Object.fromEntries(soundEvents.map((event) => {
    const saved = input[event];
    const sound = isValidSoundId(saved?.sound) ? saved.sound : defaultSounds[event].sound;
    const volume = typeof saved?.volume === "number" && Number.isFinite(saved.volume)
      ? Math.min(100, Math.max(0, Math.round(saved.volume))) : defaultSounds[event].volume;
    return [event, { sound, volume }];
  })) as SoundSettings;
}

/** Plays one built-in sound; `volume` is 0..1. Rejects when the chosen output device cannot be used. */
type SharedAudio = AudioContext & { setSinkId?(deviceId: string): Promise<void> };
let sharedContext: SharedAudio | undefined;
let sharedDeviceId = "";

export function unlockAudio() {
  if (!globalThis.AudioContext) return;
  if (!sharedContext || sharedContext.state === "closed") {
    sharedContext = new AudioContext() as SharedAudio;
    sharedDeviceId = "";
  }
  if (sharedContext.state === "suspended") void sharedContext.resume().catch(() => {});
}

export async function playSound(id: SoundId, volume = 1, deviceId = "", signal?: AbortSignal, output?: AudioNode, fallbackToDefault = false) {
  if (id === "none" || volume <= 0 || signal?.aborted || !globalThis.AudioContext) return;
  if (id.startsWith("custom:")) {
    const entry = customSoundRegistry.get(id);
    if (!entry) return;
    if (!output && (!sharedContext || sharedContext.state === "closed")) {
      sharedContext = new AudioContext() as SharedAudio;
      sharedDeviceId = "";
    }
    const ctx = (output?.context as SharedAudio | undefined) ?? sharedContext!;
    if (!output && deviceId !== sharedDeviceId && ctx.setSinkId) {
      try {
        await ctx.setSinkId(deviceId);
        sharedDeviceId = deviceId;
      } catch (error) {
        if (!fallbackToDefault || !deviceId) throw error;
        await ctx.setSinkId("").catch(() => {});
        sharedDeviceId = "";
      }
    }
    await ctx.resume();
    if (signal?.aborted) return;
    try {
      let decoded = customBufferCache.get(id);
      if (!decoded) {
        const response = await fetch(`koala://app/custom-asset/sound/${encodeURIComponent(entry.file)}`);
        if (!response.ok) return;
        decoded = await ctx.decodeAudioData(await response.arrayBuffer());
        if (customBufferCache.size >= 20) {
          const oldest = customBufferCache.keys().next().value;
          if (oldest) customBufferCache.delete(oldest);
        }
        customBufferCache.set(id, decoded);
      }
      if (signal?.aborted) return;
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1, volume));
      source.connect(gain).connect(output ?? ctx.destination);
      const cancel = () => { try { source.stop(); } catch {} };
      signal?.addEventListener("abort", cancel, { once: true });
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        signal?.removeEventListener("abort", cancel);
      };
      try {
        source.start();
      } catch {
        source.disconnect();
        gain.disconnect();
        signal?.removeEventListener("abort", cancel);
      }
    } catch { /* ignore unreadable custom sound */ }
    return;
  }
  const { wave, notes } = library[id as keyof typeof library];
  if (!output && (!sharedContext || sharedContext.state === "closed")) {
    sharedContext = new AudioContext() as SharedAudio;
    sharedDeviceId = "";
  }
  const context = (output?.context as SharedAudio | undefined) ?? sharedContext!;
  if (!output && deviceId !== sharedDeviceId) {
    if (deviceId && !context.setSinkId) {
      if (!fallbackToDefault) throw new Error("setSinkId unavailable");
      sharedDeviceId = "";
    } else if (context.setSinkId) {
      try {
        await context.setSinkId(deviceId);
        sharedDeviceId = deviceId;
      } catch (error) {
        if (!fallbackToDefault || !deviceId) throw error;
        await context.setSinkId("").catch(() => {});
        sharedDeviceId = "";
      }
    }
  }
  await context.resume();
  if (signal?.aborted) return;
  const now = context.currentTime;
  const peak = (wave === "square" ? 0.09 : 0.22) * volume;
  const bus = context.createGain();
  bus.connect(output ?? context.destination);
  const playing = new Set<OscillatorNode>();
  const cancel = () => {
    const at = context.currentTime;
    bus.gain.cancelAndHoldAtTime(at);
    bus.gain.linearRampToValueAtTime(0, at + 0.02);
    for (const note of playing) note.stop(at + 0.02);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  for (const [frequency, start, duration] of notes) {
    const note = context.createOscillator();
    const level = context.createGain();
    note.type = wave;
    note.frequency.value = frequency;
    level.gain.setValueAtTime(0.0001, now + start);
    level.gain.linearRampToValueAtTime(peak, now + start + 0.015);
    level.gain.exponentialRampToValueAtTime(0.0001, now + start + duration);
    note.connect(level).connect(bus);
    playing.add(note);
    note.onended = () => {
      note.disconnect();
      level.disconnect();
      playing.delete(note);
      if (!playing.size) {
        bus.disconnect();
        signal?.removeEventListener("abort", cancel);
      }
    };
    note.start(now + start);
    note.stop(now + start + duration + 0.02);
  }
}
