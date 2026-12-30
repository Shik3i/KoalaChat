/**
 * F-46: transcribes a running call on this device. Each track (own microphone, every remote participant) is tapped
 * separately with Web Audio, cut into speech sections and spooled encrypted to the profile; one worker hands the
 * sections to the Whisper extension in order and writes the call's Markdown file. The transcript may lag behind
 * the call, but no confirmed section is lost: a section is confirmed once its audio, speaker and time are in the
 * spool, it leaves the spool only after its lines are in the file, and the file remembers which sections it holds,
 * so a crash at any step neither loses a section nor writes its lines twice.
 */
import { Downsampler, encodeWav, liveTranscriptAudioOptions, sileroAssistedTranscriptAudioOptions, speechRate, SpeechSegmenter } from "./call-transcript-audio";
import { WhisperLiveSession, type WhisperInferFn } from "./whisper-live-session";
import { parseSrt, cleanTranscriptLine, trimRepeatedContext } from "./call-transcript-text";
import {
  defaultHeadSections, parseTranscript, renderTranscript, segmentApplied, transcriptId,
  type HeadSections, type ParsedTranscript, type TranscriptEntry, type TranscriptLanguage, type TranscriptMeta,
} from "./call-transcript-doc";
import type { Platform, TranscriptSpoolEntry } from "./platform";

type SpoolPlatform = Required<Pick<Platform, "writeTranscript" | "readTranscript" | "spoolTranscriptAudio" | "spoolTranscriptMeta" |
  "transcribeSpooled" | "dropTranscriptSpool">> & Pick<Platform, "claimTranscript" | "keepTranscriptAudio">;

type SpoolChunk = { seq: number; at: number; speaker: string; overlapMs?: number; source?: string };
type FailedChunk = SpoolChunk & { tries: number; error: string };
/** Version 1 (PR #54) kept the sections in the meta; version 2 keeps them next to their audio. */
type SpoolMeta = {
  version: 2; file: string; meta: TranscriptMeta; nextSeq: number;
  quality?: "base" | "small" | "turbo";
  vad?: boolean;
  glossary?: string;
  captureInterrupted?: boolean;
  failed?: { seq: number; tries: number; error: string }[];
};
type SpoolMetaV1 = { version: 1; file: string; meta: TranscriptMeta; nextSeq: number; chunks: SpoolChunk[] };

export const whisperModels = { base: "whisper base-q5_1", small: "whisper small-q5_1", turbo: "whisper large-v3-turbo-q5_0" };
export const whisperModelLabel = whisperModels.base;
/** Tries per section before it waits, with its audio, for a later run (next start or "try again"). */
export const transcribeTries = 3;

export function transcriptionSupported(platform: Platform): platform is Platform & SpoolPlatform {
  return Boolean(platform.writeTranscript && platform.readTranscript && platform.spoolTranscriptAudio && platform.spoolTranscriptMeta &&
    platform.transcribeSpooled && platform.dropTranscriptSpool && platform.listTranscriptSpool);
}

const fileLocks = new Map<string, Promise<unknown>>();

/**
 * Runs one read-modify-write of a transcript file after all earlier ones. The worker of a call, the summary and the
 * list (keep, title) all change the same file; each reads what the others wrote before changing it.
 */
