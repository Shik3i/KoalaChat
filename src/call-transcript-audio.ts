/**
 * F-46: audio side of the call transcript, kept free of DOM and Web Audio so it can be tested in Node.
 * Each call track is downsampled to 16 kHz mono, cut into speech sections by an energy VAD and encoded as WAV
 * for whisper.cpp. Silence never reaches Whisper, because it invents text for it.
 */

export const speechRate = 16_000;
const frameSamples = speechRate / 50; // 20 ms

/** Turns blocks of float samples at any capture rate into 16 kHz, carrying the remainder between blocks. */
export class Downsampler {
  private readonly ratio: number;
  private position = 0;
  private sum = 0;
  private count = 0;

  constructor(inputRate: number) {
    if (!Number.isFinite(inputRate) || inputRate < speechRate) throw new RangeError("inputRate");
    this.ratio = inputRate / speechRate;
  }

  push(input: Float32Array): Float32Array {
    const output = new Float32Array(Math.ceil((input.length + this.ratio) / this.ratio));
    let written = 0;
    for (let i = 0; i < input.length; i++) {
      // Box filter over the input samples that fall into one output sample, enough against aliasing for speech.
      this.sum += input[i];
      this.count++;
      this.position++;
      if (this.position >= this.ratio) {
        output[written++] = this.sum / this.count;
        this.position -= this.ratio;
        this.sum = 0;
        this.count = 0;
      }
    }
    return output.subarray(0, written);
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
};

export const transcriptSegmenterOptions: SegmenterOptions = {
  pauseMs: 900,
  softMaxMs: 20_000,
  softPauseMs: 300,
  maxMs: 28_000,
  prerollMs: 240,
  minSpeechMs: 600,
  minLevel: 0.012,
};

export type SpeechSection = {
  /** Offset of the first sample since the segmenter started, in milliseconds. */
  startMs: number;
  samples: Float32Array;
};

/** Energy-based voice activity detection on 16 kHz audio, in 20 ms frames. */
export class SpeechSegmenter {
  private readonly options: SegmenterOptions;
  private pending = new Float32Array(0);
  private framesSeen = 0;
  private noise = 0;
  private readonly preroll: Float32Array[] = [];
  private section?: { startFrame: number; frames: Float32Array[]; speechFrames: number; silentFrames: number };

  constructor(private readonly emit: (section: SpeechSection) => void, options: Partial<SegmenterOptions> = {}) {
    this.options = { ...transcriptSegmenterOptions, ...options };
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
  }

  private frame(frame: Float32Array) {
    const index = this.framesSeen++;
    let energy = 0;
    for (const value of frame) energy += value * value;
    const level = Math.sqrt(energy / frame.length);
    const threshold = Math.max(this.options.minLevel, this.noise * 3);
    const speech = level >= threshold;
    // The noise floor follows quiet frames only, so a long speaker does not raise their own threshold.
    if (!speech) this.noise = this.noise ? this.noise * 0.95 + level * 0.05 : level;
    const ms = (frames: number) => frames * 20;
    if (!this.section) {
      if (!speech) {
        this.preroll.push(frame);
        if (ms(this.preroll.length) > this.options.prerollMs) this.preroll.shift();
        return;
      }
      this.section = { startFrame: index - this.preroll.length, frames: this.preroll.splice(0), speechFrames: 0, silentFrames: 0 };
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
        (length >= this.options.softMaxMs && pause >= this.options.softPauseMs)) this.finish();
  }

  private finish() {
    const section = this.section;
    this.section = undefined;
    if (!section || section.speechFrames * 20 < this.options.minSpeechMs) return;
    // Trailing silence carries nothing; keep a short tail so the last word is not clipped.
    const keep = section.frames.length - Math.max(0, section.silentFrames - 10);
    const samples = new Float32Array(keep * frameSamples);
    for (let i = 0; i < keep; i++) samples.set(section.frames[i], i * frameSamples);
    this.emit({ startMs: section.startFrame * 20, samples });
  }
}
