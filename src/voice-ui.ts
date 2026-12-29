import { t } from "./i18n";

/**
 * Voice message building blocks shared by the composer (live recording, review) and the timeline:
 * a bar waveform that doubles as a seek slider, and a compact player in the style of Signal or
 * WhatsApp (round play button, waveform, time, speed). The <audio> element stays hidden; it is only
 * the playback engine. Decoding for real peaks happens locally and only after the owner pressed play.
 */

export const waveformBars = 44;
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">${body}</svg>`;
export const voiceIcons = {
  play: svg('<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z"/>'),
  pause: svg('<rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="2.5"/>'),
};

/**
 * Resamples levels to `count` bars between 0.08 and 1. `relative` scales the loudest bar to 1 (finished
 * recordings); otherwise levels are taken as absolute 0–1 values (live meter, so silence stays low).
 */
export function normalizePeaks(values: readonly number[], count = waveformBars, relative = true): number[] {
  if (!values.length) return Array.from({ length: count }, () => 0.18);
  const bars: number[] = [];
  for (let index = 0; index < count; index++) {
    const start = Math.floor((index * values.length) / count);
    const end = Math.max(start + 1, Math.floor(((index + 1) * values.length) / count));
    let peak = 0;
    for (let cursor = start; cursor < end && cursor < values.length; cursor++) peak = Math.max(peak, Math.abs(values[cursor]) || 0);
    bars.push(peak);
  }
  const max = relative ? Math.max(...bars) || 1 : 1;
  return bars.map((value) => Math.max(0.08, Math.min(1, value / max)));
}

/** MSC1767 waveform: integers 0–1024, the format Element and other Matrix clients read. */
export function toMatrixWaveform(levels: readonly number[], count = 64): number[] {
  return normalizePeaks(levels, count).map((value) => Math.round(value * 1024));
}

export function fromMatrixWaveform(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw) || raw.length < 4) return undefined;
  const values = raw.slice(0, 512).map((value) => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1024, value)) : 0));
  return values.some((value) => value > 0) ? values.map((value) => value / 1024) : undefined;
}

/** "0:07", "12:34" (voice messages are short; minutes are not padded). */
export function formatVoiceTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const decodedPeaks = new Map<string, number[]>();

/** Real peaks from the decrypted audio, computed locally once per message and kept in memory. */
export async function decodePeaks(key: string, source: Blob | Uint8Array | string): Promise<number[] | undefined> {
  const cached = decodedPeaks.get(key);
  if (cached) return cached;
  const Decoder = globalThis.OfflineAudioContext;
  if (typeof Decoder === "undefined") return undefined;
  const context = new Decoder(1, 1, 48_000);
  try {
    let raw: ArrayBuffer;
    if (source instanceof Blob) {
      raw = await source.arrayBuffer();
    } else if (source instanceof Uint8Array) {
      raw = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer;
    } else {
      raw = await (await fetch(source)).arrayBuffer();
    }
    const buffer = await context.decodeAudioData(raw);
    const channel = buffer.getChannelData(0);
    const step = Math.max(1, Math.floor(channel.length / (waveformBars * 8)));
    const levels: number[] = [];
    for (let start = 0; start < channel.length; start += step) {
      let sum = 0;
      const end = Math.min(channel.length, start + step);
      for (let index = start; index < end; index++) sum += channel[index] * channel[index];
      levels.push(Math.sqrt(sum / Math.max(1, end - start)));
    }
    const peaks = normalizePeaks(levels);
    if (decodedPeaks.size >= 200) decodedPeaks.delete(decodedPeaks.keys().next().value!);
    decodedPeaks.set(key, peaks);
    return peaks;
  } catch {
    return undefined;
  }
}

export type Waveform = {
  element: HTMLElement;
  setPeaks(peaks: readonly number[], relative?: boolean): void;
  setProgress(ratio: number): void;
};

