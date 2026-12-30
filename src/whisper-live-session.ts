/**
 * End-to-end LocalAgreement-2 streaming Whisper session (#99).
 * Connects a 16 kHz mono ring buffer per speaker with `HypothesisBuffer`, BPE token merging,
 * scrolled-text-only prompt windowing, segment-boundary buffer trimming, `avg_logprob` hallucination
 * filtering, latency measurement (mean/p95), and final-pass replacement on utterance completion.
 *
 * Invariants:
 * - `onCommitted` ONLY receives agreed (LocalAgreement-2) or final-pass words.
 * - `onTentative` is strictly ephemeral UI preview and NEVER persisted to `.md` or live chips.
 * - Words are never discarded by timestamp cutoff.
 */
import { encodeWav } from "./call-transcript-audio";
import { cleanTranscriptLine, isWhisperNoise } from "./call-transcript-text";
import {
  buildScrolledPrompt,
  HypothesisBuffer,
  isLowConfidenceSegment,
  mergeBpeWords,
  selectSegmentTrimTime,
  summarizeLatencyMs,
  type WhisperSegment,
  type WhisperWord,
} from "./whisper-stream";

export type WhisperInferFn = (
  wavBytes: Uint8Array,
  opts: { language: string; prompt?: string; signal?: AbortSignal },
) => Promise<{ text?: string; segments?: WhisperSegment[] }>;

export type WhisperLiveSessionOptions = {
  language: string;
  sampleRate?: number;
  minStepSec?: number;
  trimThresholdSec?: number;
  maxWindowSec?: number;
  logprobThreshold?: number;
  glossary?: string | (() => string | undefined);
  infer: WhisperInferFn;
  onCommitted: (words: WhisperWord[]) => void;
  onTentative: (words: WhisperWord[]) => void;
  nowMs?: () => number;
};

const maxCommittedHistory = 120;
const maxLatencySamples = 256;

function sanitizeLivePrompt(raw?: string): string {
  if (!raw) return "";
  return raw.replace(/[\r\n\t\x00-\x1f\x7f]+/gu, " ").replace(/\s+/gu, " ").trim();
}

function buildLivePrompt(glossaryRaw: string | undefined, scrolledRaw: string, maxChars = 200): string | undefined {
  const glossary = sanitizeLivePrompt(glossaryRaw).slice(0, Math.floor(maxChars * 0.6));
  const scrolled = sanitizeLivePrompt(scrolledRaw);
  if (!glossary && !scrolled) return undefined;
  if (!glossary) return scrolled.slice(-maxChars);
  if (!scrolled) return glossary;
  const remaining = Math.max(0, maxChars - glossary.length - 1);
  if (remaining < 16) return glossary;
  return `${glossary} ${scrolled.slice(-remaining)}`;
}

export class WhisperLiveSession {
  private readonly sampleRate: number;
  private readonly minStepSec: number;
  private readonly trimThresholdSec: number;
  private readonly maxWindowSec: number;
  private readonly logprobThreshold: number;
  private readonly nowMs: () => number;
  private readonly hyp = new HypothesisBuffer();

  private audioSamples: Float32Array[] = [];
  private totalSamples = 0;
  private bufferOffsetSec = 0;
  private lastDecodedEndSec = 0;
  private committedAll: WhisperWord[] = [];
  private latencySamplesMs: number[] = [];
  private inFlight = false;
  private pendingDecode = false;
  private pendingTimer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private generation = 0;
  private abortController?: AbortController;
  private streamStartWallMs?: number;

  constructor(private readonly opts: WhisperLiveSessionOptions) {
    this.sampleRate = opts.sampleRate ?? 16_000;
    this.minStepSec = opts.minStepSec ?? 0.9;
    this.trimThresholdSec = opts.trimThresholdSec ?? 15;
    this.maxWindowSec = opts.maxWindowSec ?? 20;
    this.logprobThreshold = opts.logprobThreshold ?? -1.0;
    this.nowMs = opts.nowMs ?? (() => Date.now());
  }

  get committedWords(): readonly WhisperWord[] {
    return this.committedAll;
  }

  get tentativeWords(): readonly WhisperWord[] {
    return this.hyp.tentative;
  }

  get latencyStats(): { meanMs?: number; p95Ms?: number; count: number } {
    return summarizeLatencyMs(this.latencySamplesMs);
  }

  private get bufferDurationSec(): number {
    return this.totalSamples / this.sampleRate;
  }

  private flattenBuffer(): Float32Array {
    const out = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const chunk of this.audioSamples) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  private dropBeforeSec(targetSec: number): void {
    const dropSamples = Math.min(this.totalSamples, Math.max(0, Math.floor((targetSec - this.bufferOffsetSec) * this.sampleRate)));
    if (dropSamples <= 0) return;
    const flat = this.flattenBuffer();
    const rest = flat.subarray(dropSamples).slice();
    this.audioSamples = rest.length ? [rest] : [];
    this.totalSamples = rest.length;
    this.bufferOffsetSec += dropSamples / this.sampleRate;
    this.hyp.popCommitted(this.bufferOffsetSec);
  }

  pushAudio(samples16k: Float32Array): void {
    if (this.closed || !samples16k.length) return;
    if (this.streamStartWallMs === undefined) this.streamStartWallMs = this.nowMs();
    this.audioSamples.push(samples16k.slice());
    this.totalSamples += samples16k.length;
    // Hard safety cap so memory stays bounded even during prolonged decode stalls.
    if (this.bufferDurationSec > this.maxWindowSec + 10) {
      this.dropBeforeSec(this.bufferOffsetSec + this.bufferDurationSec - this.maxWindowSec);
    }
  }