export function withTranscriptFile<T>(file: string, run: () => Promise<T>): Promise<T> {
  const previous = fileLocks.get(file) ?? Promise.resolve();
  const next = previous.then(run, run);
  const settled = next.catch(() => {});
  fileLocks.set(file, settled);
  void settled.then(() => { if (fileLocks.get(file) === settled) fileLocks.delete(file); });
  return next;
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** File, spool and Whisper queue of one transcribed call. Free of Web Audio, so it runs in tests. */
export class TranscriptSession {
  private chunks: SpoolChunk[] = [];
  private failed = new Map<number, FailedChunk>();
  private orphanedAudio = 0;
  private markers: number[] = [];
  private working?: Promise<void>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private finished = false;
  private adding = 0;
  private closed = false;
  private settled = false;
  private lineCount = 0;
  private readonly lastLineBySpeaker = new Map<string, string>();
  private readonly doneWaiters: { resolve(file: string): void; reject(error: Error): void } = { resolve() {}, reject() {} };
  /** Resolves with the file name once every section is in the file (or waits, failed, for another run). */
  readonly done = new Promise<string>((resolve, reject) => {
    this.doneWaiters.resolve = resolve;
    this.doneWaiters.reject = reject;
  });
  /** Last error of Whisper or of the file; empty once a later step worked. */
  error = "";
  /** Delay before a failed section is tried again; tests make it short. */
  retryDelay = 1_500;
  /** M4: new raw lines as they reach the file, for the live suggestions. */
  onLines?: (lines: { at: number; speaker: string; text: string }[]) => void;
  onEntries?: (entries: TranscriptEntry[]) => void;
  onFailedChunk?: (at: number, speaker: string) => void;
  /** M3: true while the owner keeps section audio; then it moves to the audio store instead of being deleted. */
  keepAudio: () => boolean = () => false;
  /** Called every time the queue settles (also again after "try again" brought a failed section home). */
  onSettled?: (file: string) => void;

  private constructor(
    private readonly platform: SpoolPlatform,
    readonly session: string,
    private spool: SpoolMeta,
    private readonly sections: () => HeadSections,
    private readonly changed: () => void,
  ) {}

  /** A new file for a new call. Two calls in the same room and minute get two files (`-2`). */
  static async start(platform: SpoolPlatform, input: {
    room: string; roomId: string; language: TranscriptLanguage; participants: string[]; start?: number; profile?: string; folder?: string;
    quality?: "base" | "small" | "turbo";
    vad?: boolean;
    glossary?: string;
  }, sections: () => HeadSections = () => defaultHeadSections, changed: () => void = () => {}): Promise<TranscriptSession> {
    const start = input.start ?? Date.now();
    const meta: TranscriptMeta = {
      id: transcriptId(input.room, start), room: input.room, roomId: input.roomId, start,
      participants: [...new Set(input.participants)], language: input.language,
      transcribedBy: whisperModels[input.quality ?? "base"], recording: true, keep: false, profile: input.profile,
    };
    // Reserve the profile's destination before touching the document. An empty reservation has no audio.
    const session = new TranscriptSession(platform, crypto.randomUUID(),
      { version: 2, file: "", meta, nextSeq: 0, quality: input.quality, vad: input.vad, glossary: input.glossary }, sections, changed);
    await session.saveSpool(input.folder);
    let file: string;
    try {
      file = await platform.writeTranscript(meta.id + ".md", renderTranscript({ meta, entries: [] }, sections()), true);
    } catch (error) {
      await platform.dropTranscriptSpool(session.session).catch(() => {});
      throw error;
    }
    session.spool.file = file;
    meta.id = file.slice(0, -3);
    await session.saveSpool();
    // The first write had the old id when the name was taken; write it again with the final one.
    if (file !== transcriptId(input.room, start) + ".md") await session.commit();
    return session;
  }

  /**
   * Switches the transcript on again in a call that already has a file: the same file goes on, with its language,
   * lines, markers, head and properties.
   */
  static async continueFile(platform: SpoolPlatform, file: string, fallback: Parameters<typeof TranscriptSession.start>[1],
    sections: () => HeadSections = () => defaultHeadSections, changed: () => void = () => {}): Promise<TranscriptSession> {
    const existing = parseTranscript(await platform.readTranscript(file));
    if (!existing) throw new Error("Invalid transcript");
    const meta: TranscriptMeta = { ...existing.meta, recording: true, end: undefined, incomplete: undefined,
      profile: existing.meta.profile ?? fallback.profile };
    const quality = (Object.entries(whisperModels).find(([, label]) => label === meta.transcribedBy)?.[0] ?? "base") as keyof typeof whisperModels;
    const session = new TranscriptSession(platform, crypto.randomUUID(),
      { version: 2, file, meta, nextSeq: 0, quality, vad: fallback.vad, glossary: fallback.glossary }, sections, changed);
    session.lineCount = existing.entries.length;
    await session.saveSpool(fallback.folder);
    try { await session.commit(); }
    catch (error) {
      await platform.dropTranscriptSpool(session.session).catch(() => {});
      throw error;
    }
    return session;
  }

  /** Picks up a session left in the spool by a hang-up during lock, a crash or a closed window. */
  static async resume(platform: SpoolPlatform, entry: TranscriptSpoolEntry, profile?: string,
    sections: () => HeadSections = () => defaultHeadSections, changed: () => void = () => {}): Promise<TranscriptSession | undefined> {
    let stored: SpoolMeta | SpoolMetaV1;
    try {
      stored = JSON.parse(entry.meta ?? "") as SpoolMeta | SpoolMetaV1;
      if ((stored.version !== 1 && stored.version !== 2) || typeof stored.file !== "string" || !stored.file || !stored.meta) return undefined;
    } catch { return undefined; }
    const chunks: SpoolChunk[] = [];
    const audio = new Set(entry.audio);
    for (const { seq, info } of entry.chunks) {
      try {
        const parsed = JSON.parse(info) as Partial<SpoolChunk>;
        if (typeof parsed.at === "number" && typeof parsed.speaker === "string") {
          chunks.push({ seq, at: parsed.at, speaker: parsed.speaker, overlapMs: parsed.overlapMs, source: parsed.source });
        }
      } catch { /* a broken info file keeps its audio in the spool; nothing is invented for it */ }
    }
    if (stored.version === 1) {
      // Spools from before the info files: speaker and time are in the meta, the audio next to it.
      for (const chunk of stored.chunks ?? []) {
        if (audio.has(chunk.seq) && !chunks.some((item) => item.seq === chunk.seq)) chunks.push({ seq: chunk.seq, at: chunk.at, speaker: chunk.speaker });
      }
    }
    chunks.sort((a, b) => a.seq - b.seq);
    const spool: SpoolMeta = {
      version: 2, file: stored.file, meta: { ...stored.meta, profile: stored.meta.profile ?? profile },
      quality: stored.version === 2 ? stored.quality : undefined,
      vad: stored.version === 2 ? stored.vad : undefined,
      glossary: stored.version === 2 ? stored.glossary : undefined,
      captureInterrupted: stored.version === 2 ? stored.captureInterrupted : undefined,
      nextSeq: Math.max(stored.nextSeq ?? 0, ...entry.audio.map((seq) => seq + 1), ...chunks.map((chunk) => chunk.seq + 1)),
    };
    const resumed = new TranscriptSession(platform, entry.session, spool, sections, changed);
    // Every waiting section gets a fresh set of tries, also those that failed last time.
    resumed.chunks = chunks;
    const addressable = new Set(chunks.map(({ seq }) => seq));
    resumed.orphanedAudio = entry.audio.filter((seq) => !addressable.has(seq)).length;
    if (!stored.meta.profile && platform.claimTranscript) {
      // A spool from before profile tags: this profile's own spool names the file, which proves whose it is.
      await platform.claimTranscript(spool.file, false).catch(() => {});
    }
    // The destination may be offline. Start the worker so it can visibly retry without losing the spool.
    const existing = await resumed.read().catch(() => undefined);
    resumed.lineCount = existing?.entries.length ?? 0;
    resumed.finished = true;
    resumed.spool.meta.end ??= Math.max(spool.meta.start, ...(existing?.entries ?? []).map((item) => item.at),
      ...chunks.map((chunk) => chunk.at));
    await resumed.saveSpool();
    resumed.kick();
    return resumed;
  }

  get file() { return this.spool.file; }
  get meta(): Readonly<TranscriptMeta> { return this.spool.meta; }
  /** Sections still waiting for Whisper (not counting failed ones). */
  get pending() { return this.chunks.length; }
  /** Sections whose transcription failed; their audio waits in the spool. */
  get failures() { return this.failed.size + this.orphanedAudio; }
  get incomplete() { return this.failures > 0 || this.spool.captureInterrupted === true; }
  get lines() { return this.lineCount; }
  get language() { return this.spool.meta.language; }
  get usesVad() { return this.spool.vad === true; }
  get glossary() { return this.spool.glossary ?? ""; }
  setGlossary(glossary: string) {
    this.spool.glossary = glossary.replace(/[\r\n\t]+/gu, " ").trim().slice(0, 220);
    void this.saveSpool().catch(() => {});
  }
  /** Updates a single already-written transcript line in place (used by live inline word correction). */
  updateLine(at: number, speaker: string, oldText: string, newText: string): Promise<boolean> {
    if (!this.spool.file) return Promise.resolve(false);
    return withTranscriptFile(this.spool.file, async () => {
      const base = await this.read();
      const idx = base.entries.findIndex((entry) =>
        !("marker" in entry) && Math.floor(entry.at / 1000) === Math.floor(at / 1000) && entry.speaker === speaker && entry.text === oldText);
      if (idx < 0) return false;
      const entries = [...base.entries];
      entries[idx] = { at: base.entries[idx].at, speaker, text: newText };
      const rendered = renderTranscript({ ...base, entries }, this.sections());
      await this.platform.writeTranscript(this.spool.file, rendered, false);
      return true;
    });
  }
  get recording() { return !this.finished && !this.closed; }
  private buildPrompt(speaker?: string): string | undefined {
    const parts: string[] = [];
    const glossaryTerms = (this.spool.glossary ?? "")
      .replace(/[\r\n\t]+/gu, " ")
      .split(",")
      .map((term) => term.trim())
      .filter(Boolean);
    // Prioritize most recently added glossary terms when trimming for rolling speaker context.
    if (glossaryTerms.length) {
      const kept: string[] = [];
      let len = 0;
      for (let i = glossaryTerms.length - 1; i >= 0; i--) {
        const term = glossaryTerms[i];
        const add = kept.length ? term.length + 2 : term.length;
        if (len + add > 140) break;
        kept.unshift(term);
        len += add;
      }
      if (kept.length) parts.push(kept.join(", "));
    }
    const names = this.spool.meta.participants
      .map((name) => name.trim())
      .filter((name) => name && name.length <= 40 && !/^(?:ich|me|you|du)$/iu.test(name));
    if (names.length) parts.push(names.slice(0, 6).join(", "));
    const prefix = parts.join(", ").slice(0, 140).trim();
    const recent = speaker ? this.lastLineBySpeaker.get(speaker)?.trim() : undefined;
    const budget = 220 - (prefix ? prefix.length + 2 : 0);
    const context = recent && budget >= 24 ? recent.slice(-budget).trim() : "";
    const joined = [prefix, context].filter(Boolean).join(". ").slice(0, 220).trim();
    return joined || undefined;
  }
  async snapshot() { return (await this.read()).entries; }
  markCaptureInterrupted() { this.spool.captureInterrupted = true; }

  addParticipant(name: string) {
    if (this.closed || this.spool.meta.participants.includes(name)) return;
    this.spool.meta.participants.push(name);
    void this.saveSpool().catch(() => {});
  }

  /**
   * Hands one section to the spool. Resolves once audio, speaker and time are stored together; rejects when that
   * failed, and then the caller must stop listening, because what it hears next could not be kept either.
   */
  async addSection(speaker: string, at: number, wav: Uint8Array, source?: string, overlapMs?: number) {
    if (this.closed || this.finished) return;
    const seq = this.spool.nextSeq++;
    // Sections flushed at hang-up are still on their way to the spool when `finish` comes; the end waits for them.
    this.adding++;
    try {
      await this.saveSpool();
      await this.platform.spoolTranscriptAudio(this.session, seq, wav, JSON.stringify({ at, speaker, source, overlapMs }));
      this.chunks.push({ seq, at, speaker, overlapMs, source });
      this.chunks.sort((a, b) => a.seq - b.seq);
      this.addParticipant(speaker);
    } finally {
      this.adding--;
      this.changed();
      this.kick();
    }
  }

  mark(at = Date.now()) {
    if (this.closed || this.finished) return;
    this.markers.push(at);
    this.changed();
    this.kick();
  }

  /** The call is over (or the transcript switched off); the queue still runs until every section is text. */
  finish(end = Date.now()) {
    if (this.finished || this.closed) return;
    this.finished = true;
    this.spool.meta.end = end;
    void this.saveSpool().catch(() => {});
    this.kick();
  }

  /**
   * Switched on again in the same call while the queue of the last run still works: the same session and file
   * go on. False when this session is already done; then `continueFile` starts a new one on the same file.
   */
  reopen(): boolean {
    if (this.closed || this.settled || !this.finished) return false;
    this.finished = false;
    this.spool.meta.end = undefined;
    this.spool.meta.recording = true;
    void this.saveSpool().catch(() => {});
    this.kick();
    return true;
  }

  /** Stops working without losing anything: the spool stays for the next start. */
  close() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    this.doneWaiters.reject(new Error("closed"));
    this.done.catch(() => {});
  }

  /** Tries the failed sections again (the owner asked, or a new start). */
  retryFailed() {
    if (this.closed || !this.failed.size) return;
    for (const chunk of this.failed.values()) {
      this.chunks.push({
        seq: chunk.seq, at: chunk.at, speaker: chunk.speaker,
        ...(chunk.overlapMs !== undefined ? { overlapMs: chunk.overlapMs } : {}),
        ...(chunk.source !== undefined ? { source: chunk.source } : {}),
      });
    }
    this.chunks.sort((a, b) => a.seq - b.seq);
    this.failed.clear();
    this.settled = false;
    void this.saveSpool().catch(() => {});
    this.kick();
  }

  private kick() {
    if (this.working || this.closed) return;
    clearTimeout(this.retryTimer);
    this.working = this.work().catch((error) => {
      // A file or spool write failed; the sections stay in the spool and the worker tries again shortly.
      this.error = message(error);
      this.changed();
      if (!this.closed) this.retryTimer = setTimeout(() => this.kick(), Math.max(this.retryDelay, 50) * 2);
    }).finally(() => {
      this.working = undefined;
      if (!this.closed && !this.retryTimer && (this.chunks.length || this.markers.length)) this.kick();
    });
  }

  private async work() {
    this.retryTimer = undefined;
    while (!this.closed && (this.chunks.length || this.markers.length)) {
      if (this.markers.length) {
        const markers = this.markers;
        this.markers = [];
        try { await this.commit({ markers }); }
        catch (error) { this.markers.unshift(...markers); throw error; }
        continue;
      }
      const chunk = this.chunks[0];
      let srt: string;
      let tries = 0;
      for (;;) {
        try {
          srt = await this.platform.transcribeSpooled(this.session, chunk.seq, this.spool.meta.language,
            this.spool.quality, this.spool.vad, this.buildPrompt(chunk.speaker));
          this.error = "";
          break;
        } catch (error) {
          if (this.closed) return;
          tries++;
          this.error = message(error);
          this.changed();
          if (tries >= transcribeTries) break;
          await sleep(this.retryDelay * tries);
          if (this.closed) return;
        }
      }
      if (tries >= transcribeTries) {
        // The section stays in the spool with its audio and waits for another run; the queue goes on.
        this.chunks.shift();
        this.failed.set(chunk.seq, { ...chunk, tries, error: this.error });
        try { this.onFailedChunk?.(chunk.at, chunk.speaker); } catch { /* live view never holds up the queue */ }
        await this.saveSpool();
        this.changed();
        continue;
      }
      const overlap = chunk.overlapMs ?? 0;
      // Preserve raw Whisper cues in the archival transcript file; filter noise for rolling prompt context and live chips.
      const lines = parseSrt(srt!)
        .filter((cue) => cue.endMs > overlap)
        .map((cue) => ({ at: chunk.at + Math.max(overlap, cue.startMs), speaker: chunk.speaker, text: cue.text }));
      const cleanLines = lines
        .map((line) => ({ ...line, text: cleanTranscriptLine(line.text) }))
        .filter((line) => line.text.length > 0);
      if (cleanLines.length) {
        this.lastLineBySpeaker.set(chunk.speaker, cleanLines[cleanLines.length - 1].text.slice(-120));
      }
      await this.commit({ seq: chunk.seq, lines, overlap: overlap > 0 });
      if (this.closed) return;
      this.chunks.shift();
      if (cleanLines.length && !this.finished) {
        try { this.onLines?.(cleanLines); } catch { /* suggestions never hold up the transcript */ }
      }
      if (this.keepAudio() && this.platform.keepTranscriptAudio) {
        // Kept audio is a choice of the owner; if keeping fails the transcript still goes on, and the error shows.
        await this.platform.keepTranscriptAudio(this.session, chunk.seq, this.spool.file).catch((error) => {
          this.error = message(error);
        });
      }
      // Only once its lines are in the file does the section leave the spool.
      await this.platform.dropTranscriptSpool(this.session, chunk.seq).catch(() => {});
      this.changed();
    }
    if (!this.closed && this.finished && !this.chunks.length && !this.adding && !this.markers.length && !this.settled) {
      this.spool.meta.recording = false;
      this.spool.meta.incomplete = this.incomplete || undefined;
      await this.commit();
      // Re-check after awaiting commit(): reopen() or new chunks may have arrived while committing.
      if (this.closed || !this.finished || this.chunks.length || this.adding || this.markers.length || this.settled) {
        if (!this.closed) this.kick();
        return;
      }
      this.settled = true;
      if (!this.failures) {
        await this.platform.dropTranscriptSpool(this.session).catch(() => {});
        this.closed = true;
      } else await this.saveSpool();
      this.changed();
      this.doneWaiters.resolve(this.spool.file);
      try { this.onSettled?.(this.spool.file); } catch { /* the queue must never fail on a listener */ }
    }
  }

  private async read(): Promise<ParsedTranscript> {
    const parsed = parseTranscript(await this.platform.readTranscript(this.spool.file));
    if (!parsed) throw new Error("Invalid transcript");
    return parsed;
  }

  /**
   * Writes the file from what is on the disk now plus this change: lines of one section (unless the file already
   * holds that section), markers, and this session's properties. Head, title, keep and lines written by others stay.
   */
  private commit(change: { seq?: number; lines?: { at: number; speaker: string; text: string }[]; markers?: number[]; overlap?: boolean } = {}) {
    return withTranscriptFile(this.spool.file, async () => {
      const base = await this.read();
      if (this.closed) throw new Error("closed");
      const applied = { ...base.applied };
      const entries = [...base.entries];
      const appended: TranscriptEntry[] = [];
      if (change.seq !== undefined && !segmentApplied(applied, this.session, change.seq)) {
        const [first, ...rest] = change.lines ?? [];
        if (first) {
          const previous = change.overlap ? entries.findLast((entry) => "text" in entry && entry.speaker === first.speaker && entry.at <= first.at) : undefined;
          if (previous && "text" in previous) {
            const text = trimRepeatedContext(first.text, previous.text);
            if (text) appended.push({ ...first, text });
          } else appended.push(first);
          appended.push(...rest);
        }
        applied[this.session] = [...applied[this.session] ?? [], change.seq];
      }
      for (const at of change.markers ?? []) appended.push({ at, marker: true });
      entries.push(...appended);
      const own = this.spool.meta;
      const meta: TranscriptMeta = {
        ...base.meta,
        id: own.id,
        participants: [...new Set([...base.meta.participants, ...own.participants])],
        language: base.meta.language,
        end: own.end,
        recording: own.recording,
        incomplete: own.incomplete,
        profile: base.meta.profile ?? own.profile,
      };
      own.participants = meta.participants;
      const text = renderTranscript({ meta, entries, headText: base.headText, applied }, this.sections());
      await this.platform.writeTranscript(this.spool.file, text, false);
      this.lineCount = entries.length;
      if (appended.length && !this.closed) {
        try { this.onEntries?.(appended); } catch { /* The document view must not hold up the spool. */ }
      }
    });
  }

  private saveSpool(expectedFolder?: string) {
    const spool: SpoolMeta = { ...this.spool, failed: [...this.failed.values()].map(({ seq, tries, error }) => ({ seq, tries, error })) };
    return this.platform.spoolTranscriptMeta(this.session, JSON.stringify(spool), expectedFolder);
  }
}

