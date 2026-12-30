/**
 * F-46: settings section "Transcripts": defaults, retention, template sections, storage folder and the list of
 * transcripts (open, keep, rename, summarise, trash) with the trash and its grace period.
 */
import { audioRetentionChoices, durationMinutes, headSections, isMarker, parseFrontMatter, parseTranscript, renderTranscript,
  retentionPlan, retentionChoices, isOwnTranscript, trashGraceDays, updateFrontMatter } from "./call-transcript-doc";
import { parseSrt } from "./call-transcript-text";
import { renameSpeakers, shareText, speakersOf } from "./call-transcript-manage";
import { formatDateTime, t, tDynamic } from "./i18n";
import type { Platform, PublicLlmProfile } from "./platform";
import type { Preferences } from "./preferences";
import { isLocalEndpoint } from "./llm";
import { confirmAction } from "./confirm-dialog";
import { whisperModels, withTranscriptFile } from "./call-transcription";
import { openTranscriptAudioModal, openTranscriptMarkdownModal } from "./call-transcript-modals";

export function renderTranscriptSettings(): string {
  const retention = retentionChoices.map((days) =>
    `<option value="${days}" data-i18n="transcripts.retention${days}">${tDynamic(`transcripts.retention${days}`)}</option>`).join("");
  const audio = audioRetentionChoices.map((days) =>
    `<option value="${days}" data-i18n="transcripts.audio${days}">${tDynamic(`transcripts.audio${days}`)}</option>`).join("");
  const sections = headSections.map((section) =>
    `<label class="setting-checkbox"><input id="pref-transcript-section-${section}" type="checkbox"> <span data-i18n="transcripts.template.${section}">${tDynamic(`transcripts.template.${section}`)}</span></label>`).join("");
  return `
      <section id="settings-transcripts" class="settings-content" aria-labelledby="settings-transcripts-heading" hidden>
        <details id="transcripts-disclosure" class="settings-disclosure">
          <summary id="settings-transcripts-heading" data-i18n="transcripts.settingsTitle">${t("transcripts.settingsTitle")}</summary>
          <p class="setting-hint" data-i18n="transcripts.settingsIntro">${t("transcripts.settingsIntro")}</p>
        <div class="settings-card">
          <div class="setting-list">
            <label class="setting-checkbox"><input id="pref-transcript-auto" type="checkbox"> <span data-i18n="transcripts.auto">${t("transcripts.auto")}</span>
              <span class="setting-hint" data-i18n="transcripts.autoHint">${t("transcripts.autoHint")}</span></label>
            <label class="setting-checkbox"><input id="pref-transcript-chips" type="checkbox"> <span data-i18n="chips.setting">${t("chips.setting")}</span>
              <span class="setting-hint" data-i18n="chips.settingHint">${t("chips.settingHint")}</span></label>
            <label class="setting-field"><span data-i18n="transcripts.language">${t("transcripts.language")}</span>
              <select id="pref-transcript-language">
                <option value="de" data-i18n="transcripts.languageDe">${t("transcripts.languageDe")}</option>
                <option value="en" data-i18n="transcripts.languageEn">${t("transcripts.languageEn")}</option>
                <option value="auto" data-i18n="transcripts.languageAuto">${t("transcripts.languageAuto")}</option>
              </select></label>
            <label class="setting-field"><span>${t("transcripts.whisperQuality")}</span>
              <select id="pref-transcript-quality">
                <option value="base">Base</option>
                <option value="small" disabled>Small</option>
                <option value="turbo" disabled>Large v3 Turbo</option>
              </select>
              <span class="setting-hint">${t("transcripts.whisperQualityHint")}</span>
            </label>
            <div class="setting-actions" id="transcript-quality-actions" hidden></div>
            <div class="setting-actions" id="transcript-quality-progress-row" hidden>
              <progress id="transcript-quality-progress" max="100" value="0"></progress>
              <span class="setting-hint" id="transcript-quality-rate"></span>
              <button type="button" id="transcript-quality-cancel">${t("transcripts.whisperCudaCancel")}</button>
            </div>
            <label class="setting-checkbox">
              <input id="pref-transcript-vad" type="checkbox" disabled> <span>${t("transcripts.whisperVad")}</span>
            </label>
            <div id="transcript-cuda-box" class="setting-field" hidden>
              <span>${t("transcripts.whisperCudaTitle")}</span>
              <span class="setting-hint">${t("transcripts.whisperCudaHint")}</span>
              <div class="setting-actions" id="transcript-cuda-actions">
                <button type="button" id="transcript-cuda-install" class="primary">${t("transcripts.whisperCudaInstall")}</button>
                <label class="setting-checkbox" id="transcript-cuda-enable-row" hidden>
                  <input id="transcript-cuda-enable" type="checkbox"> <span>${t("transcripts.whisperCudaEnable")}</span>
                </label>
                <button type="button" id="transcript-cuda-uninstall" class="danger" hidden>${t("transcripts.whisperCudaUninstall")}</button>
              </div>
              <div class="setting-actions" id="transcript-cuda-progress-row" hidden>
                <progress id="whisper-cuda-download-progress" max="100" value="0"></progress>
                <span class="setting-hint" id="whisper-cuda-download-rate"></span>
                <button type="button" id="transcript-cuda-cancel">${t("transcripts.whisperCudaCancel")}</button>
              </div>
              <p class="setting-hint" id="transcript-cuda-status" role="status"></p>
            </div>
            <label class="setting-checkbox">
              <input id="pref-dictation-commands" type="checkbox"> <span>${t("optionA.dictationCommandsSetting")}</span>
              <span class="setting-hint">${t("optionA.dictationCommandsHint")}</span>
            </label>
            <p class="setting-hint" id="transcript-base-de-hint" hidden>${t("transcripts.whisperBaseDeHint")}</p>
            <label class="setting-field"><span>${t("transcripts.whisperGlossary")}</span>
              <input id="pref-transcript-glossary" type="text" maxlength="220" placeholder="${t("transcripts.whisperGlossaryPlaceholder")}" autocomplete="off">
              <span class="setting-hint">${t("transcripts.whisperGlossaryHint")}</span>
            </label>
            <p class="setting-hint" id="transcript-quality-status" role="status"></p>
            <label class="setting-field"><span data-i18n="transcripts.retention">${t("transcripts.retention")}</span>
              <select id="pref-transcript-retention">${retention}</select></label>
            <label class="setting-field"><span data-i18n="transcripts.audio">${t("transcripts.audio")}</span>
              <select id="pref-transcript-audio">${audio}</select>
              <span class="setting-hint" data-i18n="transcripts.audioHint">${t("transcripts.audioHint")}</span></label>
            <label class="setting-field"><span data-i18n="transcripts.summaryProfile">${t("transcripts.summaryProfile")}</span>
              <select id="pref-transcript-summary-profile"><option value="" data-i18n="transcripts.summaryAuto">${t("transcripts.summaryAuto")}</option><option value="none" data-i18n="transcripts.summaryNone">${t("transcripts.summaryNone")}</option></select></label>
            <p id="transcript-summary-mode" class="setting-hint" role="status"></p>
          </div>
        </div>
        <div class="settings-card">
          <strong data-i18n="transcripts.templateTitle">${t("transcripts.templateTitle")}</strong>
          <div class="setting-list">${sections}</div>
        </div>
        <div class="settings-card">
          <strong data-i18n="transcripts.folderTitle">${t("transcripts.folderTitle")}</strong>
          <p><code id="transcript-folder"></code></p>
          <p class="setting-hint" data-i18n="transcripts.folderHint">${t("transcripts.folderHint")}</p>
          <div class="settings-actions">
            <button id="transcript-choose-folder" type="button" data-i18n="transcripts.chooseFolder">${t("transcripts.chooseFolder")}</button>
            <button id="transcript-reset-folder" type="button" data-i18n="transcripts.resetFolder" hidden>${t("transcripts.resetFolder")}</button>
            <button id="transcript-open-folder" type="button" data-i18n="transcripts.openFolder">${t("transcripts.openFolder")}</button>
          </div>
        </div>
        <div class="settings-card">
          <strong data-i18n="transcripts.recoveryTitle">${t("transcripts.recoveryTitle")}</strong>
          <p class="setting-hint" data-i18n="transcripts.recoveryHint">${t("transcripts.recoveryHint")}</p>
          <ul id="transcript-recovery" class="transcript-list"></ul>
        </div>
        <div class="settings-card">
          <div class="transcript-list-head">
            <strong data-i18n="transcripts.listTitle">${t("transcripts.listTitle")}</strong>
            <button id="transcript-refresh" type="button" class="link-button" data-i18n="transcripts.refresh">${t("transcripts.refresh")}</button>
          </div>
          <p id="transcript-list-status" class="setting-hint" role="status"></p>
          <ul id="transcript-list" class="transcript-list"></ul>
          <details id="transcript-trash-box" class="transcript-trash" hidden>
            <summary id="transcript-trash-title"></summary>
            <p class="setting-hint" data-i18n="transcripts.trashHint">${t("transcripts.trashHint", { days: trashGraceDays })}</p>
            <ul id="transcript-trash" class="transcript-list"></ul>
          </details>
          <details id="transcript-unassigned-box" class="transcript-trash" hidden>
            <summary id="transcript-unassigned-title"></summary>
            <p class="setting-hint" data-i18n="transcripts.unassignedHint">${t("transcripts.unassignedHint")}</p>
            <ul id="transcript-unassigned" class="transcript-list"></ul>
          </details>
        </div>
        </details>
      </section>`;
}

