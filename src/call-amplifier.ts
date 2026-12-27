type SinkContext = AudioContext & { setSinkId?(deviceId: string): Promise<void> };

export type CallPlaybackOptions = {
  factor: number;
  deviceId: string;
  compression: boolean;
  clarity: boolean;
};

const curveScale = 12;
const peakCurve = Float32Array.from({ length: 8193 }, (_, index) => {
  const sample = (index / 4096 - 1) * curveScale;
  const magnitude = Math.abs(sample);
  return magnitude <= 0.74 ? sample : Math.sign(sample) * (0.74 + 0.22 * Math.tanh((magnitude - 0.74) / 0.22));
});

function ramp(param: AudioParam, value: number, at: number) {
  param.cancelAndHoldAtTime(at);
  param.linearRampToValueAtTime(value, at + 0.025);
}

class CallPlayback {
  private readonly context = new AudioContext() as SinkContext;
  private readonly sources = new Map<MediaStreamTrack, { node: MediaStreamAudioSourceNode; speech: boolean }>();
  private readonly voice = this.context.createGain();
  private readonly mix = this.context.createGain();
  private readonly boost = this.context.createGain();
  private readonly output = this.context.createGain();
  private readonly callTones = this.context.createGain();
  private readonly clarityDry = this.context.createGain();
  private readonly clarityWet = this.context.createGain();
  private readonly compressorDry = this.context.createGain();
  private readonly compressorWet = this.context.createGain();
  private readonly clearVoice = this.context.createGain();
  private compressorReady = false;
  private compressorLoad?: Promise<void>;
  private options?: CallPlaybackOptions;
  private routeChanged: (managed: boolean) => void = () => {};
  private resume?: Promise<void>;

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
    this.mix.connect(this.boost).connect(ceiling).connect(this.output).connect(this.context.destination);
    this.callTones.gain.value = 1 / curveScale;
    this.callTones.connect(ceiling);
    this.output.gain.value = 0;
    this.context.onstatechange = () => this.route();
  }

  private route() {
    const managed = this.context.state === "running" && this.sources.size > 0;
    // Keep the native element available while the context starts. Silence it before connecting the graph.
    if (!managed) this.output.gain.value = 0;
    this.routeChanged(managed);
    if (managed) this.output.gain.value = 1;
    return managed;
  }

  toneOutput() { return this.context.state === "running" && this.sources.size ? this.callTones : undefined; }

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
    for (const [track, input] of this.sources) {
      if (current.has(track) && voice.has(track) === input.speech) continue;
      input.node.disconnect();
      this.sources.delete(track);
    }
    for (const track of current) {
      if (this.sources.has(track)) continue;
      // MediaStreamAudioSourceNode reads one track. Give it exactly one and reconcile on every subscription change.
      const node = this.context.createMediaStreamSource(new MediaStream([track]));
      const speech = voice.has(track);
      node.connect(speech ? this.voice : this.mix);
      this.sources.set(track, { node, speech });
    }

    const previous = this.options;
    const now = this.context.currentTime;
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
    this.context.onstatechange = null;
    this.output.gain.value = 0;
    this.output.disconnect();
    for (const { node } of this.sources.values()) node.disconnect();
    this.sources.clear();
    this.routeChanged(false);
    void this.context.close().catch(() => {});
  }
}

let playback: CallPlayback | undefined;

export function callToneOutput() { return playback?.toneOutput(); }

export function syncCallPlayback(stream: MediaStream, voice: MediaStreamTrack[], options: CallPlaybackOptions,
  onRoute: (managed: boolean) => void) {
  if (!globalThis.AudioContext) { onRoute(false); return false; }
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
  playback?.stop();
  playback = undefined;
}