/** Bar waveform; with `onSeek` it is a keyboard- and pointer-operable slider. */
export function createWaveform(peaks: readonly number[], onSeek?: (ratio: number) => void, label = t("voice.seek")): Waveform {
  const element = document.createElement("div");
  element.className = "voice-wave";
  const bars: HTMLSpanElement[] = [];
  let played = -1;
  let ratio = 0;
  const setPeaks = (values: readonly number[], relative = true) => {
    const normalized = normalizePeaks(values, waveformBars, relative);
    if (bars.length !== normalized.length) {
      bars.length = 0;
      element.replaceChildren(...normalized.map(() => {
        const bar = document.createElement("span");
        bars.push(bar);
        return bar;
      }));
      played = -1;
    }
    normalized.forEach((value, index) => { bars[index].style.setProperty("--h", value.toFixed(3)); });
    setProgress(ratio);
  };
  const setProgress = (next: number) => {
    ratio = Math.max(0, Math.min(1, next));
    const count = Math.round(ratio * bars.length);
    if (count !== played) {
      for (let index = 0; index < bars.length; index++) bars[index].classList.toggle("played", index < count);
      played = count;
    }
    if (onSeek) element.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  };
  if (onSeek) {
    element.tabIndex = 0;
    element.setAttribute("role", "slider");
    element.setAttribute("aria-label", label);
    element.setAttribute("aria-valuemin", "0");
    element.setAttribute("aria-valuemax", "100");
    const seekAt = (clientX: number) => {
      const rect = element.getBoundingClientRect();
      onSeek(Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))));
    };
    element.addEventListener("pointerdown", (event) => {
      element.setPointerCapture(event.pointerId);
      seekAt(event.clientX);
      const move = (moveEvent: PointerEvent) => seekAt(moveEvent.clientX);
      const stopMove = () => {
        element.removeEventListener("pointermove", move);
        element.removeEventListener("pointerup", stopMove);
        element.removeEventListener("pointercancel", stopMove);
      };
      element.addEventListener("pointermove", move);
      element.addEventListener("pointerup", stopMove, { once: true });
      element.addEventListener("pointercancel", stopMove, { once: true });
    });
    element.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowRight" ? 0.05 : event.key === "ArrowLeft" ? -0.05 : 0;
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        onSeek(event.key === "Home" ? 0 : 1);
      } else if (step) {
        event.preventDefault();
        onSeek(ratio + step);
      }
    });
  }
  setPeaks(peaks);
  return { element, setPeaks, setProgress };
}

export type VoicePlayerOptions = {
  key: string;
  durationMs?: number;
  waveform?: readonly number[];
  disabled?: boolean;
  initialTime?: number;
  /** Provides an object URL for the decrypted audio; called on first play or seek. */
  load: () => Promise<string | undefined>;
  /** Optional direct Blob accessor so waveform decoding avoids `fetch(blob:)` under strict CSP. */
  getBlob?: () => Blob | undefined;
  onTime?: (seconds: number) => void;
  onEnded?: () => void;
};

export type VoicePlayer = { element: HTMLElement; audio: HTMLAudioElement; tools: HTMLElement; stop(): void };

let playing: HTMLAudioElement | undefined;

export function stopAllVoicePlayback() {
  if (playing) {
    playing.pause();
    playing = undefined;
  }
  decodedPeaks.clear();
}

