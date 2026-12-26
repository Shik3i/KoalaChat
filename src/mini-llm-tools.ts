import { onLocaleChange, t } from "./i18n";
import type { Platform } from "./platform";

export type MiniLlmUiState = {
  available: boolean;
  supported: boolean;
  installed: boolean;
  running: boolean;
  lowMemory: boolean;
  version: string;
  size: number;
  modelName?: string;
};

export function bindMiniLlmTools(
  platform: Platform,
  signal?: AbortSignal,
  onStatusChange?: (state: MiniLlmUiState) => void,
) {
  if (!platform.miniLlmStatus || !platform.miniLlmInstall || !platform.miniLlmUninstall) return;
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const root = get("mini-llm-extension");
  if (!root) return;
  const info = get("mini-llm-status");
  const install = get<HTMLButtonElement>("mini-llm-install");
  const cancelInstall = get<HTMLButtonElement>("mini-llm-cancel-install");
  const progress = get<HTMLProgressElement>("mini-llm-download-progress");
  const startBtn = get<HTMLButtonElement>("mini-llm-start");
  const stopBtn = get<HTMLButtonElement>("mini-llm-stop");
  const testBtn = get<HTMLButtonElement>("mini-llm-test");
  const uninstall = get<HTMLButtonElement>("mini-llm-uninstall");
  const testStatus = get("mini-llm-test-status");
  let busy = false;
  let lastState: MiniLlmUiState | undefined;

  async function refresh() {
    const state = await platform.miniLlmStatus!();
    lastState = state;
    onStatusChange?.(state);
    root.hidden = !state.available;
    if (!state.available) return;
    install.hidden = state.installed || !state.supported;
    install.textContent = t("extensions.installSize", { size: Math.round(state.size / 1_000_000) });
    startBtn.hidden = !state.installed || state.running || !platform.miniLlmStart;
    startBtn.disabled = busy || state.lowMemory;
    stopBtn.hidden = !state.installed || !state.running || !platform.miniLlmStop;
    testBtn.hidden = !state.installed || !platform.llmProbe;
    uninstall.hidden = !state.installed;
    if (!state.supported) {
      info.textContent = t("extensions.miniLlmUnsupported");
    } else if (!state.installed) {
      info.textContent = t("extensions.notInstalled");
    } else if (state.lowMemory) {
      info.textContent = t("extensions.miniLlmLowMemory");
    } else {
      info.textContent = t(state.running ? "extensions.miniLlmRunning" : "extensions.miniLlmReady");
    }
  }

  async function action(run: () => Promise<unknown>) {
    busy = true;
    install.disabled = startBtn.disabled = stopBtn.disabled = testBtn.disabled = uninstall.disabled = true;
    try {
      await run();
      await refresh();
    } catch (error) {
      info.textContent = error instanceof Error ? error.message : t("extensions.downloadFailed");
    } finally {
      busy = false;
      install.disabled = startBtn.disabled = stopBtn.disabled = testBtn.disabled = uninstall.disabled = false;
      if (lastState?.lowMemory) startBtn.disabled = true;
    }
  }

  root.hidden = false;
  install.onclick = () => void action(async () => {
    info.textContent = t("extensions.installing");
    cancelInstall.hidden = !platform.cancelExtensionInstall;
    progress.removeAttribute("value");
    progress.hidden = !platform.onExtensionDownloadProgress;
    try { await platform.miniLlmInstall!(); }
    finally { cancelInstall.hidden = progress.hidden = true; }
  });
  cancelInstall.onclick = () => void platform.cancelExtensionInstall?.("mini-llm").catch(() => {});
  startBtn.onclick = () => void action(async () => {
    info.textContent = t("extensions.miniLlmStarting");
    await platform.miniLlmStart?.();
  });
  stopBtn.onclick = () => void action(async () => {
    await platform.miniLlmStop?.();
    testStatus.textContent = "";
  });
  testBtn.onclick = () => void action(async () => {
    if (!platform.llmProbe) return;
    testStatus.textContent = t("smart.fastModelProbing");
    const res = await platform.llmProbe({ profileId: "__embedded_mini_llm__" });
    testStatus.textContent = res.ok
      ? t("smart.fastModelProbeOk", {
        ms: res.latencyMs,
        json: t(res.jsonOk ? "smart.fastModelJsonOk" : "smart.fastModelJsonWarn"),
        speed: t(res.fastEnough ? "smart.fastModelProbeFast" : "smart.fastModelProbeSlow"),
      })
      : t("smart.fastModelProbeFail", { error: res.error ?? "—" });
  });
  uninstall.onclick = () => void action(async () => {
    testStatus.textContent = "";
    await platform.miniLlmUninstall!();
  });
  onLocaleChange(() => {
    if (!busy) void refresh().catch(() => {});
  }, signal);
  void refresh().catch(() => {
    root.hidden = true;
  });
  return { refresh };
}
