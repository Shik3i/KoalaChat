/**
 * F-46: transcript switch in the call panel, the visible sign for everyone in the call, the life cycle
 * (stop on hang-up, lock and logout; finish leftovers on the next start) and the retention sweep.
 */
import type { ActiveCallState } from "./connector";
import type { MatrixConnector } from "./matrix";
import type { Platform, PublicLlmProfile } from "./platform";
import type { Preferences, TranscriptLiveView } from "./preferences";
import {
  parseFrontMatter, isOwnTranscript, parseTranscript, renderTranscript, retentionPlan, updateFrontMatter,
  type HeadSections, type TranscriptLanguage,
} from "./call-transcript-doc";
import { summarizeTranscript, type ChatMessage } from "./call-transcript-summary";
import { isLocalEndpoint } from "./llm";
import { CallTranscriber, TranscriptSession, transcriptionSupported, withTranscriptFile, type CallAudioSources } from "./call-transcription";
import { t } from "./i18n";
import { bindCallMenuPlacement } from "./call-menu";
import { bindLiveTranscript } from "./call-transcript-live";
import { LiveChipEngine, type LiveChip, type LiveChipOptions, type LiveLine } from "./call-live-chips";

type Running = {
  callId: string;
  roomId: string;
  session: TranscriptSession;
  transcriber: CallTranscriber;
  owner: MatrixConnector;
  admitted: Set<string>;
  notice?: Promise<void>;
  reconnecting?: boolean;
};

/** A start in progress: the notice is on its way, nothing is heard yet. */
type Starting = { callId: string; roomId: string; owner: MatrixConnector; generation: number };

export type CallTranscriptUiDeps = {
  platform: Platform;
  preferences(): Preferences;
  whisperReady(): boolean;
  confirmStorage?(folder: string): Promise<boolean>;
  canShowDocument?(owner: MatrixConnector): boolean;
  roomName(roomId: string): string;
  memberName(roomId: string, userId: string): string;
  status(message: string, kind?: "error"): void;
  /** Keeps how the live text is shown (open, folded, hidden) for this and later calls. */
  setLiveView?(view: TranscriptLiveView): void;
  /** Profile chosen for the head, to say in the panel whether the text leaves the device afterwards. */
  summaryProfile?(): PublicLlmProfile | undefined;
  /** A transcript file is complete; the summary may follow. */
  saved(file: string): void;
  changed(): void;
  /** M4: local models for the live suggestions (none when only online profiles exist). Asked per call. */
  chipModels?(): Pick<LiveChipOptions, "embed" | "decide">;
  /** M4: what a chip does; called only from the owner's click. */
  chipAction?(chip: LiveChip, call: { roomId: string; callId: string }, window: LiveLine[]): Promise<void>;
  /** M4: the transcript runs (sign on the call koala) or a local model thinks (pet state). */
  petState?(state: { transcribing: boolean; thinking: boolean }): void;
  /** Optional local mini-LLM phonetic/context suggestions for a clicked word in the live transcript. */
  suggestWord?(input: { word: string; lineText: string; contextLines: readonly string[]; glossary: string; signal: AbortSignal }): Promise<string[] | undefined>;
  /** Adds a corrected term to the user's Whisper glossary preference. */
  addGlossaryTerm?(term: string): void;
  /** Live committed transcript lines for transient call helpers (e.g. Call-Away #100). */
  onLines?(lines: LiveLine[], call: { roomId: string; callId: string }): void;
  /** Optional room-scoped glossary extracted from participant names & recent messages (#99). */
  roomGlossary?(roomId: string): string;
};

