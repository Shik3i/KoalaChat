/** Built-in notification sounds, synthesised locally: no audio files and nothing loaded from the network. */
type Note = [frequency: number, start: number, duration: number];
type Sound = { wave: OscillatorType; notes: Note[] };

const library = {
  chime: { wave: "sine", notes: [[784, 0, 0.14], [1046.5, 0.09, 0.2]] },
  classic: { wave: "sine", notes: [[440, 0, 0.15], [554, 0.19, 0.15], [440, 0.38, 0.15], [554, 0.57, 0.15]] },
  ringtone: { wave: "triangle", notes: [[523, 0, 0.14], [659, 0.14, 0.14], [784, 0.28, 0.18], [659, 0.5, 0.16]] },
  accept: { wave: "sine", notes: [[523, 0, 0.09], [659, 0.08, 0.09], [784, 0.16, 0.18]] },
  busy: { wave: "sine", notes: [[425, 0, 0.22], [425, 0.38, 0.22]] },
  hangup: { wave: "triangle", notes: [[659, 0, 0.11], [494, 0.1, 0.13], [392, 0.21, 0.28]] },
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
  mutedSpeakingWarn: { wave: "sine", notes: [[880, 0, 0.055], [660, 0.065, 0.06], [880, 0.17, 0.055], [660, 0.235, 0.08]] },
  join: { wave: "triangle", notes: [[587, 0, 0.08], [784, 0.07, 0.08], [988, 0.14, 0.16]] },
  leave: { wave: "triangle", notes: [[988, 0, 0.08], [784, 0.07, 0.08], [587, 0.14, 0.16]] },
  phoneRetro: { wave: "triangle", notes: [
    [440, 0, 0.06], [480, 0.06, 0.06], [440, 0.12, 0.06], [480, 0.18, 0.06], [440, 0.24, 0.06], [480, 0.3, 0.08],
    [440, 0.56, 0.06], [480, 0.62, 0.06], [440, 0.68, 0.06], [480, 0.74, 0.06], [440, 0.8, 0.06], [480, 0.86, 0.1],
  ] },
  marimbaRing: { wave: "triangle", notes: [
    [523.25, 0, 0.14], [659.25, 0.12, 0.14], [783.99, 0.24, 0.16], [1046.5, 0.38, 0.22],
    [783.99, 0.62, 0.14], [659.25, 0.74, 0.14], [783.99, 0.88, 0.16], [1046.5, 1.04, 0.32],
  ] },
  sunrise: { wave: "sine", notes: [
    [392, 0, 0.24], [493.88, 0.16, 0.24], [587.33, 0.32, 0.26], [783.99, 0.48, 0.34],
    [987.77, 0.68, 0.42], [783.99, 0.96, 0.28], [1174.66, 1.18, 0.52],
  ] },
  crystal: { wave: "sine", notes: [
    [1046.5, 0, 0.26], [1318.5, 0.1, 0.26], [1568, 0.2, 0.32], [2093, 0.34, 0.45],
    [1568, 0.72, 0.24], [1975.5, 0.84, 0.26], [2093, 0.98, 0.55],
  ] },
  retroGame: { wave: "square", notes: [
    [523.25, 0, 0.08], [659.25, 0.09, 0.08], [783.99, 0.18, 0.08], [1046.5, 0.27, 0.14],
    [783.99, 0.44, 0.08], [1046.5, 0.54, 0.24], [659.25, 0.86, 0.08], [783.99, 0.95, 0.08],
    [987.77, 1.04, 0.08], [1318.5, 1.13, 0.26],
  ] },
  lofi: { wave: "sine", notes: [
    [293.66, 0, 0.42], [349.23, 0.03, 0.4], [440, 0.06, 0.42], [523.25, 0.09, 0.44],
    [329.63, 0.54, 0.42], [392, 0.57, 0.42], [493.88, 0.6, 0.44], [587.33, 0.63, 0.48],
    [261.63, 1.1, 0.6], [392, 1.14, 0.58], [493.88, 1.18, 0.62],
  ] },
  pulseBeat: { wave: "triangle", notes: [
    [392, 0, 0.1], [587.33, 0.14, 0.1], [392, 0.32, 0.1], [783.99, 0.46, 0.14],
    [392, 0.72, 0.1], [587.33, 0.86, 0.1], [392, 1.04, 0.1], [987.77, 1.18, 0.22],
  ] },
  nordic: { wave: "sine", notes: [
    [587.33, 0, 0.22], [880, 0.18, 0.3], [783.99, 0.46, 0.2], [659.25, 0.64, 0.28],
    [587.33, 0.96, 0.22], [659.25, 1.14, 0.22], [880, 1.32, 0.48],
  ] },
  digitalRing: { wave: "triangle", notes: [
    [880, 0, 0.06], [1174.66, 0.07, 0.06], [880, 0.14, 0.06], [1174.66, 0.21, 0.06],
    [1318.5, 0.28, 0.14], [987.77, 0.62, 0.06], [1318.5, 0.69, 0.06],
    [987.77, 0.76, 0.06], [1318.5, 0.83, 0.06], [1567.98, 0.9, 0.22],
  ] },
  koalaHop: { wave: "triangle", notes: [
    [523.25, 0, 0.1], [659.25, 0.11, 0.1], [783.99, 0.22, 0.14], [659.25, 0.38, 0.09],
    [880, 0.48, 0.16], [783.99, 0.68, 0.12], [1046.5, 0.82, 0.28],
  ] },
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
  "call", "callAccept", "callBusy", "callEnd", "callMute", "callUnmute", "callMutedSpeaking", "callJoin", "callLeave", "message", "mention", "error",
] as const;
/** Played on the call's audio output at the call volume, not on the notification output. */
export const callSoundEvents: ReadonlySet<SoundEvent> = new Set(
  ["call", "callAccept", "callBusy", "callEnd", "callMute", "callUnmute", "callMutedSpeaking", "callJoin", "callLeave"]);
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
  callMutedSpeaking: { sound: "mutedSpeakingWarn", volume: 75 },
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
let sinkSwitchQueue: Promise<void> = Promise.resolve();

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timeout`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

async function ensureSharedContext(deviceId: string, fallbackToDefault: boolean): Promise<SharedAudio> {
  const run = async (): Promise<SharedAudio> => {
    if (!sharedContext || sharedContext.state === "closed") {
      sharedContext = new AudioContext() as SharedAudio;
      sharedDeviceId = "";
    }
    const ctx = sharedContext;
    if (deviceId !== sharedDeviceId) {
      if (deviceId && !ctx.setSinkId) {
        if (!fallbackToDefault) throw new Error("setSinkId unavailable");
        sharedDeviceId = "";
      } else if (ctx.setSinkId) {
        try {
          await withTimeout(ctx.setSinkId(deviceId), 450, "setSinkId");
          sharedDeviceId = deviceId;
        } catch (error) {
          if (!fallbackToDefault || !deviceId) throw error;
          await withTimeout(ctx.setSinkId(""), 350, "setSinkId-default").catch(() => {});
          sharedDeviceId = "";
        }
      }
    }
    try {
      await withTimeout(ctx.resume(), 450, "resume");
    } catch (error) {
      if (!fallbackToDefault) throw error;
      try { void ctx.close().catch(() => {}); } catch {}
      sharedContext = new AudioContext() as SharedAudio;
      sharedDeviceId = "";
      await withTimeout(sharedContext.resume(), 450, "resume-fresh");
      return sharedContext;
    }
    if (ctx.state === "suspended" && fallbackToDefault) {
      try { void ctx.close().catch(() => {}); } catch {}
      sharedContext = new AudioContext() as SharedAudio;
      sharedDeviceId = "";
      await withTimeout(sharedContext.resume(), 450, "resume-fresh");
      return sharedContext;
    }
    return ctx;
  };
  let result!: SharedAudio;
  let failure: unknown;
  const next = sinkSwitchQueue.then(
    async () => {
      try { result = await run(); } catch (err) { failure = err; }
    },
    async () => {
      try { result = await run(); } catch (err) { failure = err; }
    },
  );
  sinkSwitchQueue = next;
  await next;
  if (failure !== undefined) throw failure;
  return result;
}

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
    const ctx = output ? (output.context as SharedAudio) : await ensureSharedContext(deviceId, fallbackToDefault);
    if (output) await withTimeout(ctx.resume(), 450, "resume");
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
  const context = output ? (output.context as SharedAudio) : await ensureSharedContext(deviceId, fallbackToDefault);
  if (output) await withTimeout(context.resume(), 450, "resume");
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
