/**
 * Live dictation dock & voice-command confirmation dialog controller.
 *
 * Mounts cleanly into `#dictation-dock` (strictly ABOVE `.composer-row`, never below `#draft`).
 * Shows:
 *   - Animated 5-bar audio level waveform driven by live microphone RMS
 *   - Active model badge (`Large v3 Turbo` / `Small` / `Base` · `GPU`)
 *   - Word counter & crisp Cancel (`×`) / Stop & Insert (`✓`) controls
 *   - Embedded confirmation dialog (`role="alertdialog"`) whenever a trailing voice command
 *     (`"senden"`, `"abschicken"`, `"abbrechen"`, …) is detected — accepts click, keyboard
 *     (`Enter` = confirm, `Escape` = keep text), AND spoken `"Ja"` / `"Nein"`!
 */
import { whisperModels } from "./call-transcription";
import { detectDictationCommand, parseConfirmationAnswer, type DetectedDictationCommand } from "./dictation-commands";
import { joinDictationText, LiveDictationController, type WhisperQuality } from "./dictation-stream";
import { t } from "./i18n";
import type { Platform } from "./platform";

export type DictationUiDeps = {
  platform: Platform;
  draft: () => HTMLTextAreaElement;
  dock: () => HTMLElement;
  button: () => HTMLButtonElement;
  getPrefs: () => {
    language: "auto" | "de" | "en";
    quality: WhisperQuality;
    vad: boolean;
    glossary: string;
    voiceCommands: boolean;
    deviceId?: string;
  };
  roomGlossary: () => string;
  canDictate: () => boolean;
  status: (message: string, kind?: "info" | "success" | "error") => void;
  sendMessage: () => Promise<void> | void;
  openQualitySettings: () => void;
  signal: AbortSignal;
};

function formatModel(quality?: WhisperQuality, backend?: "gpu" | "cpu"): string {
  const name = whisperModels[quality ?? "base"] ?? quality ?? "base";
  const short = name.replace(/^whisper\s+/iu, "").replace(/-q5_[01]$/iu, "");
  return backend === "gpu" ? `${short} · GPU` : short;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}

