/**
 * Real-time streaming dictation controller for the composer draft.
 *
 * Captures raw 16 kHz mono speech via the CSP-safe `call-transcript-tap.js` AudioWorklet
 * (bypassing WebRTC's aggressive noiseSuppression/echoCancellation so Whisper keeps crisp
 * consonants), downsamples through the 15-tap Hann-sinc FIR filter, and streams live
 * committed + tentative words through the warm `whisper-server` using `WhisperLiveSession`.
 *
 * Capture starts immediately while `whisper-server` warms up so the first syllable is never
 * clipped. If `whisper-server` is unavailable or fails mid-utterance, the buffered PCM falls
 * back cleanly to `platform.transcribeWhisper` using the user's selected quality, VAD, and glossary.
 */
import { conditionSpeechPcm, Downsampler, encodeWav, speechRate, TranscriptAudioConditioner } from "./call-transcript-audio";
import { cleanTranscriptLine, isWhisperNoise } from "./call-transcript-text";
import type { Platform } from "./platform";
import { WhisperLiveSession, type WhisperInferFn } from "./whisper-live-session";

export type WhisperQuality = "base" | "small" | "turbo";

export type DictationOptions = {
  platform: Platform;
  language: "auto" | "de" | "en";
  quality: WhisperQuality;
  vad: boolean;
  glossary?: string;
  deviceId?: string;
  onUpdate: (state: { committed: string; tentative: string; live: boolean; quality?: WhisperQuality; backend?: "gpu" | "cpu"; serverFailed?: boolean }) => void;
  onLevel?: (rms: number) => void;
  onStatus?: (message: string) => void;
};

type TapMessage = { frame: number; samples: Float32Array } | { gap: true } | { flushed: number };

const maxBackupSamples = speechRate * 120; // 2 minutes of 16 kHz mono float32 backup PCM

export function joinDictationText(committed: string, tentative: string): string {
  const c = committed.trim();
  const tn = tentative.trim();
  if (!c) return tn;
  if (!tn) return c;
  return `${c} ${tn}`;
}

export class LiveDictationController {
  private stream?: MediaStream;
  private context?: AudioContext;
  private source?: MediaStreamAudioSourceNode;
  private worklet?: AudioWorkletNode;
  private downsampler?: Downsampler;
  private conditioner?: TranscriptAudioConditioner;
  private live?: WhisperLiveSession;
  private liveTimer?: ReturnType<typeof setInterval>;
  private pendingChunks: Float32Array[] = [];
  private backupChunks: Float32Array[] = [];
  private backupSamples = 0;
  private committedText = "";
  private tentativeText = "";
  private serverReady = false;
  private serverFailed = false;
  private activeQuality?: WhisperQuality;
  private activeBackend?: "gpu" | "cpu";
  private opts?: DictationOptions;
  private running = false;
  private stopping = false;
  private generation = 0;
  private flushSeq = 0;
  private flushWaiter?: () => void;

  get isActive(): boolean {
    return this.running;
  }

  private pushBackup(chunk: Float32Array): void {
    if (this.backupSamples >= maxBackupSamples) return;
    const take = Math.min(chunk.length, maxBackupSamples - this.backupSamples);
    this.backupChunks.push(take === chunk.length ? chunk : chunk.subarray(0, take));
    this.backupSamples += take;
  }

