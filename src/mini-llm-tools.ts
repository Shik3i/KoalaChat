import { recommendAiTier, runOneClickAiSetup } from "./ai-setup";
import { onLocaleChange, t } from "./i18n";
import { modelCatalog, type ModelCatalogEntry } from "./model-catalog";
import type { Platform } from "./platform";

export type MiniLlmUiState = {
  available: boolean;
  supported: boolean;
  installed: boolean;
  running: boolean;
  embeddingRunning?: boolean;
  enabled?: boolean;
  lowMemory: boolean;
  crashLimited?: boolean;
  lastError?: string;
  version: string;
  size: number;
  modelName?: string;
  backend?: "gpu" | "cpu";
  tier?: "eco" | "balanced" | "quality";
  hasEmbeddingModel?: boolean;
  embeddingInstalled?: boolean;
  embeddingSize?: number;
};

function renderModelCards(
  host: HTMLElement,
  entries: readonly ModelCatalogEntry[],
  platform: Platform,
  onEmbeddedInstall: () => void,
  installed: boolean,
  running: boolean,
  statusEl: HTMLElement,
) {
  host.replaceChildren(...entries.map((entry) => {
    const card = document.createElement("article");
    card.className = "model-card";
    if (entry.badgeKey === "recommended") card.dataset.recommended = "true";
    const head = document.createElement("div");
    head.className = "model-card-head";
    const title = document.createElement("strong");
    title.textContent = entry.name;
    const badge = document.createElement("span");
    badge.className = "model-badge";
    badge.dataset.kind = entry.badgeKey;
    badge.textContent = t(`modelCatalog.badge.${entry.badgeKey}`);
    head.append(title, badge);
    const desc = document.createElement("p");
    desc.className = "setting-hint";
    desc.textContent = t(entry.summaryKey);
    const meta = document.createElement("p");
    meta.className = "model-meta";
    meta.textContent = `${entry.sizeLabel} · ${entry.ramLabel}`;
    const actions = document.createElement("div");
    actions.className = "model-card-actions";
    if (entry.embeddedDefault) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = t(installed ? (running ? "extensions.miniLlmRunning" : "modelCatalog.installed") : "modelCatalog.oneClickInstall");
      btn.disabled = installed;
      btn.onclick = onEmbeddedInstall;
      actions.append(btn);
    } else if (entry.ollamaTag) {
      const pullBtn = document.createElement("button");
      pullBtn.type = "button";
      pullBtn.textContent = t("modelCatalog.copyOllamaCmd");
      pullBtn.onclick = () => {
        const cmd = `ollama pull ${entry.ollamaTag}`;
        void platform.copy(cmd).then(() => {
          statusEl.textContent = t("modelCatalog.copiedCmd", { cmd });
        }).catch(() => {});
      };
      actions.append(pullBtn);
    }
    const sourceLink = document.createElement("button");
    sourceLink.type = "button";
    sourceLink.className = "link-button";
    sourceLink.textContent = entry.sourceLabel;
    sourceLink.onclick = () => void platform.openLink(entry.sourceUrl).catch(() => {});
    actions.append(sourceLink);
    card.append(head, desc, meta, actions);
    return card;
  }));
}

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
  const catalogHost = document.getElementById("mini-llm-catalog");
  let busy = false;
  let lastState: MiniLlmUiState | undefined;

  function renderCatalog(state?: MiniLlmUiState) {
    if (!catalogHost) return;
    const curated = modelCatalog.filter((m) => m.category === "embedded" || m.category === "ollama" || m.category === "embedding");
    renderModelCards(catalogHost, curated, platform, () => install.click(), Boolean(state?.installed), Boolean(state?.running), testStatus);
  }

  function applyState(state: MiniLlmUiState, preserveError = false) {
    lastState = state;
    onStatusChange?.(state);
    root.hidden = !state.available;
    root.dataset.enabled = String(Boolean(state.enabled));
    root.dataset.running = String(Boolean(state.running));
    root.dataset.lowMemory = String(Boolean(state.lowMemory));
    if (!state.available) return;
    renderCatalog(state);
    install.hidden = state.installed || !state.supported;
    install.textContent = t("extensions.installSize", { size: Math.round(state.size / 1_000_000) });
    startBtn.hidden = !state.installed || state.running || !platform.miniLlmStart;
    startBtn.disabled = busy || state.lowMemory;
    stopBtn.hidden = !state.installed || !state.running || !platform.miniLlmStop;
    testBtn.hidden = !state.installed || !platform.llmProbe;
    uninstall.hidden = !state.installed;
    if (!preserveError) {
      if (!state.supported) {
        info.textContent = t("extensions.miniLlmUnsupported");
      } else if (!state.installed) {
        info.textContent = t("extensions.notInstalled");
      } else if (state.lowMemory) {
        info.textContent = t("extensions.miniLlmLowMemory");
      } else if (state.lastError && !state.running) {
        info.textContent = state.lastError;
      } else {
        const base = t(state.running ? "extensions.miniLlmRunning" : state.enabled ? "extensions.active" : "extensions.miniLlmReady");
        const meta = [state.backend ? state.backend.toUpperCase() : "", state.tier ? state.tier : ""].filter(Boolean).join(" · ");
        info.textContent = meta ? `${base} (${meta})` : base;
      }
    }
    embBtn = document.getElementById("mini-llm-install-embedding") as HTMLButtonElement | null;
    if (state.installed && state.hasEmbeddingModel && !state.embeddingInstalled && platform.miniLlmInstallEmbedding) {
      if (!embBtn) {
        embBtn = document.createElement("button");
        embBtn.id = "mini-llm-install-embedding";
        embBtn.type = "button";
        embBtn.onclick = () => void action(async () => {
          info.textContent = t("auditUi.embeddingInstalling");
          cancelInstall.dataset.target = "mini-llm-embedding";
          cancelInstall.hidden = !platform.cancelExtensionInstall;
          progress.removeAttribute("value");
          progress.hidden = !platform.onExtensionDownloadProgress;
          try { await platform.miniLlmInstallEmbedding!(); }
          finally { cancelInstall.dataset.target = ""; cancelInstall.hidden = progress.hidden = true; }
        });
        testBtn.insertAdjacentElement("afterend", embBtn);
      }
      const mb = Math.round((state.embeddingSize ?? 0) / 1_000_000);
      embBtn.hidden = false;
      embBtn.textContent = mb > 0 ? t("auditUi.embeddingEnableSize", { mb }) : t("auditUi.embeddingEnable");
    } else if (embBtn) {
      embBtn.hidden = true;
    }
    const ocBtn = document.getElementById("mini-llm-one-click") as HTMLButtonElement | null;
    if (ocBtn) {
      ocBtn.hidden = !state.supported || (state.installed && state.running);
      ocBtn.textContent = state.installed ? t("auditUi.oneClickStarting").replace(/…|\.\.\./gu, "") : t("auditUi.oneClickSetup");
      if (state.tier) {
        const tierLabels: Record<string, string> = {
          eco: "Eco (compact ctx)",
          balanced: "Balanced",
          quality: "Quality (GPU)",
        };
        ocBtn.title = tierLabels[state.tier] ?? state.tier;
      }
    }
    window.dispatchEvent(new Event("koala:ext-cards-refresh"));
  }

  async function refresh() {
    const state = await platform.miniLlmStatus!();
    applyState(state);
  }

  let embBtn = document.getElementById("mini-llm-install-embedding") as HTMLButtonElement | null;
  let oneClickAbort: AbortController | undefined;

  function setBusy(state: boolean) {
    busy = state;
    install.disabled = startBtn.disabled = stopBtn.disabled = testBtn.disabled = uninstall.disabled = state;
    if (embBtn) embBtn.disabled = state;
    const oc = document.getElementById("mini-llm-one-click") as HTMLButtonElement | null;
    if (oc) oc.disabled = state;
    if (!state && lastState?.lowMemory) startBtn.disabled = true;
  }

  function clearDownloadRate() {
    const rateEl = document.getElementById("mini-llm-download-rate");
    if (rateEl) { rateEl.textContent = ""; rateEl.hidden = true; }
  }

  async function action(run: () => Promise<unknown>) {
    setBusy(true);
    try {
      await run();
      await refresh();
    } catch (error) {
      info.textContent = error instanceof Error ? error.message : t("extensions.downloadFailed");
    } finally {
      clearDownloadRate();
      setBusy(false);
    }
  }

  root.hidden = false;
  if (!document.getElementById("mini-llm-one-click")) {
    const oneClickBtn = document.createElement("button");
    oneClickBtn.id = "mini-llm-one-click";
    oneClickBtn.type = "button";
    oneClickBtn.className = "primary";
    oneClickBtn.textContent = t("auditUi.oneClickSetup");
    const tier = recommendAiTier({
      totalRamGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8,
      hasGpu: false,
    });
    oneClickBtn.title = tier.reason;
    oneClickBtn.onclick = () => void action(async () => {
      oneClickAbort?.abort();
      const ctrl = new AbortController();
      oneClickAbort = ctrl;
      const stepLabels: Record<string, string> = {
        checking: t("auditUi.oneClickChecking"),
        installing: t("auditUi.oneClickInstalling"),
        starting: t("auditUi.oneClickStarting"),
        probing: t("auditUi.oneClickProbing"),
        ready: t("auditUi.oneClickReady"),
      };
      try {
        const result = await runOneClickAiSetup({
          signal: ctrl.signal,
          isInstalled: async () => Boolean((await platform.miniLlmStatus!()).installed),
          install: async () => {
            cancelInstall.hidden = !platform.cancelExtensionInstall;
            progress.removeAttribute("value");
            progress.hidden = !platform.onExtensionDownloadProgress;
            try { await platform.miniLlmInstall!(); }
            finally { cancelInstall.hidden = progress.hidden = true; }
          },
          isRunning: async () => Boolean((await platform.miniLlmStatus!()).running),
          start: async () => { await platform.miniLlmStart?.(); },
          probe: async () => {
            if (!platform.llmProbe) return true;
            try {
              const res = await platform.llmProbe({ profileId: "__embedded_mini_llm__" });
              return Boolean(res?.ok);
            } catch { return false; }
          },
          onStep: (step) => { testStatus.textContent = stepLabels[step] ?? step; },
        });
        if (!result.ok) {
          const msg = result.cancelled
            ? t("auditUi.oneClickCancelled")
            : t("auditUi.oneClickError", { step: result.failedAt, error: result.error });
          testStatus.textContent = msg;
          if (!result.cancelled) throw new Error(msg);
        }
      } finally {
        if (oneClickAbort === ctrl) oneClickAbort = undefined;
      }
    });
    install.insertAdjacentElement("beforebegin", oneClickBtn);
  }
  install.onclick = () => void action(async () => {
    info.textContent = t("extensions.installing");
    cancelInstall.hidden = !platform.cancelExtensionInstall;
    progress.removeAttribute("value");
    progress.hidden = !platform.onExtensionDownloadProgress;
    try { await platform.miniLlmInstall!(); }
    finally { cancelInstall.hidden = progress.hidden = true; }
  });
  cancelInstall.onclick = () => {
    oneClickAbort?.abort();
    const target = cancelInstall.dataset.target === "mini-llm-embedding" ? "mini-llm-embedding" : "mini-llm";
    void platform.cancelExtensionInstall?.(target).catch(() => {});
  };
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
  const onToggleEvent = (event: Event) => {
    const next = Boolean((event as CustomEvent<{ enabled?: boolean }>).detail?.enabled);
    void action(async () => {
      if (platform.miniLlmEnable) {
        await platform.miniLlmEnable(next);
      } else if (next) {
        await platform.miniLlmStart?.();
      } else {
        await platform.miniLlmStop?.();
      }
    });
  };
  const onExtensionsOpened = () => { if (!busy) void refresh().catch(() => {}); };
  window.addEventListener("koala:mini-llm-toggle", onToggleEvent, { signal });
  window.addEventListener("koala:extensions-opened", onExtensionsOpened, { signal });
  const unsubStatus = platform.onMiniLlmStatusChanged?.((state) => {
    applyState(state, busy);
  });
  if (unsubStatus) signal?.addEventListener("abort", unsubStatus, { once: true });
  onLocaleChange(() => {
    if (!busy) void refresh().catch(() => {});
  }, signal);
  void refresh().catch((error) => {
    info.textContent = error instanceof Error && error.message ? error.message : t("extensions.downloadFailed");
  });
  return { refresh };
}
