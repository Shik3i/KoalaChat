/**
 * Shared, live-synchronized NVIDIA CUDA 12.4 GPU backend card for Whisper.
 * Mounted in both `Extensions → Whisper` and `Settings → Voice & Video → Transcripts`,
 * staying instantly in sync via the `koala:whisper-cuda-changed` window event.
 */
import { t } from "./i18n";
import type { Platform } from "./platform";

const CUDA_CHANGED_EVENT = "koala:whisper-cuda-changed";

export function bindWhisperCudaCard(
  container: HTMLElement | null,
  platform: Platform,
  signal: AbortSignal,
): { refresh: () => Promise<void> } {
  if (!container || !platform.whisperCudaStatus) {
    return { refresh: async () => {} };
  }
  let installing = false;
  let built = false;
  let badge!: HTMLSpanElement;
  let installBtn!: HTMLButtonElement;
  let enableRow!: HTMLLabelElement;
  let enableBox!: HTMLInputElement;
  let uninstallBtn!: HTMLButtonElement;
  let progRow!: HTMLDivElement;
  let progress!: HTMLProgressElement;
  let rateEl!: HTMLSpanElement;
  let cancelBtn!: HTMLButtonElement;
  let statusEl!: HTMLParagraphElement;

  const ensureDom = () => {
    if (built) return;
    built = true;
    container.className = "whisper-cuda-card";

    const head = document.createElement("div");
    head.className = "whisper-cuda-head";
    const title = document.createElement("strong");
    title.textContent = t("transcripts.whisperCudaTitle");
    badge = document.createElement("span");
    badge.className = "model-badge whisper-cuda-badge";
    head.append(title, badge);

    const hint = document.createElement("p");
    hint.className = "setting-hint";
    hint.textContent = t("transcripts.whisperCudaHint");

    const actions = document.createElement("div");
    actions.className = "setting-actions whisper-cuda-actions";
    installBtn = document.createElement("button");
    installBtn.type = "button";
    installBtn.className = "primary";
    installBtn.textContent = t("transcripts.whisperCudaInstall");

    enableRow = document.createElement("label");
    enableRow.className = "setting-checkbox";
    enableBox = document.createElement("input");
    enableBox.type = "checkbox";
    const enableLabel = document.createElement("span");
    enableLabel.textContent = t("transcripts.whisperCudaEnable");
    enableRow.append(enableBox, enableLabel);

    uninstallBtn = document.createElement("button");
    uninstallBtn.type = "button";
    uninstallBtn.className = "danger";
    uninstallBtn.textContent = t("transcripts.whisperCudaUninstall");
    actions.append(installBtn, enableRow, uninstallBtn);

    progRow = document.createElement("div");
    progRow.className = "setting-actions whisper-cuda-progress-row";
    progRow.hidden = true;
    progress = document.createElement("progress");
    progress.dataset.cudaProgress = "true";
    progress.max = 100;
    progress.value = 0;
    rateEl = document.createElement("span");
    rateEl.className = "setting-hint";
    rateEl.dataset.cudaRate = "true";
    cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = t("transcripts.whisperCudaCancel");
    progRow.append(progress, rateEl, cancelBtn);

    statusEl = document.createElement("p");
    statusEl.className = "setting-hint whisper-cuda-status";
    statusEl.setAttribute("role", "status");

    container.replaceChildren(head, hint, actions, progRow, statusEl);

    installBtn.addEventListener("click", async () => {
      if (installing || !platform.installWhisperCuda) return;
      installing = true;
      installBtn.disabled = true;
      progRow.hidden = false;
      progress.removeAttribute("value");
      progress.hidden = false;
      rateEl.textContent = "";
      statusEl.textContent = t("transcripts.whisperCudaInstalling");
      badge.dataset.kind = "accent";
      badge.textContent = "…";
      try {
        await platform.installWhisperCuda();
        statusEl.textContent = t("transcripts.whisperCudaReady");
        window.dispatchEvent(new Event(CUDA_CHANGED_EVENT));
      } catch (err) {
        statusEl.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        installing = false;
        installBtn.disabled = false;
        progRow.hidden = true;
        progress.hidden = true;
        await refresh().catch(() => {});
      }
    }, { signal });

    cancelBtn.addEventListener("click", () => {
      void platform.cancelExtensionInstall?.("whisper-cuda").catch(() => {});
    }, { signal });

    enableBox.addEventListener("change", async () => {
      if (!platform.enableWhisperCuda) return;
      enableBox.disabled = true;
      try {
        await platform.enableWhisperCuda(enableBox.checked);
        window.dispatchEvent(new Event(CUDA_CHANGED_EVENT));
      } catch (err) {
        enableBox.checked = !enableBox.checked;
        statusEl.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        enableBox.disabled = false;
      }
    }, { signal });

    uninstallBtn.addEventListener("click", async () => {
      if (!platform.uninstallWhisperCuda) return;
      uninstallBtn.disabled = true;
      try {
        await platform.uninstallWhisperCuda();
        statusEl.textContent = "";
        window.dispatchEvent(new Event(CUDA_CHANGED_EVENT));
      } catch (err) {
        statusEl.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        uninstallBtn.disabled = false;
        await refresh().catch(() => {});
      }
    }, { signal });
  };

  async function refresh() {
    if (!container || installing || signal.aborted) return;
    const whisperExt = await platform.whisperStatus?.().catch(() => undefined);
    if (signal.aborted) return;
    const state = await platform.whisperCudaStatus?.().catch(() => undefined);
    if (signal.aborted || !state || !state.available || !state.supported || !whisperExt?.installed) {
      container.hidden = true;
      return;
    }
    ensureDom();
    container.hidden = false;
    container.dataset.enabled = String(state.enabled);
    container.dataset.installed = String(state.installed);
    progRow.hidden = true;
    installBtn.hidden = state.installed;
    enableRow.hidden = !state.installed;
    enableBox.checked = state.enabled;
    uninstallBtn.hidden = !state.installed;
    if (state.enabled) {
      badge.dataset.kind = "ready";
      badge.textContent = t("transcripts.whisperCudaBadgeActive");
      statusEl.textContent = t("transcripts.whisperCudaEnabled");
    } else if (state.installed) {
      badge.dataset.kind = "muted";
      badge.textContent = t("transcripts.whisperCudaBadgeOff");
      statusEl.textContent = t("transcripts.whisperCudaDisabled");
    } else {
      badge.dataset.kind = "muted";
      badge.textContent = t("transcripts.whisperCudaBadgeMissing");
      statusEl.textContent = "";
    }
  }

  window.addEventListener(CUDA_CHANGED_EVENT, () => { void refresh().catch(() => {}); }, { signal });
  window.addEventListener("koala:extensions-opened", () => { void refresh().catch(() => {}); }, { signal });
  void refresh().catch(() => {});
  return { refresh };
}