export type TranscriptListDeps = {
  platform: Platform;
  preferences(): Preferences;
  profiles(): PublicLlmProfile[];
  /** The profile that would write a head right now (also the automatic local choice). */
  summaryProfile?(): PublicLlmProfile | undefined;
  /** Writes the head with the chosen profile; resolves when the file is rewritten. */
  summarize?(file: string): Promise<void>;
  summarizing(file: string): boolean;
  folderChanged(folder: string): void;
  sweep(): Promise<unknown>;
  /** Sections whose transcription failed, per file; their audio waits in the spool. */
  failedSections?(): Map<string, number>;
  /** Tries failed and left-over sections again. */
  retryFailed?(): Promise<void>;
  discardRecoveryAudio?(session: string): Promise<void>;
  isProcessingRecovery?(session: string): boolean;
  isCapturing?(session: string): boolean;
  /** M3: posts the head of a transcript as a message in its call's chat; only after the owner saw the preview. */
  share?(roomId: string, text: string): Promise<void>;
  /** M3: the file changed (speakers, title) or left (trash, delete): the search follows. */
  indexChanged?(file?: string): void;
  /** Opens external links from the Markdown modal through the app's link safety check. */
  openLink?(url: string): void;
};

/** Short description of where the summary is written, shown under the profile choice. */
export function summaryModeText(profile: PublicLlmProfile | undefined): string {
  if (!profile) return t("transcripts.summaryOff");
  return isLocalEndpoint(profile.baseUrl)
    ? t("transcripts.summaryLocal", { name: profile.name })
    : t("transcripts.summaryOnline", { name: profile.name });
}