export function createVoicePlayer(options: VoicePlayerOptions): VoicePlayer {
  const element = document.createElement("div");
  element.className = "voice-player";
  element.dataset.state = "idle";
  const audio = document.createElement("audio");
  audio.preload = "none";
  audio.hidden = true;
  const play = document.createElement("button");
  play.type = "button";
  play.className = "voice-play";
  play.disabled = Boolean(options.disabled);
  const setPlayLabel = (isPlaying: boolean) => {
    play.innerHTML = isPlaying ? voiceIcons.pause : voiceIcons.play;
    const label = isPlaying ? t("timeline.pauseAudio") : t("timeline.playAudio");
    play.setAttribute("aria-label", label);
    play.title = label;
    play.setAttribute("aria-pressed", String(isPlaying));
    element.dataset.state = isPlaying ? "playing" : audio.currentTime > 0 && !audio.ended ? "paused" : "idle";
  };
  const main = document.createElement("div");
  main.className = "voice-main";
  let durationSeconds = (options.durationMs ?? 0) / 1000;
  const time = document.createElement("span");
  time.className = "voice-duration";
  const renderTime = () => {
    const current = audio.currentTime || 0;
    const showElapsed = element.dataset.state !== "idle" && current > 0;
    time.textContent = showElapsed ? formatVoiceTime(current) : durationSeconds ? formatVoiceTime(durationSeconds) : t("timeline.audioLabel");
  };
  const ensureLoaded = async (): Promise<boolean> => {
    if (audio.src) return true;
    play.disabled = true;
    element.dataset.loading = "true";
    try {
      const url = await options.load();
      if (!url) return false;
      audio.src = url;
      if (!options.waveform?.length) {
        const blob = options.getBlob?.();
        if (blob) void decodePeaks(options.key, blob).then((peaks) => { if (peaks) wave.setPeaks(peaks); });
      }
      if (options.initialTime && Number.isFinite(options.initialTime)) audio.currentTime = options.initialTime;
      return true;
    } finally {
      play.disabled = Boolean(options.disabled);
      delete element.dataset.loading;
    }
  };
  const seek = async (ratio: number) => {
    if (!await ensureLoaded()) return;
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationSeconds;
    if (total > 0) audio.currentTime = ratio * total;
    wave.setProgress(ratio);
    renderTime();
  };
  const wave = createWaveform(options.waveform?.length ? options.waveform : [], (ratio) => void seek(ratio));
  if (!options.waveform?.length) wave.element.classList.add("placeholder");
  const meta = document.createElement("div");
  meta.className = "voice-meta";
  const speeds = [1, 1.5, 2];
  let speedIndex = 0;
  const speed = document.createElement("button");
  speed.type = "button";
  speed.className = "voice-speed";
  speed.textContent = "1×";
  speed.title = t("timeline.playbackSpeed");
  speed.setAttribute("aria-label", t("timeline.playbackSpeed"));
  speed.onclick = () => {
    speedIndex = (speedIndex + 1) % speeds.length;
    audio.playbackRate = speeds[speedIndex];
    speed.textContent = `${speeds[speedIndex]}×`;
  };
  const tools = document.createElement("div");
  tools.className = "voice-tools";
  meta.append(time, speed, tools);
  main.append(wave.element, meta);
  element.append(play, main, audio);

  let frame = 0;
  const tick = () => {
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationSeconds;
    if (total > 0) wave.setProgress(audio.currentTime / total);
    renderTime();
    if (!audio.paused) frame = requestAnimationFrame(tick);
  };
  audio.onloadedmetadata = () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) durationSeconds = audio.duration;
    renderTime();
  };
  audio.onplay = () => {
    if (playing && playing !== audio) playing.pause();
    playing = audio;
    setPlayLabel(true);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  };
  audio.onpause = () => {
    cancelAnimationFrame(frame);
    setPlayLabel(false);
    tick();
  };
  audio.ontimeupdate = () => { if (audio.currentTime > 0) options.onTime?.(audio.currentTime); };
  audio.onended = () => {
    cancelAnimationFrame(frame);
    audio.currentTime = 0;
    wave.setProgress(0);
    setPlayLabel(false);
    renderTime();
    options.onEnded?.();
  };
  play.onclick = async () => {
    if (audio.src && !audio.paused) {
      audio.pause();
      return;
    }
    if (!await ensureLoaded()) return;
    void audio.play().catch(() => {});
  };
  setPlayLabel(false);
  renderTime();
  return {
    element, audio, tools,
    stop() {
      audio.pause();
      cancelAnimationFrame(frame);
    },
  };
}
