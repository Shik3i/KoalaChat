/**
 * State-of-the-art Whisper streaming core (#99):
 *   - 1:1 port of `ufal/whisper_streaming` LocalAgreement-2 (`HypothesisBuffer`)
 *   - BPE token merging on leading space (never splits mid-word)
 *   - Segment-boundary buffer trimming (never cuts mid-word or drops words by timestamp)
 *   - Scrolled-text-only prompt window (prevents Whisper skipping audio still inside the buffer)
 *   - `avg_logprob` hallucination gate for `large-v3-turbo` (replaces ineffective `no_speech_prob`)
 *   - Latency statistics (mean & p95 commit latency)
 *   - Windowed-sinc 15-tap Hann lowpass downsampler for 16 kHz mono capture
 */

export type WhisperWord = {
  start: number;
  end: number;
  word: string;
};

export type WhisperSegment = {
  start: number;
  end: number;
  text: string;
  avg_logprob?: number;
  words?: WhisperWord[];
};

const normToken = (word: string) => word.trim().toLowerCase().replace(/^["„“'‚‘()\[\]]+|["„“'‚‘()\[\].,!?;:]+$/gu, "");

/**
 * Merges Whisper BPE subword pieces from `verbose_json` into whole words using leading spaces.
 * Prevents broken German compounds like `"Abs icht"` or `"weggeschm issen"`.
 */
export function mergeBpeWords(rawTokens: readonly WhisperWord[]): WhisperWord[] {
  const merged: WhisperWord[] = [];
  for (const token of rawTokens) {
    if (!token || typeof token.word !== "string") continue;
    const raw = token.word;
    if (!raw.length) continue;
    const startsNew = raw.startsWith(" ") || raw.startsWith("\t") || merged.length === 0;
    const clean = raw.trim();
    if (!clean) continue;
    if (startsNew || /^[,.;:!?]+$/u.test(clean)) {
      if (/^[,.;:!?]+$/u.test(clean) && merged.length > 0) {
        const last = merged[merged.length - 1];
        last.word += clean;
        last.end = Math.max(last.end, token.end);
      } else {
        merged.push({ start: token.start, end: token.end, word: clean });
      }
    } else {
      const last = merged[merged.length - 1];
      last.word += clean;
      last.end = Math.max(last.end, token.end);
    }
  }
  return merged;
}

/**
 * Direct TypeScript port of `ufal/whisper_streaming/whisper_online.py::HypothesisBuffer`.
 * Commits ONLY the longest common word prefix agreed upon by two consecutive hypotheses
 * (LocalAgreement-2). Words are never discarded by a timestamp cutoff.
 */
export class HypothesisBuffer {
  private committedInBuffer: WhisperWord[] = [];
  private buffer: WhisperWord[] = [];
  private newWords: WhisperWord[] = [];
  lastCommittedTime = 0;
  lastCommittedWord = "";

  get tentative(): readonly WhisperWord[] {
    return this.buffer;
  }

  get committed(): readonly WhisperWord[] {
    return this.committedInBuffer;
  }

  insert(words: readonly WhisperWord[], offsetSec: number): void {
    const shifted = words.map((w) => ({ start: w.start + offsetSec, end: w.end + offsetSec, word: w.word }));
    this.newWords = shifted.filter((w) => w.start > this.lastCommittedTime - 0.1);

    if (this.newWords.length > 0) {
      const a = this.newWords[0];
      if (Math.abs(a.start - this.lastCommittedTime) < 1 && this.committedInBuffer.length > 0) {
        const cn = this.committedInBuffer.length;
        const nn = this.newWords.length;
        for (let i = 1; i <= Math.min(cn, nn, 5); i++) {
          const tail = this.committedInBuffer.slice(cn - i).map((w) => normToken(w.word)).join(" ");
          const head = this.newWords.slice(0, i).map((w) => normToken(w.word)).join(" ");
          if (tail && tail === head) {
            this.newWords.splice(0, i);
            break;
          }
        }
      }
    }
  }

  flush(): WhisperWord[] {
    const commit: WhisperWord[] = [];
    let i = 0;
    while (i < this.newWords.length && i < this.buffer.length) {
      const nw = this.newWords[i];
      const bw = this.buffer[i];
      if (normToken(nw.word) !== normToken(bw.word) || !normToken(nw.word)) break;
      commit.push(nw);
      i += 1;
    }
    this.buffer = this.newWords.slice(i);
    this.newWords = [];
    this.committedInBuffer.push(...commit);
    if (commit.length > 0) {
      const tail = commit[commit.length - 1];
      this.lastCommittedTime = tail.end;
      this.lastCommittedWord = tail.word;
    }
    return commit;
  }

  popCommitted(timeSec: number): void {
    while (this.committedInBuffer.length > 0 && this.committedInBuffer[0].end <= timeSec) {
      this.committedInBuffer.shift();
    }
  }

  complete(): WhisperWord[] {
    const remaining = this.buffer;
    this.buffer = [];
    if (remaining.length > 0) {
      this.committedInBuffer.push(...remaining);
      const tail = remaining[remaining.length - 1];
      this.lastCommittedTime = tail.end;
      this.lastCommittedWord = tail.word;
    }
    return remaining;
  }

  reset(): void {
    this.committedInBuffer = [];
    this.buffer = [];
    this.newWords = [];
    this.lastCommittedTime = 0;
    this.lastCommittedWord = "";
  }
}

/**
 * Returns ONLY committed text that ended BEFORE `bufferStartSec`, capped to `maxChars` (default 200).
 * Passing text that still lives inside the current audio window makes Whisper skip audio!
 */
export function buildScrolledPrompt(committed: readonly WhisperWord[], bufferStartSec: number, maxChars = 200): string {
  const before = committed.filter((w) => w.end <= bufferStartSec).map((w) => w.word).join(" ").trim();
  if (!before) return "";
  if (before.length <= maxChars) return before;
  const sliced = before.slice(-maxChars);
  const firstSpace = sliced.indexOf(" ");
  return firstSpace >= 0 ? sliced.slice(firstSpace + 1).trim() : sliced;
}

/**
 * Computes the new buffer trim timestamp when the rolling window exceeds `thresholdSec` (15 s).
 * Always trims at the end of the penultimate already-committed Whisper segment (`chunk_completed_segment`).
 */
export function selectSegmentTrimTime(
  segments: readonly WhisperSegment[],
  offsetSec: number,
  bufferDurationSec: number,
  lastCommittedTimeSec: number,
  thresholdSec = 15,
): number | undefined {
  if (bufferDurationSec <= thresholdSec || segments.length < 2) return undefined;
  const ends = segments.map((s) => s.end + offsetSec);
  if (ends.length < 2) return undefined;
  // Take the second-to-last segment whose end is already committed.
  const committedEnds = ends.filter((e) => e <= lastCommittedTimeSec);
  if (committedEnds.length < 2) return undefined;
  const cut = committedEnds[committedEnds.length - 2];
  return cut > offsetSec ? cut : undefined;
}

/** WhisperLive-style hallucination filter for `large-v3-turbo` (where `no_speech_prob` is ~0). */
export function isLowConfidenceSegment(segment: Pick<WhisperSegment, "avg_logprob">, threshold = -1.0): boolean {
  return typeof segment.avg_logprob === "number" && Number.isFinite(segment.avg_logprob) && segment.avg_logprob < threshold;
}

/** Computes mean and p95 commit latency (`wallClock - audioWordEnd`) in ms. */
export function summarizeLatencyMs(samplesMs: readonly number[]): { meanMs?: number; p95Ms?: number; count: number } {
  const valid = samplesMs.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (!valid.length) return { count: 0 };
  const meanMs = valid.reduce((sum, v) => sum + v, 0) / valid.length;
  const p95Idx = Math.min(valid.length - 1, Math.floor(valid.length * 0.95));
  return { meanMs, p95Ms: valid[p95Idx], count: valid.length };
}

/**
 * 15-tap Hann-windowed sinc lowpass FIR downsampler (-3 dB around 7.5 kHz) for 16 kHz mono audio.
 * Replaces the previous 3-tap triangle filter to prevent aliasing artifacts on speech sibilants.
 */
export class HannSincDownsampler {
  private readonly taps: Float32Array;
  private readonly ring: Float32Array;
  private ringPos = 0;
  private phase = 0;
  private prevFiltered = 0;
  private hasPrev = false;
  private readonly step: number;

  constructor(private readonly inputRate: number, private readonly targetRate = 16_000, tapCount = 31) {
    this.step = inputRate / targetRate;
    const n = tapCount % 2 === 1 ? tapCount : tapCount + 1;
    this.taps = new Float32Array(n);
    this.ring = new Float32Array(n);
    const cutoff = Math.min(0.46, 7_200 / inputRate);
    const half = (n - 1) / 2;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const k = i - half;
      const sinc = k === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * k) / (Math.PI * k);
      const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
      const w = sinc * hann;
      this.taps[i] = w;
      sum += w;
    }
    if (sum !== 0) for (let i = 0; i < n; i++) this.taps[i] /= sum;
  }

  private convolveAt(pos: number): number {
    const n = this.taps.length;
    const ring = this.ring;
    const taps = this.taps;
    let acc = 0;
    let idx = pos - 1;
    if (idx < 0) idx += n;
    for (let t = 0; t < n; t++) {
      acc += ring[idx] * taps[t];
      idx -= 1;
      if (idx < 0) idx = n - 1;
    }
    return acc;
  }

  process(input: Float32Array): Float32Array {
    if (this.inputRate === this.targetRate) return input.slice();
    const outCap = Math.max(1, Math.ceil((input.length + this.phase) / this.step) + 1);
    const out = new Float32Array(outCap);
    let outLen = 0;
    const n = this.taps.length;
    const ring = this.ring;
    let ringPos = this.ringPos;
    let phase = this.phase;
    for (let i = 0; i < input.length; i++) {
      const needOutput = phase + 1 >= this.step;
      const prev = needOutput ? (this.hasPrev ? this.prevFiltered : this.convolveAt(ringPos)) : 0;
      ring[ringPos] = input[i];
      ringPos += 1;
      if (ringPos === n) ringPos = 0;
      phase += 1;
      if (needOutput) {
        const curr = this.convolveAt(ringPos);
        this.hasPrev = true;
        this.prevFiltered = curr;
        while (phase >= this.step) {
          phase -= this.step;
          const frac = Math.max(0, Math.min(1, 1 - phase));
          const val = prev + (curr - prev) * frac;
          out[outLen++] = val > 1 ? 1 : val < -1 ? -1 : val;
        }
      }
    }
    this.ringPos = ringPos;
    this.phase = phase;
    return outLen === out.length ? out : out.slice(0, outLen);
  }
}
