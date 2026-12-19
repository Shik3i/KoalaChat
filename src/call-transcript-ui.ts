/**
 * F-46: transcript switch in the call panel, the visible sign for everyone in the call, the life cycle
 * (stop on hang-up, lock and logout; finish leftovers on the next start) and the retention sweep.
 */
import type { ActiveCallState } from "./connector";
import type { MatrixConnector } from "./matrix";
import type { Platform, PublicLlmProfile } from "./platform";
import type { Preferences } from "./preferences";
import {
  parseFrontMatter, isOwnTranscript, parseTranscript, renderTranscript, retentionPlan, updateFrontMatter,
  type HeadSections, type TranscriptLanguage,
} from "./call-transcript-doc";
import { summarizeTranscript, type ChatMessage } from "./call-transcript-summary";
import { isLocalEndpoint } from "./llm";
import { CallTranscriber, TranscriptSession, transcriptionSupported, withTranscriptFile, type CallAudioSources } from "./call-transcription";
import { t } from "./i18n";
import { LiveChipEngine, type LiveChip, type LiveChipOptions, type LiveLine } from "./call-live-chips";

type Running = {
  callId: string;
  roomId: string;
  session: TranscriptSession;
  transcriber: CallTranscriber;
  owner: MatrixConnector;
};

/** A start in progress: the notice is on its way, nothing is heard yet. */
type Starting = { callId: string; roomId: string; owner: MatrixConnector; generation: number };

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
  /** M4: local models for the live suggestions (none when only online profiles exist). Asked per call. */
  chipModels?(): Pick<LiveChipOptions, "embed" | "decide">;
  /** M4: what a chip does; called only from the owner's click. */
  chipAction?(chip: LiveChip, call: { roomId: string; callId: string }, window: LiveLine[]): Promise<void>;
  /** M4: the transcript runs (sign on the call koala) or a local model thinks (pet state). */
  petState?(state: { transcribing: boolean; thinking: boolean }): void;
};

