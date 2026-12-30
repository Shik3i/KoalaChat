import { conditionSpeechPcm } from "./call-transcript-audio";
import { onLocaleChange, t } from "./i18n";
import { modelsByCategory } from "./model-catalog";
import type { Platform } from "./platform";
import { bindWhisperCudaCard } from "./whisper-cuda-ui";

export async function toSpeechWav(bytes: Uint8Array): Promise<Uint8Array> {
  if (!bytes.length || bytes.length > 25 * 1024 * 1024) throw new Error(t("extensions.invalidAudio"));
  const decoder = new OfflineAudioContext(1, 1, 16_000);
  const audio = await decoder.decodeAudioData(new Uint8Array(bytes).buffer);
  if (!audio.length || audio.duration > 600) throw new Error(t("extensions.invalidAudio"));
  const mono = new Float32Array(audio.length);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  for (let i = 0; i < audio.length; i++) {
    let value = 0;
    for (const channel of channels) value += channel[i];
    mono[i] = value / channels.length;
  }
  const conditioned = conditionSpeechPcm(mono, 16_000);
  const buffer = new ArrayBuffer(44 + conditioned.length * 2);
  const view = new DataView(buffer);
  for (const [offset, label] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) {
    new Uint8Array(buffer).set(new TextEncoder().encode(label), offset);
  }
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, conditioned.length * 2, true);
  const chunkSize = 65_536;
  for (let start = 0; start < conditioned.length; start += chunkSize) {
    const end = Math.min(conditioned.length, start + chunkSize);
    for (let i = start; i < end; i++) {
      view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, conditioned[i])) * 32767, true);
    }
    if (end < conditioned.length) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Uint8Array(buffer);
}

