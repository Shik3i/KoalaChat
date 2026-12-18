/**
 * F-46: transcript switch in the call panel, the visible sign for everyone in the call, the life cycle
 * (stop on hang-up, lock and logout; finish leftovers on the next start) and the retention sweep.
 */
import type { ActiveCallState } from "./connector";
import type { MatrixConnector } from "./matrix";
import type { Platform, PublicLlmProfile } from "./platform";
import type { Preferences } from "./preferences";
import { parseFrontMatter, isOwnTranscript, parseTranscript, renderTranscript, retentionPlan, type HeadSections } from "./call-transcript-doc";
import { summarizeTranscript, type ChatMessage } from "./call-transcript-summary";
import { isLocalEndpoint } from "./llm";
import { CallTranscriber, TranscriptSession, transcriptionSupported, type CallAudioSources } from "./call-transcription";
import { t } from "./i18n";

type Running = {
  callId: string;
  roomId: string;
  session: TranscriptSession;
  transcriber: CallTranscriber;
  owner: MatrixConnector;
};

export type CallTranscriptUiDeps = {
  platform: Platform;
  preferences(): Preferences;
  whisperReady(): boolean;
  roomName(roomId: string): string;
  memberName(roomId: string, userId: string): string;
  status(message: string, kind?: "error"): void;
  /** Profile chosen for the head, to say in the panel whether the text leaves the device afterwards. */
  summaryProfile?(): PublicLlmProfile | undefined;
  /** A transcript file is complete; the summary may follow. */
  saved(file: string): void;
  changed(): void;
};

