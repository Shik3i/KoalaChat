/**
 * F-46: transcribes a running call on this device. Each track (own microphone, every remote participant) is tapped
 * separately with Web Audio, cut into speech sections and spooled encrypted to the profile; one worker hands the
 * sections to the Whisper extension in order and rewrites the call's Markdown file. The transcript may lag behind
 * the call, but no section is dropped: what is still waiting at hang-up, lock or a crash is finished on the next start.
 */
import { Downsampler, encodeWav, SpeechSegmenter } from "./call-transcript-audio";
import { parseSrt } from "./call-transcript-text";
import {
  defaultHeadSections, parseTranscript, renderTranscript, transcriptId,
  type HeadSections, type TranscriptEntry, type TranscriptLanguage, type TranscriptMeta,
} from "./call-transcript-doc";
import { t } from "./i18n";
import type { Platform } from "./platform";

type SpoolPlatform = Required<Pick<Platform, "writeTranscript" | "readTranscript" | "spoolTranscriptAudio" | "spoolTranscriptMeta" |
  "transcribeSpooled" | "dropTranscriptSpool">>;

type SpoolChunk = { seq: number; at: number; speaker: string; tries?: number };
type SpoolMeta = { version: 1; file: string; meta: TranscriptMeta; chunks: SpoolChunk[]; nextSeq: number };

export const whisperModelLabel = "whisper base-q5_1";

export function transcriptionSupported(platform: Platform): platform is Platform & SpoolPlatform {
  return Boolean(platform.writeTranscript && platform.readTranscript && platform.spoolTranscriptAudio && platform.spoolTranscriptMeta &&
    platform.transcribeSpooled && platform.dropTranscriptSpool && platform.listTranscriptSpool);
}

/** File, spool and Whisper queue of one transcribed call. Free of Web Audio, so it runs in tests. */
export class TranscriptSession {
  private entries: TranscriptEntry[] = [];
  private headText = "";
  private working?: Promise<void>;
  private finished = false;
  private adding = 0;
  private closed = false;
  private writeChain: Promise<unknown> = Promise.resolve();
  private readonly doneWaiters: { resolve(file: string): void; reject(error: Error): void } = { resolve() {}, reject() {} };
  /** Resolves with the file name once the last section is written and the spool is empty. */
  readonly done = new Promise<string>((resolve, reject) => {
    this.doneWaiters.resolve = resolve;
    this.doneWaiters.reject = reject;
  });
  error = "";

  private constructor(
    private readonly platform: SpoolPlatform,
    readonly session: string,
    private spool: SpoolMeta,
    private readonly sections: () => HeadSections,
    private readonly changed: () => void,
  ) {}

  static async start(platform: SpoolPlatform, input: {
    room: string; roomId: string; language: TranscriptLanguage; participants: string[]; start?: number;
  }, sections: () => HeadSections = () => defaultHeadSections, changed: () => void = () => {}): Promise<TranscriptSession> {
    const start = input.start ?? Date.now();
    const meta: TranscriptMeta = {
      id: transcriptId(input.room, start), room: input.room, roomId: input.roomId, start,
      participants: [...new Set(input.participants)], language: input.language,
      transcribedBy: whisperModelLabel, recording: true, keep: false,
    };
    const file = await platform.writeTranscript(meta.id + ".md", renderTranscript({ meta, entries: [] }, sections()), true);
    meta.id = file.slice(0, -3);
    const session = new TranscriptSession(platform, crypto.randomUUID(), { version: 1, file, meta, chunks: [], nextSeq: 0 }, sections, changed);
    await session.saveSpool();
    // The first write had the old id when the name was taken; write it again with the final one.
    if (file !== transcriptId(input.room, start) + ".md") await session.writeFile();
    return session;
  }