/** What the tap worklet posts: a block of samples with the audio frame of its first sample, or the end of a run. */
type TapMessage = { frame: number; samples: Float32Array } | { gap: true } | { flushed: number };

/** One continuous stretch of a track, between start, pauses and stop. Its sections count from its first sample. */
type Run = { down: Downsampler; segmenter: SpeechSegmenter; origin: number; nextFrame: number; live?: WhisperLiveSession; liveTimer?: ReturnType<typeof setInterval>; liveActiveFrames?: number; liveSilenceFrames?: number };

type Tap = { track: MediaStreamTrack; speaker: string; node?: AudioWorkletNode; source?: MediaStreamAudioSourceNode; run?: Run };

export type CallAudioSources = { own?: MediaStreamTrack; remote: { track: MediaStreamTrack; speaker: string }[] };

export type LiveStreamBridge = {
  infer: WhisperInferFn;
  onTentative(speaker: string, text: string): void;
  onCommitted?(speaker: string): void;
  stop?(): void;
};

const liveSpeechRmsThreshold = 0.012;
const liveSilenceTailSamples = 16_000 * 0.9;

function chunkHasSpeech(samples: Float32Array): boolean {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, samples.length)) >= liveSpeechRmsThreshold;
}

/** Web Audio side: one tap per track, each with its own segmenter, so speakers come from tracks, not from guessing. */
export class CallTranscriber {
  private context?: AudioContext;
  private loading?: Promise<void>;
  private anchor?: number;
  private flushes = 0;
  private readonly flushWaiters = new Map<number, () => void>();
  private readonly taps = new Map<string, Tap>();
  private stopped = false;
  private syncGeneration = 0;
  private liveFailures = 0;
  private liveDisabled = false;
  paused = false;

