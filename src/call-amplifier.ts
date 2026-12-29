type SinkContext = AudioContext & { setSinkId?(deviceId: string): Promise<void> };

export type CallPlaybackOptions = {
  factor: number;
  deviceId: string;
  compression: boolean;
  clarity: boolean;
};

const curveScale = 12;
const peakLevel = 0.9;
const fadeSeconds = 0.008;
const settledMs = 60;
const peakCurve = Float32Array.from({ length: 8193 }, (_, index) => {
  const sample = (index / 4096 - 1) * curveScale;
  const magnitude = Math.abs(sample);
  return magnitude <= peakLevel ? sample : Math.sign(sample) * (peakLevel + 0.07 * Math.tanh((magnitude - peakLevel) / 0.07));
});

/** Starts from the value in use, wherever the audio thread is. A linear ramp from a slightly old time would jump and click. */
function ramp(param: AudioParam, value: number, at: number) {
  param.setTargetAtTime(value, at, fadeSeconds);
}

type Source = { node: MediaStreamAudioSourceNode; voice: GainNode; plain: GainNode; userGain: GainNode; speech: boolean; userId?: string };

let globalDeafened = false;

class CallPlayback {
  private readonly context = new AudioContext() as SinkContext;
  private readonly sources = new Map<MediaStreamTrack, Source>();
  private readonly disconnectTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly voice = this.context.createGain();
  private readonly mix = this.context.createGain();
  private readonly boost = this.context.createGain();
  private readonly deafenGain = this.context.createGain();
  private readonly output = this.context.createGain();
  private readonly callTones = this.context.createGain();
  private readonly clarityDry = this.context.createGain();
  private readonly clarityWet = this.context.createGain();
  private readonly compressorDry = this.context.createGain();
  private readonly compressorWet = this.context.createGain();
  private readonly clearVoice = this.context.createGain();
  private readonly limiterInput = this.context.createGain();
  private limiterSettled = false;
  private compressorReady = false;
  private compressorLoad?: Promise<void>;
  private options?: CallPlaybackOptions;
  private routeChanged: (managed: boolean) => void = () => {};
  private resume?: Promise<void>;
  private managed = false;
  private toneTailUntil = 0;
  private retireTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    const filter = this.context.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 80;
    filter.Q.value = Math.SQRT1_2;
    this.voice.connect(this.clarityDry).connect(this.clearVoice);
    this.clarityWet.gain.value = 0;
    this.voice.connect(filter).connect(this.clarityWet).connect(this.clearVoice);
    this.clearVoice.connect(this.compressorDry).connect(this.mix);
    this.compressorWet.gain.value = 0;
    this.compressorWet.connect(this.mix);
    const ceiling = this.context.createWaveShaper();
    ceiling.curve = peakCurve;
    ceiling.oversample = "2x";
    this.mix.connect(this.boost).connect(this.limiterInput);
    // Keep `output` as the single node connected to destination; deafenGain silences call audio
    // while callTones remain audible when muted/deafened.
    this.deafenGain.gain.value = globalDeafened ? 0 : 1;
    ceiling.connect(this.deafenGain).connect(this.output).connect(this.context.destination);
    this.callTones.gain.value = 1;
    this.callTones.connect(this.output);
    void this.loadLimiter(ceiling);
    this.output.gain.value = 0;
    this.context.onstatechange = () => this.route();
  }

  /** The limiter keeps every peak in the linear part of the curve. The curve alone is the fallback. */
  private async loadLimiter(ceiling: AudioNode) {
    try {
      await this.context.audioWorklet.addModule(new URL("call-limiter.js", document.baseURI).href);
      if (this.context.state === "closed") return;
      const node = new AudioWorkletNode(this.context, "koala-call-limiter", {
        processorOptions: { ceiling: peakLevel / curveScale },
      });
      this.limiterInput.connect(node).connect(ceiling);
    } catch {
      this.limiterInput.connect(ceiling);
    }
    this.limiterSettled = true;
    this.route();
  }

  private userVolumes: Record<string, number> = {};
  private userMuted = new Set<string>();
  private trackUsers = new Map<MediaStreamTrack, string>();

  setDeafened(deafened: boolean) {
    globalDeafened = deafened;
    ramp(this.deafenGain.gain, deafened ? 0 : 1, this.context.currentTime);
  }

  setUserMix(volumes: Record<string, number>, muted: ReadonlyArray<string>, trackUsers?: Map<MediaStreamTrack, string>) {
    this.userVolumes = volumes;
    this.userMuted = new Set(muted);
    if (trackUsers) this.trackUsers = trackUsers;
    const now = this.context.currentTime;
    for (const [track, input] of this.sources) {
      const uid = this.trackUsers.get(track) ?? input.userId;
      input.userId = uid;
      const isMuted = uid ? this.userMuted.has(uid) : false;
      const percent = uid && typeof this.userVolumes[uid] === "number" ? this.userVolumes[uid] : 100;
      const gain = isMuted ? 0 : Math.max(0, Math.min(3, percent / 100));
      ramp(input.userGain.gain, gain, now);
    }
  }

  private route() {
    const managed = this.context.state === "running" && this.sources.size > 0 && this.limiterSettled;
    // Keep the native element available while the context starts. Silence it before connecting the graph.
    if (!managed && this.managed) ramp(this.output.gain, 0, this.context.currentTime);
    this.routeChanged(managed);
    if (managed && !this.managed) ramp(this.output.gain, 1, this.context.currentTime);
    this.managed = managed;
    return managed;
  }

  toneOutput() { return this.managed ? this.callTones : undefined; }

  /** Keeps the destination alive briefly after call sources stop so a hang-up/busy tone finishes cleanly. */
  holdToneTail(ms: number) {
    this.toneTailUntil = Math.max(this.toneTailUntil, Date.now() + ms);
  }

  /** Stops call media immediately; closes the AudioContext immediately unless a tone tail is still playing. */
  retire(): boolean {
    if (this.retireTimer !== undefined) { clearTimeout(this.retireTimer); this.retireTimer = undefined; }
    const remaining = this.managed ? this.toneTailUntil - Date.now() : 0;
    this.context.onstatechange = null;
    for (const timer of this.disconnectTimers) clearTimeout(timer);
    this.disconnectTimers.clear();
    for (const { node, userGain, voice, plain } of this.sources.values()) {
      node.disconnect();
      userGain.disconnect();
      voice.disconnect();
      plain.disconnect();
    }
    this.sources.clear();
    this.trackUsers.clear();
    this.deafenGain.gain.value = 0;
    this.managed = false;
    this.routeChanged(false);
    if (remaining > 0) {
      // Keep `this.output` → `context.destination` active so `callTones` finishes cleanly on the headset.
      this.retireTimer = setTimeout(() => {
        this.retireTimer = undefined;
        this.output.gain.value = 0;
        this.output.disconnect();
        void this.context.close().catch(() => {});
      }, remaining + 80);
      return true;
    }
    this.output.gain.value = 0;
    this.output.disconnect();
    void this.context.close().catch(() => {});
    return false;
  }

  private setCompression(active: boolean) {
    const { audioWorklet, currentTime } = this.context;
    if (active && audioWorklet && !this.compressorLoad) {
      const url = new URL("call-speech-compressor.js", document.baseURI).href;
      this.compressorLoad = audioWorklet.addModule(url).then(() => {
        if (this.context.state === "closed") return;
        const node = new AudioWorkletNode(this.context, "koala-call-speech-compressor");
        this.clearVoice.connect(node).connect(this.compressorWet);
        this.compressorReady = true;
        this.setCompression(Boolean(this.options?.compression));
      }).catch(() => { this.compressorLoad = undefined; });
    }
    const wet = active && this.compressorReady;
    ramp(this.compressorDry.gain, Number(!wet), currentTime);
    ramp(this.compressorWet.gain, Number(wet), currentTime);
  }

  set(stream: MediaStream, voiceTracks: MediaStreamTrack[], options: CallPlaybackOptions, onRoute: (managed: boolean) => void) {
    this.routeChanged = onRoute;
    const current = new Set(stream.getAudioTracks().filter((track) => track.readyState === "live"));
    const voice = new Set(voiceTracks);
    const now = this.context.currentTime;
    for (const [track, input] of this.sources) {
      if (current.has(track)) continue;
      this.sources.delete(track);
      this.trackUsers.delete(track);
      ramp(input.voice.gain, 0, now);
      ramp(input.plain.gain, 0, now);
      const timer = setTimeout(() => {
        this.disconnectTimers.delete(timer);
        if (this.context.state === "closed") return;
        input.node.disconnect();
        input.userGain.disconnect();
        input.voice.disconnect();
        input.plain.disconnect();
      }, settledMs);
      this.disconnectTimers.add(timer);
    }
    for (const track of current) {
      const speech = voice.has(track);
      const known = this.sources.get(track);
      if (known) {
        // A short reconnect takes the voice role away for a moment. Fade between the paths and keep the source running.
        if (known.speech !== speech) {
          known.speech = speech;
          ramp(known.voice.gain, Number(speech), now);
          ramp(known.plain.gain, Number(!speech), now);
        }
        continue;
      }
      // MediaStreamAudioSourceNode reads one track. Give it exactly one and reconcile on every subscription change.
      let node: MediaStreamAudioSourceNode;
      try {
        node = this.context.createMediaStreamSource(new MediaStream([track]));
      } catch {
        continue;
      }
      const uid = this.trackUsers.get(track);
      const userGain = this.context.createGain();
      const isMuted = uid ? this.userMuted.has(uid) : false;
      const percent = uid && typeof this.userVolumes[uid] === "number" ? this.userVolumes[uid] : 100;
      userGain.gain.value = isMuted ? 0 : Math.max(0, Math.min(3, percent / 100));
      const input: Source = { node, voice: this.context.createGain(), plain: this.context.createGain(), userGain, speech, userId: uid };
      input.voice.gain.value = input.plain.gain.value = 0;
      node.connect(userGain);
      userGain.connect(input.voice).connect(this.voice);
      userGain.connect(input.plain).connect(this.mix);
      ramp(speech ? input.voice.gain : input.plain.gain, 1, now);
      this.sources.set(track, input);
    }

    const previous = this.options;
    const set = (param: AudioParam, value: number) => previous ? ramp(param, value, now) : param.value = value;
    if (previous?.factor !== options.factor) set(this.boost.gain, options.factor / curveScale);
    if (previous?.clarity !== options.clarity) {
      set(this.clarityDry.gain, Number(!options.clarity));
      set(this.clarityWet.gain, Number(options.clarity));
    }
    if (previous?.compression !== options.compression) this.setCompression(options.compression);
    this.options = options;
    if (options.deviceId !== (previous?.deviceId ?? "") && this.context.setSinkId) {
      void this.context.setSinkId(options.deviceId).catch(() => {
        if (this.options?.deviceId === options.deviceId) void this.context.setSinkId?.("").catch(() => {});
      });
    }
    if (this.context.state === "suspended" && !this.resume) {
      this.resume = this.context.resume().catch(() => {}).finally(() => { this.resume = undefined; });
    }
    return this.route();
  }

  stop() {
    if (this.retireTimer !== undefined) { clearTimeout(this.retireTimer); this.retireTimer = undefined; }
    this.context.onstatechange = null;
    for (const timer of this.disconnectTimers) clearTimeout(timer);
    this.disconnectTimers.clear();
    this.output.gain.value = 0;
    this.output.disconnect();
    for (const { node, userGain, voice, plain } of this.sources.values()) {
      node.disconnect();
      userGain.disconnect();
      voice.disconnect();
      plain.disconnect();
    }
    this.sources.clear();
    this.trackUsers.clear();
    this.managed = false;
    this.routeChanged(false);
    void this.context.close().catch(() => {});
  }
}

