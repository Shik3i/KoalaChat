/**
 * Local call audio recording (16 kHz / 16-bit mono PCM WAV) for Whisper testing and personal archiving.
 * Mirrors call-transcript-ui: posts an encrypted `m.notice` BEFORE recording starts (refuses to record if
 * the notice fails), mixes own + remote tracks via Web Audio into a streaming WAV file, and shows a clear badge.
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

type ActiveRec = {
  id: string;
  file: string;
  folder: string;
  callId: string;
  roomId: string;
  owner: MatrixConnector;
  startedAt: number;
  context: AudioContext;
  processor: ScriptProcessorNode;
  sources: Map<string, { track: MediaStreamTrack; node: MediaStreamAudioSourceNode }>;
  queue: Promise<void>;
  pcmPending: number[];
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

  function flush(rec: ActiveRec) {
    if (!rec.pcmPending.length || !deps.platform.appendCallRecording) return;
    const sampleCount = rec.pcmPending.length;
    const chunk = new Uint8Array(sampleCount * 2);
    const view = new DataView(chunk.buffer);
    for (let i = 0; i < sampleCount; i++) {
      view.setInt16(i * 2, rec.pcmPending[i], true);
    }
    rec.pcmPending.length = 0;
    rec.bytes += chunk.byteLength;
    rec.queue = rec.queue
      .then(() => deps.platform.appendCallRecording!(rec.id, chunk))
      .catch((error) => {
        deps.status(String(error), "error");
        void stop();
      });
  }

  function syncTracks(rec: ActiveRec) {
    const streams = rec.owner.callStreams?.();
    const desired = new Map<string, MediaStreamTrack>();
    const addTrack = (key: string, track?: MediaStreamTrack) => {
      if (track && track.readyState === "live") desired.set(key, track);
    };
    addTrack("local", streams?.local?.getAudioTracks()[0]);
    addTrack("remote", streams?.remote?.getAudioTracks()[0]);
    for (const member of streams?.group ?? []) {
      addTrack(`g:${member.id}`, member.stream.getAudioTracks()[0]);
    }
    for (const [key, entry] of rec.sources) {
      if (desired.get(key) !== entry.track) {
        try { entry.node.disconnect(); } catch { /* ignore */ }
        rec.sources.delete(key);
      }
    }
    for (const [key, track] of desired) {
      if (rec.sources.has(key)) continue;
      try {
        const node = rec.context.createMediaStreamSource(new MediaStream([track]));
        node.connect(rec.processor);
        rec.sources.set(key, { track, node });
      } catch { /* ignore disconnected track */ }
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
      await context.resume().catch(() => {});
      if (isEnded()) {
        await context.close().catch(() => {});
        context = undefined;
        await deps.platform.finishCallRecording?.(created.id).catch(() => {});
        created = undefined;
        await announce(owner, call.roomId, call.callId, false).catch(() => {});
        return;
      }
      const down = new Downsampler(context.sampleRate);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const rec: ActiveRec = {
        id: created.id, file: created.file, folder: created.folder,
        callId: call.callId, roomId: call.roomId, owner, startedAt,
        context, processor, sources: new Map(), queue: Promise.resolve(), pcmPending: [], bytes: 0,
      };
      const sink = context.createGain();
      sink.gain.value = 0;
      processor.connect(sink);
      sink.connect(context.destination);
      processor.onaudioprocess = (event) => {
        if (active !== rec) return;
        const input = event.inputBuffer.getChannelData(0);
        const resampled = down.push(input);
        for (let i = 0; i < resampled.length; i++) {
          const v = Math.max(-1, Math.min(1, resampled[i]));
          rec.pcmPending.push(Math.round(v < 0 ? v * 0x8000 : v * 0x7fff));
        }
        if (rec.pcmPending.length >= speechRate / 2) flush(rec);
      };
      syncTracks(rec);
      rec.timer = setInterval(() => {
        if (active === rec) render();
      }, 1000);
      active = rec;
      created = undefined;
      context = undefined;
      recent = undefined;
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
    rec.processor.onaudioprocess = null;
    for (const { node } of rec.sources.values()) {
      try { node.disconnect(); } catch { /* ignore */ }
    }
    rec.sources.clear();
    try { rec.processor.disconnect(); } catch { /* ignore */ }
    flush(rec);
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
