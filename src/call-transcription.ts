/**
 * F-46: transcribes a running call on this device. Each track (own microphone, every remote participant) is tapped
 * separately with Web Audio, cut into speech sections and spooled encrypted to the profile; one worker hands the
 * sections to the Whisper extension in order and writes the call's Markdown file. The transcript may lag behind
 * the call, but no confirmed section is lost: a section is confirmed once its audio, speaker and time are in the
 * spool, it leaves the spool only after its lines are in the file, and the file remembers which sections it holds,
 * so a crash at any step neither loses a section nor writes its lines twice.
 */
import { Downsampler, encodeWav, speechRate, SpeechSegmenter } from "./call-transcript-audio";
import { parseSrt } from "./call-transcript-text";
import {
  defaultHeadSections, parseTranscript, renderTranscript, segmentApplied, transcriptId,
  type HeadSections, type ParsedTranscript, type TranscriptEntry, type TranscriptLanguage, type TranscriptMeta,
} from "./call-transcript-doc";
import type { Platform, TranscriptSpoolEntry } from "./platform";

type SpoolPlatform = Required<Pick<Platform, "writeTranscript" | "readTranscript" | "spoolTranscriptAudio" | "spoolTranscriptMeta" |
  "transcribeSpooled" | "dropTranscriptSpool">> & Pick<Platform, "claimTranscript" | "keepTranscriptAudio">;

type SpoolChunk = { seq: number; at: number; speaker: string };
type FailedChunk = SpoolChunk & { tries: number; error: string };
/** Version 1 (PR #54) kept the sections in the meta; version 2 keeps them next to their audio. */
type SpoolMeta = {
  version: 2; file: string; meta: TranscriptMeta; nextSeq: number;
  failed?: { seq: number; tries: number; error: string }[];
};
type SpoolMetaV1 = { version: 1; file: string; meta: TranscriptMeta; nextSeq: number; chunks: SpoolChunk[] };