export function createCallTranscriptUi(deps: CallTranscriptUiDeps) {
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  let running: Running | undefined;
  let starting: Starting | undefined;
  let draining: Promise<void> | undefined;
  /** Bumped by every stop, lock and logout; a start that comes back to another generation stops itself. */
  let generation = 0;
  /** Why the last start or the running transcript stopped, per call; the switch offers to try again. */
  const failures = new Map<string, string>();
  /** Calls in which the owner switched the transcript off; auto-start leaves them alone. */
  const declined = new Set<string>();
  /** The file of each call of this window: switching on again continues it, a new call gets its own. */
  const callFiles = new Map<string, string>();
  const callFolders = new Map<string, string>();
  const finishing = new Map<string, TranscriptSession>();
  let readingSpool = false;
  let scopeGeneration = 0;
  let lastCall: ActiveCallState | undefined;
  let lastOwner: MatrixConnector | undefined;
  let lastPeerCallId: string | undefined;
  let lastPeers = new Map<string, string>();
  let folder = "";
  let profile = "";
  let whisperSupported = true;
  let liveView: ReturnType<typeof bindLiveTranscript>;
  let liveSession: TranscriptSession | undefined;
  let visibleSession: TranscriptSession | undefined;
  let whisperServerGen = 0;
  let whisperServerActive = false;
  let recent: { callId: string; owner: MatrixConnector; session: TranscriptSession; done: boolean } | undefined;
  const sections = (): HeadSections => deps.preferences().transcriptSections;
  /** M4: suggestions of the running call, newest first; they live only in this window. */
  let chips: LiveChip[] = [];
  let chipEngine: LiveChipEngine | undefined;
  let chipWindow: LiveLine[] = [];
  let chipAbort: AbortController | undefined;
  let thinking = 0;
  const changed = () => { deps.changed(); render(); };
  const keepAudio = () => deps.preferences().transcriptAudioDays > 0;

  const supported = () => transcriptionSupported(deps.platform);
  // Unsupported systems (e.g. macOS on Intel, Linux) see the switch off with the reason, never half a feature.
  const unavailableReason = () => !supported() ? t("transcripts.desktopOnly")
    : !whisperSupported ? t("transcripts.unsupported")
    : !deps.whisperReady() ? t("transcripts.needsWhisper") : "";

  function sources(call: ActiveCallState, owner: MatrixConnector) {
    const streams = owner.callStreams();
    // Only the microphone counts as "me", never the sound of a shared screen.
    const own = streams.local?.getAudioTracks()[0];
    const remote: (CallAudioSources["remote"][number] & { participantId: string })[] = [];
    if (call.rtc) {
      for (const { track, userId, participantId } of owner.transcriptionMicrophones()) {
        remote.push({ track, speaker: deps.memberName(call.roomId, userId), participantId });
      }
    } else if (call.group) {
      for (const { id, userId, stream } of streams.group ?? []) {
        const name = deps.memberName(call.roomId, userId);
        for (const track of stream.getAudioTracks()) remote.push({ track, speaker: name, participantId: id ?? userId });
      }
    } else {
      const name = call.peerName || deps.roomName(call.roomId);
      for (const track of streams.remote?.getAudioTracks() ?? []) remote.push({ track, speaker: name, participantId: "peer" });
    }
    return { own, remote };
  }

  const stillIn = (callId: string, owner: MatrixConnector) => {
    const current = owner.activeCall();
    return current && current.callId === callId && current.phase === "connected" && lastOwner === owner ? current : undefined;
  };

  const announce = (owner: MatrixConnector, roomId: string, callId: string, active: boolean) =>
    owner.announceCallTranscription(roomId, callId, active, t(active ? "transcripts.noticeStart" : "transcripts.noticeStop"));

  /** The session for this call: the one still finishing, the call's file continued, or a new file. */
  async function sessionFor(call: ActiveCallState, language: TranscriptLanguage, destination: string) {
    const platform = deps.platform as Parameters<typeof TranscriptSession.start>[0];
    const file = callFiles.get(call.callId);
    const queued = file ? [...finishing.values()].find((session) => session.file === file) : undefined;
    if (queued?.reopen()) {
      finishing.delete(queued.session);
      return queued;
    }
    const userGlossary = deps.preferences().transcriptGlossary ?? "";
    const autoGlossary = deps.roomGlossary?.(call.roomId) ?? "";
    const mergedGlossary = [userGlossary.trim(), autoGlossary.trim()].filter(Boolean).join(", ").slice(0, 200);
    const input = {
      room: deps.roomName(call.roomId), roomId: call.roomId, language, participants: [t("transcripts.me")], profile, folder: destination || undefined,
      quality: deps.preferences().transcriptQuality,
      vad: deps.preferences().transcriptVad,
      glossary: mergedGlossary,
    };
    return file
      ? TranscriptSession.continueFile(platform, file, input, sections, changed)
      : TranscriptSession.start(platform, input, sections, changed);
  }

  /**
   * Switches the transcript on. The notice goes out first and must have been sent before anything is heard:
   * if it fails, nothing is recorded and the switch offers to try again. Hang-up, lock, logout or "off" while it
   * is on its way end the start; a notice that already went out is followed by the stop notice.
   */
  async function start(call: ActiveCallState, owner: MatrixConnector) {
    const reason = unavailableReason();
    if (reason) { deps.status(reason, "error"); return; }
    if (running || starting || call.phase !== "connected") return;
    const mine: Starting = { callId: call.callId, roomId: call.roomId, owner, generation: ++generation };
    starting = mine;
    failures.delete(call.callId);
    render();
    const file = callFiles.get(call.callId);
    const queued = file ? [...finishing.values()].find((session) => session.file === file) : undefined;
    // The language is fixed for the whole call: switching on again keeps the language of the call's file.
    const chosen = el<HTMLSelectElement>("call-transcript-language").value;
    const language: TranscriptLanguage = queued?.language ?? (chosen === "en" || chosen === "auto" ? chosen : "de");
    const current = () => mine.generation === generation && starting === mine && stillIn(mine.callId, owner);
    const scope = scopeGeneration;
    let announced = false;
    let sendingNotice = false;
    try {
      if (draining) await draining;
      if (!current()) throw new Error("cancelled");
      const state = await deps.platform.transcriptsStatus?.();
      const destination = state?.folder ?? folder;
      if (!current()) throw new Error("cancelled");
      if (state) profile = state.profile;
      const previousFolder = callFolders.get(call.callId);
      if (previousFolder !== undefined && previousFolder !== destination) throw new Error(t("transcripts.folderBusy"));
      if (previousFolder === undefined && deps.confirmStorage && !await deps.confirmStorage(destination)) {
        declined.add(call.callId);
        throw new Error("cancelled");
      }
      const active = current();
      if (!active) throw new Error("cancelled");
      const admitted = new Set(sources(active, owner).remote.map(({ participantId }) => participantId));
      sendingNotice = true;
      await announce(owner, call.roomId, call.callId, true);
      announced = true;
      sendingNotice = false;
      if (!current()) throw new Error("cancelled");
      const session = await sessionFor(call, language, destination);
      if (!current()) {
        if (scope === scopeGeneration) {
          session.finish();
          track(session);
        } else session.close();
        throw new Error("cancelled");
      }
      callFiles.set(call.callId, session.file);
      callFolders.set(call.callId, destination);
      session.keepAudio = keepAudio;
      const transcriber = new CallTranscriber(session, t("transcripts.me"), (error) => fail(session, error), render);
      if (deps.platform.whisperServerStart && deps.platform.whisperServerInfer && deps.platform.whisperServerStop) {
        const srvGen = ++whisperServerGen;
        const lang = session.language;
        const prefs = deps.preferences();
        void deps.platform.whisperServerStart({
          language: lang,
          quality: prefs.transcriptQuality,
          vad: prefs.transcriptVad,
          owner: "call",
        }).then(() => {
          if (srvGen !== whisperServerGen || running?.session !== session || !deps.platform.whisperServerInfer) {
            if (srvGen === whisperServerGen) void deps.platform.whisperServerStop?.("call").catch(() => {});
            return;
          }
          whisperServerActive = true;
          transcriber.setLiveBridge({
            infer: (wavBytes, opts) => deps.platform.whisperServerInfer!(wavBytes, { language: opts.language, prompt: opts.prompt }),
            onTentative: (speaker, text) => {
              if (visibleSession === session) liveView?.setTentative(speaker, text);
            },
            onCommitted: (speaker) => {
              if (visibleSession === session) liveView?.clearTentative(speaker);
            },
            stop: () => {
              liveView?.clearTentative();
              if (srvGen === whisperServerGen && whisperServerActive) {
                whisperServerActive = false;
                void deps.platform.whisperServerStop?.("call").catch(() => {});
              }
            },
          });
        }).catch(() => {
          // Graceful fallback: persistent whisper-server unavailable, legacy whisper-cli spool handles everything.
        });
      }
      running = { callId: call.callId, roomId: call.roomId, session, transcriber, owner, admitted };
      starting = undefined;
      if (liveView) {
        liveSession = session;
        session.onEntries = (entries) => {
          if (visibleSession === session) liveView?.append(entries, session.meta.start);
        };
        session.onFailedChunk = (at, speaker) => {
          if (visibleSession === session) liveView?.markGap(at, speaker, session.meta.start);
        };
      }
      recent = { callId: call.callId, owner, session, done: false };
      listen(session, call);
      await syncSources(running, stillIn(call.callId, owner)!);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (text !== "cancelled") {
        failures.set(call.callId, t(sendingNotice ? "transcripts.noticeFailed" : "transcripts.startFailed", { error: text }));
        deps.status(failures.get(call.callId)!, "error");
      }
      // The room was told; it hears that nothing came of it, unless the app is locking (then nothing can be sent).
      if (announced && running?.callId !== call.callId) {
        void announce(owner, call.roomId, call.callId, false).catch(() => {});
      }
    } finally {
      if (starting === mine) starting = undefined;
      render();
    }
  }

  async function syncSources(current: Running, call: ActiveCallState) {
    if (call.phase !== "connected") {
      current.reconnecting = true;
      current.admitted.clear();
      await current.transcriber.sync({ remote: [] });
      return;
    }
    const { own, remote } = sources(call, current.owner);
    // Drop departed participants from the admitted set, so a reconnect must get a fresh notice.
    const present = new Set(remote.map(({ participantId }) => participantId));
    for (const id of current.admitted) if (!present.has(id)) current.admitted.delete(id);
    await current.transcriber.sync({ own: current.reconnecting ? undefined : own,
      remote: current.reconnecting ? [] : remote.filter(({ participantId }) => current.admitted.has(participantId)) });
    const additions = remote.filter(({ participantId }) => !current.admitted.has(participantId));
    if ((!additions.length && !current.reconnecting) || current.notice || running !== current) return;
    const notice = announce(current.owner, call.roomId, call.callId, true);
    current.notice = notice;
    try {
      await notice;
      if (running !== current || !stillIn(current.callId, current.owner)) return;
      current.reconnecting = false;
      for (const { participantId } of additions) current.admitted.add(participantId);
    } catch (error) {
      fail(current.session, error instanceof Error ? error.message : String(error), "transcripts.noticeFailed");
      return;
    } finally { current.notice = undefined; }
    const active = stillIn(current.callId, current.owner);
    if (active && running === current) await syncSources(current, active);
  }

  /** M4: feeds new lines of the running call into the cascade; chips appear, nothing else happens. */
  function listen(session: TranscriptSession, call: ActiveCallState) {
    if (!deps.preferences().transcriptChips) return;
    if (!chipEngine || chipEngine !== engineFor.get(call.callId)) {
      chipAbort?.abort();
      chipAbort = new AbortController();
      const models = deps.chipModels?.() ?? {};
      const signal = chipAbort.signal;
      chipEngine = new LiveChipEngine({
        embed: models.embed,
        decide: models.decide && (async (kind, window, callSignal) => {
          thinking++;
          pet();
          try { return await models.decide!(kind, window, callSignal ?? signal); }
          finally { thinking--; pet(); }
        }),
      });
      engineFor.set(call.callId, chipEngine);
      chips = [];
      chipWindow = [];
    } else {
      const models = deps.chipModels?.() ?? {};
      const signal = chipAbort?.signal;
      chipEngine.updateOptions({
        embed: models.embed,
        decide: models.decide && (async (kind, window, callSignal) => {
          thinking++;
          pet();
          try { return await models.decide!(kind, window, callSignal ?? signal); }
          finally { thinking--; pet(); }
        }),
      });
    }
    const engine = chipEngine;
    session.onLines = (lines) => {
      if (running?.session !== session) return;
      const live = lines.map((line) => ({ ...line, own: line.speaker === t("transcripts.me") }));
      deps.onLines?.(live, { roomId: call.roomId, callId: call.callId });
      chipWindow = [...chipWindow, ...live].filter((line) => line.at >= live[live.length - 1].at - 120_000);
      void engine.push(live, chipAbort?.signal).then((found) => {
        if (!found.length || running?.session !== session) return;
        chips = [...found, ...chips].slice(0, 6);
        renderChips();
      }, () => {});
    };
  }
  const engineFor = new Map<string, LiveChipEngine>();

  function pet() {
    deps.petState?.({ transcribing: Boolean(running && !running.transcriber.paused), thinking: thinking > 0 });
  }

  function renderChips() {
    const box = el("call-live-chips");
    if (!box) return;
    const call = lastCall;
    const visible = running && call && running.callId === call.callId ? chips : [];
    box.hidden = !visible.length;
    box.replaceChildren(...visible.map((chip) => {
      const item = document.createElement("span");
      item.className = "call-live-chip";
      item.dataset.kind = chip.kind;
      item.dataset.confidence = chip.confidence;
      const act = document.createElement("button");
      act.type = "button";
      const label = t(`chips.${chip.kind}`) + (chip.when ? ` · ${chip.when.label}` : "");
      act.textContent = chip.confidence === "maybe" ? t("chips.maybe", { label }) : label;
      // The words that led to it are shown as text, never run.
      act.title = `${chip.speaker}: ${chip.excerpt}`;
      act.onclick = () => {
        if (!running || !deps.chipAction) return;
        act.disabled = true;
        void deps.chipAction(chip, { roomId: running.roomId, callId: running.callId }, chipWindow)
          .then(() => { chips = chips.filter((item) => item.id !== chip.id); }, (error) => deps.status(String(error instanceof Error ? error.message : error), "error"))
          .finally(renderChips);
      };
      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.className = "call-live-chip-dismiss";
      dismiss.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;
      dismiss.setAttribute("aria-label", t("chips.dismiss"));
      dismiss.onclick = () => { chips = chips.filter((item) => item.id !== chip.id); renderChips(); };
      item.append(act, dismiss);
      return item;
    }));
  }

  /** The spool could not keep a section: stop listening at once, say so, and offer to try again. */
  function fail(session: TranscriptSession, error: string, key: "transcripts.spoolFailed" | "transcripts.noticeFailed" = "transcripts.spoolFailed") {
    if (running?.session !== session) return;
    session.markCaptureInterrupted();
    failures.set(running.callId, t(key, { error }));
    deps.status(failures.get(running.callId)!, "error");
    void stop({ announce: true });
  }

  /** Stops listening; the queue goes on and the file is complete once Whisper has caught up. */
  async function stop(options: { announce: boolean; now?: boolean }) {
    generation++;
    const current = running;
    if (!current) return;
    running = undefined;
    current.session.onLines = undefined;
    chips = [];
    render();
    if (options.now) current.transcriber.stopNow();
    else draining = current.transcriber.stop().catch(() => {});
    if (options.announce) {
      const send = () => announce(current.owner, current.roomId, current.callId, false).catch(() => {});
      if (current.notice) void current.notice.then(send, send);
      else void send();
    }
    if (!options.now) {
      await draining;
      draining = undefined;
    }
    current.session.finish();
    track(current.session);
  }

  function track(session: TranscriptSession) {
    session.keepAudio = keepAudio;
    if (finishing.has(session.session)) return;
    finishing.set(session.session, session);
    // Fires on every settle, also when a failed section comes home later through "try again".
    session.onSettled = (file) => {
      if (recent?.session === session) recent.done = true;
      deps.status(session.failures ? t("transcripts.savedIncomplete", { file, count: session.failures })
        : session.incomplete ? t("transcripts.documentIncomplete") : t("transcripts.saved", { file }),
        session.incomplete ? "error" : undefined);
      deps.saved(file);
    };
    void session.done.catch(() => {}).finally(() => {
      if (finishing.get(session.session) === session) finishing.delete(session.session);
      render();
    });
  }

  function stateText(): string {
    if (running) {
      const { session, transcriber } = running;
      if (transcriber.paused) return t("transcripts.statePaused");
      if (running.reconnecting) return t("transcripts.captureReconnecting");
      if (transcriber.captureSuspended) return t("transcripts.captureSuspended");
      const base = session.pending
        ? t("transcripts.stateQueued", { lines: session.lines, pending: session.pending })
        : t("transcripts.stateRunning", { lines: session.lines });
      return [base, session.failures ? t("transcripts.stateFailed", { count: session.failures }) : "",
        session.error ? t("transcripts.stateError", { error: session.error }) : ""].filter(Boolean).join(" ");
    }
    if (starting) return t("transcripts.stateStarting");
    const failure = lastCall && failures.get(lastCall.callId);
    if (failure) return failure;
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
    const opening = Boolean(starting && call && starting.callId === call.callId);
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
    const state = stateText();
    if (el("call-transcript-state").textContent !== state) el("call-transcript-state").textContent = state;
    const showRecent = recent && (deps.canShowDocument?.(recent.owner) ?? true);
    const shown = showRecent && inCall && recent?.callId === call?.callId ? liveSession : undefined;
    if (shown !== visibleSession) {
      visibleSession = shown;
      liveView?.clear();
      if (shown) {
        void shown.snapshot().then((entries) => {
          if (visibleSession === shown) liveView?.append(entries, shown.meta.start);
        }).catch(() => {});
      }
    }
    const live = deps.preferences().transcriptLiveView;
    liveView?.render(Boolean(shown),
      own && !running?.session.lines && !running?.session.pending && !running?.session.error && !running?.transcriber.paused &&
        !running?.reconnecting && !running?.transcriber.captureSuspended
        ? t("transcripts.waitingSpeech") : recent?.done && !running
          ? t(recent.session.incomplete ? "transcripts.documentIncomplete" : "transcripts.documentReady") : state, live);
    const liveToggle = el("call-transcript-live-toggle");
    if (liveToggle) {
      liveToggle.hidden = !shown;
      liveToggle.textContent = t(live === "hidden" ? "transcripts.liveShow" : "transcripts.liveHide");
    }
    const result = el("call-transcript-result");
    if (result) {
      result.hidden = !showRecent || inCall;
      const text = recent?.done ? t(recent.session.incomplete ? "transcripts.documentIncomplete" : "transcripts.documentReady")
        : t("transcripts.stateFinishing", { pending: recent?.session.pending ?? 0 });
      const status = el("call-transcript-result-status");
      if (status.textContent !== text) status.textContent = text;
    }
    el("call-transcript-state").dataset.error = String(Boolean(call && !own && !opening && failures.has(call.callId)));
    const toggle = el<HTMLButtonElement>("call-transcript-toggle");
    toggle.textContent = t(own ? "transcripts.stop" : opening ? "transcripts.cancelStart"
      : call && failures.has(call.callId) ? "transcripts.retry" : "transcripts.start");
    toggle.disabled = !own && !opening && (call?.phase !== "connected" || Boolean(unavailableReason()));
    const pause = el<HTMLButtonElement>("call-transcript-pause");
    pause.hidden = !own;
    pause.textContent = t(running?.transcriber.paused ? "transcripts.resume" : "transcripts.pause");
    el("call-transcript-mark").hidden = !own || Boolean(running?.transcriber.paused);
    // Once a call has a file its language stays; the choice only exists before the first start.
    const fileOfCall = call ? callFiles.get(call.callId) : undefined;
    el("call-transcript-language-row").hidden = own || opening || Boolean(fileOfCall);
    el<HTMLSelectElement>("call-transcript-language").disabled = own || opening || Boolean(fileOfCall);
    const sign = el("call-koala-sign");
    if (sign) sign.hidden = !own;
    renderChips();
    pet();
    const chosen = deps.summaryProfile?.();
    el("call-transcript-hint").textContent = supported() && folder ? [t("transcripts.hintLocal", { folder }),
      chosen ? t(isLocalEndpoint(chosen.baseUrl) ? "transcripts.hintSummaryLocal" : "transcripts.hintOnline", { name: chosen.name }) : "",
    ].filter(Boolean).join(" ") : "";
  }

  function bind(signal: AbortSignal) {
    bindCallMenuPlacement(el<HTMLDetailsElement>("call-transcript-menu"), signal);
    const setLiveView = (view: TranscriptLiveView) => { deps.setLiveView?.(view); render(); };
    liveView = bindLiveTranscript(signal, {
      setView: (view) => {
        setLiveView(view);
        if (view !== "hidden") return;
        // The button that was just pressed is gone: go on at the menu, which brings the text back.
        el("call-transcript-menu").querySelector("summary")?.focus();
        deps.status(t("transcripts.liveHidden"));
      },
      suggestWord: deps.suggestWord && ((input) => deps.suggestWord!({
        ...input,
        glossary: visibleSession?.glossary || deps.preferences().transcriptGlossary,
      })),
      onWordEdit: ({ at, speaker, oldText, newText, addToGlossary, term }) => {
        const session = visibleSession;
        if (session) {
          void session.updateLine(at, speaker, oldText, newText).catch((error) => deps.status(String(error), "error"));
        }
        if (addToGlossary) {
          deps.addGlossaryTerm?.(term);
          if (running?.session) {
            const next = deps.preferences().transcriptGlossary;
            running.session.setGlossary(next);
          }
        }
      },
    });
    const liveToggle = el("call-transcript-live-toggle");
    if (liveToggle) {
      liveToggle.onclick = () =>
        setLiveView(deps.preferences().transcriptLiveView === "hidden" ? "open" : "hidden");
    }
    el("call-transcript-result-open")?.addEventListener("click", () => {
      if (recent && (deps.canShowDocument?.(recent.owner) ?? true)) {
        void deps.platform.openTranscript?.(recent.session.file).catch((error) => deps.status(String(error), "error"));
      }
    }, { signal });
    el("call-transcript-result-close")?.addEventListener("click", () => {
      recent = undefined;
      render();
    }, { signal });
    el<HTMLSelectElement>("call-transcript-language").value = deps.preferences().transcriptLanguage;
    el("call-transcript-toggle").onclick = () => {
      if (running) {
        declined.add(running.callId);
        void stop({ announce: true });
      } else if (starting) {
        // "Cancel" while the notice is on its way: the start notices it and sends the stop notice.
        declined.add(starting.callId);
        starting = undefined;
        generation++;
      } else if (lastCall && lastOwner) void start(lastCall, lastOwner);
      render();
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
    void refreshStatus();
  }

  async function refreshStatus() {
    if (!deps.platform.transcriptsStatus) return;
    const scope = scopeGeneration;
    try {
      const state = await deps.platform.transcriptsStatus();
      if (scope !== scopeGeneration) return;
      folder = state.folder;
      profile = state.profile;
    } catch { /* locked: the next unlock asks again */ }
    render();
  }

  return {
    bind,
    /** Called with every call panel update. */
    update(call: ActiveCallState | undefined, owner: MatrixConnector | undefined) {
      const previous = lastCall;
      lastCall = call;
      lastOwner = owner;
      if (previous && (!call || call.callId !== previous.callId || call.phase === "ended")) {
        // That call is over: a later call, even in the same room and minute, gets a file of its own.
        callFiles.delete(previous.callId);
        callFolders.delete(previous.callId);
        failures.delete(previous.callId);
        engineFor.delete(previous.callId);
        chipAbort?.abort();
        chipEngine = undefined;
        chips = [];
        lastPeerCallId = undefined;
        lastPeers.clear();
      }
      if (call && owner && call.phase !== "ended") {
        const currentPeers = new Map((call.transcribedBy ?? []).map((userId) => [userId, deps.memberName(call.roomId, userId)]));
        if (lastPeerCallId === call.callId) {
          for (const [userId, name] of currentPeers) {
            if (!lastPeers.has(userId)) deps.status(t("transcripts.peerStarted", { name }));
          }
          for (const [userId, name] of lastPeers) {
            if (!currentPeers.has(userId)) deps.status(t("transcripts.peerStopped", { name }));
          }
        } else {
          lastPeerCallId = call.callId;
          for (const name of currentPeers.values()) deps.status(t("transcripts.peerStarted", { name }));
        }
        lastPeers = currentPeers;
      }
      if (starting && (!call || !owner || call.callId !== starting.callId || call.phase === "ended" || starting.owner !== owner)) {
        starting = undefined;
        generation++;
      }
      if (running && (!call || owner !== running.owner || call.callId !== running.callId || call.phase === "ended")) {
        // Hang-up: listening stops; the room hears it, so a badge never outlives the transcript.
        void stop({ announce: true });
      }
      if (running && call && owner && call.phase !== "ended") {
        const current = running;
        void syncSources(current, call).catch((error) => fail(current.session, error instanceof Error ? error.message : String(error)));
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
      generation++;
      scopeGeneration++;
      chipAbort?.abort();
      chipEngine = undefined;
      engineFor.clear();
      chips = [];
      chipWindow = [];
      starting = undefined;
      try { void stop({ announce: true, now: true }); } catch { /* never block the lock screen */ }
      for (const session of finishing.values()) session.close();
      finishing.clear();
      callFiles.clear();
      callFolders.clear();
      recent = undefined;
      liveSession = undefined;
      visibleSession = undefined;
      liveView?.clear();
      whisperServerGen += 1;
      if (whisperServerActive) {
        whisperServerActive = false;
        void deps.platform.whisperServerStop?.().catch(() => {});
      }
      failures.clear();
      profile = "";
      lastCall = undefined;
      lastOwner = undefined;
      lastPeerCallId = undefined;
      lastPeers.clear();
      render();
    },
    folderChanged(value: string) { folder = value; render(); },
    /** Finishes sections a closed window or a crash left behind; failed sections get another set of tries. */
    async resumeLeftovers() {
      if (readingSpool || !supported() || !deps.whisperReady() || !deps.platform.listTranscriptSpool) return;
      readingSpool = true;
      const scope = scopeGeneration;
      try {
        if (!profile) await refreshStatus();
        if (scope !== scopeGeneration) return;
        const platform = deps.platform as Parameters<typeof TranscriptSession.start>[0];
        for (const session of finishing.values()) session.retryFailed();
        for (const entry of await deps.platform.listTranscriptSpool().catch(() => [])) {
          if (scope !== scopeGeneration) return;
          if (running?.session.session === entry.session || finishing.has(entry.session)) continue;
          const session = entry.meta
            ? await TranscriptSession.resume(platform, entry, profile || undefined, sections, changed).catch(() => undefined)
            : undefined;
          if (scope !== scopeGeneration) { session?.close(); return; }
          if (session) track(session);
          else if (!entry.audio.length) await deps.platform.dropTranscriptSpool?.(entry.session).catch(() => {});
        }
        render();
      } finally { readingSpool = false; }
    },
    async discardRecoveryAudio(session: string) {
      const { listTranscriptSpool, dropTranscriptSpool } = deps.platform;
      if (readingSpool || !listTranscriptSpool || !dropTranscriptSpool) throw new Error(t("transcripts.folderBusy"));
      readingSpool = true;
      const scope = scopeGeneration;
      try {
        const entries = await listTranscriptSpool();
        if (scope !== scopeGeneration || !entries.some((entry) => entry.session === session)) return;
        if (running?.session.session === session || (draining && recent?.session.session === session)) {
          throw new Error(t("transcripts.folderBusy"));
        }
        finishing.get(session)?.close();
        finishing.delete(session);
        await dropTranscriptSpool(session);
      } finally { readingSpool = false; }
    },
    isProcessingRecovery(session: string) {
      return readingSpool || running?.session.session === session || finishing.has(session);
    },
    isCapturing(session: string) {
      return readingSpool || running?.session.session === session || Boolean(draining && recent?.session.session === session);
    },
    /** Failed sections that wait for another try, per file; for the list. */
    failedSections(): Map<string, number> {
      const result = new Map<string, number>();
      for (const session of [...finishing.values(), ...running ? [running.session] : []]) {
        if (session.failures) result.set(session.file, (result.get(session.file) ?? 0) + session.failures);
      }
      return result;
    },
    /**
     * Moves expired transcripts of this profile to the trash and empties its trash after the grace period. The
     * listing holds only this profile's files; files without a profile tag are never moved or deleted here.
     */
    async sweep(now = Date.now()) {
      if (!deps.platform.listTranscripts || !deps.platform.trashTranscript || !deps.platform.purgeTranscript) return;
      const listing = await deps.platform.listTranscripts();
      // Protected while this window writes to it or a spool session still waits to finish it; a "recording" file
      // whose spool is gone (crash before the spool was saved, profile removed) would otherwise stay protected
      // forever: it becomes "incomplete" and is then handled like any other transcript.
      const live = new Set<string>([...running ? [running.session.file] : [], ...[...finishing.values()].map((session) => session.file)]);
      const spooled = new Set<string>();
      const entries = deps.platform.listTranscriptSpool ? await deps.platform.listTranscriptSpool().catch(() => []) : [];
      for (const entry of entries) {
        try {
          const meta = JSON.parse(entry.meta ?? "") as { file?: unknown };
          if (typeof meta.file === "string") spooled.add(meta.file);
        } catch { /* a broken spool entry protects nothing */ }
      }
      const waiting = (name: string) => live.has(name) || spooled.has(name);
      const files = [];
      for (const file of listing.files) {
        const front = parseFrontMatter(file.head);
        if (!isOwnTranscript(front)) continue;
        let status = front!.status;
        if (status === "recording" && !waiting(file.name) && deps.platform.readTranscript && deps.platform.writeTranscript) {
          const text = await deps.platform.readTranscript(file.name).catch(() => undefined);
          if (text && parseTranscript(text)) {
            await deps.platform.writeTranscript(file.name, updateFrontMatter(text, { status: "incomplete" }), false).catch(() => {});
            status = "incomplete";
          }
        }
        const start = typeof front!.start === "string" ? Date.parse(front!.start) : NaN;
        files.push({ name: file.name, start: Number.isFinite(start) ? start : file.modified, keep: front!.keep === true,
          // Running and incomplete transcripts still have sections in the spool; they wait until those are in.
          recording: (status === "recording" || status === "incomplete") && waiting(file.name) });
      }
      const plan = retentionPlan(files, listing.trash, deps.preferences().transcriptRetentionDays, now);
      for (const name of plan.toTrash) await deps.platform.trashTranscript(name).catch(() => {});
      for (const name of plan.toPurge) {
        await deps.platform.purgeTranscript(name).catch(() => {});
        await deps.platform.dropTranscriptAudio?.(name).catch(() => {});
      }
      // M3: kept audio has its own, shorter clock; switched off, what is left goes now.
      await deps.platform.sweepTranscriptAudio?.(deps.preferences().transcriptAudioDays).catch(() => {});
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
  /** The profile for this head; without it the saved choice is looked up directly. */
  profile?: () => PublicLlmProfile | undefined;
  confirmOnline?(profile: PublicLlmProfile): Promise<boolean>;
  complete(profileId: string, messages: ChatMessage[], overrides: { maxTokens: number; temperature: number }, signal?: AbortSignal): Promise<string>;
  status(message: string, kind?: "error"): void;
  /** Keeps how the live text is shown (open, folded, hidden) for this and later calls. */
  setLiveView?(view: TranscriptLiveView): void;
  changed(): void;
}) {
  const running = new Map<string, AbortController>();
  return {
    summarizing: (file: string) => running.has(file),
    abortAll() {
      for (const controller of running.values()) controller.abort();
      running.clear();
    },
    async summarize(file: string, automatic = false) {
      const { platform } = deps;
      const profile = deps.profile ? deps.profile() : deps.profiles().find((item) => item.id === deps.preferences().transcriptSummaryProfile);
      if (!profile?.model || !platform.readTranscript || !platform.writeTranscript || running.has(file)) return;
      const local = isLocalEndpoint(profile.baseUrl);
      if (!local && (automatic || !deps.confirmOnline)) return;
      const controller = new AbortController();
      running.set(file, controller);
      deps.changed();
      try {
        if (!local && !await deps.confirmOnline!(profile)) return;
        controller.signal.throwIfAborted();
        const parsed = parseTranscript(await platform.readTranscript(file));
        if (!parsed) throw new Error(t("transcripts.summaryFailed"));
        const head = await summarizeTranscript(parsed.entries, parsed.meta.language,
          (messages, options) => {
            controller.signal.throwIfAborted();
            const current = deps.profiles().find((item) => item.id === profile.id);
            if (current?.baseUrl !== profile.baseUrl || current?.model !== profile.model) {
              throw new Error(t("transcripts.summaryTargetChanged"));
            }
            return deps.complete(profile.id, messages, options, controller.signal);
          }, controller.signal);
        // The file may have grown meanwhile: the head goes into what is there now; lines, markers and the record of
        // spooled sections stay as they are.
        await withTranscriptFile(file, async () => {
          controller.signal.throwIfAborted();
          const current = parseTranscript(await platform.readTranscript!(file));
          if (!current) throw new Error(t("transcripts.summaryFailed"));
          const meta = {
            ...current.meta,
            title: current.meta.title || head.title || undefined,
            summaryBy: `${profile.model} (${t(isLocalEndpoint(profile.baseUrl) ? "transcripts.local" : "transcripts.online")})`,
          };
          await platform.writeTranscript!(file, renderTranscript({ meta, entries: current.entries, head, applied: current.applied },
            deps.preferences().transcriptSections), false);
        });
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