  constructor(readonly session: TranscriptSession, private readonly ownName: string, private readonly failed: (message: string) => void,
    private readonly captureChanged: () => void = () => {}, private liveBridge?: LiveStreamBridge) {}

  private createLiveForTap(tap: Tap): { live: WhisperLiveSession; liveTimer: ReturnType<typeof setInterval> } | undefined {
    const bridge = this.liveBridge;
    if (!bridge || this.liveDisabled || this.stopped) return undefined;
    const live = new WhisperLiveSession({
      language: this.session.language,
      glossary: () => this.session.glossary,
      infer: bridge.infer,
      onCommitted: () => {
        this.liveFailures = 0;
        bridge.onCommitted?.(tap.speaker);
      },
      onTentative: (words) => {
        this.liveFailures = 0;
        bridge.onTentative(tap.speaker, words.map((w) => w.word).join(" "));
      },
    });
    const liveTimer = setInterval(() => {
      if (this.stopped || this.paused || this.liveDisabled) return;
      void live.step(false).catch(() => {
        this.liveFailures += 1;
        if (this.liveFailures >= 3 && !this.liveDisabled) {
          this.liveDisabled = true;
          this.teardownAllLive();
          this.liveBridge?.stop?.();
        }
      });
    }, 900);
    return { live, liveTimer };
  }