export function bindTranscriptList(deps: TranscriptListDeps, signal: AbortSignal) {
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  if (!el("settings-transcripts")) return { refresh: async () => {} };
  const { platform } = deps;
  const available = Boolean(platform.listTranscripts && platform.transcriptsStatus);
  let generation = 0;

  /** Profiles with a model that can write a head; the automatic choice is the first local one. */
  const usableProfiles = () => deps.profiles().filter((profile) => profile.model);
  const localProfile = () => usableProfiles().find((profile) => isLocalEndpoint(profile.baseUrl));
  /** The profile in force for the choice in the select: auto (`""`) picks the first local profile. */
  const chosenProfile = (value: string) => value === "none" ? undefined
    : value === "" ? deps.summaryProfile?.() ?? localProfile()
    : deps.profiles().find((profile) => profile.id === value);

  const fillProfiles = () => {
    const select = el<HTMLSelectElement>("pref-transcript-summary-profile");
    const keep = select.dataset.filled ? select.value : deps.preferences().transcriptSummaryProfile;
    const options = [new Option(t("transcripts.summaryAuto"), ""), new Option(t("transcripts.summaryNone"), "none")];
    for (const profile of usableProfiles()) {
      options.push(new Option(`${profile.name} · ${profile.model} · ${t(isLocalEndpoint(profile.baseUrl) ? "transcripts.local" : "transcripts.online")}`, profile.id));
    }
    // A profile that is gone stays visible as such, so the saved choice is not silently replaced.
    if (keep !== "" && keep !== "none" && !options.some((option) => option.value === keep)) {
      options.push(new Option(t("transcripts.profileMissing"), keep));
    }
    select.replaceChildren(...options);
    select.value = keep;
    select.dataset.filled = "1";
    el("transcript-summary-mode").textContent = summaryModeText(chosenProfile(select.value));
  };
  el<HTMLSelectElement>("pref-transcript-summary-profile").addEventListener("change", fillProfiles, { signal });

  async function action(button: HTMLButtonElement, run: () => Promise<unknown>, reload = true) {
    button.disabled = true;
    try {
      await run();
      if (reload) await refresh();
    } catch (error) {
      el("transcript-list-status").textContent = error instanceof Error ? error.message : String(error);
    } finally {
      button.disabled = false;
    }
  }

  const button = (label: string, run: () => Promise<unknown>, options: { danger?: boolean; title?: string; reload?: boolean } = {}) => {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = label;
    if (options.title) node.title = options.title;
    if (options.danger) node.className = "danger";
    node.onclick = () => void action(node, run, options.reload !== false);
    return node;
  };

  let installingQuality = false;
  let installingCuda = false;
  async function refreshCuda() {
    const box = document.getElementById("transcript-cuda-box");
    if (!box || !platform.whisperCudaStatus || installingCuda) return;
    const whisperExt = await platform.whisperStatus?.().catch(() => undefined);
    if (signal.aborted) return;
    const state = await platform.whisperCudaStatus().catch(() => undefined);
    if (signal.aborted || !state || !state.available || !state.supported || !whisperExt?.installed) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const installBtn = el<HTMLButtonElement>("transcript-cuda-install");
    const enableRow = el("transcript-cuda-enable-row");
    const enableBox = el<HTMLInputElement>("transcript-cuda-enable");
    const uninstallBtn = el<HTMLButtonElement>("transcript-cuda-uninstall");
    const statusEl = el("transcript-cuda-status");
    const progRow = el("transcript-cuda-progress-row");
    progRow.hidden = true;
    installBtn.hidden = state.installed;
    enableRow.hidden = !state.installed;
    enableBox.checked = state.enabled;
    uninstallBtn.hidden = !state.installed;
    statusEl.textContent = !state.installed ? ""
      : t(state.enabled ? "transcripts.whisperCudaEnabled" : "transcripts.whisperCudaDisabled");

    installBtn.onclick = async () => {
      if (installingCuda || !platform.installWhisperCuda) return;
      installingCuda = true;
      installBtn.disabled = true;
      progRow.hidden = false;
      const prog = el<HTMLProgressElement>("whisper-cuda-download-progress");
      prog.removeAttribute("value");
      prog.hidden = false;
      statusEl.textContent = t("transcripts.whisperCudaInstalling");
      try {
        await platform.installWhisperCuda();
        statusEl.textContent = t("transcripts.whisperCudaReady");
      } catch (err) {
        statusEl.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        installingCuda = false;
        installBtn.disabled = false;
        progRow.hidden = true;
        prog.hidden = true;
        await refreshCuda().catch(() => {});
      }
    };
    el<HTMLButtonElement>("transcript-cuda-cancel").onclick = () => {
      void platform.cancelExtensionInstall?.("whisper-cuda").catch(() => {});
    };
    enableBox.onchange = async () => {
      if (!platform.enableWhisperCuda) return;
      enableBox.disabled = true;
      try {
        const updated = await platform.enableWhisperCuda(enableBox.checked);
        statusEl.textContent = t(updated.enabled ? "transcripts.whisperCudaEnabled" : "transcripts.whisperCudaDisabled");
      } catch (err) {
        enableBox.checked = !enableBox.checked;
        statusEl.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        enableBox.disabled = false;
      }
    };
    uninstallBtn.onclick = async () => {
      if (!platform.uninstallWhisperCuda) return;
      uninstallBtn.disabled = true;
      try {
        await platform.uninstallWhisperCuda();
        statusEl.textContent = "";
      } catch (err) {
        statusEl.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        uninstallBtn.disabled = false;
        await refreshCuda().catch(() => {});
      }
    };
  }
  async function refreshQuality() {
    void refreshCuda().catch(() => {});
    if (!platform.whisperQualityStatus || !platform.installWhisperQuality || installingQuality) return;
    const actions = el("transcript-quality-actions");
    const progRow = el("transcript-quality-progress-row");
    const status = el("transcript-quality-status");
    const extension = await platform.whisperStatus?.();
    if (signal.aborted) return;
    if (!extension?.installed) {
      actions.hidden = !platform.installWhisper;
      actions.replaceChildren();
      if (platform.installWhisper) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "primary";
        btn.textContent = t("transcripts.whisperInstallBase");
        btn.onclick = async () => {
          btn.disabled = true;
          status.textContent = t("transcripts.whisperDownloading");
          try {
            await platform.installWhisper!();
            await platform.enableWhisper?.(true);
            status.textContent = t("transcripts.whisperReady");
          } catch (err) {
            status.textContent = err instanceof Error ? err.message : String(err);
          } finally {
            btn.disabled = false;
            await refreshQuality().catch(() => {});
          }
        };
        actions.append(btn);
      }
      return;
    }
    actions.hidden = false;
    const state = await platform.whisperQualityStatus();
    if (signal.aborted) return;
    const vadBox = el<HTMLInputElement>("pref-transcript-vad");
    vadBox.disabled = !state.vad;
    const select = el<HTMLSelectElement>("pref-transcript-quality");
    for (const key of ["small", "turbo"] as const) {
      select.querySelector<HTMLOptionElement>(`[value="${key}"]`)!.disabled = !state[key];
    }
    actions.replaceChildren();
    progRow.hidden = true;
    const addDownload = (quality: "base" | "small" | "turbo", label: string) => {
      const control = document.createElement("button");
      control.type = "button";
      control.textContent = label;
      control.addEventListener("click", async () => {
        if (installingQuality) return;
        installingQuality = true;
        for (const item of actions.querySelectorAll("button")) item.disabled = true;
        progRow.hidden = false;
        const prog = el<HTMLProgressElement>("transcript-quality-progress");
        prog.removeAttribute("value");
        status.textContent = t("transcripts.whisperDownloading");
        el<HTMLButtonElement>("transcript-quality-cancel").onclick = () => {
          void platform.cancelExtensionInstall?.("whisper").catch(() => {});
        };
        try {
          await platform.installWhisperQuality!(quality);
          status.textContent = t("transcripts.whisperReady");
          // Auto-select newly installed quality (and enable Silero VAD when downloaded).
          if (quality === "base") {
            vadBox.disabled = false;
            if (!vadBox.checked) {
              vadBox.checked = true;
              vadBox.dispatchEvent(new Event("change"));
            }
          } else {
            const opt = select.querySelector<HTMLOptionElement>(`[value="${quality}"]`);
            if (opt) opt.disabled = false;
            select.value = quality;
            select.dispatchEvent(new Event("change"));
          }
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : String(error);
        } finally {
          installingQuality = false;
          progRow.hidden = true;
          await refreshQuality().catch(() => {});
        }
      }, { signal });
      actions.append(control);
    };
    if (!state.vad) addDownload("base", t("transcripts.whisperInstallVad"));
    if (!state.small) addDownload("small", t("transcripts.whisperInstallSmall"));
    if (!state.turbo) addDownload("turbo", t("transcripts.whisperInstallTurbo"));
  }

  async function refine(name: string) {
    if (!await confirmAction(t("transcripts.whisperReprocessConfirm"), { confirmLabel: t("transcripts.whisperReprocess") })) return;
    const original = parseTranscript(await platform.readTranscript!(name));
    if (!original || original.meta.recording) return;
    const quality = deps.preferences().transcriptQuality;
    const audio = await platform.refineTranscriptAudio!(name, original.meta.language, quality);
    if (signal.aborted) return;
    const lines = audio.flatMap(({ at, speaker, srt }) =>
      parseSrt(srt).map((cue) => ({ at: at + cue.startMs, speaker, text: cue.text })));
    if (!lines.length) throw new Error(t("transcripts.whisperNoAudio"));
    const id = original.meta.id + "-refined";
    const title = t("transcripts.whisperReprocessedTitle", { title: original.meta.title || original.meta.room });
    const entries = [...original.entries.filter(isMarker), ...lines];
    const meta = { ...original.meta, id, title, summaryBy: undefined, transcribedBy: whisperModels[quality], keep: false };
    const file = await platform.writeTranscript!(id + ".md", renderTranscript({ meta, entries }), true);
    deps.indexChanged?.(file);
    await refresh();
    el("transcript-list-status").textContent = t("transcripts.whisperReprocessed", { file });
  }

  /** Inline title editor in place of the heading; Enter saves, Escape leaves it. */
  function rename(name: string, heading: HTMLElement) {
    const input = document.createElement("input");
    input.maxLength = 200;
    input.setAttribute("aria-label", t("transcripts.renamePrompt"));
    input.value = heading.textContent ?? "";
    heading.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const save = async (apply: boolean) => {
      if (done) return;
      done = true;
      if (apply) {
        const title = input.value.replace(/\s+/gu, " ").trim().slice(0, 200);
        await withTranscriptFile(name, async () => {
          const text = await platform.readTranscript!(name);
          if (parseTranscript(text)) await platform.writeTranscript!(name, updateFrontMatter(text, { title: title || undefined }), false);
        });
      }
      await refresh();
    };
    input.onkeydown = (event) => {
      if (event.key === "Enter") { event.preventDefault(); void save(true).catch(() => {}); }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); void save(false).catch(() => {}); }
    };
    input.onblur = () => void save(true).catch(() => {});
    return Promise.resolve();
  }

  async function setKeep(name: string, keep: boolean) {
    await withTranscriptFile(name, async () => {
      const text = await platform.readTranscript!(name);
      await platform.writeTranscript!(name, updateFrontMatter(text, { keep }), false);
    });
  }

  /** Inline editor for speaker names; renaming changes names only, never times or wording. */
  async function editSpeakers(name: string, item: HTMLElement) {
    const parsed = parseTranscript(await platform.readTranscript!(name));
    if (!parsed) return;
    const form = document.createElement("form");
    form.className = "transcript-speakers";
    const inputs = speakersOf(parsed).map((speaker) => {
      const label = document.createElement("label");
      label.className = "setting-field";
      const span = document.createElement("span");
      span.textContent = speaker;
      const input = document.createElement("input");
      input.maxLength = 80;
      input.value = speaker;
      input.dataset.speaker = speaker;
      input.setAttribute("aria-label", t("transcripts.speakerRename", { name: speaker }));
      label.append(span, input);
      return { label, input };
    });
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = t("transcripts.speakersSave");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = t("transcripts.cancel");
    cancel.onclick = () => form.remove();
    const formActions = document.createElement("div");
    formActions.className = "settings-actions";
    formActions.append(save, cancel);
    form.append(...inputs.map(({ label }) => label), formActions);
    form.onsubmit = (event) => {
      event.preventDefault();
      const names = Object.fromEntries(inputs.map(({ input }) => [input.dataset.speaker!, input.value]));
      void action(save, async () => {
        await withTranscriptFile(name, async () => {
          const next = renameSpeakers(await platform.readTranscript!(name), names);
          if (next) await platform.writeTranscript!(name, next, false);
        });
        deps.indexChanged?.(name);
      });
    };
    item.querySelector(".transcript-speakers")?.remove();
    item.append(form);
    inputs[0]?.input.focus();
  }

  /** Shows exactly what would be posted; nothing is sent without the owner's click on "Post". */
  async function share(name: string) {
    const parsed = parseTranscript(await platform.readTranscript!(name));
    const text = parsed && shareText(parsed);
    if (!parsed || !text || !deps.share) throw new Error(t("transcripts.shareNoSummary"));
    const dialog = document.createElement("dialog");
    dialog.className = "confirm-dialog transcript-share";
    const title = document.createElement("h2");
    title.textContent = t("transcripts.shareTitle", { room: parsed.meta.room });
    const hint = document.createElement("p");
    hint.className = "setting-hint";
    hint.textContent = t("transcripts.shareHint");
    const preview = document.createElement("pre");
    preview.id = "transcript-share-preview";
    preview.textContent = text;
    const actions = document.createElement("div");
    actions.className = "settings-actions";
    const post = document.createElement("button");
    post.type = "button";
    post.className = "primary";
    post.textContent = t("transcripts.sharePost");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = t("transcripts.cancel");
    actions.append(cancel, post);
    dialog.append(title, hint, preview, actions);
    document.body.append(dialog);
    const choice = await new Promise<boolean>((resolve) => {
      post.onclick = () => resolve(true);
      cancel.onclick = () => resolve(false);
      dialog.oncancel = () => resolve(false);
      dialog.showModal();
    });
    dialog.close();
    dialog.remove();
    if (choice) {
      await deps.share(parsed.meta.roomId, text);
      el("transcript-list-status").textContent = t("transcripts.shareDone", { room: parsed.meta.room });
    }
  }

  async function refresh() {
    void refreshQuality().catch(() => {});
    const run = ++generation;
    fillProfiles();
    if (!available) {
      el("transcript-list-status").textContent = t("transcripts.desktopOnly");
      for (const id of ["transcript-choose-folder", "transcript-reset-folder", "transcript-open-folder", "transcript-refresh"]) el(id).hidden = true;
      return;
    }
    const state = await platform.transcriptsStatus!();
    if (run !== generation) return;
    el("transcript-folder").textContent = state.folder;
    el("transcript-reset-folder").hidden = !state.custom;
    deps.folderChanged(state.folder);
    const recovery = await platform.listTranscriptSpool?.().catch(() => []) ?? [];
    if (run !== generation) return;
    el("transcript-recovery").replaceChildren(...recovery.map((entry) => {
      const item = document.createElement("li");
      const info = document.createElement("div");
      let file: unknown;
      try { file = JSON.parse(entry.meta ?? "")?.file; } catch { /* Missing metadata does not hide recoverable audio. */ }
      const title = document.createElement("strong");
      title.textContent = typeof file === "string" && file ? file : t("transcripts.recoveryUnknown");
      const count = document.createElement("span");
      count.className = "setting-hint";
      count.textContent = t("transcripts.recoverySections", { count: entry.audio.length });
      info.append(title, count);
      const actions = document.createElement("div");
      actions.className = "transcript-actions";
      if (deps.discardRecoveryAudio) {
        const discard = button(t("transcripts.discardRecovery"), async () => {
          if (await confirmAction(t("transcripts.discardRecoveryConfirm"), { danger: true, confirmLabel: t("transcripts.discardRecovery") })) {
            await deps.discardRecoveryAudio!(entry.session);
            await deps.sweep();
          }
        }, { danger: true });
        discard.disabled = Boolean(deps.isCapturing?.(entry.session));
        actions.append(discard);
      }
      if (deps.retryFailed && !deps.isProcessingRecovery?.(entry.session) && file) {
        actions.prepend(button(t("transcripts.retryFailed"), deps.retryFailed));
      }
      item.append(info, actions);
      return item;
    }));
    const listing = await platform.listTranscripts!();
    if (run !== generation) return;
    const now = Date.now();
    const files = listing.files.flatMap((file) => {
      const front = parseFrontMatter(file.head);
      if (!isOwnTranscript(front)) return [];
      const start = typeof front!.start === "string" ? Date.parse(front!.start) : file.modified;
      const end = typeof front!.end === "string" ? Date.parse(front!.end) : undefined;
      return [{ ...file, front: front!, start: Number.isFinite(start) ? start : file.modified, end: Number.isFinite(end) ? end : undefined }];
    }).sort((a, b) => b.start - a.start);
    const plan = retentionPlan(files.map((file) => ({ name: file.name, start: file.start, keep: file.front.keep === true,
      recording: file.front.status === "recording" || file.front.status === "incomplete" })), [],
      deps.preferences().transcriptRetentionDays, now);
    const failed = deps.failedSections?.() ?? new Map<string, number>();
    const audio = await platform.listTranscriptAudio?.(files.map((file) => file.name)).catch(() => ({})) ?? {};
    if (run !== generation) return;
    deps.indexChanged?.();
    el("transcript-list-status").textContent = files.length ? "" : t("transcripts.listEmpty");
    el("transcript-list").replaceChildren(...files.map((file) => {
      const item = document.createElement("li");
      const info = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = (typeof file.front.title === "string" && file.front.title) ||
        t("transcripts.headingDefault", { room: typeof file.front.room === "string" ? file.front.room : "" });
      const meta = document.createElement("span");
      meta.className = "setting-hint";
      const minutes = durationMinutes({ start: file.start, end: file.end });
      const parts = [formatDateTime(file.start, { dateStyle: "medium", timeStyle: "short" })];
      if (minutes) parts.push(t("transcripts.minutes", { minutes }));
      if (file.front.status === "recording") parts.push(t("transcripts.recordingLabel"));
      if (file.front.status === "incomplete" || failed.get(file.name)) {
        parts.push(t("transcripts.incompleteLabel", { count: failed.get(file.name) ?? 0 }));
      }
      if (typeof file.front.summary_by === "string") parts.push(t("transcripts.summarizedBy", { name: file.front.summary_by }));
      if (file.front.keep === true) parts.push(t("transcripts.keptLabel"));
      const kept = (audio as Record<string, { sections: number; refinable?: number }>)[file.name];
      if (kept?.sections) parts.push(t("transcripts.audioKept", { count: kept.sections }));
      else if (plan.expiringSoon.includes(file.name)) parts.push(t("transcripts.expiresToday"));
      meta.textContent = parts.join(" · ");
      info.append(title, meta);
      const actions = document.createElement("div");
      actions.className = "transcript-actions";
      const displayTitle = title.textContent ?? file.name;
      const openAudio = () => openTranscriptAudioModal({ title: displayTitle, file: file.name, platform, signal });
      const openModal = async () => {
        if (!platform.readTranscript) { await platform.openTranscript?.(file.name); return; }
        const content = await platform.readTranscript(file.name);
        if (signal.aborted) return;
        openTranscriptMarkdownModal({
          title: displayTitle,
          file: file.name,
          content,
          hasAudio: Boolean(kept?.sections && platform.listTranscriptAudioSegments),
          onAudio: openAudio,
          onOpenExternal: platform.openTranscript ? () => platform.openTranscript!(file.name) : undefined,
          onCopy: (text) => platform.copy(text),
          onOpenLink: deps.openLink ?? ((url) => { void platform.openLink(url).catch(() => {}); }),
          signal,
        });
      };
      actions.append(button(t("transcripts.open"), openModal, { reload: false }));
      if (kept?.sections && platform.listTranscriptAudioSegments) {
        actions.append(button(t("transcripts.audioOpen"), async () => { openAudio(); }, { reload: false }));
      }
      // Secondary actions sit in a compact overflow menu so each row stays crisp and readable.
      const more = document.createElement("details");
      more.className = "transcript-more";
      const moreSummary = document.createElement("summary");
      moreSummary.setAttribute("aria-label", t("transcripts.moreActions"));
      moreSummary.title = t("transcripts.moreActions");
      moreSummary.textContent = "⋯";
      const menu = document.createElement("div");
      menu.className = "transcript-more-menu";
      const menuBtn = (label: string, run: () => Promise<unknown>, options: { danger?: boolean; title?: string; reload?: boolean; disabled?: boolean } = {}) => {
        const node = button(label, async () => { more.open = false; await run(); }, options);
        node.classList.add("transcript-menu-item");
        if (options.disabled) node.disabled = true;
        return node;
      };
      if (file.front.status !== "recording" && kept?.refinable && kept.refinable === kept.sections && platform.refineTranscriptAudio) {
        menu.append(menuBtn(t("transcripts.whisperReprocess"), () => refine(file.name), { reload: false }));
      }
      if (deps.summarize && file.front.status !== "recording") {
        const busy = deps.summarizing(file.name);
        const ready = Boolean(chosenProfile(deps.preferences().transcriptSummaryProfile));
        const summarize = menuBtn(
          t(busy ? "transcripts.summarizing" : file.front.summary_by ? "transcripts.resummarize" : "transcripts.summarize"),
          () => deps.summarize!(file.name),
          { disabled: busy || !ready, title: ready ? undefined : t("transcripts.summaryNeedsProfile") },
        );
        menu.append(summarize);
      }
      if ((file.front.status === "incomplete" || failed.get(file.name)) && deps.retryFailed) {
        menu.append(menuBtn(t("transcripts.retryFailed"), () => deps.retryFailed!()));
      }
      if (deps.share && typeof file.front.summary_by === "string" && file.front.status !== "recording") {
        menu.append(menuBtn(t("transcripts.share"), () => share(file.name), { reload: false }));
      }
      menu.append(
        menuBtn(t("transcripts.speakers"), () => editSpeakers(file.name, item), { reload: false, disabled: file.front.status === "recording" }),
        menuBtn(t("transcripts.rename"), () => rename(file.name, title), { reload: false }),
        menuBtn(t(file.front.keep === true ? "transcripts.unkeep" : "transcripts.keep"), () => setKeep(file.name, file.front.keep !== true),
          { title: t("transcripts.keepHint") }),
      );
      if (platform.openTranscript) {
        menu.append(menuBtn(t("transcripts.openExternal"), () => platform.openTranscript!(file.name), { reload: false }));
      }
      const sep = document.createElement("hr");
      sep.className = "transcript-menu-sep";
      menu.append(sep);
      if (kept?.sections && platform.dropTranscriptAudio) {
        menu.append(menuBtn(t("transcripts.audioDrop"), async () => {
          if (await confirmAction(t("transcripts.audioDropConfirm"), { danger: true, confirmLabel: t("transcripts.audioDrop") })) {
            await platform.dropTranscriptAudio!(file.name);
          }
        }, { danger: true }));
      }
      // A running transcript still writes into its file; it can go to the trash once the call is over.
      menu.append(menuBtn(t("transcripts.trash"), () => platform.trashTranscript!(file.name), { danger: true, disabled: file.front.status === "recording" }));
      more.append(moreSummary, menu);
      more.addEventListener("toggle", () => {
        if (!more.open) return;
        for (const other of el("transcript-list").querySelectorAll<HTMLDetailsElement>("details.transcript-more[open]")) {
          if (other !== more) other.open = false;
        }
      });
      actions.append(more);
      item.append(info, actions);
      return item;
    }));
    const unassigned = [...listing.unassigned ?? []].sort((a, b) => b.modified - a.modified);
    el("transcript-unassigned-box").hidden = !unassigned.length || !platform.claimTranscript;
    el("transcript-unassigned-title").textContent = t("transcripts.unassignedTitle", { count: unassigned.length });
    el("transcript-unassigned").replaceChildren(...unassigned.map((file) => {
      const item = document.createElement("li");
      const info = document.createElement("div");
      const title = document.createElement("strong");
      const front = parseFrontMatter(file.head);
      title.textContent = (typeof front?.title === "string" && front.title) || file.name;
      const meta = document.createElement("span");
      meta.className = "setting-hint";
      meta.textContent = [typeof front?.room === "string" ? front.room : "", file.trashed ? t("transcripts.inTrash") : ""]
        .filter(Boolean).join(" · ");
      info.append(title, meta);
      const actions = document.createElement("div");
      actions.className = "transcript-actions";
      actions.append(button(t("transcripts.claim"), async () => {
        if (await confirmAction(t("transcripts.claimConfirm", { name: file.name }), { confirmLabel: t("transcripts.claim") })) {
          await platform.claimTranscript!(file.name, file.trashed);
        }
      }));
      item.append(info, actions);
      return item;
    }));
    const trash = [...listing.trash].sort((a, b) => b.trashedAt - a.trashedAt);
    el("transcript-trash-box").hidden = !trash.length;
    el("transcript-trash-title").textContent = t("transcripts.trashTitle", { count: trash.length });
    el("transcript-trash").replaceChildren(...trash.map((file) => {
      const item = document.createElement("li");
      const info = document.createElement("div");
      const title = document.createElement("strong");
      const front = parseFrontMatter(file.head);
      title.textContent = (typeof front?.title === "string" && front.title) || file.name;
      const meta = document.createElement("span");
      meta.className = "setting-hint";
      const left = Math.max(0, Math.ceil((file.trashedAt + trashGraceDays * 86_400_000 - now) / 86_400_000));
      meta.textContent = t("transcripts.trashLeft", { days: left });
      info.append(title, meta);
      const actions = document.createElement("div");
      actions.className = "transcript-actions";
      actions.append(
        button(t("transcripts.restore"), () => platform.restoreTranscript!(file.name)),
        button(t("transcripts.deleteNow"), async () => {
          if (await confirmAction(t("transcripts.deleteConfirm"), { danger: true, confirmLabel: t("transcripts.deleteNow") })) {
            await platform.purgeTranscript!(file.name);
            // Kept audio goes with its transcript.
            await platform.dropTranscriptAudio?.(file.name).catch(() => {});
          }
        }, { danger: true }),
      );
      item.append(info, actions);
      return item;
    }));
  }

  el("transcript-refresh").addEventListener("click", () => void refresh().catch(() => {}), { signal });
  document.addEventListener("pointerdown", (event) => {
    const target = event.target as HTMLElement | null;
    for (const openMenu of document.querySelectorAll<HTMLDetailsElement>("#transcript-list details.transcript-more[open]")) {
      if (!target || !openMenu.contains(target)) openMenu.open = false;
    }
  }, { signal });
  el("transcript-open-folder").addEventListener("click", () => void platform.openTranscript?.().catch(() => {}), { signal });
  el("transcript-choose-folder").addEventListener("click", (event) => {
    void action(event.currentTarget as HTMLButtonElement, async () => {
      await platform.chooseTranscriptFolder?.();
      await deps.sweep();
    });
  }, { signal });
  el("transcript-reset-folder").addEventListener("click", (event) => {
    void action(event.currentTarget as HTMLButtonElement, () => platform.chooseTranscriptFolder?.(true) ?? Promise.resolve());
  }, { signal });
  return { refresh };
}
