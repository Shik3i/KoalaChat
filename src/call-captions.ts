/** Live call captions: cuts call audio into short spoken segments and has the local Whisper transcribe them. */

export const captionRate = 16_000;
const frameMs = 30;
const frameLength = captionRate * frameMs / 1000;
const speechLevel = 0.012;
const minSpeechMs = 600;
const pauseMs = 650;
const maxSegmentMs = 12_000;
const prerollMs = 240;
const maxQueue = 3;

export type CaptionSpeaker = "self" | "remote";
export type CaptionLine = { speaker: CaptionSpeaker; text: string; at: number };

/** 16-bit mono PCM WAV, the format the Whisper host accepts. */
export function encodeWav(samples: Float32Array, rate = captionRate): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  for (const [offset, label] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) {
    bytes.set(new TextEncoder().encode(label), offset);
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
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  }
  return bytes;
}

/** Averages the context's rate down to 16 kHz, carrying the fractional position across buffers. */
export class Downsampler {
  private readonly ratio: number;
  private position = 0;
  private sum = 0;
  private count = 0;

  constructor(inputRate: number) {
    this.ratio = inputRate / captionRate;
  }

  push(input: Float32Array): Float32Array {
    if (this.ratio === 1) return input.slice();
    const output: number[] = [];
    for (const sample of input) {
      this.sum += sample;
      this.count++;
      this.position++;
      if (this.position >= this.ratio) {
        this.position -= this.ratio;
        output.push(this.sum / this.count);
        this.sum = this.count = 0;
      }
    }
    return Float32Array.from(output);
  }
}

/**
 * Energy-based segmenting: a segment starts at speech, ends after a pause or at the length cap,
 * and is kept only if it holds enough speech. Silence never reaches Whisper, which would invent text for it.
 */
export class SpeechSegmenter {
  private pending = new Float32Array(0);
  private preroll: Float32Array[] = [];
  private segment: Float32Array[] = [];
  private segmentFrames = 0;
  private speechFrames = 0;
  private silentFrames = 0;

  push(samples: Float32Array): Float32Array[] {
    const done: Float32Array[] = [];
    const joined = new Float32Array(this.pending.length + samples.length);
    joined.set(this.pending);
    joined.set(samples, this.pending.length);
    let offset = 0;
    for (; offset + frameLength <= joined.length; offset += frameLength) {
      const frame = joined.slice(offset, offset + frameLength);
      const ended = this.frame(frame);
      if (ended) done.push(ended);
    }
    this.pending = joined.slice(offset);
    return done;
  }

  /** Hands out what was said so far, for example when the call ends. */
  flush(): Float32Array | undefined {
    const segment = this.finish();
    this.pending = new Float32Array(0);
    this.preroll = [];
    return segment;
  }

  private frame(frame: Float32Array): Float32Array | undefined {
    let energy = 0;
    for (const sample of frame) energy += sample * sample;
    const speaking = Math.sqrt(energy / frame.length) >= speechLevel;
    if (!this.segment.length) {
      if (!speaking) {
        this.preroll.push(frame);
        if (this.preroll.length > prerollMs / frameMs) this.preroll.shift();
        return;
      }
      this.segment = this.preroll;
      this.segmentFrames = this.preroll.length;
      this.preroll = [];
    }
    this.segment.push(frame);
    this.segmentFrames++;
    if (speaking) {
      this.speechFrames++;
      this.silentFrames = 0;
    } else this.silentFrames++;
    if (this.silentFrames * frameMs >= pauseMs || this.segmentFrames * frameMs >= maxSegmentMs) return this.finish();
  }

  private finish(): Float32Array | undefined {
    const frames = this.segment;
    const enough = this.speechFrames * frameMs >= minSpeechMs;
    this.segment = [];
    this.segmentFrames = this.speechFrames = this.silentFrames = 0;
    if (!enough || !frames.length) return;
    const out = new Float32Array(frames.reduce((size, frame) => size + frame.length, 0));
    let at = 0;
    for (const frame of frames) { out.set(frame, at); at += frame.length; }
    return out;
  }
}