export const whisperModelLabel = "whisper base-q5_1";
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
  private markers: number[] = [];
  private working?: Promise<void>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private finished = false;
  private adding = 0;
  private closed = false;
  private settled = false;
  private lineCount = 0;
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
    room: string; roomId: string; language: TranscriptLanguage; participants: string[]; start?: number; profile?: string;
  }, sections: () => HeadSections = () => defaultHeadSections, changed: () => void = () => {}): Promise<TranscriptSession> {
    const start = input.start ?? Date.now();
    const meta: TranscriptMeta = {
      id: transcriptId(input.room, start), room: input.room, roomId: input.roomId, start,
      participants: [...new Set(input.participants)], language: input.language,
      transcribedBy: whisperModelLabel, recording: true, keep: false, profile: input.profile,
    };
    const file = await platform.writeTranscript(meta.id + ".md", renderTranscript({ meta, entries: [] }, sections()), true);
    meta.id = file.slice(0, -3);
    const session = new TranscriptSession(platform, crypto.randomUUID(), { version: 2, file, meta, nextSeq: 0 }, sections, changed);
    await session.saveSpool();
    // The first write had the old id when the name was taken; write it again with the final one.
    if (file !== transcriptId(input.room, start) + ".md") await session.commit();
    return session;
  }

  /**
   * Switches the transcript on again in a call that already has a file: the same file goes on, with its language,
   * lines, markers, head and properties. A file that is gone meanwhile is written anew under its name.
   */
  static async continueFile(platform: SpoolPlatform, file: string, fallback: Parameters<typeof TranscriptSession.start>[1],
    sections: () => HeadSections = () => defaultHeadSections, changed: () => void = () => {}): Promise<TranscriptSession> {
    const existing = await platform.readTranscript(file).then(parseTranscript, () => undefined);
    if (!existing) return TranscriptSession.start(platform, fallback, sections, changed);
    const meta: TranscriptMeta = { ...existing.meta, recording: true, end: undefined, incomplete: undefined,
      profile: existing.meta.profile ?? fallback.profile };
    const session = new TranscriptSession(platform, crypto.randomUUID(), { version: 2, file, meta, nextSeq: 0 }, sections, changed);
    session.lineCount = existing.entries.length;
    await session.saveSpool();
    await session.commit();
    return session;
  }

  /** Picks up a session left in the spool by a hang-up during lock, a crash or a closed window. */
  static async resume(platform: SpoolPlatform, entry: TranscriptSpoolEntry, profile?: string,
    sections: () => HeadSections = () => defaultHeadSections, changed: () => void = () => {}): Promise<TranscriptSession | undefined> {
    let stored: SpoolMeta | SpoolMetaV1;
    try {
      stored = JSON.parse(entry.meta ?? "") as SpoolMeta | SpoolMetaV1;
      if ((stored.version !== 1 && stored.version !== 2) || typeof stored.file !== "string" || !stored.meta) return undefined;
    } catch { return undefined; }
    const chunks: SpoolChunk[] = [];
    const audio = new Set(entry.audio);
    for (const { seq, info } of entry.chunks) {
      try {
        const parsed = JSON.parse(info) as { at?: unknown; speaker?: unknown };
        if (typeof parsed.at === "number" && typeof parsed.speaker === "string") chunks.push({ seq, at: parsed.at, speaker: parsed.speaker });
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
      nextSeq: Math.max(stored.nextSeq ?? 0, ...entry.audio.map((seq) => seq + 1), ...chunks.map((chunk) => chunk.seq + 1)),
    };
    const resumed = new TranscriptSession(platform, entry.session, spool, sections, changed);
    // Every waiting section gets a fresh set of tries, also those that failed last time.
    resumed.chunks = chunks;
    if (!stored.meta.profile && platform.claimTranscript) {
      // A spool from before profile tags: this profile's own spool names the file, which proves whose it is.
      await platform.claimTranscript(spool.file, false).catch(() => {});
    }
    const existing = await resumed.read();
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
  get failures() { return this.failed.size; }
  get lines() { return this.lineCount; }
  get language() { return this.spool.meta.language; }
  get recording() { return !this.finished && !this.closed; }

  addParticipant(name: string) {
    if (this.closed || this.spool.meta.participants.includes(name)) return;
    this.spool.meta.participants.push(name);
    void this.saveSpool().catch(() => {});
  }

  /**
   * Hands one section to the spool. Resolves once audio, speaker and time are stored together; rejects when that
   * failed, and then the caller must stop listening, because what it hears next could not be kept either.
   */
  async addSection(speaker: string, at: number, wav: Uint8Array) {
    if (this.closed || this.finished) return;
    const seq = this.spool.nextSeq++;
    // Sections flushed at hang-up are still on their way to the spool when `finish` comes; the end waits for them.
    this.adding++;
    try {
      await this.saveSpool();
      await this.platform.spoolTranscriptAudio(this.session, seq, wav, JSON.stringify({ at, speaker }));
      this.chunks.push({ seq, at, speaker });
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
    for (const chunk of this.failed.values()) this.chunks.push({ seq: chunk.seq, at: chunk.at, speaker: chunk.speaker });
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
          srt = await this.platform.transcribeSpooled(this.session, chunk.seq, this.spool.meta.language);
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
        await this.saveSpool();
        this.changed();
        continue;
      }
      const lines = parseSrt(srt!).map((cue) => ({ at: chunk.at + cue.startMs, speaker: chunk.speaker, text: cue.text }));
      await this.commit({ seq: chunk.seq, lines });
      this.chunks.shift();
      if (lines.length && !this.finished) {
        try { this.onLines?.(lines); } catch { /* suggestions never hold up the transcript */ }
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
      this.spool.meta.incomplete = this.failed.size > 0 || undefined;
      await this.commit();
      this.settled = true;
      if (!this.failed.size) {
        await this.platform.dropTranscriptSpool(this.session).catch(() => {});
        this.closed = true;
      } else await this.saveSpool();
      this.changed();
      this.doneWaiters.resolve(this.spool.file);
      try { this.onSettled?.(this.spool.file); } catch { /* the queue must never fail on a listener */ }
    }
  }

  /** The file as it is now; `undefined` when it is gone (or not a transcript of this profile). */
  private async read(): Promise<ParsedTranscript | undefined> {
    try { return parseTranscript(await this.platform.readTranscript(this.spool.file)); }
    catch { return undefined; }
  }

  /**
   * Writes the file from what is on the disk now plus this change: lines of one section (unless the file already
   * holds that section), markers, and this session's properties. Head, title, keep and lines written by others stay.
   */
  private commit(change: { seq?: number; lines?: TranscriptEntry[]; markers?: number[] } = {}) {
    return withTranscriptFile(this.spool.file, async () => {
      const existing = await this.read();
      const base = existing ?? { meta: this.spool.meta, entries: [], headText: "", applied: {} };
      const applied = { ...base.applied };
      const entries = [...base.entries];
      if (change.seq !== undefined && !segmentApplied(applied, this.session, change.seq)) {
        entries.push(...change.lines ?? []);
        applied[this.session] = [...applied[this.session] ?? [], change.seq];
      }
      for (const at of change.markers ?? []) entries.push({ at, marker: true });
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
      if (existing) await this.platform.writeTranscript(this.spool.file, text, false);
      else {
        // Moved or deleted meanwhile: what is still to come gets a file of its own again.
        const file = await this.platform.writeTranscript(this.spool.file, text, true);
        if (file !== this.spool.file) {
          this.spool.file = file;
          await this.saveSpool();
        }
      }
      this.lineCount = entries.length;
    });
  }

  private saveSpool() {
    const spool: SpoolMeta = { ...this.spool, failed: [...this.failed.values()].map(({ seq, tries, error }) => ({ seq, tries, error })) };
    return this.platform.spoolTranscriptMeta(this.session, JSON.stringify(spool));
  }
}

/** What the tap worklet posts: a block of samples with the audio frame of its first sample, or the end of a run. */
type TapMessage = { frame: number; samples: Float32Array } | { gap: true } | { flushed: number };

/** One continuous stretch of a track, between start, pauses and stop. Its sections count from its first sample. */
type Run = { down: Downsampler; segmenter: SpeechSegmenter; origin: number; nextFrame: number };

type Tap = { track: MediaStreamTrack; speaker: string; node?: AudioWorkletNode; source?: MediaStreamAudioSourceNode; run?: Run };

export type CallAudioSources = { own?: MediaStreamTrack; remote: { track: MediaStreamTrack; speaker: string }[] };

/** Web Audio side: one tap per track, each with its own segmenter, so speakers come from tracks, not from guessing. */
export class CallTranscriber {
  private context?: AudioContext;
  private loading?: Promise<void>;
  private anchor?: number;
  private flushes = 0;
  private readonly flushWaiters = new Map<number, () => void>();
  private readonly taps = new Map<string, Tap>();
  private stopped = false;
  paused = false;

  constructor(readonly session: TranscriptSession, private readonly ownName: string, private readonly failed: (message: string) => void) {}

  /** Follows the call's tracks: new participants get a tap, gone ones are flushed and removed. */
  async sync(sources: CallAudioSources) {
    if (this.stopped) return;
    const wanted = new Map<string, { track: MediaStreamTrack; speaker: string }>();
    if (sources.own?.readyState === "live") wanted.set(sources.own.id, { track: sources.own, speaker: this.ownName });
    for (const item of sources.remote) if (item.track.readyState === "live") wanted.set(item.track.id, item);
    for (const [id, tap] of this.taps) if (!wanted.has(id)) this.detach(id, tap);
    if (![...wanted.keys()].some((id) => !this.taps.has(id))) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.loading = this.context.audioWorklet.addModule(new URL("call-transcript-tap.js", document.baseURI).href);
    }
    try { await this.loading; }
    catch (error) {
      this.failed(message(error));
      return;
    }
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
        tap.run = {
          origin, nextFrame: data.frame, down: new Downsampler(context.sampleRate),
          segmenter: new SpeechSegmenter((section) => this.emit(tap, origin + section.startMs, section.samples)),
        };
      }
      const run = tap.run;
      run.nextFrame = data.frame + data.samples.length;
      run.segmenter.push(run.down.push(data.samples));
    };
    if (this.paused) tap.node.port.postMessage({ paused: true });
    tap.source.connect(tap.node);
  }

  private emit(tap: Tap, at: number, samples: Float32Array) {
    void this.session.addSection(tap.speaker, Math.round(at), encodeWav(samples, speechRate))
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
    void this.context?.close().catch(() => {});
    this.context = undefined;
  }
}
