type CallPose = "speaking" | "listening";
type Meter = { source: MediaStreamAudioSourceNode; analyser: AnalyserNode; local: boolean };
const holdMs = 420;

/** Reads the call's existing tracks into a local scratch buffer through a graph with no audio output. */
export class KoalaCallActivity {
  private context?: AudioContext;
  private readonly meters = new Map<MediaStreamTrack, Meter>();
  private readonly sample = new Float32Array(512);
  private timer?: ReturnType<typeof setInterval>;
  private localUntil = 0;
  private remoteUntil = 0;

  constructor(private readonly deliver: (pose: CallPose) => void) {}

  set(local: MediaStreamTrack[], remote: MediaStreamTrack[]) {
    const active = (track: MediaStreamTrack) => track.readyState === "live" && track.enabled;
    const mine = new Set(local.filter(active));
    const current = new Set([...mine, ...remote.filter(active)]);
    for (const [track, meter] of this.meters) {
      if (current.has(track) && mine.has(track) === meter.local) continue;
      meter.source.disconnect();
      this.meters.delete(track);
    }
    if (mine.size === 0) this.localUntil = 0;
    if (!current.size || typeof AudioContext === "undefined") {
      this.stop();
      this.deliver(mine.size ? "speaking" : "listening");
      return;
    }
    try {
      const context = this.context ??= new AudioContext();
      for (const track of current) {
        if (this.meters.has(track)) continue;
        const source = context.createMediaStreamSource(new MediaStream([track]));
        const analyser = context.createAnalyser();
        analyser.fftSize = this.sample.length;
        source.connect(analyser);
        this.meters.set(track, { source, analyser, local: mine.has(track) });
      }
      if (context.state === "suspended") void context.resume().catch(() => {});
      this.timer ??= setInterval(() => this.read(), 140);
      this.read();
    } catch {
      this.stop();
      this.deliver(mine.size ? "speaking" : "listening");
    }
  }

  private read() {
    const now = performance.now();
    let micActive = false;
    for (const [track, meter] of this.meters) {
      if (track.muted || !track.enabled || track.readyState !== "live") continue;
      if (meter.local) micActive = true;
      if (this.context?.state !== "running") continue;
      meter.analyser.getFloatTimeDomainData(this.sample);
      let sum = 0;
      for (const sample of this.sample) sum += sample * sample;
      if (sum / this.sample.length < (meter.local ? .00016 : .00009)) continue;
      if (meter.local) this.localUntil = now + holdMs;
      else this.remoteUntil = now + holdMs;
    }
    this.deliver(micActive && (now < this.localUntil || now >= this.remoteUntil) ? "speaking" : "listening");
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const { source } of this.meters.values()) source.disconnect();
    this.meters.clear();
    void this.context?.close().catch(() => {});
    this.context = undefined;
    this.localUntil = this.remoteUntil = 0;
    this.sample.fill(0);
  }
}