/** Whisper marks silence and noise in brackets and repeats stock phrases on near-silence; neither is a caption. */
export function cleanCaption(text: string): string {
  const cleaned = text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (/^(untertitel (im auftrag|der amara)|vielen dank( fürs zuschauen)?[.!]?$|thanks? (you )?for watching)/iu.test(cleaned)) return "";
  return /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : "";
}

type Channel = {
  key: string;
  source: MediaStreamAudioSourceNode;
  processor: ScriptProcessorNode;
  downsampler: Downsampler;
  segmenter: SpeechSegmenter;
};

/** Captions for one call. Audio stays in this process; only the local Whisper host sees it. */
export class LiveCaptions {
  private context?: AudioContext;
  private sink?: GainNode;
  private readonly channels = new Map<CaptionSpeaker, Channel>();
  private readonly queue: { speaker: CaptionSpeaker; samples: Float32Array }[] = [];
  private working = false;
  private stopped = false;

  constructor(
    private readonly transcribe: (wav: Uint8Array) => Promise<string>,
    private readonly onLine: (line: CaptionLine) => void,
    private readonly onBusy: (busy: boolean) => void = () => {},
  ) {}

  /** Follows the call's streams; a changed set of audio tracks gets a fresh source node. */
  attach(speaker: CaptionSpeaker, stream: MediaStream | undefined) {
    if (this.stopped) return;
    const tracks = stream?.getAudioTracks().filter((track) => track.readyState === "live") ?? [];
    const key = tracks.map((track) => track.id).join(",");
    const current = this.channels.get(speaker);
    if (current?.key === key) return;
    if (current) this.detach(speaker, current);
    if (!stream || !tracks.length || !globalThis.AudioContext) return;
    this.context ??= new AudioContext();
    if (this.context.state === "suspended") void this.context.resume().catch(() => {});
    if (!this.sink) {
      this.sink = this.context.createGain();
      this.sink.gain.value = 0;
      this.sink.connect(this.context.destination);
    }
    const source = this.context.createMediaStreamSource(new MediaStream(tracks));
    // A worklet would need its own module URL; the processor runs inside the page and is enough for 16 kHz speech.
    const processor = this.context.createScriptProcessor(4096, 1, 1);
    const channel: Channel = {
      key, source, processor, downsampler: new Downsampler(this.context.sampleRate), segmenter: new SpeechSegmenter(),
    };
    processor.onaudioprocess = (event) => {
      if (this.stopped || this.channels.get(speaker) !== channel) return;
      const input = event.inputBuffer.getChannelData(0);
      for (const samples of channel.segmenter.push(channel.downsampler.push(input))) this.enqueue(speaker, samples);
    };
    source.connect(processor);
    processor.connect(this.sink);
    this.channels.set(speaker, channel);
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    for (const [speaker, channel] of this.channels) this.detach(speaker, channel, false);
    this.queue.length = 0;
    void this.context?.close().catch(() => {});
    this.context = this.sink = undefined;
  }

  private detach(speaker: CaptionSpeaker, channel: Channel, keepTail = true) {
    channel.processor.onaudioprocess = null;
    try { channel.source.disconnect(); } catch {}
    try { channel.processor.disconnect(); } catch {}
    this.channels.delete(speaker);
    const tail = channel.segmenter.flush();
    if (keepTail && tail) this.enqueue(speaker, tail);
  }

  private enqueue(speaker: CaptionSpeaker, samples: Float32Array) {
    this.queue.push({ speaker, samples });
    // Live means recent: when Whisper falls behind, the oldest unspoken segments go.
    while (this.queue.length > maxQueue) this.queue.shift();
    void this.drain();
  }

  private async drain() {
    if (this.working) return;
    this.working = true;
    this.onBusy(true);
    try {
      while (!this.stopped && this.queue.length) {
        const { speaker, samples } = this.queue.shift()!;
        const at = Date.now();
        let text = "";
        try { text = cleanCaption(await this.transcribe(encodeWav(samples))); }
        catch { continue; } // Busy with another transcript or cancelled: this segment is skipped, the call goes on.
        if (!this.stopped && text) this.onLine({ speaker, text, at });
      }
    } finally {
      this.working = false;
      if (!this.stopped) this.onBusy(false);
    }
  }
}
