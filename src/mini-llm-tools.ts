import { recommendAiTier, runOneClickAiSetup } from "./ai-setup";
import { onLocaleChange, t } from "./i18n";
import { modelCatalog, type ModelCatalogEntry } from "./model-catalog";
import type { DiscoveredLlmEndpoint, Platform, PublicLlmProfile } from "./platform";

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

export type MiniLlmModelHost = {
  localProfiles: () => PublicLlmProfile[];
  fastProfile: () => PublicLlmProfile | undefined;
  fastProfileId: () => string;
  setFastProfile: (id: string) => Promise<void>;
  embeddingProfile: () => PublicLlmProfile | undefined;
  discoverLocal: () => Promise<DiscoveredLlmEndpoint[]>;
  activateOllamaModel: (baseUrl: string, model: string, kind: "chat" | "embedding") => Promise<PublicLlmProfile | undefined>;
};

function matchesOllamaTag(installedModels: readonly string[], tag: string): string | undefined {
  const lower = tag.toLowerCase();
  const exact = installedModels.find((m) => m.toLowerCase() === lower);
  if (exact) return exact;
  if (!lower.includes(":")) {
    return installedModels.find((m) => m.toLowerCase() === `${lower}:latest` || m.toLowerCase().startsWith(`${lower}:`));
  }
  return undefined;
}

function shortSourceLabel(sourceLabel: string): string {
  const parts = sourceLabel.split("·").map((s) => s.trim());
  return parts.length >= 2 ? `${parts[0]} ↗` : `${sourceLabel} ↗`;
}

function makeBadge(label: string, kind: string): HTMLSpanElement {
  const badge = document.createElement("span");
  badge.className = "model-badge";
  badge.dataset.kind = kind;
  badge.textContent = label;
  return badge;
}