  /** Picks up a session left in the spool by a hang-up during lock, a crash or a closed window. */
  static async resume(platform: SpoolPlatform, session: string, raw: string,
    sections: () => HeadSections = () => defaultHeadSections, changed: () => void = () => {}): Promise<TranscriptSession | undefined> {
    let spool: SpoolMeta;
    try {
      spool = JSON.parse(raw) as SpoolMeta;
      if (spool.version !== 1 || typeof spool.file !== "string" || !Array.isArray(spool.chunks)) return undefined;
    } catch { return undefined; }
    const resumed = new TranscriptSession(platform, session, spool, sections, changed);
    const existing = await platform.readTranscript(spool.file).then(parseTranscript, () => undefined);
    if (existing) {
      resumed.entries = existing.entries;
      resumed.headText = existing.headText.includes("[!info]") ? "" : existing.headText;
    } else {
      // The file was moved or deleted meanwhile; what is still in the spool gets a new one.
      resumed.spool.file = await platform.writeTranscript(spool.file, renderTranscript({ meta: spool.meta, entries: [] }, sections()), true);
    }
    resumed.finished = true;
    resumed.spool.meta.end ??= Math.max(spool.meta.start, ...resumed.entries.map((entry) => entry.at));
    resumed.kick();
    return resumed;
  }

  get file() { return this.spool.file; }
  get meta(): Readonly<TranscriptMeta> { return this.spool.meta; }
  get pending() { return this.spool.chunks.length; }
  get lines() { return this.entries.length; }

  addParticipant(name: string) {
    if (this.closed || this.spool.meta.participants.includes(name)) return;
    this.spool.meta.participants.push(name);
    void this.saveSpool().catch(() => {});
  }

  async addSection(speaker: string, at: number, wav: Uint8Array) {
    if (this.closed || this.finished) return;
    const seq = this.spool.nextSeq++;
    // Sections flushed at hang-up are still on their way to the spool when `finish` comes; the end waits for them.
    this.adding++;
    try {
      await this.platform.spoolTranscriptAudio(this.session, seq, wav);
      this.spool.chunks.push({ seq, at, speaker });
      this.addParticipant(speaker);
      await this.saveSpool();
    } finally {
      this.adding--;
      this.changed();
      this.kick();
    }
  }

  mark(at = Date.now()) {
    if (this.closed || this.finished) return;
    this.entries.push({ at, marker: true });
    void this.writeFile().catch(() => {});
    this.changed();
  }

  /** The call is over; the queue still runs until every section is text. */
  finish(end = Date.now()) {
    if (this.finished) return;
    this.finished = true;
    this.spool.meta.end = end;
    void this.saveSpool().catch(() => {});
    this.kick();
  }

  /** Stops working without losing anything: the spool stays for the next start. */
  close() {
    this.closed = true;
    this.doneWaiters.reject(new Error("closed"));
    this.done.catch(() => {});
  }

  private kick() {
    if (this.working || this.closed) return;
    let failed = false;
    this.working = this.work().catch((error) => {
      // A file or spool write failed; the sections stay in the spool and the next start continues.
      failed = true;
      this.error = error instanceof Error ? error.message : String(error);
      this.changed();
    }).finally(() => {
      this.working = undefined;
      if (!failed && !this.closed && this.spool.chunks.length) this.kick();
    });
  }

  private async work() {
    while (!this.closed && this.spool.chunks.length) {
      const chunk = this.spool.chunks[0];
      let srt: string;
      try {
        srt = await this.platform.transcribeSpooled(this.session, chunk.seq, this.spool.meta.language);
        this.error = "";
      } catch (error) {
        if (this.closed) return;
        chunk.tries = (chunk.tries ?? 0) + 1;
        this.error = error instanceof Error ? error.message : String(error);
        this.changed();
        if (chunk.tries < 3) {
          await new Promise((resolve) => setTimeout(resolve, 1_500 * chunk.tries!));
          continue;
        }
        // The section stays visible as a gap in the raw text rather than vanishing.
        srt = `1\n00:00:00,000 --> 00:00:00,000\n${t("transcripts.sectionFailed")}\n`;
      }
      for (const cue of parseSrt(srt)) this.entries.push({ at: chunk.at + cue.startMs, speaker: chunk.speaker, text: cue.text });
      this.spool.chunks.shift();
      await this.writeFile();
      await this.saveSpool();
      await this.platform.dropTranscriptSpool(this.session, chunk.seq).catch(() => {});
      this.changed();
    }
    if (!this.closed && this.finished && !this.spool.chunks.length && !this.adding) {
      this.spool.meta.recording = false;
      await this.writeFile();
      await this.platform.dropTranscriptSpool(this.session).catch(() => {});
      this.closed = true;
      this.doneWaiters.resolve(this.spool.file);
      this.changed();
    }
  }