  private resolveGlossary(): string | undefined {
    return typeof this.opts.glossary === "function" ? this.opts.glossary() : this.opts.glossary;
  }

  private pushCommitted(words: WhisperWord[]): void {
    this.committedAll.push(...words);
    if (this.committedAll.length > maxCommittedHistory) {
      this.committedAll.splice(0, this.committedAll.length - maxCommittedHistory);
    }
  }

  abort(): void {
    this.closed = true;
    this.generation += 1;
    this.pendingDecode = false;
    if (this.pendingTimer) { clearTimeout(this.pendingTimer); this.pendingTimer = undefined; }
    this.abortController?.abort();
    this.abortController = undefined;
    this.audioSamples = [];
    this.totalSamples = 0;
  }

  async step(force = false): Promise<WhisperWord[]> {
    if (this.closed) return [];
    const endSec = this.bufferOffsetSec + this.bufferDurationSec;
    if (!force && endSec - this.lastDecodedEndSec < this.minStepSec) return [];
    if (this.totalSamples < Math.floor(this.sampleRate * 0.25)) return [];
    if (this.inFlight) {
      this.pendingDecode = true;
      return [];
    }

    const gen = this.generation;
    const ctrl = new AbortController();
    this.abortController = ctrl;
    this.inFlight = true;
    try {
      const pcm = this.flattenBuffer();
      const windowStartSec = this.bufferOffsetSec;
      this.lastDecodedEndSec = windowStartSec + pcm.length / this.sampleRate;
      const wav = encodeWav(pcm);
      const scrolled = buildScrolledPrompt(this.committedAll, windowStartSec, 200);
      const prompt = buildLivePrompt(this.resolveGlossary(), scrolled, 200);

      const res = await this.opts.infer(wav, { language: this.opts.language, prompt, signal: ctrl.signal });
      if (this.closed || gen !== this.generation || ctrl.signal.aborted) return [];
      const rawSegments = Array.isArray(res?.segments) ? res.segments : [];
      const keptSegments = rawSegments.filter((seg) => {
        if (isLowConfidenceSegment(seg, this.logprobThreshold)) return false;
        const text = typeof seg.text === "string" ? seg.text : "";
        return !isWhisperNoise(text) && Boolean(cleanTranscriptLine(text));
      });

      const rawWords: WhisperWord[] = [];
      for (const seg of keptSegments) {
        if (Array.isArray(seg.words) && seg.words.length > 0) {
          for (const w of seg.words) {
            if (!isWhisperNoise(w.word)) rawWords.push(w);
          }
        } else if (typeof seg.text === "string") {
          const cleaned = cleanTranscriptLine(seg.text);
          if (cleaned) rawWords.push({ start: seg.start, end: seg.end, word: cleaned });
        }
      }
      const words = mergeBpeWords(rawWords);
      this.hyp.insert(words, windowStartSec);
      const committed = this.hyp.flush();
      if (committed.length > 0) {
        this.pushCommitted(committed);
        const wallNow = this.nowMs();
        if (this.streamStartWallMs !== undefined) {
          for (const w of committed) {
            const latency = wallNow - (this.streamStartWallMs + w.end * 1000);
            if (latency >= 0) {
              this.latencySamplesMs.push(latency);
              if (this.latencySamplesMs.length > maxLatencySamples) this.latencySamplesMs.shift();
            }
          }
        }
        if (!this.closed && gen === this.generation) this.opts.onCommitted(committed);
      }
      if (!this.closed && gen === this.generation) this.opts.onTentative([...this.hyp.tentative]);

      const trimTo = selectSegmentTrimTime(
        keptSegments,
        windowStartSec,
        pcm.length / this.sampleRate,
        this.hyp.lastCommittedTime,
        this.trimThresholdSec,
      );
      if (trimTo !== undefined) this.dropBeforeSec(trimTo);
      return committed;
    } finally {
      if (this.abortController === ctrl) this.abortController = undefined;
      this.inFlight = false;
      if (!this.closed && this.pendingDecode && gen === this.generation) {
        this.pendingDecode = false;
        this.pendingTimer = setTimeout(() => {
          this.pendingTimer = undefined;
          if (!this.closed && gen === this.generation) void this.step(false).catch(() => {});
        }, 150);
      }
    }
  }

  /** Final pass on utterance end (Silero silence >= 0.8–1.0 s or speaker switch): replaces tentative words. */
  async finalize(): Promise<WhisperWord[]> {
    if (this.closed) return [];
    if (this.pendingTimer) { clearTimeout(this.pendingTimer); this.pendingTimer = undefined; }
    this.pendingDecode = false;
    // Wait for any in-flight intermediate decode (or let it finish briefly) so trailing speech is never dropped.
    if (this.inFlight) {
      this.abortController?.abort();
      const waitDeadline = Date.now() + 2_000;
      while (this.inFlight && Date.now() < waitDeadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    if (!this.closed && this.totalSamples > 0 && !this.inFlight) {
      await this.step(true).catch(() => {});
    }
    this.closed = true;
    this.generation += 1;
    this.pendingDecode = false;
    if (this.pendingTimer) { clearTimeout(this.pendingTimer); this.pendingTimer = undefined; }
    this.abortController?.abort();
    this.abortController = undefined;
    const rest = this.hyp.complete();
    if (rest.length > 0) {
      this.pushCommitted(rest);
      this.opts.onCommitted(rest);
    }
    this.opts.onTentative([]);
    this.audioSamples = [];
    this.totalSamples = 0;
    this.lastDecodedEndSec = this.bufferOffsetSec;
    return rest;
  }
}
