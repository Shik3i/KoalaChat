/**
 * Local call audio recording (16 kHz / 16-bit mono PCM WAV) for Whisper testing and personal archiving.
 * Mirrors call-transcript-ui: posts an encrypted status notice BEFORE recording starts (hidden from chat
 * timelines via `isTranscriptionNoticeContent`), captures own + remote tracks via per-track AudioWorklet
 * taps (`call-transcript-tap.js`), and mixes them cleanly off the main thread onto a shared 16 kHz clock.
 */
import { Downsampler, speechRate } from "./call-transcript-audio";
import type { ActiveCallState } from "./connector";
import type { MatrixConnector } from "./matrix";
import { t } from "./i18n";
import type { Platform } from "./platform";

export type CallRecordingDeps = {
  platform: Platform;
  roomName(roomId: string): string;
  memberName(roomId: string, userId: string): string;
  status(text: string, kind?: "info" | "success" | "error"): void;
};

/** Bounded-memory float mixer aligning multiple 16 kHz call tracks onto one sample clock. */
export class CallAudioMixer {
  private buf = new Float32Array(0);
  private bufStart = 0;
  private filled = 0;
  private initialized = false;
  private readonly latencySamples: number;
  private readonly maxBufferSamples: number;

  constructor(latencyMs = 250, maxBufferMs = 2000) {
    this.latencySamples = Math.max(0, Math.round((latencyMs / 1000) * speechRate));
    this.maxBufferSamples = Math.max(this.latencySamples + 1, Math.round((maxBufferMs / 1000) * speechRate));
  }

  push(startSample: number, samples: Float32Array) {
    if (!samples.length) return;
    if (!this.initialized) {
      this.bufStart = startSample;
      this.initialized = true;
    }
    let srcOffset = 0;
    let dstStart = startSample - this.bufStart;
    if (dstStart < 0) {
      srcOffset = -dstStart;
      dstStart = 0;
    }
    const count = samples.length - srcOffset;
    if (count <= 0) return;
    const needed = dstStart + count;
    if (needed > this.maxBufferSamples) {
      // Drop oldest buffered samples if a track clock jumped far ahead so memory stays strictly bounded.
      const shift = needed - this.maxBufferSamples;
      if (shift >= this.filled) {
        this.filled = 0;
        this.bufStart += shift;
      } else {
        this.buf.copyWithin(0, shift, this.filled);
        this.buf.fill(0, this.filled - shift, this.filled);
        this.filled -= shift;
        this.bufStart += shift;
      }
      dstStart = Math.max(0, startSample + srcOffset - this.bufStart);
    }
    const finalEnd = dstStart + count;
    if (finalEnd > this.buf.length) {
      const nextLen = Math.min(this.maxBufferSamples, Math.max(finalEnd, this.buf.length * 2, speechRate));
      const next = new Float32Array(nextLen);
      if (this.filled > 0) next.set(this.buf.subarray(0, this.filled));
      this.buf = next;
    }
    for (let i = 0; i < count; i++) {
      this.buf[dstStart + i] += samples[srcOffset + i];
    }
    if (finalEnd > this.filled) this.filled = finalEnd;
  }

  readySamples(flushAll = false): number {
    if (!this.initialized) return 0;
    return flushAll ? this.filled : Math.max(0, this.filled - this.latencySamples);
  }

  drainPcm16(flushAll = false): Uint8Array | undefined {
    const count = this.readySamples(flushAll);
    if (count <= 0) return undefined;
    const chunk = new Uint8Array(count * 2);
    const view = new DataView(chunk.buffer);
    for (let i = 0; i < count; i++) {
      const v = Math.max(-1, Math.min(1, this.buf[i]));
      view.setInt16(i * 2, Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), true);
    }
    const remain = this.filled - count;
    if (remain > 0) {
      this.buf.copyWithin(0, count, this.filled);
      this.buf.fill(0, remain, this.filled);
    } else {
      this.buf.fill(0, 0, this.filled);
    }
    this.filled = remain;
    this.bufStart += count;
    return chunk;
  }
}

type TapData = { frame: number; samples: Float32Array } | { gap: true } | { flushed: number };

type TrackTap = {
  track: MediaStreamTrack;
  source: MediaStreamAudioSourceNode;
  node: AudioWorkletNode;
  down: Downsampler;
  nextFrame?: number;
  outPos: number;
};

type ActiveRec = {
  id: string;
  file: string;
  folder: string;
  callId: string;
  roomId: string;
  owner: MatrixConnector;
  startedAt: number;
  context: AudioContext;
  mixer: CallAudioMixer;
  taps: Map<string, TrackTap>;
  queue: Promise<void>;
  bytes: number;
  timer?: ReturnType<typeof setInterval>;
};

