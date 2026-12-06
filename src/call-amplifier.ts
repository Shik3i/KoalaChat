/**
 * An audio element stops at 100 %. For more, the call audio runs through a gain stage instead and the
 * element itself stays silent (it still has to play, or the browser never starts the stream).
 */
type SinkContext = AudioContext & { setSinkId?(deviceId: string): Promise<void> };

let context: SinkContext | undefined;
let gain: GainNode | undefined;
let source: MediaStreamAudioSourceNode | undefined;
let attached: MediaStream | undefined;
let sink = "";

export function amplifyCallAudio(stream: MediaStream, factor: number, deviceId: string) {
  if (!globalThis.AudioContext) return;
  if (!context || attached !== stream) {
    stopAmplifier();
    context = new AudioContext() as SinkContext;
    gain = context.createGain();
    source = context.createMediaStreamSource(stream);
    source.connect(gain).connect(context.destination);
    attached = stream;
    sink = "";
  }
  gain!.gain.value = factor;
  if (deviceId !== sink && context.setSinkId) {
    sink = deviceId;
    void context.setSinkId(deviceId).catch(() => { void context?.setSinkId?.("").catch(() => {}); });
  }
  if (context.state === "suspended") void context.resume().catch(() => {});
}

export function stopAmplifier() {
  source?.disconnect();
  gain?.disconnect();
  if (context) void context.close().catch(() => {});
  context = undefined; gain = undefined; source = undefined; attached = undefined;
}
