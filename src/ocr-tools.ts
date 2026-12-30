import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { getLocale, onLocaleChange, t } from "./i18n";
import { parseWhen } from "./intent-chips";
import { formatOcrToMarkdown } from "./ocr-format";
import { pickOcrRegion } from "./ocr-region";
import type { Platform } from "./platform";
import { checkImageDimensions } from "./qr-image-size";

const ocrMd = new MarkdownIt({ html: false, linkify: false, breaks: true });

export type OcrAssistHooks = {
  canRunQuick(): boolean;
  summarize(text: string): Promise<string | undefined>;
  translate(text: string, targetLang: string): Promise<string | undefined>;
};

const imageLimit = 12 * 1024 * 1024;
let recognizing = false;

export async function runOcr(file: Blob, version: string, cancellation: AbortSignal) {
  if (recognizing) throw new Error(t("extensions.busy"));
  if (!file.size || file.size > imageLimit) throw new Error(t("errors.imageDimensionsExceeded"));
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(60_000)]);
  signal.throwIfAborted();
  recognizing = true;
  let worker: Worker | undefined;
  try {
    checkImageDimensions(new Uint8Array(await file.arrayBuffer()), 4096, 8_000_000);
    signal.throwIfAborted();
    const german = getLocale() === "de";
    const model = german ? "deu" : "eng";
    const target = new Worker(new URL("./ocr-worker.ts", import.meta.url), { type: "module" });
    worker = target;
    return await new Promise<string>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      const failure = () => reject(new Error(t("extensions.ocrFailed")));
      target.onerror = target.onmessageerror = failure;
      target.onmessage = ({ data }) => typeof data?.text === "string" ? resolve(data.text) : failure();
      try {
        target.postMessage({ image: file, modelPath: "/ocr-model/" + version + "/" + model + ".traineddata", german });
      } catch (error) {
        reject(error);
      }
    });
  } finally {
    worker?.terminate();
    recognizing = false;
  }
}