export function callRecordingSupported(platform: Platform): boolean {
  return Boolean(platform.startCallRecording && platform.appendCallRecording && platform.finishCallRecording);
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function createCallRecordingUi(deps: CallRecordingDeps) {
  let active: ActiveRec | undefined;
  let starting = false;
  let lastCall: ActiveCallState | undefined;
  let lastOwner: MatrixConnector | undefined;
  let recent: { file: string; folder: string; bytes: number } | undefined;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

  const supported = () => callRecordingSupported(deps.platform);

  const announce = (owner: MatrixConnector, roomId: string, callId: string, on: boolean) => {
    if (!owner.announceCallRecording) return Promise.reject(new Error(t("recordings.unavailable")));
    return owner.announceCallRecording(roomId, callId, on, t(on ? "recordings.noticeStart" : "recordings.noticeStop"));
  };

  function flush(rec: ActiveRec, all = false) {
    if (!deps.platform.appendCallRecording) return;
    const chunk = rec.mixer.drainPcm16(all);
    if (!chunk) return;
    rec.bytes += chunk.byteLength;
    rec.queue = rec.queue
      .then(() => deps.platform.appendCallRecording!(rec.id, chunk))
      .catch((error) => {
        deps.status(String(error), "error");
        void stop();
      });
  }

  function detachTap(rec: ActiveRec, key: string, tap: TrackTap) {
    tap.node.port.onmessage = null;
    try { tap.source.disconnect(); } catch { /* ignore */ }
    try { tap.node.disconnect(); } catch { /* ignore */ }
    try { tap.node.port.close(); } catch { /* ignore */ }
    rec.taps.delete(key);
  }

  function syncTracks(rec: ActiveRec) {
    const streams = rec.owner.callStreams?.();
    const call = lastCall?.callId === rec.callId ? lastCall : rec.owner.activeCall();
    const desired = new Map<string, MediaStreamTrack>();
    const addTrack = (key: string, track?: MediaStreamTrack) => {
      if (track && track.readyState === "live") desired.set(key, track);
    };
    addTrack("local", streams?.local?.getAudioTracks()[0]);
    if (call?.rtc && rec.owner.transcriptionMicrophones) {
      for (const { track, participantId } of rec.owner.transcriptionMicrophones()) {
        addTrack(`rtc:${participantId}`, track);
      }
    } else if (call?.group) {
      for (const member of streams?.group ?? []) {
        addTrack(`g:${member.id}`, member.stream.getAudioTracks()[0]);
      }
    } else {
      addTrack("remote", streams?.remote?.getAudioTracks()[0]);
    }
    for (const [key, tap] of [...rec.taps]) {
      if (desired.get(key) !== tap.track) detachTap(rec, key, tap);
    }
    for (const [key, track] of desired) {
      if (rec.taps.has(key)) continue;
      try {
        const source = rec.context.createMediaStreamSource(new MediaStream([track]));
        const node = new AudioWorkletNode(rec.context, "koala-transcript-tap", { numberOfInputs: 1, numberOfOutputs: 0 });
        const tap: TrackTap = {
          track, source, node, down: new Downsampler(rec.context.sampleRate), outPos: 0,
        };
        node.port.onmessage = (event: MessageEvent<TapData>) => {
          if (active !== rec) return;
          const data = event.data;
          if (!data || "flushed" in data) return;
          if ("gap" in data) {
            tap.nextFrame = undefined;
            return;
          }
          if (tap.nextFrame === undefined || data.frame !== tap.nextFrame) {
            tap.down = new Downsampler(rec.context.sampleRate);
            tap.outPos = Math.round((data.frame / rec.context.sampleRate) * speechRate);
          }
          tap.nextFrame = data.frame + data.samples.length;
          const resampled = tap.down.push(data.samples);
          rec.mixer.push(tap.outPos, resampled);
          tap.outPos += resampled.length;
          if (rec.mixer.readySamples(false) >= speechRate / 2) flush(rec, false);
        };
        source.connect(node);
        rec.taps.set(key, tap);
      } catch (error) {
        console.warn(`Call recording could not attach track "${key}"`, error);
      }
    }
  }

  async function start(call: ActiveCallState, owner: MatrixConnector) {
    if (!supported() || active || starting || call.phase !== "connected") return;
    starting = true;
    render();
    try {
      await announce(owner, call.roomId, call.callId, true);
    } catch {
      starting = false;
      deps.status(t("recordings.noticeFailed"), "error");
      render();
      return;
    }
    let created: { id: string; file: string; folder: string } | undefined;
    let context: AudioContext | undefined;
    const isEnded = () => lastCall?.callId !== call.callId || lastCall.phase === "ended";
    try {
      const startedAt = Date.now();
      created = await deps.platform.startCallRecording!(deps.roomName(call.roomId), startedAt);
      if (isEnded()) {
        await deps.platform.finishCallRecording?.(created.id).catch(() => {});
        created = undefined;
        await announce(owner, call.roomId, call.callId, false).catch(() => {});
        return;
      }
      context = new AudioContext();
      await Promise.all([
        context.audioWorklet.addModule(new URL("call-transcript-tap.js", document.baseURI).href),
        context.resume().catch(() => {}),
      ]);
      if (isEnded()) {
        await context.close().catch(() => {});
        context = undefined;
        await deps.platform.finishCallRecording?.(created.id).catch(() => {});
        created = undefined;
        await announce(owner, call.roomId, call.callId, false).catch(() => {});
        return;
      }
      const rec: ActiveRec = {
        id: created.id, file: created.file, folder: created.folder,
        callId: call.callId, roomId: call.roomId, owner, startedAt,
        context, mixer: new CallAudioMixer(), taps: new Map(), queue: Promise.resolve(), bytes: 0,
      };
      active = rec;
      created = undefined;
      context = undefined;
      recent = undefined;
      syncTracks(rec);
      rec.timer = setInterval(() => {
        if (active !== rec) return;
        syncTracks(rec);
        flush(rec, false);
        render();
      }, 1000);
      deps.status(t("recordings.started"), "info");
    } catch (error) {
      await context?.close().catch(() => {});
      if (created) await deps.platform.finishCallRecording?.(created.id).catch(() => {});
      await announce(owner, call.roomId, call.callId, false).catch(() => {});
      deps.status(error instanceof Error ? error.message : String(error), "error");
    } finally {
      starting = false;
      render();
    }
  }

  async function stop() {
    const rec = active;
    if (!rec) return;
    active = undefined;
    if (rec.timer) clearInterval(rec.timer);
    for (const [key, tap] of [...rec.taps]) detachTap(rec, key, tap);
    flush(rec, true);
    await rec.context.close().catch(() => {});
    await rec.queue.catch(() => {});
    const done = await deps.platform.finishCallRecording?.(rec.id).catch(() => undefined);
    await announce(rec.owner, rec.roomId, rec.callId, false).catch(() => {});
    if (done) {
      recent = done;
      deps.status(t("recordings.saved", { file: done.file }), "success");
    }
    render();
  }

  function render() {
    const call = lastCall;
    const btn = el<HTMLButtonElement>("call-record-toggle");
    const badge = el("call-record-badge");
    const result = el("call-record-result");
    const inCall = Boolean(call && call.phase !== "ended" && !(call.direction === "incoming" && call.phase === "ringing"));
    const connected = Boolean(call && call.phase === "connected");
    const own = Boolean(active && call && active.callId === call.callId);
    if (btn) {
      btn.hidden = !supported() || !inCall;
      btn.disabled = starting || (!own && !connected);
      btn.dataset.active = String(own);
      btn.setAttribute("aria-pressed", String(own));
      btn.title = t(own ? "recordings.stop" : "recordings.start");
      btn.setAttribute("aria-label", t(own ? "recordings.stop" : "recordings.start"));
    }
    const peers = (call?.recordedBy ?? []).map((id) => deps.memberName(call!.roomId, id));
    if (badge) {
      badge.hidden = !inCall || (!own && !peers.length);
      badge.textContent = own
        ? `● ${t("recordings.badgeOwn")} ${formatDuration(Date.now() - active!.startedAt)}${peers.length ? " · " + t("recordings.badgePeer", { names: peers.join(", ") }) : ""}`
        : peers.length ? `● ${t("recordings.badgePeer", { names: peers.join(", ") })}` : "";
    }
    if (result) {
      result.hidden = !recent || inCall;
      const statusEl = el("call-record-result-status");
      if (recent && statusEl) {
        statusEl.textContent = t("recordings.saved", { file: recent.file });
      }
    }
  }

  function sync(call: ActiveCallState | undefined, owner: MatrixConnector | undefined) {
    lastCall = call;
    lastOwner = owner;
    if (active) {
      if (!call || call.phase === "ended" || call.callId !== active.callId) {
        void stop();
      } else {
        syncTracks(active);
      }
    }
    render();
  }

  function bind(signal: AbortSignal) {
    el("call-record-toggle")?.addEventListener("click", () => {
      if (active) void stop();
      else if (lastCall && lastOwner) void start(lastCall, lastOwner);
    }, { signal });
    el("call-record-result-open")?.addEventListener("click", () => {
      void deps.platform.openCallRecordingsFolder?.().catch((error) => deps.status(String(error), "error"));
    }, { signal });
    el("call-record-result-close")?.addEventListener("click", () => {
      recent = undefined;
      render();
    }, { signal });
    signal.addEventListener("abort", () => { void stop(); }, { once: true });
    render();
  }

  return {
    bind,
    sync,
    stop,
    isRecording: () => Boolean(active),
  };
}

export type CallRecordingUi = ReturnType<typeof createCallRecordingUi>;