  private teardownAllLive() {
    for (const tap of this.taps.values()) {
      const run = tap.run;
      if (!run) continue;
      if (run.liveTimer) { clearInterval(run.liveTimer); run.liveTimer = undefined; }
      if (run.live) {
        run.live.abort();
        run.live = undefined;
      }
      this.liveBridge?.onTentative(tap.speaker, "");
    }
  }

  setLiveBridge(bridge: LiveStreamBridge | undefined) {
    if (this.liveBridge === bridge) return;
    this.teardownAllLive();
    this.liveBridge = bridge;
    this.liveFailures = 0;
    this.liveDisabled = false;
    if (!bridge || this.stopped) return;
    for (const tap of this.taps.values()) {
      if (!tap.run || tap.run.live) continue;
      const attached = this.createLiveForTap(tap);
      if (attached) {
        tap.run.live = attached.live;
        tap.run.liveTimer = attached.liveTimer;
        tap.run.liveActiveFrames = 0;
        tap.run.liveSilenceFrames = 0;
      }
    }
  }

  get captureSuspended() { return this.context?.state === "suspended"; }

  /** Follows the call's tracks: new participants get a tap, gone ones are flushed and removed. */
  async sync(sources: CallAudioSources) {
    if (this.stopped) return;
    const generation = ++this.syncGeneration;
    const wanted = new Map<string, { track: MediaStreamTrack; speaker: string }>();
    if (sources.own?.readyState === "live") wanted.set(sources.own.id, { track: sources.own, speaker: this.ownName });
    for (const item of sources.remote) if (item.track.readyState === "live") wanted.set(item.track.id, item);
    for (const [id, tap] of this.taps) if (!wanted.has(id)) this.detach(id, tap);
    if (![...wanted.keys()].some((id) => !this.taps.has(id))) return;
    if (!this.context) {
      this.context = new AudioContext();
      const context = this.context;
      context.onstatechange = () => this.captureChanged();
      this.loading = context.audioWorklet.addModule(new URL("call-transcript-tap.js", document.baseURI).href);
      if (context.state === "suspended") void context.resume().catch((error) => {
        if (!this.stopped && this.context === context) this.failed(message(error));
      });
    }
    try { await this.loading; }
    catch (error) {
      const failedCtx = this.context;
      this.context = undefined;
      this.loading = undefined;
      void failedCtx?.close().catch(() => {});
      if (!this.stopped && generation === this.syncGeneration) this.failed(message(error));
      return;
    }
    if (generation !== this.syncGeneration) return;
    for (const [id, { track, speaker }] of wanted) {
      if (this.taps.has(id) || !this.context || this.stopped) continue;
      this.attach(id, track, speaker);
    }
  }