export function createCallTranscriptUi(deps: CallTranscriptUiDeps) {
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  let running: Running | undefined;
  let starting: string | undefined;
  /** Calls in which the owner switched the transcript off; auto-start leaves them alone. */
  const declined = new Set<string>();
  const finishing = new Map<string, TranscriptSession>();
  let lastCall: ActiveCallState | undefined;
  let lastOwner: MatrixConnector | undefined;
  let folder = "";
  let whisperSupported = true;
  const sections = (): HeadSections => deps.preferences().transcriptSections;

  const supported = () => transcriptionSupported(deps.platform);
  // Unsupported systems (e.g. macOS on Intel, Linux) see the switch off with the reason, never half a feature.
  const unavailableReason = () => !supported() ? t("transcripts.desktopOnly")
    : !whisperSupported ? t("transcripts.unsupported")
    : !deps.whisperReady() ? t("transcripts.needsWhisper") : "";

  function sources(call: ActiveCallState, owner: MatrixConnector): CallAudioSources {
    const streams = owner.callStreams();
    // Only the microphone counts as "me", never the sound of a shared screen.
    const own = streams.local?.getAudioTracks()[0];
    const remote: CallAudioSources["remote"] = [];
    if (call.group) {
      for (const { userId, stream } of streams.group ?? []) {
        const name = deps.memberName(call.roomId, userId);
        for (const track of stream.getAudioTracks()) remote.push({ track, speaker: name });
      }
    } else {
      const name = call.peerName || deps.roomName(call.roomId);
      for (const track of streams.remote?.getAudioTracks() ?? []) remote.push({ track, speaker: name });
    }
    return { own, remote };
  }

  async function start(call: ActiveCallState, owner: MatrixConnector) {
    const reason = unavailableReason();
    if (reason) { deps.status(reason, "error"); return; }
    if (running || starting) return;
    starting = call.callId;
    render();
    const language = el<HTMLSelectElement>("call-transcript-language").value as Preferences["transcriptLanguage"];
    try {
      const session = await TranscriptSession.start(deps.platform as Parameters<typeof TranscriptSession.start>[0], {
        room: deps.roomName(call.roomId), roomId: call.roomId,
        language: language === "en" || language === "auto" ? language : "de",
        participants: [t("transcripts.me")],
      }, sections, () => { deps.changed(); render(); });
      const current = owner.activeCall();
      if (!current || current.callId !== call.callId || current.phase === "ended") {
        session.finish();
        return;
      }
      const transcriber = new CallTranscriber(session, t("transcripts.me"), (message) => deps.status(message, "error"));
      running = { callId: call.callId, roomId: call.roomId, session, transcriber, owner };
      void owner.announceCallTranscription(call.roomId, call.callId, true,
        t("transcripts.noticeStart")).catch(() => {});
      await transcriber.sync(sources(current, owner));
    } catch (error) {
      deps.status(t("transcripts.startFailed", { error: error instanceof Error ? error.message : String(error) }), "error");
    } finally {
      starting = undefined;
      render();
    }
  }

  /** Stops listening; the queue goes on and the file is complete once Whisper has caught up. */
  function stop(options: { announce: boolean }) {
    const current = running;
    if (!current) return;
    running = undefined;
    try { current.transcriber.stop(); } catch { /* hang-up must not fail on a closed track */ }
    current.session.finish();
    if (options.announce) {
      void current.owner.announceCallTranscription(current.roomId, current.callId, false,
        t("transcripts.noticeStop")).catch(() => {});
    }
    track(current.session);
  }

  function track(session: TranscriptSession) {
    finishing.set(session.session, session);
    void session.done.then((file) => {
      deps.status(t("transcripts.saved", { file }));
      deps.saved(file);
    }, () => {}).finally(() => {
      finishing.delete(session.session);
      render();
    });
  }

  function stateText(): string {
    if (running) {
      const { session, transcriber } = running;
      if (transcriber.paused) return t("transcripts.statePaused");
      return session.pending
        ? t("transcripts.stateQueued", { lines: session.lines, pending: session.pending })
        : t("transcripts.stateRunning", { lines: session.lines });
    }
    const pending = [...finishing.values()].reduce((sum, session) => sum + session.pending, 0);
    if (pending) return t("transcripts.stateFinishing", { pending });
    return unavailableReason() || t("transcripts.stateOff");
  }

  function render() {
    const call = lastCall;
    const menu = el<HTMLDetailsElement>("call-transcript-menu");
    const badge = el("call-transcript-badge");
    if (!menu || !badge) return;
    const inCall = Boolean(call && call.phase !== "ended" && !(call.direction === "incoming" && call.phase === "ringing"));
    const own = Boolean(running && call && running.callId === call.callId);
    menu.hidden = !inCall;
    if (!inCall) menu.open = false;
    menu.dataset.active = String(own);
    const peers = (call?.transcribedBy ?? []).map((userId) => deps.memberName(call!.roomId, userId));
    badge.hidden = !inCall || (!own && !peers.length);
    badge.dataset.paused = String(Boolean(own && running?.transcriber.paused));
    badge.textContent = own
      ? t(running!.transcriber.paused ? "transcripts.badgePaused" : "transcripts.badgeOwn") +
        (peers.length ? " · " + t("transcripts.badgePeer", { names: peers.join(", ") }) : "")
      : peers.length ? t("transcripts.badgePeer", { names: peers.join(", ") }) : "";
    el("call-transcript-state").textContent = stateText();
    const toggle = el<HTMLButtonElement>("call-transcript-toggle");
    toggle.textContent = t(own ? "transcripts.stop" : "transcripts.start");
    toggle.disabled = Boolean(starting) || (!own && Boolean(unavailableReason()));
    const pause = el<HTMLButtonElement>("call-transcript-pause");
    pause.hidden = !own;
    pause.textContent = t(running?.transcriber.paused ? "transcripts.resume" : "transcripts.pause");
    el("call-transcript-mark").hidden = !own || Boolean(running?.transcriber.paused);
    el("call-transcript-language-row").hidden = own;
    el<HTMLSelectElement>("call-transcript-language").disabled = own;
    const profile = deps.summaryProfile?.();
    el("call-transcript-hint").textContent = supported() && folder ? [t("transcripts.hintLocal", { folder }),
      profile ? t(isLocalEndpoint(profile.baseUrl) ? "transcripts.hintSummaryLocal" : "transcripts.hintOnline", { name: profile.name }) : "",
    ].filter(Boolean).join(" ") : "";
  }

  function bind(signal: AbortSignal) {
    el<HTMLSelectElement>("call-transcript-language").value = deps.preferences().transcriptLanguage;
    el("call-transcript-toggle").onclick = () => {
      if (running) {
        declined.add(running.callId);
        stop({ announce: true });
        render();
      } else if (lastCall && lastOwner) void start(lastCall, lastOwner);
    };
    el("call-transcript-pause").onclick = () => {
      if (!running) return;
      running.transcriber.setPaused(!running.transcriber.paused);
      render();
    };
    el("call-transcript-mark").onclick = () => { running?.session.mark(); render(); };
    document.addEventListener("keydown", (event) => {
      if (!running || running.transcriber.paused || !(event.ctrlKey || event.metaKey) || !event.shiftKey ||
          event.altKey || event.key.toUpperCase() !== "M") return;
      event.preventDefault();
      running.session.mark();
      render();
    }, { signal });
    document.addEventListener("pointerdown", (event) => {
      const menu = el<HTMLDetailsElement>("call-transcript-menu");
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    }, { signal });
    void deps.platform.whisperStatus?.().then((state) => { whisperSupported = state.supported; render(); }, () => {});
    if (deps.platform.transcriptsStatus) {
      void deps.platform.transcriptsStatus().then((state) => { folder = state.folder; render(); }, () => {});
    }
  }

  return {
    bind,
    /** Called with every call panel update. */
    update(call: ActiveCallState | undefined, owner: MatrixConnector | undefined) {
      lastCall = call;
      lastOwner = owner;
      if (running && (!call || !owner || call.callId !== running.callId || call.phase === "ended")) {
        // The call is over: the other side ended it as well, so no notice is needed.
        stop({ announce: false });
      }
      if (running && call && owner && call.phase !== "ended") {
        void running.transcriber.sync(sources(call, owner)).catch(() => {});
      }
      if (!running && !starting && call && owner && call.phase === "connected" && deps.preferences().transcriptAuto &&
          !declined.has(call.callId) && !unavailableReason()) {
        declined.add(call.callId);
        void start(call, owner);
      }
      render();
    },
    /** Lock, logout or profile switch: stop hearing at once; leftovers wait in the spool for the next start. */
    shutdown() {
      try { stop({ announce: false }); } catch { /* never block the lock screen */ }
      for (const session of finishing.values()) session.close();
      finishing.clear();
      lastCall = undefined;
      lastOwner = undefined;
    },
    folderChanged(value: string) { folder = value; render(); },
    /** Finishes sections a closed window or a crash left behind. */
    async resumeLeftovers() {
      if (!supported() || !deps.whisperReady() || !deps.platform.listTranscriptSpool) return;
      const platform = deps.platform as Parameters<typeof TranscriptSession.start>[0];
      for (const entry of await deps.platform.listTranscriptSpool().catch(() => [])) {
        if (running?.session.session === entry.session || finishing.has(entry.session)) continue;
        const session = entry.meta
          ? await TranscriptSession.resume(platform, entry.session, entry.meta, sections, () => { deps.changed(); render(); }).catch(() => undefined)
          : undefined;
        if (session) track(session);
        else await deps.platform.dropTranscriptSpool?.(entry.session).catch(() => {});
      }
      render();
    },
    /** Moves expired transcripts to the trash and empties the trash after its grace period. */
    async sweep(now = Date.now()) {
      if (!deps.platform.listTranscripts || !deps.platform.trashTranscript || !deps.platform.purgeTranscript) return;
      const listing = await deps.platform.listTranscripts();
      const files = listing.files.flatMap((file) => {
        const front = parseFrontMatter(file.head);
        if (!isOwnTranscript(front)) return [];
        const start = typeof front!.start === "string" ? Date.parse(front!.start) : NaN;
        return [{ name: file.name, start: Number.isFinite(start) ? start : file.modified, keep: front!.keep === true,
          recording: front!.status === "recording" }];
      });
      const plan = retentionPlan(files, listing.trash, deps.preferences().transcriptRetentionDays, now);
      for (const name of plan.toTrash) await deps.platform.trashTranscript(name).catch(() => {});
      for (const name of plan.toPurge) await deps.platform.purgeTranscript(name).catch(() => {});
      return plan;
    },
    active: () => Boolean(running),
  };
}