export function bindWhisperTools(
  platform: Platform,
  changed: (enabled: boolean) => void,
  signal?: AbortSignal,
  getOptions?: () => { quality: "base" | "small" | "turbo"; vad: boolean; prompt?: string },
) {
  if (!platform.whisperStatus) return;
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const install = el<HTMLButtonElement>("whisper-install");
  const cancelInstall = el<HTMLButtonElement>("whisper-cancel-install");
  const progress = el<HTMLProgressElement>("whisper-download-progress");
  const toggle = el<HTMLButtonElement>("whisper-toggle");
  const uninstall = el<HTMLButtonElement>("whisper-uninstall");
  const info = el("whisper-status");
  const workbench = el("whisper-workbench");
  const file = el<HTMLInputElement>("whisper-file");
  const output = el<HTMLTextAreaElement>("whisper-output");
  const cancel = el<HTMLButtonElement>("whisper-cancel");
  const result = el("whisper-job-status");
  const language = el<HTMLSelectElement>("whisper-language");
  const copy = el<HTMLButtonElement>("whisper-copy");
  const exportText = el<HTMLButtonElement>("whisper-export");
  const exportSrt = el<HTMLButtonElement>("whisper-export-srt");
  const catalogHost = document.getElementById("whisper-model-catalog");
  const cudaFallback = new AbortController();
  bindWhisperCudaCard(document.getElementById("whisper-cuda-ext-box"), platform, signal ?? cudaFallback.signal);
  function renderWhisperCatalog() {
    if (!catalogHost) return;
    catalogHost.replaceChildren(...modelsByCategory("whisper").map((entry) => {
      const card = document.createElement("article");
      card.className = "model-card";
      if (entry.badgeKey === "recommended") card.dataset.recommended = "true";
      const head = document.createElement("div");
      head.className = "model-card-head";
      const title = document.createElement("strong");
      title.textContent = entry.name;
      const badge = document.createElement("span");
      badge.className = "model-badge";
      badge.textContent = t(`modelCatalog.badge.${entry.badgeKey}`);
      head.append(title, badge);
      const desc = document.createElement("p");
      desc.className = "setting-hint";
      desc.textContent = t(entry.summaryKey);
      const meta = document.createElement("p");
      meta.className = "model-meta";
      meta.textContent = `${entry.sizeLabel} · ${entry.ramLabel}`;
      const link = document.createElement("button");
      link.type = "button";
      link.className = "model-source-link";
      const srcPrefix = entry.sourceLabel.split("·")[0].trim();
      link.textContent = `${srcPrefix} ↗`;
      link.title = entry.sourceLabel;
      link.onclick = () => void platform.openLink(entry.sourceUrl).catch(() => {});
      const actions = document.createElement("div");
      actions.className = "model-card-actions";
      actions.append(link);
      card.append(head, desc, meta, actions);
      return card;
    }));
  }
  let subtitles = "";
  const updateOutputControls = () => {
    copy.disabled = exportText.disabled = !output.value.trim();
    exportSrt.disabled = !subtitles;
  };
  output.oninput = () => { subtitles = ""; updateOutputControls(); };
  let job = 0;
  let running = false;
  let enabled = false;
  async function refresh() {
    const state = await platform.whisperStatus!();
    enabled = state.installed && state.enabled;
    changed(enabled);
    workbench.hidden = !enabled;
    if (!enabled) reset();
    install.hidden = !state.supported;
    install.textContent = state.installed ? t("extensions.repair") :
      t("extensions.installSize", { size: Math.round(state.size / 1_000_000) });
    toggle.hidden = !state.installed;
    uninstall.hidden = !state.installed || !platform.uninstallWhisper;
    toggle.textContent = t(enabled ? "extensions.disable" : "extensions.enable");
    info.textContent = t(!state.supported ? "extensions.unsupported" : enabled ? "extensions.active" :
      state.installed ? "extensions.inactive" : "extensions.notInstalled");
    renderWhisperCatalog();
  }
  async function action(_button: HTMLButtonElement, run: () => Promise<void>) {
    install.disabled = toggle.disabled = uninstall.disabled = true;
    try { await run(); await refresh(); }
    catch (error) { info.textContent = error instanceof Error ? error.message : t("extensions.downloadFailed"); }
    finally { install.disabled = toggle.disabled = uninstall.disabled = false; }
  }
  el("whisper-extension").hidden = false;
  onLocaleChange(() => {
    if (!install.disabled && !toggle.disabled && !uninstall.disabled) {
      void refresh().catch(() => { info.textContent = t("extensions.downloadFailed"); });
    }
  }, signal);
  install.onclick = () => void action(install, async () => {
    info.textContent = t("extensions.installing");
    cancelInstall.hidden = !platform.cancelExtensionInstall;
    progress.removeAttribute("value");
    progress.hidden = !platform.onExtensionDownloadProgress;
    try { await platform.installWhisper!(); }
    finally { cancelInstall.hidden = progress.hidden = true; }
  });
  cancelInstall.onclick = () => void platform.cancelExtensionInstall?.("whisper").catch(() => {});
  toggle.onclick = () => void action(toggle, () => platform.enableWhisper!(!enabled));
  uninstall.onclick = () => void action(uninstall, () => platform.uninstallWhisper!());
  const start = el<HTMLButtonElement>("whisper-start");
  workbench.ondragover = (event) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); };
  workbench.ondrop = (event) => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    if (!start.disabled && event.dataTransfer.files.length === 1) file.files = event.dataTransfer.files;
  };
  function cancelJob() {
    if (!running) return;
    job++;
    cancel.disabled = true;
    void platform.cancelWhisper?.().catch(() => {});
  }
  function reset() {
    cancelJob();
    output.value = file.value = result.textContent = subtitles = "";
    updateOutputControls();
  }
  cancel.onclick = () => {
    cancelJob();
    result.textContent = t("extensions.cancelled");
  };
  start.onclick = async () => {
    const audio = file.files?.[0];
    if (!audio || !enabled) return;
    running = start.disabled = true;
    output.value = subtitles = "";
    updateOutputControls();
    const selectedLanguage = language.value === "de" || language.value === "en" ? language.value : "auto";
    cancel.hidden = cancel.disabled = false;
    const request = ++job;
    result.textContent = t("timeline.transcribing");
    try {
      if (audio.size > 25 * 1024 * 1024) throw new Error(t("extensions.invalidAudio"));
      const wav = await toSpeechWav(new Uint8Array(await audio.arrayBuffer()));
      if (job !== request) return;
      const extra = getOptions?.();
      const srt = await platform.transcribeWhisper!(wav, selectedLanguage, "srt", extra);
      if (job !== request) return;
      subtitles = srt;
      output.value = srt.trim().split("\n\n").map((cue) => cue.split("\n").slice(2).join("\n")).join("\n");
      updateOutputControls();
      result.textContent = output.value ? "" : t("timeline.noSpeechDetected");
    } catch (error) {
      if (job === request) result.textContent = error instanceof Error && error.message ? error.message : t("extensions.transcribeFailed");
    }
    finally {
      running = start.disabled = false;
      cancel.hidden = true;
    }
  };
  copy.onclick = async () => {
    const request = job;
    try {
      await platform.copy(output.value);
      if (job === request) result.textContent = t("extensions.transcriptCopied");
    } catch (error) {
      if (job === request) result.textContent = error instanceof Error && error.message ? error.message : t("extensions.transcribeFailed");
    }
  };
  function saveTranscript(name: string, text: string) {
    if (!text.trim()) return;
    const request = job;
    void platform.download(name, new TextEncoder().encode(text))
      .catch(() => { if (job === request) result.textContent = t("extensions.transcribeFailed"); });
  }
  exportText.onclick = () => saveTranscript("transcript.txt", output.value);
  exportSrt.onclick = () => saveTranscript("transcript.srt", subtitles);
  void refresh().catch(() => { info.textContent = t("extensions.downloadFailed"); });
  return reset;
}