let playback: CallPlayback | undefined;
const retiringPlaybacks = new Set<CallPlayback>();

export function callToneOutput() { return playback?.toneOutput(); }

export function holdCallToneTail(ms = 1200) {
  playback?.holdToneTail(ms);
}

export function setCallDeafened(deafened: boolean) {
  globalDeafened = deafened;
  playback?.setDeafened(deafened);
}

export function isCallDeafened() {
  return globalDeafened;
}

export function setCallUserMix(volumes: Record<string, number>, muted: ReadonlyArray<string>, trackUsers?: Map<MediaStreamTrack, string>) {
  playback?.setUserMix(volumes, muted, trackUsers);
}

export function syncCallPlayback(stream: MediaStream, voice: MediaStreamTrack[], options: CallPlaybackOptions,
  onRoute: (managed: boolean) => void) {
  if (!globalThis.AudioContext) { onRoute(false); return false; }
  for (const retiring of retiringPlaybacks) retiring.stop();
  retiringPlaybacks.clear();
  try {
    playback ??= new CallPlayback();
    return playback.set(stream, voice, options, onRoute);
  } catch {
    stopAmplifier();
    onRoute(false);
    return false;
  }
}

export function stopAmplifier() {
  if (!playback) return;
  const active = playback;
  playback = undefined;
  if (active.retire()) {
    retiringPlaybacks.add(active);
    setTimeout(() => { retiringPlaybacks.delete(active); }, 2_000);
  }
}