export type CallTranscriptUi = ReturnType<typeof createCallTranscriptUi>;

/**
 * F-46 M2: writes or rewrites the head of one transcript with the chosen AI profile. Not blocking: the raw text is
 * already in the file, and the head can be written again later, also with another profile (it replaces the old head).
 */
export function createTranscriptSummarizer(deps: {
  platform: Platform;
  preferences(): Preferences;
  profiles(): PublicLlmProfile[];
  complete(profileId: string, messages: ChatMessage[], overrides: { maxTokens: number; temperature: number }, signal?: AbortSignal): Promise<string>;
  status(message: string, kind?: "error"): void;
  changed(): void;
}) {
  const running = new Map<string, AbortController>();
  return {
    summarizing: (file: string) => running.has(file),
    abortAll() {
      for (const controller of running.values()) controller.abort();
      running.clear();
    },
    async summarize(file: string) {
      const { platform } = deps;
      const profile = deps.profiles().find((item) => item.id === deps.preferences().transcriptSummaryProfile);
      if (!profile?.model || !platform.readTranscript || !platform.writeTranscript || running.has(file)) return;
      const controller = new AbortController();
      running.set(file, controller);
      deps.changed();
      try {
        const parsed = parseTranscript(await platform.readTranscript(file));
        if (!parsed) throw new Error(t("transcripts.summaryFailed"));
        const head = await summarizeTranscript(parsed.entries, parsed.meta.language,
          (messages, options) => deps.complete(profile.id, messages, options, controller.signal), controller.signal);
        // The file may have grown or been renamed meanwhile: merge into what is there now.
        const current = parseTranscript(await platform.readTranscript(file));
        if (!current) throw new Error(t("transcripts.summaryFailed"));
        const meta = {
          ...current.meta,
          title: current.meta.title || head.title || undefined,
          summaryBy: `${profile.model} (${t(isLocalEndpoint(profile.baseUrl) ? "transcripts.local" : "transcripts.online")})`,
        };
        await platform.writeTranscript(file, renderTranscript({ meta, entries: current.entries, head }, deps.preferences().transcriptSections), false);
        deps.status(t("transcripts.summaryDone", { file }));
      } catch (error) {
        if (!controller.signal.aborted) {
          deps.status(t("transcripts.summaryError", { error: error instanceof Error ? error.message : String(error) }), "error");
        }
      } finally {
        running.delete(file);
        deps.changed();
      }
    },
  };
}
