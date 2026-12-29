export type NoiseGateLevel = { level: number; open: boolean };
export const noiseGateRange = { min: -70, max: -20 };
type Gate = { context: AudioContext; node?: AudioWorkletNode; gain: GainNode; raw: MediaStreamTrack };

/** The gated/gained tracks in use. The map also keeps each audio graph alive as long as its track. */
const gates = new Map<MediaStreamTrack, Gate>();
const startTimeoutMs = 3000;
let currentMicGain = 1;

function closeGate(track: MediaStreamTrack) {
  const gate = gates.get(track);
  if (!gate) return;
  gates.delete(track);
  gate.context.onstatechange = null;
  if (gate.node) gate.node.port.onmessage = null;
  gate.raw.onended = null;
  gate.raw.stop();
  void gate.context.close().catch(() => {});
}

async function gateTrack(raw: MediaStreamTrack, threshold: number, onLevel?: (level: NoiseGateLevel) => void, inputGainPercent = 100) {
  // The microphone's own rate saves one conversion of the voice; fall back to default rate if rejected.
  const { sampleRate } = raw.getSettings();
  let context: AudioContext;
  try {
    context = new AudioContext({ latencyHint: "interactive", ...(sampleRate ? { sampleRate } : {}) });
  } catch {
    context = new AudioContext({ latencyHint: "interactive" });
  }
  try {
    const started = Promise.all([
      context.audioWorklet.addModule(new URL("call-noise-gate.js", document.baseURI).href), context.resume(),
    ]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([started, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("The noise gate did not start")), startTimeoutMs);
    })]).finally(() => clearTimeout(timer));
    const gain = context.createGain();
    gain.gain.value = Math.max(0, Math.min(2, inputGainPercent / 100));
    const node = new AudioWorkletNode(context, "koala-noise-gate", {
      channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1],
      processorOptions: { threshold, report: Boolean(onLevel) },
    });
    const destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    context.createMediaStreamSource(new MediaStream([raw])).connect(gain).connect(node).connect(destination);
    const track = destination.stream.getAudioTracks()[0];
    gates.set(track, { context, node, gain, raw });
    if (onLevel) node.port.onmessage = ({ data }) => onLevel(data as NoiseGateLevel);
    const stop = track.stop.bind(track);
    track.stop = () => { stop(); closeGate(track); };
    // An unplugged microphone ends the raw track only. Pass that on to whoever sends the gated one.
    raw.onended = () => { track.stop(); track.dispatchEvent(new Event("ended")); };
    let resumeAttempts = 0;
    context.onstatechange = () => {
      if (context.state === "running") {
        resumeAttempts = 0;
        return;
      }
      if (context.state === "closed" || raw.readyState !== "live" || resumeAttempts >= 3) return;
      resumeAttempts++;
      void context.resume().catch(() => {});
    };
    return track;
  } catch (error) {
    void context.close().catch(() => {});
    throw error;
  }
}

/**
 * Puts the noise gate and optional input gain behind the microphone of a captured stream.
 * Stopping the returned track also stops the microphone.
 * If the gate cannot start, the call goes on with the unchanged microphone.
 */
export async function gateMicrophone(stream: MediaStream, threshold: number, onLevel?: (level: NoiseGateLevel) => void, inputGainPercent = 100): Promise<MediaStream> {
  currentMicGain = Math.max(0, Math.min(2, inputGainPercent / 100));
  if (!globalThis.AudioContext) return stream;
  const raw = stream.getAudioTracks()[0];
  if (!raw) return stream;
  try {
    const gated = await gateTrack(raw, threshold, onLevel, inputGainPercent);
    if (raw.readyState === "ended") gated.stop();
    return new MediaStream([gated, ...stream.getVideoTracks()]);
  } catch (error) {
    console.warn("Noise gate failed to start; continuing without gate", error);
    return stream;
  }
}

/** Applies input gain (0..200 %) without enabling the noise gate when gain != 100 %. */
export function gainMicrophone(stream: MediaStream, inputGainPercent: number): MediaStream {
  currentMicGain = Math.max(0, Math.min(2, inputGainPercent / 100));
  if (!globalThis.AudioContext || Math.abs(currentMicGain - 1) < 0.01) return stream;
  const raw = stream.getAudioTracks()[0];
  if (!raw) return stream;
  try {
    const { sampleRate } = raw.getSettings();
    const context = new AudioContext({ latencyHint: "interactive", ...(sampleRate ? { sampleRate } : {}) });
    const gain = context.createGain();
    gain.gain.value = currentMicGain;
    const destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    context.createMediaStreamSource(new MediaStream([raw])).connect(gain).connect(destination);
    const track = destination.stream.getAudioTracks()[0];
    gates.set(track, { context, gain, raw });
    const stop = track.stop.bind(track);
    track.stop = () => { stop(); closeGate(track); };
    raw.onended = () => { track.stop(); track.dispatchEvent(new Event("ended")); };
    void context.resume().catch(() => {});
    return new MediaStream([track, ...stream.getVideoTracks()]);
  } catch {
    return stream;
  }
}

/** Applies a new threshold to every running gate without touching the microphone. */
export function setNoiseGateThreshold(threshold: number) {
  for (const { node } of gates.values()) node?.port.postMessage(threshold);
}

/** Applies a new microphone input gain (0..200 %) to every running mic graph. */
export function setMicInputGain(percent: number) {
  currentMicGain = Math.max(0, Math.min(2, percent / 100));
  for (const { context, gain } of gates.values()) {
    gain.gain.setTargetAtTime(currentMicGain, context.currentTime, 0.015);
  }
}