export function createDictationUi(deps: DictationUiDeps) {
  const controller = new LiveDictationController();
  const confirmListener = new LiveDictationController();
  let phase: "idle" | "warming" | "listening" | "finalizing" | "confirming" = "idle";
  let baseDraft = "";
  let latestSpoken = "";
  let pendingCommand: DetectedDictationCommand | undefined;
  let activeQuality: WhisperQuality = "base";
  let activeBackend: "gpu" | "cpu" | undefined;
  let isLive = false;
  let waveBars: HTMLElement[] = [];
  let levelSmooth = 0;
  let confirmKeyHandler: ((e: KeyboardEvent) => void) | undefined;
  let confirmStopTimer: ReturnType<typeof setTimeout> | undefined;
  let hideGen = 0;

  const setDraftText = (spoken: string) => {
    const draft = deps.draft();
    draft.value = baseDraft.trim() ? `${baseDraft.trimEnd()} ${spoken}` : spoken;
    draft.scrollTop = draft.scrollHeight;
    draft.dispatchEvent(new Event("input"));
  };

  const restoreBaseDraft = () => {
    const draft = deps.draft();
    draft.value = baseDraft;
    draft.dispatchEvent(new Event("input"));
  };

  const removeConfirmKeys = () => {
    if (confirmStopTimer) {
      clearTimeout(confirmStopTimer);
      confirmStopTimer = undefined;
    }
    if (confirmKeyHandler) {
      window.removeEventListener("keydown", confirmKeyHandler, true);
      confirmKeyHandler = undefined;
    }
  };

  const syncButton = () => {
    const btn = deps.button();
    const active = phase === "warming" || phase === "listening";
    btn.setAttribute("aria-pressed", String(active));
    btn.dataset.state = phase;
    btn.title = t(active ? "optionA.dictateStop" : "optionA.dictateDraft");
  };

  const updateWave = (rms: number) => {
    levelSmooth = levelSmooth * 0.45 + rms * 0.55;
    const weights = [0.55, 0.85, 1.0, 0.82, 0.5];
    for (let i = 0; i < waveBars.length; i++) {
      const jitter = 0.88 + 0.24 * Math.sin(Date.now() * 0.012 + i * 1.4);
      const scale = Math.max(0.22, Math.min(1, 0.2 + levelSmooth * weights[i] * jitter));
      waveBars[i].style.transform = `scaleY(${scale.toFixed(3)})`;
    }
  };

  const hideDock = () => {
    const dock = deps.dock();
    if (dock.hidden) return;
    dock.hidden = true;
    dock.dataset.state = "idle";
    waveBars = [];
    const token = ++hideGen;
    const clear = () => {
      if (dock.hidden && hideGen === token) dock.replaceChildren();
    };
    dock.addEventListener("transitionend", clear, { once: true });
    setTimeout(clear, 220);
  };

  const buildWave = (): HTMLElement => {
    const wrap = document.createElement("div");
    wrap.className = "dictation-wave";
    wrap.setAttribute("aria-hidden", "true");
    waveBars = Array.from({ length: 5 }, (_, i) => {
      const bar = document.createElement("span");
      bar.className = "dictation-wave-bar";
      bar.style.transform = `scaleY(${[0.3, 0.5, 0.7, 0.45, 0.28][i]})`;
      wrap.append(bar);
      return bar;
    });
    return wrap;
  };

  const renderActiveDock = () => {
    const dock = deps.dock();
    hideGen++;
    dock.hidden = false;
    dock.dataset.state = phase;
    const row = document.createElement("div");
    row.className = "dictation-dock-row";

    const indicator = phase === "finalizing"
      ? (() => {
        const sp = document.createElement("span");
        sp.className = "dictation-spinner";
        sp.setAttribute("aria-hidden", "true");
        return sp;
      })()
      : buildWave();

    const label = document.createElement("span");
    label.className = "dictation-label";
    const modelText = formatModel(activeQuality, activeBackend);
    label.textContent = phase === "finalizing"
      ? t("optionA.dictateWorking")
      : phase === "warming"
        ? t("optionA.dictateWarming", { model: modelText })
        : t(isLive ? "optionA.dictateLive" : "optionA.dictateFallback", { model: modelText });

    const words = countWords(latestSpoken);
    const meta = document.createElement("span");
    meta.className = "dictation-meta";
    meta.textContent = words > 0 ? t("optionA.dictateWords", { count: String(words) }) : "";

    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "dictation-model-badge";
    const prefs = deps.getPrefs();
    const warnBase = prefs.language === "de" && activeQuality === "base";
    if (warnBase) {
      badge.dataset.warn = "true";
      badge.textContent = t("optionA.dictateUpgradeHint", { model: "Small / Turbo" });
    } else {
      badge.textContent = modelText;
    }
    badge.title = t("transcripts.whisperQuality");
    badge.setAttribute("aria-label", `${modelText} — ${t("transcripts.whisperQuality")}`);
    badge.onmousedown = (e) => e.preventDefault();
    badge.onclick = () => {
      cancel();
      deps.openQualitySettings();
    };

    const actions = document.createElement("div");
    actions.className = "dictation-actions";

    if (phase !== "finalizing") {
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "dictation-btn dictation-btn-cancel";
      cancelBtn.setAttribute("aria-label", t("optionA.dictateCancel"));
      cancelBtn.title = t("optionA.dictateCancel");
      cancelBtn.textContent = "×";
      cancelBtn.onmousedown = (e) => e.preventDefault();
      cancelBtn.onclick = () => {
        cancel();
        restoreBaseDraft();
        deps.draft().focus();
      };

      const stopBtn = document.createElement("button");
      stopBtn.type = "button";
      stopBtn.className = "dictation-btn dictation-btn-stop";
      stopBtn.setAttribute("aria-label", t("optionA.dictateConfirm"));
      stopBtn.title = t("optionA.dictateConfirm");
      stopBtn.textContent = "✓";
      stopBtn.onmousedown = (e) => e.preventDefault();
      stopBtn.onclick = () => void finish();
      actions.append(cancelBtn, stopBtn);
    }

    row.append(indicator, label, meta, badge, actions);
    dock.replaceChildren(row);
  };

  const resolveConfirmation = async (decision: "yes" | "no" | "keep-word") => {
    const cmd = pendingCommand;
    pendingCommand = undefined;
    removeConfirmKeys();
    confirmListener.cancel();
    if (!cmd) {
      phase = "idle";
      syncButton();
      hideDock();
      return;
    }
    phase = "idle";
    syncButton();
    hideDock();
    const draft = deps.draft();
    if (decision === "yes") {
      if (cmd.kind === "send") {
        setDraftText(cmd.cleanedText);
        try {
          await deps.sendMessage();
          deps.status(t("optionA.dictateCmdSent"), "success");
        } catch (err) {
          deps.status(err instanceof Error && err.message ? err.message : t("extensions.transcribeFailed"), "error");
        }
      } else {
        restoreBaseDraft();
        deps.status(t("optionA.dictateCmdCancelled"));
      }
      return;
    }
    if (decision === "keep-word") {
      const full = cmd.cleanedText ? `${cmd.cleanedText} ${cmd.trigger}` : cmd.trigger;
      setDraftText(full);
      draft.focus();
      return;
    }
    // "no": keep cleaned message text without executing the command.
    setDraftText(cmd.cleanedText);
    draft.focus();
  };

  const openConfirmation = (cmd: DetectedDictationCommand) => {
    pendingCommand = cmd;
    phase = "confirming";
    syncButton();
    setDraftText(cmd.cleanedText);
    const dock = deps.dock();
    hideGen++;
    dock.hidden = false;
    dock.dataset.state = "confirming";

    const dialog = document.createElement("div");
    dialog.className = "dictation-confirm-dialog";
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "false");
    const titleId = "dictation-confirm-title";
    dialog.setAttribute("aria-labelledby", titleId);

    const head = document.createElement("div");
    head.className = "dictation-confirm-head";
    const wave = buildWave();
    const title = document.createElement("strong");
    title.id = titleId;
    title.textContent = t(cmd.kind === "send" ? "optionA.dictateCmdSendTitle" : "optionA.dictateCmdCancelTitle");
    head.append(wave, title);

    const hint = document.createElement("p");
    hint.className = "dictation-confirm-hint";
    hint.textContent = t("optionA.dictateCmdHint", { trigger: cmd.trigger });

    const preview = document.createElement("p");
    preview.className = "dictation-confirm-preview";
    preview.textContent = cmd.cleanedText ? `„${cmd.cleanedText.slice(0, 180)}${cmd.cleanedText.length > 180 ? "…" : ""}“` : "";
    preview.hidden = !cmd.cleanedText;

    const btnRow = document.createElement("div");
    btnRow.className = "dictation-confirm-actions";

    const yesBtn = document.createElement("button");
    yesBtn.type = "button";
    yesBtn.className = cmd.kind === "send" ? "dictation-confirm-btn primary" : "dictation-confirm-btn danger";
    yesBtn.textContent = t(cmd.kind === "send" ? "optionA.dictateCmdYesSend" : "optionA.dictateCmdYesCancel");
    yesBtn.onclick = () => void resolveConfirmation("yes");

    const noBtn = document.createElement("button");
    noBtn.type = "button";
    noBtn.className = "dictation-confirm-btn";
    noBtn.textContent = t("optionA.dictateCmdNoKeep");
    noBtn.onclick = () => void resolveConfirmation("no");

    const keepWordBtn = document.createElement("button");
    keepWordBtn.type = "button";
    keepWordBtn.className = "dictation-confirm-btn subtle";
    keepWordBtn.textContent = t("optionA.dictateCmdKeepWord", { trigger: cmd.trigger });
    keepWordBtn.onclick = () => void resolveConfirmation("keep-word");

    btnRow.append(yesBtn, noBtn, keepWordBtn);
    dialog.append(head, hint, preview, btnRow);
    dock.replaceChildren(dialog);
    yesBtn.focus();

    removeConfirmKeys();
    confirmKeyHandler = (e: KeyboardEvent) => {
      if (phase !== "confirming") return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        void resolveConfirmation("no");
      } else if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        void resolveConfirmation("yes");
      }
    };
    window.addEventListener("keydown", confirmKeyHandler, true);

    // Briefly listen for spoken "Ja" / "Nein" (auto-stops after 9 s so the mic never stays open indefinitely).
    const prefs = deps.getPrefs();
    const confirmGlossary = prefs.language === "en"
      ? "Yes, No, cancel, send, keep"
      : "Ja, Nein, abbrechen, senden, behalten";
    void confirmListener.start({
      platform: deps.platform,
      language: prefs.language,
      quality: activeQuality,
      vad: prefs.vad,
      deviceId: prefs.deviceId,
      glossary: confirmGlossary,
      onLevel: updateWave,
      onUpdate: ({ committed, tentative }) => {
        if (phase !== "confirming") return;
        const answer = parseConfirmationAnswer(joinDictationText(committed, tentative), cmd.kind);
        if (answer === "yes") void resolveConfirmation("yes");
        else if (answer === "no") void resolveConfirmation("no");
      },
    }).catch(() => {});
    confirmStopTimer = setTimeout(() => {
      confirmStopTimer = undefined;
      confirmListener.cancel();
    }, 9_000);
  };

  const finish = async () => {
    if (phase !== "warming" && phase !== "listening") return;
    phase = "finalizing";
    syncButton();
    renderActiveDock();
    try {
      const result = await controller.stop();
      if (phase !== "finalizing") return;
      const text = result.text.trim();
      if (!text) {
        phase = "idle";
        syncButton();
        hideDock();
        restoreBaseDraft();
        deps.status(t("optionA.dictateEmpty"));
        return;
      }
      activeQuality = result.quality ?? activeQuality;
      activeBackend = result.backend ?? activeBackend;
      const prefs = deps.getPrefs();
      if (prefs.voiceCommands) {
        const cmd = detectDictationCommand(text);
        if (cmd) {
          openConfirmation(cmd);
          return;
        }
      }
      phase = "idle";
      syncButton();
      hideDock();
      setDraftText(text);
      deps.draft().focus();
      deps.status(t("optionA.dictateDone", { model: formatModel(activeQuality, activeBackend) }), "success");
    } catch (error) {
      phase = "idle";
      syncButton();
      hideDock();
      deps.status(error instanceof Error && error.message ? error.message : t("extensions.transcribeFailed"), "error");
    }
  };

  const start = async () => {
    if (!deps.canDictate()) return;
    removeConfirmKeys();
    confirmListener.cancel();
    pendingCommand = undefined;
    const prefs = deps.getPrefs();
    baseDraft = deps.draft().value;
    latestSpoken = "";
    activeQuality = prefs.quality;
    activeBackend = undefined;
    isLive = false;
    phase = "warming";
    syncButton();
    renderActiveDock();
    const glossary = [prefs.glossary, deps.roomGlossary()].filter(Boolean).join(" ").slice(0, 200);
    try {
      await controller.start({
        platform: deps.platform,
        language: prefs.language,
        quality: prefs.quality,
        vad: prefs.vad,
        deviceId: prefs.deviceId,
        glossary: glossary || undefined,
        onLevel: (rms) => {
          if (phase === "warming" || phase === "listening") updateWave(rms);
        },
        onUpdate: ({ committed, tentative, live, quality, backend, serverFailed }) => {
          if (phase !== "warming" && phase !== "listening") return;
          isLive = live;
          activeQuality = quality ?? activeQuality;
          activeBackend = backend ?? activeBackend;
          if (live || serverFailed) phase = "listening";
          latestSpoken = joinDictationText(committed, tentative);
          if (latestSpoken) setDraftText(latestSpoken);
          syncButton();
          renderActiveDock();
        },
      });
    } catch (error) {
      controller.cancel();
      phase = "idle";
      syncButton();
      hideDock();
      deps.status(error instanceof Error ? error.message : t("voice.micDenied"), "error");
    }
  };

  const cancel = () => {
    removeConfirmKeys();
    controller.cancel();
    confirmListener.cancel();
    pendingCommand = undefined;
    phase = "idle";
    syncButton();
    hideDock();
  };

  const toggle = () => {
    if (phase === "warming" || phase === "listening") void finish();
    else if (phase === "confirming") void resolveConfirmation("no");
    else if (phase === "idle") void start();
  };

  deps.signal.addEventListener("abort", cancel, { once: true });

  return {
    toggle,
    cancel,
    isActive: () => phase !== "idle",
  };
}
