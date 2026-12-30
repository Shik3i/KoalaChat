/**
 * F-46: audio side of the call transcript, kept free of DOM and Web Audio so it can be tested in Node.
 * Each call track is downsampled to 16 kHz mono, cut into speech sections by an energy VAD and encoded as WAV
 * for whisper.cpp. Silence never reaches Whisper, because it invents text for it.
 */

export const speechRate = 16_000;
const frameSamples = speechRate / 50; // 20 ms

/** Turns blocks of float samples at any capture rate into 16 kHz, carrying the remainder between blocks. */
import { HannSincDownsampler } from "./whisper-stream";

/**
 * Downsamples arbitrary microphone/WebRTC capture rates to 16 kHz mono using a 15-tap
 * Hann-windowed sinc FIR lowpass filter (-3 dB at ~7.5 kHz, #99) instead of the legacy
 * triangular box filter.
 */
export class Downsampler {
  private readonly fir: HannSincDownsampler;

  constructor(private readonly inputRate: number) {
    if (!Number.isFinite(inputRate) || inputRate < speechRate) throw new RangeError("inputRate");
    this.fir = new HannSincDownsampler(inputRate, speechRate, 31);
  }

  push(input: Float32Array): Float32Array {
    return this.fir.process(input);
  }
}

/** 16-bit PCM mono WAV at 16 kHz, the format the Whisper extension accepts on stdin. */
export function encodeWav(samples: Float32Array, rate = speechRate): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  for (const [offset, label] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) {
    for (let i = 0; i < label.length; i++) bytes[offset + i] = label.charCodeAt(i);
  }
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return bytes;
}

export type SegmenterOptions = {
  /** Pause that ends a section. Longer than for live captions, so sentences stay whole. */
  pauseMs: number;
  /** After this length a shorter pause is enough to end the section. */
  softMaxMs: number;
  softPauseMs: number;
  /** Hard limit; Whisper works on 30-second windows. */
  maxMs: number;
  /** Audio kept before the first loud frame, so word beginnings are not cut. */
  prerollMs: number;
  /** Sections with less speech than this are dropped (coughs, clicks). */
  minSpeechMs: number;
  /** RMS a frame needs at least to count as speech. */
  minLevel: number;
  /** Multiplier over the rolling noise floor; lower values catch quieter replies. */
  noiseFactor?: number;
  tailMs?: number;
  conditionAudio?: boolean;
  cutContextMs?: number;
};

export const transcriptSegmenterOptions: SegmenterOptions = {
  pauseMs: 900,
  softMaxMs: 20_000,
  softPauseMs: 300,
  maxMs: 28_000,
  prerollMs: 240,
  minSpeechMs: 400,
  minLevel: 0.0015,
};

export const liveTranscriptAudioOptions: Partial<SegmenterOptions> = {
  pauseMs: 1_800, softMaxMs: 15_000, softPauseMs: 200, prerollMs: 360, tailMs: 320, minSpeechMs: 120, conditionAudio: true, cutContextMs: 600,
};

/** Gentler energy gate when Silero VAD runs inside Whisper, avoiding double-clipping of soft/short replies. */
export const sileroAssistedTranscriptAudioOptions: Partial<SegmenterOptions> = {
  ...liveTranscriptAudioOptions,
  minLevel: 0.001,
  noiseFactor: 2.2,
  minSpeechMs: 100,
  prerollMs: 420,
  tailMs: 360,
};

/** A 75 Hz high-pass and bounded gain from the latest non-quiet frames, independently per microphone. */
export class TranscriptAudioConditioner {
  private readonly cutoff = Math.exp(-2 * Math.PI * 75 / speechRate);
  private previous = 0;
  private high = 0;
  private gain = 1;
  private target = 1;
  private readonly recent: number[] = [];
  private cursor = 0;
  private frames = 0;

  process(frame: Float32Array) {
    let energy = 0;
    let peak = 0;
    for (let i = 0; i < frame.length; i++) {
      const sample = frame[i];
      this.high = this.cutoff * (this.high + sample - this.previous);
      this.previous = sample;
      frame[i] = this.high;
      energy += this.high * this.high;
      peak = Math.max(peak, Math.abs(this.high));
    }
    const level = Math.sqrt(energy / frame.length);
    if (level >= 0.0008) {
      this.recent[this.cursor] = level;
      this.cursor = (this.cursor + 1) % 100;
    }
    if (this.recent.length && ++this.frames % 5 === 1) {
      const sorted = [...this.recent].sort((a, b) => a - b);
      this.target = Math.max(1, Math.min(4, 0.05 / sorted[Math.floor((sorted.length - 1) * 0.9)]));
    }
    const limit = peak > 0 ? 0.95 / peak : 4;
    const start = Math.min(this.gain, limit);
    this.gain = Math.min(limit, start + (this.target - start) * 0.2);
    for (let i = 0; i < frame.length; i++) frame[i] *= start + (this.gain - start) * (i + 1) / frame.length;
  }
}

/**
 * Offline 75 Hz high-pass + active-frame RMS normalization (~ -19 dBFS) + smooth tanh limiter
 * so quiet microphones reach Whisper with clean speech dynamics and zero clipping.
 */
