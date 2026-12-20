export type CallVoiceTrack = { id: string; track: MediaStreamTrack };

type Meter = {
  track: MediaStreamTrack;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  floor: number;
  hits: number;
  until: number;
};

const holdMs = 360;
const intervalMs = 40;
const minimumLevel = 0.006;

/** Samples only the microphone tracks attributed by the call managers. The graph has no audible output. */
export class KoalaCallActivity {
  private context?: AudioContext;
  private readonly meters = new Map<string, Meter>();
  private readonly sample = new Float32Array(1024);
  private timer?: ReturnType<typeof setInterval>;
  private published = new Set<string>();

  constructor(private readonly deliver: (speakers: ReadonlySet<string>) => void) {}
  get localSpeaking() { return this.published.has("self"); }

  set(tracks: CallVoiceTrack[]) {
    const active = new Map(tracks.filter(({ track }) => track.readyState === "live" && track.enabled).map(({ id, track }) => [id, track]));
    for (const [id, meter] of this.meters) {
      if (active.get(id) === meter.track) continue;
      meter.source.disconnect();
      this.meters.delete(id);
    }
    if (!active.size || typeof AudioContext === "undefined") {
      this.stop();
      return;
    }
    try {
      const context = this.context ??= new AudioContext();
      for (const [id, track] of active) {
        if (this.meters.has(id)) continue;
        const source = context.createMediaStreamSource(new MediaStream([track]));
        const analyser = context.createAnalyser();
        analyser.fftSize = this.sample.length;
        source.connect(analyser);
        this.meters.set(id, { track, source, analyser, floor: 0, hits: 0, until: 0 });
      }
      if (context.state === "suspended") void context.resume().catch(() => {});
      this.timer ??= setInterval(() => this.read(), intervalMs);
      this.publish(new Set([...this.published].filter((id) => {
        const meter = this.meters.get(id);
        return meter && !meter.track.muted && meter.until > performance.now();
      })));
    } catch {
      this.stop();
    }
  }

  private publish(speakers: Set<string>) {
    if (speakers.size === this.published.size && [...speakers].every((id) => this.published.has(id))) return;
    this.published = speakers;
    this.deliver(speakers);
  }

  private read() {
    const now = performance.now();
    const speakers = new Set<string>();
    for (const [id, meter] of this.meters) {
      const { track } = meter;
      if (track.muted || !track.enabled || track.readyState !== "live" || this.context?.state !== "running") {
        meter.hits = meter.until = 0;
        continue;
      }
      meter.analyser.getFloatTimeDomainData(this.sample);
      let sum = 0;
      for (const sample of this.sample) sum += sample * sample;
      const level = Math.sqrt(sum / this.sample.length);
      if (level >= Math.max(minimumLevel, meter.floor * 3)) {
        if (++meter.hits >= 2) meter.until = now + holdMs;
      } else {
        meter.hits = 0;
        if (now >= meter.until) meter.floor = meter.floor * 0.9 + level * 0.1;
      }
      if (meter.until > now) speakers.add(id);
    }
    this.publish(speakers);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const { source } of this.meters.values()) source.disconnect();
    this.meters.clear();
    void this.context?.close().catch(() => {});
    this.context = undefined;
    this.sample.fill(0);
    this.publish(new Set());
  }
}