  private saveSpool() {
    return this.platform.spoolTranscriptMeta(this.session, JSON.stringify(this.spool));
  }

  private writeFile() {
    const text = renderTranscript({ meta: this.spool.meta, entries: this.entries, headText: this.headText }, this.sections());
    const write = this.writeChain.then(() => this.platform.writeTranscript(this.spool.file, text, false));
    this.writeChain = write.catch(() => {});
    return write;
  }
}

type Tap = { track: MediaStreamTrack; speaker: string; node?: AudioWorkletNode; source?: MediaStreamAudioSourceNode;
  segmenter: SpeechSegmenter; down: Downsampler; startedAt: number; samples: number };

export type CallAudioSources = { own?: MediaStreamTrack; remote: { track: MediaStreamTrack; speaker: string }[] };

/** Web Audio side: one tap per track, each with its own segmenter, so speakers come from tracks, not from guessing. */
export class CallTranscriber {
  private context?: AudioContext;
  private loading?: Promise<void>;
  private readonly taps = new Map<string, Tap>();
  paused = false;

  constructor(readonly session: TranscriptSession, private readonly ownName: string, private readonly failed: (message: string) => void) {}

  /** Follows the call's tracks: new participants get a tap, gone ones are flushed and removed. */
  async sync(sources: CallAudioSources) {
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
      this.failed(error instanceof Error ? error.message : String(error));
      return;
    }
    for (const [id, { track, speaker }] of wanted) {
      if (this.taps.has(id) || !this.context) continue;
      this.attach(id, track, speaker);
    }
  }

  private attach(id: string, track: MediaStreamTrack, speaker: string) {
    const context = this.context!;
    const tap: Tap = {
      track, speaker, startedAt: Date.now(), samples: 0,
      down: new Downsampler(context.sampleRate),
      segmenter: new SpeechSegmenter((section) => {
        const at = tap.startedAt + section.startMs;
        void this.session.addSection(tap.speaker, at, encodeWav(section.samples))
          .catch((error) => this.failed(error instanceof Error ? error.message : String(error)));
      }),
    };
    this.taps.set(id, tap);
    this.session.addParticipant(speaker);
    tap.source = context.createMediaStreamSource(new MediaStream([track]));
    tap.node = new AudioWorkletNode(context, "koala-transcript-tap", { numberOfInputs: 1, numberOfOutputs: 0 });
    tap.node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (this.paused) return;
      const samples = tap.down.push(event.data);
      // The clock of a tap starts with its first sample, so sections line up with wall-clock time.
      if (!tap.samples) tap.startedAt = Date.now() - Math.round(samples.length / 16);
      tap.samples += samples.length;
      tap.segmenter.push(samples);
    };
    tap.source.connect(tap.node);
  }

  private detach(id: string, tap: Tap) {
    tap.segmenter.flush();
    tap.source?.disconnect();
    tap.node?.port.close();
    tap.node?.disconnect();
    this.taps.delete(id);
  }

  /** Pause for a private word: what was said so far is kept, nothing more is heard until resume. */
  setPaused(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
    for (const tap of this.taps.values()) {
      tap.segmenter.flush();
      // After the pause the taps count time afresh.
      tap.samples = 0;
    }
  }

  /** Ends listening. Never throws: hang-up, lock and logout must always get through. */
  stop() {
    for (const [id, tap] of this.taps) {
      try { this.detach(id, tap); } catch { /* a closed track cannot stop the hang-up */ }
    }
    void this.context?.close().catch(() => {});
    this.context = undefined;
  }
}