export function conditionSpeechPcm(input: Float32Array, rate = speechRate): Float32Array {
  if (!input.length) return input;
  const rc = 1 / (2 * Math.PI * 75);
  const dt = 1 / rate;
  const alpha = rc / (rc + dt);
  const out = new Float32Array(input.length);
  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < input.length; i++) {
    prevY = alpha * (prevY + input[i] - prevX);
    prevX = input[i];
    out[i] = prevY;
  }
  const frameLen = Math.max(1, Math.round(rate * 0.02));
  let activeSq = 0;
  let activeN = 0;
  for (let i = 0; i < out.length; i += frameLen) {
    const end = Math.min(out.length, i + frameLen);
    let fSq = 0;
    for (let j = i; j < end; j++) fSq += out[j] * out[j];
    if (Math.sqrt(fSq / (end - i)) > 0.005) {
      activeSq += fSq;
      activeN += end - i;
    }
  }
  if (!activeN) return out;
  const activeRms = Math.sqrt(activeSq / activeN);
  const gain = Math.min(4.0, Math.max(0.5, 0.11 / Math.max(0.005, activeRms)));
  for (let i = 0; i < out.length; i++) {
    let v = out[i] * gain;
    if (Math.abs(v) > 0.85) {
      v = Math.sign(v) * (0.85 + 0.14 * Math.tanh((Math.abs(v) - 0.85) / 0.14));
    }
    out[i] = v;
  }
  return out;
}

export type SpeechSection = {
  /** Offset of the first sample since the segmenter started, in milliseconds. */
  startMs: number;
  samples: Float32Array;
  overlapMs?: number;
};

/** Energy-based voice activity detection on 16 kHz audio, in 20 ms frames. */
export class SpeechSegmenter {
  private readonly options: SegmenterOptions;
  private pending = new Float32Array(0);
  private framesSeen = 0;
  private noise = 0;
  private readonly preroll: Float32Array[] = [];
  private readonly conditioner?: TranscriptAudioConditioner;
  private lastCutFrame = 0;
  private section?: { startFrame: number; overlapMs: number; frames: Float32Array[]; speechFrames: number; silentFrames: number };

  constructor(private readonly emit: (section: SpeechSection) => void, options: Partial<SegmenterOptions> = {}) {
    this.options = { ...transcriptSegmenterOptions, ...options };
    if (this.options.conditionAudio) this.conditioner = new TranscriptAudioConditioner();
  }

  push(samples: Float32Array) {
    const joined = new Float32Array(this.pending.length + samples.length);
    joined.set(this.pending);
    joined.set(samples, this.pending.length);
    let offset = 0;
    for (; offset + frameSamples <= joined.length; offset += frameSamples) {
      this.frame(joined.slice(offset, offset + frameSamples));
    }
    this.pending = joined.slice(offset);
  }

  /** Ends a running section, for pause, hang-up or the end of a track. */
  flush() {
    this.finish();
    this.pending = new Float32Array(0);
    this.preroll.length = 0;
    this.lastCutFrame = 0;
  }

  private frame(frame: Float32Array) {
    const index = this.framesSeen++;
    this.conditioner?.process(frame);
    let energy = 0;
    for (const value of frame) energy += value * value;
    const level = Math.sqrt(energy / frame.length);
    const threshold = Math.max(this.options.minLevel, this.noise * (this.options.noiseFactor ?? 3));
    const speech = level >= threshold;
    // The noise floor follows quiet frames only, so a long speaker does not raise their own threshold.
    if (!speech) this.noise = this.conditioner || this.noise ? this.noise * 0.95 + level * 0.05 : level;
    const ms = (frames: number) => frames * 20;
    if (!this.section) {
      if (!speech) {
        this.preroll.push(frame);
        if (ms(this.preroll.length) > this.options.prerollMs) this.preroll.shift();
        return;
      }
      const startFrame = index - this.preroll.length;
      this.section = { startFrame, overlapMs: ms(Math.max(0, this.lastCutFrame - startFrame)),
        frames: this.preroll.splice(0), speechFrames: 0, silentFrames: 0 };
    }
    const section = this.section;
    section.frames.push(frame);
    if (speech) {
      section.speechFrames++;
      section.silentFrames = 0;
    } else section.silentFrames++;
    const length = ms(section.frames.length);
    const pause = ms(section.silentFrames);
    if (pause >= this.options.pauseMs || length >= this.options.maxMs ||
        (length >= this.options.softMaxMs && pause >= this.options.softPauseMs)) {
      this.finish(length >= this.options.maxMs && pause < this.options.softPauseMs);
    }
  }

  private finish(hardCut = false) {
    const section = this.section;
    this.section = undefined;
    if (!section || section.speechFrames * 20 < this.options.minSpeechMs) return;
    // Trailing silence carries nothing; keep a short tail so the last word is not clipped.
    const keep = section.frames.length - Math.max(0, section.silentFrames - (this.options.tailMs ?? 200) / 20);
    const samples = new Float32Array(keep * frameSamples);
    for (let i = 0; i < keep; i++) samples.set(section.frames[i], i * frameSamples);
    const context = (this.options.cutContextMs ?? 0) / 20;
    if (hardCut && context) {
      this.preroll.push(...section.frames.slice(Math.max(0, keep - context), keep));
      this.lastCutFrame = section.startFrame + keep;
    }
    this.emit({ startMs: section.startFrame * 20, samples, ...(section.overlapMs ? { overlapMs: section.overlapMs } : {}) });
  }
}