  /**
   * Wall-clock time of an audio frame. All taps share the context's sample clock, so sections of different
   * speakers, pauses and markers stay on one time base however long the call runs.
   */
  private wallAt(frame: number): number {
    const context = this.context!;
    this.anchor ??= Date.now() - context.currentTime * 1000;
    return this.anchor + frame / context.sampleRate * 1000;
  }

  private endRun(tap: Tap) {
    const run = tap.run;
    tap.run = undefined;
    if (run?.liveTimer) clearInterval(run.liveTimer);
    if (run?.live) {
      void run.live.finalize().catch(() => {});
      this.liveBridge?.onTentative(tap.speaker, "");
    }
    run?.segmenter.flush();
  }

  private attach(id: string, track: MediaStreamTrack, speaker: string) {
    const context = this.context!;
    const tap: Tap = { track, speaker };
    this.taps.set(id, tap);
    this.session.addParticipant(speaker);
    tap.source = context.createMediaStreamSource(new MediaStream([track]));
    tap.node = new AudioWorkletNode(context, "koala-transcript-tap", { numberOfInputs: 1, numberOfOutputs: 0 });
    tap.node.port.onmessage = (event: MessageEvent<TapMessage>) => {
      const data = event.data;
      if ("flushed" in data) {
        this.flushWaiters.get(data.flushed)?.();
        return;
      }
      if ("gap" in data) {
        this.endRun(tap);
        return;
      }
      // A jump in the frame count is a pause (or a dropout): the run ends and the next counts from its own start.
      if (!tap.run || data.frame !== tap.run.nextFrame) {
        this.endRun(tap);
        const origin = this.wallAt(data.frame);
        const attached = this.createLiveForTap(tap);
        tap.run = {
          origin, nextFrame: data.frame, down: new Downsampler(context.sampleRate),
          segmenter: new SpeechSegmenter((section) => this.emit(tap, origin + section.startMs, section.samples, section.overlapMs),
            this.session.usesVad ? sileroAssistedTranscriptAudioOptions : liveTranscriptAudioOptions),
          live: attached?.live,
          liveTimer: attached?.liveTimer,
          liveActiveFrames: 0,
          liveSilenceFrames: 0,
        };
      }
      const run = tap.run;
      run.nextFrame = data.frame + data.samples.length;
      const downsampled = run.down.push(data.samples);
      run.segmenter.push(downsampled);
      // Energy gate: skip silent/muted tracks so 4–8 participants never trigger a silence decode storm.
      if (run.live && !this.paused && downsampled.length > 0) {
        if (chunkHasSpeech(downsampled)) {
          run.liveActiveFrames = (run.liveActiveFrames ?? 0) + downsampled.length;
          run.liveSilenceFrames = 0;
          run.live.pushAudio(downsampled);
        } else if ((run.liveActiveFrames ?? 0) > 0) {
          run.liveSilenceFrames = (run.liveSilenceFrames ?? 0) + downsampled.length;
          if (run.liveSilenceFrames <= liveSilenceTailSamples) {
            run.live.pushAudio(downsampled);
          } else {
            run.liveActiveFrames = 0;
          }
        }
      }
    };
    if (this.paused) tap.node.port.postMessage({ paused: true });
    tap.source.connect(tap.node);
  }