export function createCallTranscriptUi(deps: CallTranscriptUiDeps) {
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  let running: Running | undefined;
  let starting: Starting | undefined;
  /** Bumped by every stop, lock and logout; a start that comes back to another generation stops itself. */
  let generation = 0;
  /** Why the last start or the running transcript stopped, per call; the switch offers to try again. */
  const failures = new Map<string, string>();
  /** Calls in which the owner switched the transcript off; auto-start leaves them alone. */
  const declined = new Set<string>();
  /** The file of each call of this window: switching on again continues it, a new call gets its own. */
  const callFiles = new Map<string, string>();
  const finishing = new Map<string, TranscriptSession>();
  let lastCall: ActiveCallState | undefined;
  let lastOwner: MatrixConnector | undefined;
  let folder = "";
  let profile = "";
  let whisperSupported = true;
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

  const stillIn = (callId: string, owner: MatrixConnector) => {
    const current = owner.activeCall();
    return current && current.callId === callId && current.phase !== "ended" && lastOwner === owner ? current : undefined;
  };

  const announce = (owner: MatrixConnector, roomId: string, callId: string, active: boolean) =>
    owner.announceCallTranscription(roomId, callId, active, t(active ? "transcripts.noticeStart" : "transcripts.noticeStop"));

  /** The session for this call: the one still finishing, the call's file continued, or a new file. */
  async function sessionFor(call: ActiveCallState, language: TranscriptLanguage) {
    const platform = deps.platform as Parameters<typeof TranscriptSession.start>[0];
    const file = callFiles.get(call.callId);
    const queued = file ? [...finishing.values()].find((session) => session.file === file) : undefined;
    if (queued?.reopen()) {
      finishing.delete(queued.session);
      return queued;
    }
    const input = {
      room: deps.roomName(call.roomId), roomId: call.roomId, language, participants: [t("transcripts.me")], profile,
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
    if (running || starting) return;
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
    let announced = false;
    try {
      await announce(owner, call.roomId, call.callId, true);
      announced = true;
      if (!current()) throw new Error("cancelled");
      const session = await sessionFor(call, language);
      callFiles.set(call.callId, session.file);
      if (!current()) {
        session.finish();
        track(session);
        throw new Error("cancelled");
      }
      session.keepAudio = keepAudio;
      const transcriber = new CallTranscriber(session, t("transcripts.me"), (error) => fail(session, error));
      running = { callId: call.callId, roomId: call.roomId, session, transcriber, owner };
      starting = undefined;
      listen(session, call);
      await transcriber.sync(sources(stillIn(call.callId, owner)!, owner));
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (text !== "cancelled") {
        failures.set(call.callId, t(announced ? "transcripts.startFailed" : "transcripts.noticeFailed", { error: text }));
        deps.status(failures.get(call.callId)!, "error");
      }
      // The room was told; it hears that nothing came of it, unless the app is locking (then nothing can be sent).
      if (announced && running?.callId !== call.callId && lastOwner === owner) {
        void announce(owner, call.roomId, call.callId, false).catch(() => {});
      }
    } finally {
      if (starting === mine) starting = undefined;
      render();
    }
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
        decide: models.decide && (async (kind, window) => {
          thinking++;
          pet();
          try { return await models.decide!(kind, window, signal); }
          finally { thinking--; pet(); }
        }),
      });
      engineFor.set(call.callId, chipEngine);
      chips = [];
      chipWindow = [];
    }
    const engine = chipEngine;
    session.onLines = (lines) => {
      if (running?.session !== session) return;
      const live = lines.map((line) => ({ ...line, own: line.speaker === t("transcripts.me") }));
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
      dismiss.textContent = "×";
      dismiss.setAttribute("aria-label", t("chips.dismiss"));
      dismiss.onclick = () => { chips = chips.filter((item) => item.id !== chip.id); renderChips(); };
      item.append(act, dismiss);
      return item;
    }));
  }

  /** The spool could not keep a section: stop listening at once, say so, and offer to try again. */
  function fail(session: TranscriptSession, error: string) {
    if (running?.session !== session) return;
    failures.set(running.callId, t("transcripts.spoolFailed", { error }));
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
    try {
      if (options.now) current.transcriber.stopNow();
      else await current.transcriber.stop();
    } catch { /* hang-up must not fail on a closed track */ }
    current.session.finish();
    if (options.announce) void announce(current.owner, current.roomId, current.callId, false).catch(() => {});
    track(current.session);
  }

  function track(session: TranscriptSession) {
    session.keepAudio = keepAudio;
    if (finishing.has(session.session)) return;
    finishing.set(session.session, session);
    // Fires on every settle, also when a failed section comes home later through "try again".
    session.onSettled = (file) => {
      deps.status(t(session.failures ? "transcripts.savedIncomplete" : "transcripts.saved", { file, count: session.failures }),
        session.failures ? "error" : undefined);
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
    el("call-transcript-state").textContent = stateText();
    el("call-transcript-state").dataset.error = String(Boolean(call && !own && !opening && failures.has(call.callId)));
    const toggle = el<HTMLButtonElement>("call-transcript-toggle");
    toggle.textContent = t(own ? "transcripts.stop" : opening ? "transcripts.cancelStart"
      : call && failures.has(call.callId) ? "transcripts.retry" : "transcripts.start");
    toggle.disabled = !own && !opening && Boolean(unavailableReason());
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
    try {
      const state = await deps.platform.transcriptsStatus();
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
        failures.delete(previous.callId);
        engineFor.delete(previous.callId);
        chipAbort?.abort();
        chipEngine = undefined;
        chips = [];
      }
      if (starting && (!call || !owner || call.callId !== starting.callId || call.phase === "ended" || starting.owner !== owner)) {
        starting = undefined;
        generation++;
      }
      if (running && (!call || !owner || call.callId !== running.callId || call.phase === "ended")) {
        // Hang-up: listening stops; the room hears it, so a badge never outlives the transcript.
        void stop({ announce: true });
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
      generation++;
      chipAbort?.abort();
      chipEngine = undefined;
      engineFor.clear();
      chips = [];
      chipWindow = [];
      starting = undefined;
      try { void stop({ announce: false, now: true }); } catch { /* never block the lock screen */ }
      for (const session of finishing.values()) session.close();
      finishing.clear();
      callFiles.clear();
      failures.clear();
      profile = "";
      lastCall = undefined;
      lastOwner = undefined;
    },
    folderChanged(value: string) { folder = value; render(); },
    /** Finishes sections a closed window or a crash left behind; failed sections get another set of tries. */
    async resumeLeftovers() {
      if (!supported() || !deps.whisperReady() || !deps.platform.listTranscriptSpool) return;
      if (!profile) await refreshStatus();
      const platform = deps.platform as Parameters<typeof TranscriptSession.start>[0];
      for (const session of finishing.values()) session.retryFailed();
      for (const entry of await deps.platform.listTranscriptSpool().catch(() => [])) {
        if (running?.session.session === entry.session || finishing.has(entry.session)) continue;
        const session = entry.meta
          ? await TranscriptSession.resume(platform, entry, profile || undefined, sections, changed).catch(() => undefined)
          : undefined;
        if (session) track(session);
        // Without its meta a session cannot be placed in a file; its audio is only dropped when there is none.
        else if (!entry.meta && !entry.audio.length) await deps.platform.dropTranscriptSpool?.(entry.session).catch(() => {});
      }
      render();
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
      const profile = deps.profile ? deps.profile() : deps.profiles().find((item) => item.id === deps.preferences().transcriptSummaryProfile);
      if (!profile?.model || !platform.readTranscript || !platform.writeTranscript || running.has(file)) return;
      const controller = new AbortController();
      running.set(file, controller);
      deps.changed();
      try {
        const parsed = parseTranscript(await platform.readTranscript(file));
        if (!parsed) throw new Error(t("transcripts.summaryFailed"));
        const head = await summarizeTranscript(parsed.entries, parsed.meta.language,
          (messages, options) => deps.complete(profile.id, messages, options, controller.signal), controller.signal);
        // The file may have grown meanwhile: the head goes into what is there now; lines, markers and the record of
        // spooled sections stay as they are.
        await withTranscriptFile(file, async () => {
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