export function bindOcrTools(platform: Platform, signal?: AbortSignal, assist?: OcrAssistHooks) {
  if (!platform.ocrStatus || !platform.installOcr || !platform.enableOcr) return;
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const root = get("ocr-extension");
  const info = get("ocr-status");
  const install = get<HTMLButtonElement>("ocr-install");
  const cancelInstall = get<HTMLButtonElement>("ocr-cancel-install");
  const progress = get<HTMLProgressElement>("ocr-download-progress");
  const toggle = get<HTMLButtonElement>("ocr-toggle");
  const uninstall = get<HTMLButtonElement>("ocr-uninstall");
  const start = get<HTMLButtonElement>("ocr-start");
  const cancel = get<HTMLButtonElement>("ocr-cancel");
  const image = get<HTMLInputElement>("ocr-image");
  const result = get<HTMLTextAreaElement>("ocr-result");
  const status = get("ocr-job-status");
  let enabled = false;
  let job: AbortController | undefined;
  let assistBar: HTMLElement | undefined;
  let formattedCard: HTMLElement | undefined;

  function renderFormattedResult(rawText: string) {
    formattedCard?.remove();
    formattedCard = undefined;
    const md = formatOcrToMarkdown(rawText);
    if (!md) return;
    const card = document.createElement("div");
    card.className = "ocr-result-card";

    const bar = document.createElement("div");
    bar.className = "ocr-result-tabs";
    const tabMd = document.createElement("button");
    tabMd.type = "button";
    tabMd.className = "smart-chip";
    tabMd.setAttribute("aria-pressed", "true");
    tabMd.textContent = getLocale() === "de" ? "Formatiert (Markdown)" : "Formatted (Markdown)";
    const tabRaw = document.createElement("button");
    tabRaw.type = "button";
    tabRaw.className = "smart-chip";
    tabRaw.setAttribute("aria-pressed", "false");
    tabRaw.textContent = getLocale() === "de" ? "Roh-Text" : "Raw text";
    const copyMd = document.createElement("button");
    copyMd.type = "button";
    copyMd.className = "smart-chip";
    copyMd.textContent = getLocale() === "de" ? "Markdown kopieren" : "Copy Markdown";
    copyMd.onclick = () => void navigator.clipboard?.writeText(md).then(() => {
      status.textContent = getLocale() === "de" ? "Markdown kopiert" : "Markdown copied";
    }).catch(() => {});
    bar.append(tabMd, tabRaw, copyMd);

    const preview = document.createElement("div");
    preview.className = "ocr-result-preview message-body";
    preview.innerHTML = DOMPurify.sanitize(ocrMd.render(md));

    const setMode = (showFormatted: boolean) => {
      tabMd.setAttribute("aria-pressed", String(showFormatted));
      tabRaw.setAttribute("aria-pressed", String(!showFormatted));
      preview.hidden = !showFormatted;
      result.hidden = showFormatted;
    };
    tabMd.onclick = () => setMode(true);
    tabRaw.onclick = () => setMode(false);
    setMode(true);

    card.append(bar, preview);
    result.insertAdjacentElement("beforebegin", card);
    formattedCard = card;
  }

  function renderAssist(text: string) {
    assistBar?.remove();
    assistBar = undefined;
    const clean = text.trim();
    if (!clean) return;
    const when = parseWhen(clean, Date.now());
    const canQuick = Boolean(assist?.canRunQuick());
    if (!when && !canQuick) return;
    const bar = document.createElement("div");
    bar.className = "smart-row";
    if (when) {
      const chip = document.createElement("span");
      chip.className = "smart-chip";
      chip.textContent = `📅 ${when.label}`;
      bar.append(chip);
    }
    if (canQuick && assist) {
      const sum = document.createElement("button");
      sum.type = "button";
      sum.className = "smart-chip";
      sum.textContent = t("smart.digestSummarize");
      sum.onclick = async () => {
        sum.disabled = true;
        status.textContent = t("smart.digestSummarizing");
        const out = await assist.summarize(clean).catch(() => undefined);
        status.textContent = out?.trim() || t("smart.digestSummaryEmpty");
        sum.disabled = false;
      };
      const tr = document.createElement("button");
      tr.type = "button";
      tr.className = "smart-chip";
      tr.textContent = t("smart.translateTarget");
      tr.onclick = async () => {
        tr.disabled = true;
        status.textContent = t("smart.translateWorking");
        const lang = getLocale() === "de" ? "English" : "German";
        const out = await assist.translate(clean, lang).catch(() => undefined);
        status.textContent = out?.trim() || t("smart.translateEmpty");
        tr.disabled = false;
      };
      bar.append(sum, tr);
    }
    result.parentElement?.insertAdjacentElement("afterend", bar);
    assistBar = bar;
  }

  async function refresh() {
    const state = await platform.ocrStatus!();
    enabled = state.installed && state.enabled;
    get("ocr-workbench").hidden = !enabled;
    toggle.hidden = !state.installed;
    uninstall.hidden = !state.installed || !platform.uninstallOcr;
    install.hidden = state.installed;
    install.textContent = t("extensions.installSize", { size: Math.round(state.size / 1_000_000) });
    info.textContent = t(state.installed ? enabled ? "extensions.active" : "extensions.inactive" : "extensions.notInstalled");
    if (!enabled) { image.value = ""; result.value = ""; status.textContent = ""; }
    toggle.textContent = t(enabled ? "extensions.disable" : "extensions.enable");
  }

  async function action(run: () => Promise<void>) {
    install.disabled = toggle.disabled = uninstall.disabled = true;
    try { await run(); await refresh(); }
    catch (error) { info.textContent = error instanceof Error ? error.message : t("extensions.downloadFailed"); }
    finally { install.disabled = toggle.disabled = uninstall.disabled = false; }
  }

  root.hidden = false;
  install.onclick = () => void action(async () => {
    info.textContent = t("extensions.installing");
    cancelInstall.hidden = !platform.cancelExtensionInstall;
    progress.removeAttribute("value");
    progress.hidden = !platform.onExtensionDownloadProgress;
    try { await platform.installOcr!(); }
    finally { cancelInstall.hidden = progress.hidden = true; }
  });
  cancelInstall.onclick = () => void platform.cancelExtensionInstall?.("ocr").catch(() => {});
  toggle.onclick = () => void action(() => platform.enableOcr!(!enabled));
  uninstall.onclick = () => void action(() => platform.uninstallOcr!());
  cancel.onclick = () => job?.abort();
  start.onclick = async () => {
    const rawFile = image.files?.[0];
    if (!enabled || !rawFile || job) return;
    const isDe = getLocale() === "de";
    const selected = await pickOcrRegion(rawFile, {
      title: isDe ? "Bereich für Texterkennung wählen" : "Select region for OCR",
      hint: isDe ? "Rahmen aufziehen für bessere Ergebnisse · Enter = Erkennen · Esc = Abbruch" : "Drag a box for sharper results · Enter = Scan · Esc = Cancel",
      scanRegion: isDe ? "Bereich erkennen" : "Scan region",
      scanFull: isDe ? "Ganzes Bild" : "Full image",
      cancel: isDe ? "Abbrechen" : "Cancel",
    });
    if (!selected) return;
    job = new AbortController();
    start.disabled = toggle.disabled = uninstall.disabled = true;
    cancel.hidden = false;
    result.value = "";
    formattedCard?.remove();
    formattedCard = undefined;
    result.hidden = false;
    status.textContent = t("extensions.ocrWorking");
    try {
      const current = await platform.ocrStatus!();
      if (!current.enabled || !current.installed) return;
      result.value = await runOcr(selected, current.version, job.signal);
      status.textContent = result.value ? "" : t("extensions.ocrEmpty");
      renderFormattedResult(result.value);
      renderAssist(result.value);
    } catch (error) {
      status.textContent = job.signal.aborted ? t("extensions.cancelled") :
        error instanceof Error ? error.message : t("extensions.ocrFailed");
    } finally {
      job = undefined;
      start.disabled = toggle.disabled = uninstall.disabled = false;
      cancel.hidden = true;
    }
  };
  window.addEventListener("pagehide", () => job?.abort(), { once: true, signal });
  onLocaleChange(() => {
    if (!install.disabled) void refresh().catch(() => { info.textContent = t("extensions.downloadFailed"); });
  }, signal);
  void refresh().catch(() => { info.textContent = t("extensions.downloadFailed"); });
}