  private emit(tap: Tap, at: number, samples: Float32Array, overlapMs?: number) {
    void this.session.addSection(tap.speaker, Math.round(at), encodeWav(samples, speechRate), tap.track.id, overlapMs)
      .catch((error) => this.failed(message(error)));
  }

  private detach(id: string, tap: Tap) {
    this.endRun(tap);
    tap.source?.disconnect();
    tap.node?.port.close();
    tap.node?.disconnect();
    this.taps.delete(id);
  }

  /**
   * Pause for a private word: the worklet hands over what it heard up to now and then keeps nothing until resume;
   * the run after the pause starts at its own first frame, so no sample of the pause reaches a section.
   */
  setPaused(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
    for (const tap of this.taps.values()) tap.node?.port.postMessage({ paused });
  }

  /**
   * Ends listening. Takes what the worklets still hold (up to one block) into the last sections, waiting at most
   * `drainMs`. Never throws: hang-up, lock and logout must always get through.
   */
  async stop(drainMs = 300) {
    if (this.stopped) return;
    this.stopped = true;
    const taps = [...this.taps];
    if (drainMs > 0 && taps.length) {
      await Promise.all(taps.map(([, tap]) => new Promise<void>((resolve) => {
        const id = ++this.flushes;
        const timer = setTimeout(() => { this.flushWaiters.delete(id); resolve(); }, drainMs);
        this.flushWaiters.set(id, () => { clearTimeout(timer); this.flushWaiters.delete(id); resolve(); });
        try { tap.node?.port.postMessage({ flush: id }); }
        catch { this.flushWaiters.get(id)?.(); }
      })));
    }
    this.stopNow();
  }

  /** Ends listening at once (lock, logout): what reached the page is kept, the worklet's last block is not waited for. */
  stopNow() {
    this.stopped = true;
    for (const [id, tap] of this.taps) {
      try { this.detach(id, tap); } catch { /* a closed track cannot stop the hang-up */ }
    }
    this.liveBridge?.stop?.();
    if (this.context) {
      this.context.onstatechange = null;
      void this.context.close().catch(() => {});
    }
    this.context = undefined;
  }
}
