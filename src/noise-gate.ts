export type NoiseGateLevel = { level: number; open: boolean };
export const noiseGateRange = { min: -70, max: -20 };
type Gate = { context: AudioContext; node: AudioWorkletNode; raw: MediaStreamTrack };

/** The gated tracks in use. The map also keeps each audio graph alive as long as its track. */
const gates = new Map<MediaStreamTrack, Gate>();
const startTimeoutMs = 3000;

function closeGate(track: MediaStreamTrack) {
  const gate = gates.get(track);
  if (!gate) return;
  gates.delete(track);
  gate.context.onstatechange = null;
  gate.node.port.onmessage = null;
  gate.raw.onended = null;
  gate.raw.stop();
  void gate.context.close().catch(() => {});
}

async function gateTrack(raw: MediaStreamTrack, threshold: number, onLevel?: (level: NoiseGateLevel) => void) {
  // The microphone's own rate saves one conversion of the voice.
  const { sampleRate } = raw.getSettings();
  const context = new AudioContext({ latencyHint: "interactive", ...(sampleRate ? { sampleRate } : {}) });
  try {
    const started = Promise.all([
      context.audioWorklet.addModule(new URL("call-noise-gate.js", document.baseURI).href), context.resume(),
    ]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([started, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("The noise gate did not start")), startTimeoutMs);
    })]).finally(() => clearTimeout(timer));
    const node = new AudioWorkletNode(context, "koala-noise-gate", {
      channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1],
      processorOptions: { threshold, report: Boolean(onLevel) },
    });
    const destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    context.createMediaStreamSource(new MediaStream([raw])).connect(node).connect(destination);
    const track = destination.stream.getAudioTracks()[0];
    gates.set(track, { context, node, raw });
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
 * Puts the noise gate behind the microphone of a captured stream. Stopping the returned track also stops the microphone.
 * If the gate cannot start, the call goes on with the unchanged microphone.
 */
export async function gateMicrophone(stream: MediaStream, threshold: number, onLevel?: (level: NoiseGateLevel) => void): Promise<MediaStream> {
  if (!globalThis.AudioContext) return stream;
  const raw = stream.getAudioTracks()[0];
  if (!raw) return stream;
  try {
    const gated = await gateTrack(raw, threshold, onLevel);
    if (raw.readyState === "ended") gated.stop();
    return new MediaStream([gated, ...stream.getVideoTracks()]);
  } catch {
    return stream;
  }
}

/** Applies a new threshold to every running gate without touching the microphone. */
export function setNoiseGateThreshold(threshold: number) {
  for (const { node } of gates.values()) node.port.postMessage(threshold);
}
