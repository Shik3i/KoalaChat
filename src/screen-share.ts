/** How a screen is captured for calls: sharp text or smooth motion, and whether its sound goes along. */
export type ScreenShareMode = "detail" | "motion";

let mode: ScreenShareMode = "detail";
let withAudio = false;
const liveTracks = new Set<MediaStreamTrack>();

const frameRates: Record<ScreenShareMode, { ideal: number; max: number }> = {
  detail: { ideal: 15, max: 30 },
  motion: { ideal: 30, max: 60 },
};

function applyMode(track: MediaStreamTrack) {
  track.contentHint = mode;
  void track.applyConstraints({ frameRate: frameRates[mode] }).catch(() => {});
}

/** Takes the user's choice; a screen shared right now switches to the new mode at once. */
export function setScreenShareOptions(options: { mode: ScreenShareMode; audio: boolean }) {
  withAudio = options.audio;
  if (mode === options.mode) return;
  mode = options.mode;
  for (const track of liveTracks) {
    if (track.readyState === "live") applyMode(track);
    else liveTracks.delete(track);
  }
}

/**
 * Asks for a screen or window. Sound is only requested where the call can carry a second audio track
 * (`audio`), and only when the user turned it on; it leaves out KoalaChat's own playback, so the other
 * side does not hear itself.
 */
export async function captureScreen(audio: boolean): Promise<MediaStream> {
  const wantAudio = audio && withAudio;
  const display = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: frameRates[mode] },
    audio: wantAudio
      ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true } as MediaTrackConstraints
      : false,
    ...(wantAudio ? { systemAudio: "include" } : {}),
  } as DisplayMediaStreamOptions);
  for (const track of display.getVideoTracks()) {
    applyMode(track);
    liveTracks.add(track);
    track.addEventListener("ended", () => liveTracks.delete(track), { once: true });
  }
  return display;
}

export function parseScreenShareMode(value: unknown): ScreenShareMode {
  return value === "motion" ? "motion" : "detail";
}