export function bindMiniLlmTools(
  platform: Platform,
  signal?: AbortSignal,
  onStatusChange?: (state: MiniLlmUiState) => void,
  modelHost?: MiniLlmModelHost,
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
  const activeBox = document.getElementById("mini-llm-active-box");
  const catalogHost = document.getElementById("mini-llm-catalog");
  let busy = false;
  let lastState: MiniLlmUiState | undefined;
  let ollamaEndpoint: DiscoveredLlmEndpoint | undefined;
  let ollamaScanning = false;
  let awaitingOllamaPullFocus = false;
  let embBtn = document.getElementById("mini-llm-install-embedding") as HTMLButtonElement | null;
  let oneClickAbort: AbortController | undefined;

  const isEmbeddingActive = (modelTag: string, embedded = false): boolean => {
    const active = modelHost?.embeddingProfile();
    if (!active) return false;
    if (embedded) return active.id === "__embedded_mini_llm__";
    if (active.id === "__embedded_mini_llm__") return false;
    return matchesOllamaTag([active.embeddingModel], modelTag) !== undefined;
  };

  const isChatActive = (modelTag: string, embedded = false): boolean => {
    const active = modelHost?.fastProfile();
    if (!active) return false;
    if (embedded) return active.id === "__embedded_mini_llm__";
    if (active.id === "__embedded_mini_llm__") return false;
    return matchesOllamaTag([active.model], modelTag) !== undefined;
  };

  function installEmbeddingAction() {
    if (!platform.miniLlmInstallEmbedding) return;
    void action(async () => {
      info.textContent = t("auditUi.embeddingInstalling");
      cancelInstall.dataset.target = "mini-llm-embedding";
      cancelInstall.hidden = !platform.cancelExtensionInstall;
      progress.removeAttribute("value");
      progress.hidden = !platform.onExtensionDownloadProgress;
      try { await platform.miniLlmInstallEmbedding!(); }
      finally { cancelInstall.dataset.target = ""; cancelInstall.hidden = progress.hidden = true; }
    });
  }

  function renderActiveBox(state: MiniLlmUiState) {
    if (!activeBox) return;
    if (!modelHost && !state.installed) {
      activeBox.hidden = true;
      return;
    }
    activeBox.hidden = false;
    const chatField = document.createElement("label");
    chatField.className = "model-active-field";
    const chatLabel = document.createElement("span");
    chatLabel.textContent = t("modelCatalog.activeChatLabel");
    const select = document.createElement("select");
    select.id = "mini-llm-active-chat-select";
    const configured = modelHost?.fastProfileId() ?? "";
    const options: HTMLOptionElement[] = [
      new Option(t("smart.fastModelAuto"), ""),
      new Option(t("smart.fastModelOff"), "none"),
    ];
    if (state.installed) {
      options.push(new Option(t("extensions.miniLlmEmbeddedOption", { model: state.modelName || "Qwen3-1.7B" }), "__embedded_mini_llm__"));
    }
    for (const p of modelHost?.localProfiles() ?? []) {
      if (p.model && p.kind !== "agent") {
        options.push(new Option(`${p.name} · ${p.model}`, p.id));
      }
    }
    select.replaceChildren(...options);
    select.value = configured === "none" ? "none" : (options.some((o) => o.value === configured) ? configured : "");
    select.disabled = busy || !modelHost;
    select.onchange = () => {
      if (!modelHost) return;
      void modelHost.setFastProfile(select.value).then(() => renderCatalog(lastState));
    };
    chatField.append(chatLabel, select);

    const embField = document.createElement("div");
    embField.className = "model-active-field";
    const embLabel = document.createElement("span");
    embLabel.textContent = t("modelCatalog.activeEmbeddingLabel");
    const embVal = document.createElement("span");
    embVal.className = "model-active-value";
    const activeEmb = modelHost?.embeddingProfile();
    if (activeEmb) {
      const runningTag = activeEmb.id === "__embedded_mini_llm__" && state.embeddingRunning ? ` · ${t("extensions.miniLlmRunning")}` : "";
      embVal.textContent = `${activeEmb.name} · ${activeEmb.embeddingModel}${runningTag}`;
    } else if (state.installed && state.embeddingInstalled) {
      embVal.textContent = `Qwen3-Embedding 0.6B${state.embeddingRunning ? ` · ${t("extensions.miniLlmRunning")}` : ""}`;
    } else {
      embVal.textContent = t("modelCatalog.activeNone");
    }
    embField.append(embLabel, embVal);

    activeBox.replaceChildren(chatField, embField);
  }

  function buildCard(entry: ModelCatalogEntry, state?: MiniLlmUiState): HTMLElement {
    const card = document.createElement("article");
    card.className = "model-card";
    const head = document.createElement("div");
    head.className = "model-card-head";
    const title = document.createElement("strong");
    title.textContent = entry.name;

    const installedModels = ollamaEndpoint?.models ?? [];
    const ollamaMatch = entry.ollamaTag ? matchesOllamaTag(installedModels, entry.ollamaTag) : undefined;
    const isEmb = entry.category === "embedding";
    const isActive = entry.embeddedDefault
      ? isChatActive("", true)
      : entry.embeddedEmbedding
        ? isEmbeddingActive("", true)
        : Boolean(ollamaMatch && (isEmb ? isEmbeddingActive(ollamaMatch) : isChatActive(ollamaMatch)));

    if (isActive) card.dataset.active = "true";
    else if (ollamaMatch) card.dataset.ready = "true";
    else if (entry.badgeKey === "recommended") card.dataset.recommended = "true";

    const badge = isActive
      ? makeBadge(`✓ ${t("modelCatalog.ollamaActiveBadge")}`, "active")
      : ollamaMatch
        ? makeBadge(t("modelCatalog.ollamaInstalledBadge"), "ready")
        : makeBadge(t(`modelCatalog.badge.${entry.badgeKey}`), entry.badgeKey);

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
      if (!state?.installed) {
        btn.className = "primary";
        btn.textContent = t("modelCatalog.oneClickInstall");
        btn.disabled = busy || !state?.supported;
        btn.onclick = () => install.click();
      } else if (isActive) {
        btn.textContent = t(state.running ? "extensions.miniLlmRunning" : "modelCatalog.ollamaActiveBadge");
        btn.disabled = true;
      } else {
        btn.className = "primary";
        btn.textContent = t("modelCatalog.ollamaActivate");
        btn.disabled = busy || !modelHost;
        btn.onclick = () => {
          if (!modelHost) return;
          void modelHost.setFastProfile("__embedded_mini_llm__").then(() => {
            testStatus.textContent = t("modelCatalog.ollamaActivated", { model: entry.name });
            renderActiveBox(state);
            renderCatalog(state);
          });
        };
      }
      actions.append(btn);
    } else if (entry.embeddedEmbedding) {
      const mb = Math.round((state?.embeddingSize ?? 639_150_592) / 1_000_000);
      const btn = document.createElement("button");
      btn.type = "button";
      if (!state?.installed) {
        btn.textContent = t("modelCatalog.oneClickInstall");
        btn.disabled = true;
      } else if (state.embeddingInstalled) {
        btn.textContent = t(state.embeddingRunning ? "extensions.miniLlmRunning" : "modelCatalog.embedInstalled");
        btn.disabled = true;
      } else {
        btn.className = "primary";
        btn.textContent = t("modelCatalog.embedInstallBtn", { mb });
        btn.disabled = busy || !platform.miniLlmInstallEmbedding;
        btn.onclick = installEmbeddingAction;
      }
      actions.append(btn);
    } else if (entry.ollamaTag && ollamaMatch && ollamaEndpoint && modelHost) {
      const btn = document.createElement("button");
      btn.type = "button";
      if (isActive) {
        btn.textContent = `✓ ${t("modelCatalog.ollamaActiveBadge")}`;
        btn.disabled = true;
      } else {
        btn.className = "primary";
        btn.textContent = t("modelCatalog.ollamaActivate");
        btn.disabled = busy;
        const ep = ollamaEndpoint;
        btn.onclick = () => void action(async () => {
          await modelHost.activateOllamaModel(ep.baseUrl, ollamaMatch, isEmb ? "embedding" : "chat");
          testStatus.textContent = t("modelCatalog.ollamaActivated", { model: ollamaMatch });
        });
      }
      actions.append(btn);
    } else if (entry.ollamaTag) {
      const pullBtn = document.createElement("button");
      pullBtn.type = "button";
      pullBtn.textContent = t("modelCatalog.copyOllamaCmd");
      pullBtn.onclick = () => {
        const cmd = `ollama pull ${entry.ollamaTag}`;
        awaitingOllamaPullFocus = true;
        void platform.copy(cmd).then(() => {
          testStatus.textContent = t("modelCatalog.ollamaCopiedHint", { cmd });
        }).catch(() => {});
      };
      actions.append(pullBtn);
    }

    const sourceLink = document.createElement("button");
    sourceLink.type = "button";
    sourceLink.className = "model-source-link";
    sourceLink.textContent = shortSourceLabel(entry.sourceLabel);
    sourceLink.title = entry.sourceLabel;
    sourceLink.onclick = () => void platform.openLink(entry.sourceUrl).catch(() => {});
    actions.append(sourceLink);
    card.append(head, desc, meta, actions);
    return card;
  }

  function renderCatalog(state?: MiniLlmUiState) {
    if (!catalogHost) return;
    const embeddedEntries = modelCatalog.filter((m) => m.embeddedDefault || m.embeddedEmbedding);
    const ollamaEntries = modelCatalog.filter((m) => Boolean(m.ollamaTag));

    // Group 1: Built-in (no Ollama needed)
    const embeddedGroup = document.createElement("div");
    embeddedGroup.className = "model-group";
    const embHead = document.createElement("div");
    embHead.className = "model-group-head";
    const embText = document.createElement("div");
    const embTitle = document.createElement("h4");
    embTitle.className = "model-catalog-title";
    embTitle.textContent = t("modelCatalog.embeddedGroupTitle");
    const embHint = document.createElement("p");
    embHint.className = "setting-hint";
    embHint.textContent = t("modelCatalog.embeddedGroupHint");
    embText.append(embTitle, embHint);
    embHead.append(embText);
    const embGrid = document.createElement("div");
    embGrid.className = "model-catalog-grid";
    embGrid.append(...embeddedEntries.map((entry) => buildCard(entry, state)));
    embeddedGroup.append(embHead, embGrid);

    // Group 2: Ollama (live-detected with 1-click activate/switch)
    const ollamaGroup = document.createElement("div");
    ollamaGroup.className = "model-group";
    const olHead = document.createElement("div");
    olHead.className = "model-group-head";
    const olText = document.createElement("div");
    const olTitle = document.createElement("h4");
    olTitle.className = "model-catalog-title";
    olTitle.textContent = t("modelCatalog.ollamaGroupTitle");
    const olHint = document.createElement("p");
    olHint.className = "setting-hint";
    olHint.textContent = t("modelCatalog.ollamaGroupHint");
    olText.append(olTitle, olHint);
    const rescanBtn = document.createElement("button");
    rescanBtn.type = "button";
    rescanBtn.textContent = t("modelCatalog.ollamaRefresh");
    rescanBtn.disabled = ollamaScanning;
    rescanBtn.onclick = () => void scanOllama();
    olHead.append(olText, rescanBtn);

    const olStatus = document.createElement("p");
    olStatus.className = "model-ollama-status";
    if (ollamaScanning) {
      olStatus.textContent = t("modelCatalog.ollamaScanning");
    } else if (ollamaEndpoint) {
      olStatus.dataset.found = "true";
      olStatus.textContent = t("modelCatalog.ollamaFound", {
        url: ollamaEndpoint.baseUrl,
        count: ollamaEndpoint.models.length,
      });
    } else {
      olStatus.textContent = t("modelCatalog.ollamaMissing");
    }

    const olGrid = document.createElement("div");
    olGrid.className = "model-catalog-grid";
    olGrid.append(...ollamaEntries.map((entry) => buildCard(entry, state)));
    ollamaGroup.append(olHead, olStatus, olGrid);

    // Show any extra models already installed in Ollama that aren't in the curated catalog
    if (ollamaEndpoint && ollamaEndpoint.models.length && modelHost) {
      const curatedTags = ollamaEntries.map((e) => e.ollamaTag!).filter(Boolean);
      const extras = ollamaEndpoint.models.filter((m) => !curatedTags.some((tag) => matchesOllamaTag([m], tag)));
      if (extras.length) {
        const extraTitle = document.createElement("h5");
        extraTitle.className = "model-catalog-title";
        extraTitle.textContent = t("modelCatalog.ollamaExtraTitle");
        const extraList = document.createElement("div");
        extraList.className = "model-extra-list";
        const ep = ollamaEndpoint;
        for (const modelName of extras) {
          const row = document.createElement("div");
          row.className = "model-extra-row";
          const name = document.createElement("strong");
          name.textContent = modelName;
          const isEmbModel = /(?:embed|bge|e5|nomic|minilm|gte-|mxbai)/iu.test(modelName);
          const active = isEmbModel ? isEmbeddingActive(modelName) : isChatActive(modelName);
          const btn = document.createElement("button");
          btn.type = "button";
          if (active) {
            btn.textContent = `✓ ${t("modelCatalog.ollamaActiveBadge")}`;
            btn.disabled = true;
          } else {
            btn.className = "primary";
            btn.textContent = t("modelCatalog.ollamaActivate");
            btn.onclick = () => void action(async () => {
              await modelHost.activateOllamaModel(ep.baseUrl, modelName, isEmbModel ? "embedding" : "chat");
              testStatus.textContent = t("modelCatalog.ollamaActivated", { model: modelName });
            });
          }
          row.append(name, btn);
          extraList.append(row);
        }
        ollamaGroup.append(extraTitle, extraList);
      }
    }

    catalogHost.replaceChildren(embeddedGroup, ollamaGroup);
  }

  async function scanOllama() {
    if (ollamaScanning || !modelHost) return;
    ollamaScanning = true;
    renderCatalog(lastState);
    try {
      const found = await modelHost.discoverLocal().catch(() => []);
      ollamaEndpoint = found.find((item) => item.id === "ollama");
    } finally {
      ollamaScanning = false;
      renderCatalog(lastState);
    }
  }

  function applyState(state: MiniLlmUiState, preserveError = false) {
    lastState = state;
    onStatusChange?.(state);
    root.hidden = !state.available;
    root.dataset.enabled = String(Boolean(state.enabled));
    root.dataset.running = String(Boolean(state.running));
    root.dataset.lowMemory = String(Boolean(state.lowMemory));
    if (!state.available) return;
    renderActiveBox(state);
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
        embBtn.onclick = installEmbeddingAction;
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
  const onExtensionsOpened = () => {
    if (!busy) void refresh().catch(() => {});
    void scanOllama();
  };
  const onWindowFocus = () => {
    if (awaitingOllamaPullFocus) {
      awaitingOllamaPullFocus = false;
      void scanOllama();
    }
  };
  window.addEventListener("koala:mini-llm-toggle", onToggleEvent, { signal });
  window.addEventListener("koala:extensions-opened", onExtensionsOpened, { signal });
  window.addEventListener("focus", onWindowFocus, { signal });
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
  void scanOllama();
  return { refresh, scanOllama };
}