  private flattenBackup(): Float32Array {
    const out = new Float32Array(this.backupSamples);
    let offset = 0;
    for (const chunk of this.backupChunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  private emit(): void {
    this.opts?.onUpdate({
      committed: this.committedText,
      tentative: this.tentativeText,
      live: this.serverReady && !this.serverFailed,
      quality: this.activeQuality,
      backend: this.activeBackend,
      serverFailed: this.serverFailed,
    });
  }

  private handlePcm16k(chunk: Float32Array): void {
    if (!chunk.length || this.stopping) return;
    const copy = chunk.slice();
    let sum = 0;
    for (let i = 0; i < copy.length; i++) sum += copy[i] * copy[i];
    const rms = Math.sqrt(sum / copy.length);
    this.opts?.onLevel?.(Math.min(1, rms * 6));
    this.pushBackup(copy.slice());
    if (this.conditioner) this.conditioner.process(copy);
    if (this.live && !this.serverFailed) {
      this.live.pushAudio(copy);
    } else if (!this.serverFailed) {
      this.pendingChunks.push(copy);
      // Cap pre-warm buffer to 30 s to avoid unbounded memory growth.
      let total = 0;
      for (const c of this.pendingChunks) total += c.length;
      while (total > speechRate * 30 && this.pendingChunks.length > 0) {
        total -= this.pendingChunks.shift()!.length;
      }
    }
  }

  async start(opts: DictationOptions): Promise<void> {
    this.cancel();
    const gen = ++this.generation;
    this.opts = opts;
    this.pendingChunks = [];
    this.backupChunks = [];
    this.backupSamples = 0;
    this.committedText = "";
    this.tentativeText = "";
    this.serverReady = false;
    this.serverFailed = false;
    this.activeQuality = opts.quality;
    this.activeBackend = undefined;
    this.stopping = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone unavailable");
    }
    let stream: MediaStream;
    try {
      // Disable aggressive WebRTC suppression/cancellation so Whisper gets crisp consonants.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(opts.deviceId ? { deviceId: { ideal: opts.deviceId } } : {}),
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: true,
        },
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }
    if (gen !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    const context = new AudioContext();
    this.stream = stream;
    this.context = context;
    this.downsampler = new Downsampler(context.sampleRate);
    this.conditioner = new TranscriptAudioConditioner();
    try {
      await context.audioWorklet.addModule(new URL("call-transcript-tap.js", document.baseURI).href);
      if (context.state === "suspended") await context.resume().catch(() => {});
    } catch (err) {
      this.teardownAudio();
      throw err;
    }
    if (gen !== this.generation) {
      this.teardownAudio();
      return;
    }

    const source = context.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(context, "koala-transcript-tap", { numberOfInputs: 1, numberOfOutputs: 0 });
    worklet.port.onmessage = (event: MessageEvent<TapMessage>) => {
      if (gen !== this.generation) return;
      const data = event.data;
      if ("flushed" in data) {
        this.flushWaiter?.();
        this.flushWaiter = undefined;
        return;
      }
      if ("samples" in data && this.downsampler) {
        this.handlePcm16k(this.downsampler.push(data.samples));
      }
    };
    source.connect(worklet);
    this.source = source;
    this.worklet = worklet;
    this.running = true;

    // Warm up whisper-server in parallel while the microphone is already buffering.
    if (opts.platform.whisperServerStart && opts.platform.whisperServerInfer) {
      void opts.platform.whisperServerStart({
        language: opts.language,
        quality: opts.quality,
        greedy: true,
        vad: opts.vad,
        owner: "dictation",
      }).then((started) => {
        if (gen !== this.generation || this.stopping) return;
        this.serverReady = true;
        this.activeQuality = started.quality ?? opts.quality;
        this.activeBackend = started.backend;
        const infer: WhisperInferFn = async (wavBytes, inferOpts) => {
          const res = await opts.platform.whisperServerInfer!(wavBytes, {
            language: inferOpts.language,
            prompt: inferOpts.prompt,
          });
          return res;
        };
        const live = new WhisperLiveSession({
          language: opts.language,
          minStepSec: 1.0,
          glossary: opts.glossary,
          infer,
          onCommitted: (words) => {
            if (gen !== this.generation) return;
            const added = words.map((w) => w.word).join(" ").trim();
            if (added) {
              this.committedText = this.committedText ? `${this.committedText} ${added}` : added;
            }
            this.tentativeText = "";
            this.emit();
          },
          onTentative: (words) => {
            if (gen !== this.generation) return;
            this.tentativeText = words.map((w) => w.word).join(" ").trim();
            this.emit();
          },
        });
        for (const chunk of this.pendingChunks) live.pushAudio(chunk);
        this.pendingChunks = [];
        this.live = live;
        this.emit();
        void live.step(false).catch(() => {
          if (gen === this.generation && !this.stopping) {
            this.serverFailed = true;
            this.emit();
          }
        });
        this.liveTimer = setInterval(() => {
          if (gen !== this.generation || this.stopping || this.serverFailed) return;
          void live.step(false).catch(() => {
            if (gen === this.generation && !this.stopping) {
              this.serverFailed = true;
              this.emit();
            }
          });
        }, 900);
      }).catch(() => {
        if (gen !== this.generation) return;
        this.serverFailed = true;
        this.pendingChunks = [];
        this.emit();
      });
    } else {
      this.serverFailed = true;
    }
  }

  private async flushWorklet(timeoutMs = 250): Promise<void> {
    if (!this.worklet) return;
    const id = ++this.flushSeq;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.flushWaiter = undefined;
        resolve();
      }, timeoutMs);
      this.flushWaiter = () => {
        clearTimeout(timer);
        resolve();
      };
      try { this.worklet!.port.postMessage({ flush: id }); }
      catch { clearTimeout(timer); this.flushWaiter = undefined; resolve(); }
    });
  }

  async stop(): Promise<{ text: string; quality?: WhisperQuality; backend?: "gpu" | "cpu" }> {
    if (!this.running) return { text: "" };
    const gen = this.generation;
    const opts = this.opts!;
    this.stopping = true;
    if (this.liveTimer) { clearInterval(this.liveTimer); this.liveTimer = undefined; }
    await this.flushWorklet();
    this.teardownAudio();

    try {
      // Primary path: finalize the live Whisper session (instant on warm server).
      if (this.live && !this.serverFailed) {
        try {
          await this.live.finalize();
          if (gen !== this.generation) return { text: "" };
          const text = joinDictationText(this.committedText, this.tentativeText).trim();
          const cleaned = isWhisperNoise(text) ? "" : cleanTranscriptLine(text);
          if (cleaned) {
            return { text: cleaned, quality: this.activeQuality, backend: this.activeBackend };
          }
        } catch {
          this.serverFailed = true;
        }
      }
      // Fallback path: transcribe buffered raw 16 kHz PCM using the user's real quality/VAD/glossary.
      if (this.backupSamples > speechRate * 0.25 && opts.platform.transcribeWhisper) {
        const wav = encodeWav(conditionSpeechPcm(this.flattenBackup(), speechRate), speechRate);
        const raw = await opts.platform.transcribeWhisper(wav, opts.language, "text", {
          quality: opts.quality,
          vad: opts.vad,
          prompt: opts.glossary,
        });
        if (gen !== this.generation) return { text: "" };
        const cleaned = isWhisperNoise(raw) ? "" : cleanTranscriptLine(raw.trim());
        return { text: cleaned, quality: opts.quality, backend: "cpu" };
      }
      return { text: "", quality: this.activeQuality, backend: this.activeBackend };
    } finally {
      if (gen === this.generation) {
        this.running = false;
        this.stopping = false;
        this.live?.abort();
        this.live = undefined;
        this.pendingChunks = [];
        this.backupChunks = [];
        this.backupSamples = 0;
      }
    }
  }

  private teardownAudio(): void {
    try { this.source?.disconnect(); } catch {}
    try { this.worklet?.disconnect(); } catch {}
    this.source = undefined;
    this.worklet = undefined;
    this.downsampler = undefined;
    this.conditioner = undefined;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try { track.stop(); } catch {}
      }
      this.stream = undefined;
    }
    if (this.context) {
      void this.context.close().catch(() => {});
      this.context = undefined;
    }
  }

  cancel(): void {
    this.generation += 1;
    this.running = false;
    this.stopping = false;
    if (this.liveTimer) { clearInterval(this.liveTimer); this.liveTimer = undefined; }
    if (this.flushWaiter) { this.flushWaiter(); this.flushWaiter = undefined; }
    this.live?.abort();
    this.live = undefined;
    this.teardownAudio();
    this.pendingChunks = [];
    this.backupChunks = [];
    this.backupSamples = 0;
    this.committedText = "";
    this.tentativeText = "";
    this.serverReady = false;
    this.serverFailed = false;
  }
}
