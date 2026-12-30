import type { ToastKind } from "./toast";
import type { Connector, Conversation, Message } from "./connector";
import { format } from "./format";
import { confirmAction } from "./confirm-dialog";
import { getLocale, t } from "./i18n";
import { buildQuickReplyMessages, buildRoomAssistRequest, buildSmartReplyMessages, formatContextNow, forkLlmThread, parseQuickReplies, parseSmartReplies, isLocalEndpoint, parseLlmVaultData, parseThinkBlocks, roomHostKey, serializeLlmVaultData, type AssistantContextScope, type LlmMessage, type LlmThread, type LlmVaultData, type RoomAiHostConfig, type RoomTranscriptLine, type SmartReplyResult } from "./llm";
import { llmPresets } from "./llm-presets";
import type { DiscoveredLlmEndpoint, LlmChatMessage, Platform, PublicLlmProfile } from "./platform";

type StreamTarget = {
  onDelta: (fullText: string, chunk: string) => void;
  onDone: (fullText: string, durationMs: number) => void;
  onError: (error: string) => void;
  buffer: string;
};

/** What a room question sends, shown in the assistant panel before the answer arrives. */
export type AssistantContextInfo = {
  profile: PublicLlmProfile;
  origin: string;
  local: boolean;
  recentCount: number;
  relatedCount: number;
  chars: number;
};

export type RoomAssistRequest = {
  roomId: string;
  accountId?: string;
  roomName: string;
  question: string;
  transcript: RoomTranscriptLine[];
  related?: RoomTranscriptLine[];
  /** Profile picked by "@alias"; the room's default profile otherwise. */
  profileId?: string;
};

export type LlmController = {
  load(llmKey: string): Promise<void>;
  hasProfiles(): boolean;
  hasTranscriptionProfile(): boolean;
  profiles(): PublicLlmProfile[];
  /** All usable profiles including the installed embedded Mini-LLM (when available). */
  allProfiles?(): PublicLlmProfile[];
  /** Configured fast-profile ID ("" = auto, "none" = explicitly off). */
  fastProfileId?(): string;
  threads(): LlmThread[];
  activeThreadId(): string | undefined;
  selectThread(id: string): void;
  openSettingsDialog(): void;
  renderSidebar(container: HTMLElement): void;
  renderWorkspace(): void;
  openWithContext(title: string, prompt: string): Promise<void>;
  runQuickAssist(prompt: string, onUpdate: (text: string, done: boolean, error?: string) => void): Promise<void>;
  transcribeAudio(bytes: Uint8Array, mime: string, name: string): Promise<string | undefined>;
  getRoomHostConfig(roomId: string, accountId?: string): RoomAiHostConfig | undefined;
  /** Default profile for "@ki" in this room (multi-account safe). */
  roomProfile(roomId: string, accountId?: string): PublicLlmProfile | undefined;
  setRoomProfile(roomId: string, profileId: string, accountId?: string): Promise<void>;
  /** Origins that may receive this room's history; revoking one asks again next time. */
  roomConsents(roomId: string, accountId?: string): string[];
  revokeRoomConsent(roomId: string, origin: string, accountId?: string): Promise<void>;
  aliases(): string[];
  profileForAlias(alias: string): PublicLlmProfile | undefined;
  /** First profile on this machine with an embedding model; used for local semantic search. */
  embeddingProfile(): PublicLlmProfile | undefined;
  /** Probes strictly local 127.0.0.1 OpenAI-compatible AI servers (Ollama, Hermes, LM Studio, llama.cpp, ...). */
  discoverLocal(): Promise<DiscoveredLlmEndpoint[]>;
  /** Returns true when a matching endpoint profile is already configured. */
  isDiscoveredConfigured(item: DiscoveredLlmEndpoint): boolean;
  /** Creates a saved profile from a discovered local endpoint and updates defaults when appropriate. */
  setupDiscovered(item: DiscoveredLlmEndpoint, apiKey?: string): Promise<PublicLlmProfile | undefined>;
  /** Configures all unconfigured auth-free local model endpoints (never agents). */
  setupAllDiscovered(items: readonly DiscoveredLlmEndpoint[]): Promise<number>;
  /** Connects and immediately activates a detected Ollama chat or embedding model. */
  activateOllamaModel?(baseUrl: string, model: string, kind: "chat" | "embedding"): Promise<PublicLlmProfile | undefined>;
  /** Dedicated local non-agent fast/mini model for smart replies, live chips, rewrites, digest and triage. */
  fastProfile(): PublicLlmProfile | undefined;
  setFastProfile(profileId: string): Promise<void>;
  /** Updates the synthetic embedded mini-LLM entry when extension status changes. */
  setEmbeddedMiniLlm?(state: { installed: boolean; modelName: string; running: boolean; embeddingInstalled?: boolean; hasEmbeddingModel?: boolean; embeddingSize?: number }): void;
  embeddedMiniLlm?(): { installed: boolean; modelName: string; running: boolean; embeddingInstalled?: boolean; hasEmbeddingModel?: boolean; embeddingSize?: number } | undefined;
  stopEmbeddedMiniLlm?(): Promise<void>;
  ghostTextEnabled(): boolean;
  setGhostTextEnabled(value: boolean): Promise<void>;
  probeProfile(profileId: string): Promise<{ ok: boolean; local: boolean; latencyMs: number; jsonOk: boolean; fastEnough: boolean; error?: string }>;
  contextScope(): AssistantContextScope;
  setContextScope(scope: AssistantContextScope): Promise<void>;
  labelShared(): boolean;
  setLabelShared(value: boolean): Promise<void>;
  /** Personal assistant: answers the owner's own question about a room. Resolves false if nothing was sent. */
  askRoom(
    request: RoomAssistRequest,
    onUpdate: (text: string, done: boolean, error?: string) => void,
    onContext?: (info: AssistantContextInfo) => void,
  ): Promise<boolean>;
  abortRoom(roomId: string, accountId?: string): void;
  /** Non-streaming call to the local fast/mini model (no stream events, never hits agents or remote hosts). */
  quickRun?(opts: {
    channel?: string;
    messages: LlmChatMessage[];
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    jsonObject?: boolean;
  }): Promise<string | undefined>;
  abortQuick?(channel: string): void;
  /** Up to 3 situational drafts (+ optional emoji) from the local fast/mini model. */
  smartReplies?(request: { roomId: string; accountId?: string; transcript: RoomTranscriptLine[]; budgetMs: number }): Promise<SmartReplyResult | undefined>;
  /**
   * Two short reply drafts (accept / decline) for the latest incoming message, from a local non-agent
   * model only. Resolves undefined when it takes longer than `budgetMs`.
   */
  quickReplies(request: { roomId: string; transcript: RoomTranscriptLine[]; budgetMs: number }): Promise<{ yes: string; no: string } | undefined>;
  /** One answer from a chosen profile, without a chat thread (F-46 transcript head). */
  complete(profileId: string, messages: LlmChatMessage[], overrides: { maxTokens: number; temperature: number }, signal?: AbortSignal): Promise<string>;
  reset(): void;
};

export function createLlmController(opts: {
  platform: Platform;
  decorateCode: (parent: HTMLElement) => void;
  switchToAiView: () => void;
  shareToRoom: (text: string) => Promise<void>;
  status: (message: string, kind?: ToastKind) => void;
  /** An answer starts or stops streaming in (any request); drives the pet's speech animation. */
  onStreaming?: (active: boolean) => void;
  /** Fired after profiles are added, edited, deleted, or discovered so semantic search & AI panel refresh. */
  onProfilesChanged?: () => void;
}): LlmController {
  let vaultKey = "";
  let vaultData: LlmVaultData = { threads: [], hostRooms: {} };
  let profiles: PublicLlmProfile[] = [];
  let streamingThreadId = "";
  let streamingRequestId = "";
  let renderedMessages: { list: HTMLElement; threadId: string; locale: string; entries: LlmMessage[] } | undefined;
  const streams = new Map<string, StreamTarget>();
  let streamingNow = false;
  const announce = () => {
    if (streamingNow === streams.size > 0) return;
    streamingNow = streams.size > 0;
    opts.onStreaming?.(streamingNow);
  };
  const activeStreams = {
    get: (id: string) => streams.get(id),
    set: (id: string, target: StreamTarget) => {
      streams.set(id, target);
      announce();
    },
    delete: (id: string) => {
      const had = streams.delete(id);
      announce();
      return had;
    },
    keys: () => streams.keys(),
    clear: () => {
      streams.clear();
      announce();
    },
  };
  let loadGeneration = 0;
  const roomAsksInFlight = new Map<string, string>();

  opts.platform.onLlmStreamEvent?.((ev) => {
    const target = activeStreams.get(ev.requestId);
    if (!target) return;
    if (ev.type === "delta") {
      target.buffer += ev.text;
      target.onDelta(target.buffer, ev.text);
    } else if (ev.type === "done") {
      activeStreams.delete(ev.requestId);
      target.onDone(target.buffer, ev.durationMs);
    } else {
      activeStreams.delete(ev.requestId);
      target.onError(ev.error);
    }
  });

  const persistVault = async () => {
    if (!vaultKey) return;
    await opts.platform.save(vaultKey, serializeLlmVaultData(vaultData));
  };

  const ensureThread = (): LlmThread | undefined => {
    const avail = [...(embeddedProfile() ? [embeddedProfile()!] : []), ...profiles];
    let thread = vaultData.threads.find((t) => t.id === vaultData.activeThreadId) ?? vaultData.threads[0];
    if (!thread && avail.length) {
      thread = {
        id: crypto.randomUUID(),
        title: t("ai.newChat"),
        profileId: vaultData.activeProfileId || avail[0].id,
        updatedAt: Date.now(),
        messages: [],
      };
      vaultData.threads.unshift(thread);
      vaultData.activeThreadId = thread.id;
    }
    return thread;
  };

  const sameEndpoint = (a: string, b: string) => {
    try {
      const ua = new URL(a);
      const ub = new URL(b);
      return ua.origin === ub.origin && ua.pathname.replace(/\/+$/u, "") === ub.pathname.replace(/\/+$/u, "");
    } catch {
      return a.trim().replace(/\/+$/u, "").toLowerCase() === b.trim().replace(/\/+$/u, "").toLowerCase();
    }
  };

  const isDiscoveredConfigured = (item: DiscoveredLlmEndpoint) =>
    profiles.some((p) => Boolean(p.model) && sameEndpoint(p.baseUrl, item.baseUrl));

  const discoverLocal = async (): Promise<DiscoveredLlmEndpoint[]> => {
    if (!opts.platform.llmDiscover) return [];
    return opts.platform.llmDiscover().catch(() => []);
  };

  const setupDiscovered = async (item: DiscoveredLlmEndpoint, apiKey?: string): Promise<PublicLlmProfile | undefined> => {
    if (!opts.platform.llmSaveProfile) return undefined;
    const model = (item.recommendedModel || item.models[0] || "").trim();
    if (!model) return undefined;
    const key = apiKey?.trim() || undefined;
    if (item.authRequired && !key) return undefined;
    const alias = item.alias && !profiles.some((p) => p.alias === item.alias) ? item.alias : "";
    profiles = await opts.platform.llmSaveProfile({
      name: item.name,
      baseUrl: item.baseUrl,
      model,
      transcriptionModel: "",
      systemPrompt: "",
      temperature: item.kind === "agent" ? 0.4 : 0.7,
      maxTokens: 2048,
      alias,
      kind: item.kind,
      embeddingModel: item.recommendedEmbeddingModel || "",
      apiKey: key,
    });
    const saved = profiles.find((p) => sameEndpoint(p.baseUrl, item.baseUrl) && p.model === model) ?? profiles.at(-1);
    if (saved) {
      if (!vaultData.activeProfileId || !profiles.some((p) => p.id === vaultData.activeProfileId)) {
        vaultData.activeProfileId = saved.id;
      }
      if (!vaultData.fastProfileId && item.kind === "model" && isLocalEndpoint(saved.baseUrl)) {
        vaultData.fastProfileId = saved.id;
      }
      await persistVault();
      renderWorkspace();
      opts.onProfilesChanged?.();
    }
    return saved;
  };

  const setupAllDiscovered = async (items: readonly DiscoveredLlmEndpoint[]): Promise<number> => {
    let added = 0;
    for (const item of items) {
      if (isDiscoveredConfigured(item) || item.kind !== "model" || item.needsApiKey || item.authRequired) continue;
      if (!(item.recommendedModel || item.models[0])) continue;
      if (await setupDiscovered(item)) added++;
    }
    return added;
  };

  const resolveProfile = (preferredId?: string): PublicLlmProfile | undefined => {
    if (preferredId === "__embedded_mini_llm__") return embeddedProfile();
    return profiles.find((p) => p.id === preferredId) ??
      profiles.find((p) => p.id === vaultData.activeProfileId) ??
      profiles[0] ??
      embeddedProfile();
  };

  const streamProfile = (
    profile: PublicLlmProfile,
    messages: LlmChatMessage[],
    callbacks: Omit<StreamTarget, "buffer">,
    overrides?: { maxTokens?: number; temperature?: number },
  ): string => {
    if (!opts.platform.llmStream) {
      callbacks.onError(t("ai.desktopRequiredStream"));
      return "";
    }
    const requestId = crypto.randomUUID();
    activeStreams.set(requestId, { ...callbacks, buffer: "" });
    void opts.platform.llmStream({
      requestId,
      profileId: profile.id,
      expectedTarget: { baseUrl: profile.baseUrl, model: profile.model },
      messages,
      temperature: overrides?.temperature ?? profile.temperature,
      maxTokens: overrides?.maxTokens ?? profile.maxTokens,
    }).catch((err) => {
      if (activeStreams.delete(requestId)) {
        callbacks.onError(err instanceof Error ? err.message : t("ai.requestFailed"));
      }
    });
    return requestId;
  };

  const sendThreadPrompt = async (thread: LlmThread, userText: string) => {
    const profile = resolveProfile(thread.profileId);
    if (!profile || !profile.model) {
      openSettingsDialog();
      opts.status(t("ai.configureFirstError"), "error");
      return;
    }
    const clean = userText.trim();
    if (!clean || streamingThreadId) return;
    if (!thread.messages.length && (thread.title === "Neuer KI-Chat" || thread.title === "New AI chat" || thread.title === t("ai.newChat"))) {
      thread.title = clean.replace(/\s+/gu, " ").slice(0, 48);
    }
    thread.updatedAt = Date.now();
    thread.messages.push({ id: crypto.randomUUID(), role: "user", content: clean, timestamp: Date.now() });
    const assistantMsg = {
      id: crypto.randomUUID(),
      role: "assistant" as const,
      content: "",
      timestamp: Date.now(),
      model: `${profile.name} (${profile.model})`,
      stats: t("ai.writingStats"),
    };
    thread.messages.push(assistantMsg);
    vaultData.activeThreadId = thread.id;
    await persistVault();

    const historyMessages: LlmChatMessage[] = [];
    const sys = (thread.systemPrompt || profile.systemPrompt).trim();
    if (sys) historyMessages.push({ role: "system", content: sys });
    for (const m of thread.messages.slice(0, -1).slice(-24)) {
      historyMessages.push({ role: m.role, content: m.content });
    }

    streamingThreadId = thread.id;
    renderWorkspace();
    let renderScheduled = false;
    streamingRequestId = streamProfile(profile, historyMessages, {
      onDelta: (full) => {
        assistantMsg.content = full;
        if (!renderScheduled) {
          renderScheduled = true;
          requestAnimationFrame(() => {
            renderScheduled = false;
            renderWorkspace();
          });
        }
      },
      onDone: (full, durationMs) => {
        streamingThreadId = "";
        streamingRequestId = "";
        assistantMsg.content = full || t("ai.noAnswer");
        const sec = Math.max(0.1, durationMs / 1000);
        const approxTokens = Math.max(1, Math.round(assistantMsg.content.length / 4));
        assistantMsg.stats = t("ai.tokPerSec", { tokens: approxTokens, rate: (approxTokens / sec).toFixed(1) });
        thread.updatedAt = Date.now();
        void persistVault();
        renderWorkspace();
      },
      onError: (err) => {
        streamingThreadId = "";
        streamingRequestId = "";
        assistantMsg.content = assistantMsg.content
          ? `${assistantMsg.content}\n\n⚠ ${err}`
          : `⚠ ${err}`;
        assistantMsg.stats = t("ai.errorStat");
        void persistVault();
        renderWorkspace();
      },
    });
  };

  const openSettingsDialog = () => {
    const dialog = document.getElementById("llm-settings-dialog") as HTMLDialogElement | null;
    if (!dialog) return;
    const listEl = document.getElementById("llm-profile-list")!;
    const form = document.getElementById("llm-profile-form") as HTMLFormElement;
    const idInput = document.getElementById("llm-id") as HTMLInputElement;
    const nameInput = document.getElementById("llm-name") as HTMLInputElement;
    const urlInput = document.getElementById("llm-url") as HTMLInputElement;
    const keyInput = document.getElementById("llm-key") as HTMLInputElement;
    const clearKeyBtn = document.getElementById("llm-clear-key") as HTMLButtonElement;
    const modelInput = document.getElementById("llm-model") as HTMLInputElement;
    const modelSelect = document.getElementById("llm-model-select") as HTMLSelectElement;
    const fetchModelsBtn = document.getElementById("llm-fetch-models") as HTMLButtonElement;
    const whisperInput = document.getElementById("llm-whisper-model") as HTMLInputElement;
    const tempInput = document.getElementById("llm-temp") as HTMLInputElement;
    const maxTokensInput = document.getElementById("llm-max-tokens") as HTMLInputElement;
    const sysInput = document.getElementById("llm-system-prompt") as HTMLTextAreaElement;
    const aliasInput = document.getElementById("llm-alias") as HTMLInputElement;
    const kindSelect = document.getElementById("llm-kind") as HTMLSelectElement;
    const embeddingInput = document.getElementById("llm-embedding-model") as HTMLInputElement;
    const presetList = document.getElementById("llm-presets")!;
    const statusEl = document.getElementById("llm-settings-status")!;
    const discoverBox = document.getElementById("llm-discover-box");
    const discoverRefresh = document.getElementById("llm-discover-refresh") as HTMLButtonElement | null;
    const discoverAll = document.getElementById("llm-discover-all") as HTMLButtonElement | null;
    const discoverStatus = document.getElementById("llm-discover-status");
    const discoverList = document.getElementById("llm-discover-list");
    const manualDetails = document.getElementById("llm-manual-details") as HTMLDetailsElement | null;
    let discoveredItems: DiscoveredLlmEndpoint[] = [];
    let scanGeneration = 0;
    let userTouchedManual = false;
    const dialogEvents = new AbortController();
    dialog.addEventListener("close", () => {
      scanGeneration++;
      dialogEvents.abort();
    }, { once: true });
    if (manualDetails) {
      const markTouched = () => { userTouchedManual = true; };
      manualDetails.addEventListener("focusin", markTouched, { signal: dialogEvents.signal });
      manualDetails.addEventListener("pointerdown", markTouched, { signal: dialogEvents.signal });
      manualDetails.addEventListener("input", markTouched, { signal: dialogEvents.signal });
    }

    let editingProfileId = "";
    const fillForm = (p?: PublicLlmProfile) => {
      editingProfileId = p?.id ?? "";
      idInput.value = editingProfileId;
      nameInput.value = p?.name ?? "";
      urlInput.value = p?.baseUrl ?? "";
      keyInput.value = "";
      keyInput.placeholder = p?.hasApiKey ? t("ai.apiKeySavedPlaceholder") : t("ai.apiKeyPlaceholder");
      clearKeyBtn.hidden = !p?.hasApiKey;
      modelInput.value = p?.model ?? "";
      whisperInput.value = p?.transcriptionModel ?? "";
      tempInput.value = String(p?.temperature ?? 0.7);
      maxTokensInput.value = String(p?.maxTokens ?? 2048);
      sysInput.value = p?.systemPrompt ?? "";
      aliasInput.value = p?.alias ?? "";
      kindSelect.value = p?.kind ?? "model";
      embeddingInput.value = p?.embeddingModel ?? "";
      modelSelect.hidden = true;
    };
    const formValues = () => ({
      name: nameInput.value.trim() || t("ai.defaultEndpointName"),
      baseUrl: urlInput.value.trim(),
      model: modelInput.value.trim(),
      transcriptionModel: whisperInput.value.trim(),
      systemPrompt: sysInput.value.trim(),
      temperature: Number(tempInput.value) || 0.7,
      maxTokens: Number(maxTokensInput.value) || 2048,
      alias: aliasInput.value.trim(),
      kind: kindSelect.value === "agent" ? "agent" as const : "model" as const,
      embeddingModel: embeddingInput.value.trim(),
    });

    const renderProfileList = () => {
      listEl.replaceChildren(...profiles.map((p) => {
        const li = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = [
          p.name, p.model || t("ai.noModelLabel"), p.alias ? `@${p.alias}` : "",
          p.kind === "agent" ? t("ai.kindAgent") : "", isLocalEndpoint(p.baseUrl) ? t("ai.localBadge") : "",
        ].filter(Boolean).join(" · ");
        const actions = document.createElement("div");
        actions.className = "member-actions";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.textContent = t("common.edit");
        edit.onclick = () => {
          fillForm(p);
          if (manualDetails) manualDetails.open = true;
        };
        const del = document.createElement("button");
        del.type = "button";
        del.className = "danger";
        del.textContent = t("common.delete");
        del.onclick = async () => {
          if (!opts.platform.llmDeleteProfile) return;
          profiles = await opts.platform.llmDeleteProfile(p.id);
          if (vaultData.activeProfileId === p.id) vaultData.activeProfileId = undefined;
          if (vaultData.fastProfileId === p.id) vaultData.fastProfileId = undefined;
          for (const thr of vaultData.threads) {
            if (thr.profileId === p.id) thr.profileId = "";
          }
          for (const cfg of Object.values(vaultData.hostRooms)) {
            if (cfg.profileId === p.id) cfg.profileId = "";
          }
          await persistVault();
          if (editingProfileId === p.id) fillForm();
          renderProfileList();
          renderWorkspace();
          opts.onProfilesChanged?.();
        };
        actions.append(edit, del);
        li.append(label, actions);
        return li;
      }));
    };

    presetList.replaceChildren(...llmPresets.map((preset) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.llmPreset = preset.id;
      btn.textContent = t(`ai.presets.${preset.id}`);
      btn.title = t(`ai.presets.${preset.id}Hint`);
      btn.onclick = () => {
        fillForm();
        nameInput.value = t(`ai.presets.${preset.id}`);
        urlInput.value = preset.baseUrl;
        modelInput.value = preset.model;
        kindSelect.value = preset.kind;
        embeddingInput.value = preset.embeddingModel ?? "";
        aliasInput.value = preset.alias && !profiles.some((p) => p.alias === preset.alias) ? preset.alias : "";
        statusEl.textContent = [t("ai.presetApplied", { name: nameInput.value }), t(`ai.presets.${preset.id}Hint`)].join(" ");
      };
      return btn;
    }));

    fetchModelsBtn.onclick = async () => {
      if (!opts.platform.llmFetchModels) return;
      fetchModelsBtn.disabled = true;
      statusEl.textContent = t("ai.loadingModels");
      try {
        const list = await opts.platform.llmFetchModels({
          profileId: editingProfileId || undefined,
          baseUrl: urlInput.value.trim(),
          apiKey: keyInput.value.trim() || undefined,
        });
        if (!list.length) {
          statusEl.textContent = t("ai.noModelsReported");
          return;
        }
        modelSelect.replaceChildren(...list.map((id) => new Option(id, id)));
        modelSelect.hidden = false;
        if (!modelInput.value.trim()) modelInput.value = list[0];
        modelSelect.value = list.includes(modelInput.value) ? modelInput.value : list[0];
        statusEl.textContent = t("ai.modelsLoaded", { count: list.length });
      } catch (err) {
        statusEl.textContent = err instanceof Error ? err.message : t("ai.modelsLoadFailed");
      } finally {
        fetchModelsBtn.disabled = false;
      }
    };
    modelSelect.onchange = () => {
      modelInput.value = modelSelect.value;
    };

    clearKeyBtn.onclick = async () => {
      if (!editingProfileId || !opts.platform.llmSaveProfile) return;
      profiles = await opts.platform.llmSaveProfile({ id: editingProfileId, ...formValues(), clearApiKey: true });
      fillForm(profiles.find((p) => p.id === editingProfileId));
      renderProfileList();
      statusEl.textContent = t("ai.keyRemoved");
    };

    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!opts.platform.llmSaveProfile) {
        statusEl.textContent = t("ai.desktopRequiredBridge");
        return;
      }
      try {
        const beforeIds = new Set(profiles.map((p) => p.id));
        profiles = await opts.platform.llmSaveProfile({
          id: editingProfileId || undefined,
          ...formValues(),
          apiKey: keyInput.value.trim() || undefined,
        });
        const saved = editingProfileId
          ? profiles.find((p) => p.id === editingProfileId)
          : (profiles.find((p) => !beforeIds.has(p.id)) ?? profiles.at(-1));
        if (saved && !vaultData.activeProfileId) vaultData.activeProfileId = saved.id;
        fillForm(saved);
        renderProfileList();
        await persistVault();
        renderWorkspace();
        opts.onProfilesChanged?.();
        statusEl.textContent = t("ai.endpointSaved");
      } catch (err) {
        statusEl.textContent = err instanceof Error ? err.message : t("ai.endpointSaveFailed");
      }
    };

    const renderDiscovered = () => {
      if (!discoverList || !discoverStatus || !discoverAll) return;
      const autoReady = discoveredItems.filter((item) =>
        !isDiscoveredConfigured(item) && item.kind === "model" && !item.needsApiKey && !item.authRequired &&
        Boolean(item.recommendedModel || item.models[0]));
      discoverAll.hidden = autoReady.length === 0;
      if (!discoveredItems.length) {
        discoverStatus.textContent = t("ai.discoverNone");
        discoverList.replaceChildren();
        return;
      }
      discoverStatus.textContent = t("ai.discoverFound", { count: discoveredItems.length });
      discoverList.replaceChildren(...discoveredItems.map((item) => {
        const li = document.createElement("li");
        li.className = "llm-discover-item";
        const info = document.createElement("div");
        info.className = "llm-discover-info";
        const title = document.createElement("strong");
        title.textContent = [
          item.name,
          item.kind === "agent" ? t("ai.kindAgent") : "",
          t("ai.localBadge"),
        ].filter(Boolean).join(" · ");
        const meta = document.createElement("span");
        meta.className = "setting-hint";
        const modelText = item.recommendedModel || item.models[0] || t("ai.noModelLabel");
        meta.textContent = [item.baseUrl, modelText, item.alias ? `@${item.alias}` : ""].filter(Boolean).join(" · ");
        info.append(title, meta);

        const actions = document.createElement("div");
        actions.className = "member-actions";
        const configured = isDiscoveredConfigured(item);
        if (configured) {
          const badge = document.createElement("span");
          badge.className = "setting-hint";
          badge.textContent = t("ai.discoverConfigured");
          actions.append(badge);
        } else {
          let keyField: HTMLInputElement | undefined;
          if (item.needsApiKey || item.authRequired) {
            keyField = document.createElement("input");
            keyField.type = "password";
            keyField.autocomplete = "off";
            keyField.className = "llm-discover-key";
            keyField.placeholder = item.authRequired ? t("ai.discoverNeedsKey") : t("ai.discoverKeyPlaceholder");
            actions.append(keyField);
          }
          const setupBtn = document.createElement("button");
          setupBtn.type = "button";
          setupBtn.className = "primary";
          setupBtn.textContent = t("ai.discoverSetup");
          setupBtn.disabled = !item.recommendedModel && !item.models[0];
          setupBtn.onclick = async () => {
            if (item.authRequired && !keyField?.value.trim()) {
              keyField?.focus();
              statusEl.textContent = t("ai.discoverNeedsKey");
              return;
            }
            setupBtn.disabled = true;
            try {
              const saved = await setupDiscovered(item, keyField?.value);
              if (saved) {
                renderProfileList();
                renderDiscovered();
                statusEl.textContent = t("ai.discoverAdded", { name: saved.name });
                opts.status(t("ai.discoverAdded", { name: saved.name }), "success");
              } else {
                statusEl.textContent = t("ai.endpointSaveFailed");
              }
            } catch (err) {
              statusEl.textContent = err instanceof Error ? err.message : t("ai.endpointSaveFailed");
            } finally {
              setupBtn.disabled = false;
            }
          };
          actions.append(setupBtn);
        }
        li.append(info, actions);
        return li;
      }));
    };

    const scanLocal = async () => {
      if (!discoverBox || !discoverStatus || !discoverRefresh) return;
      const run = ++scanGeneration;
      discoverBox.hidden = !opts.platform.llmDiscover;
      if (!opts.platform.llmDiscover) return;
      discoverRefresh.disabled = true;
      if (discoverAll) discoverAll.hidden = true;
      discoverStatus.textContent = t("ai.discoverScanning");
      try {
        const found = await discoverLocal();
        if (run !== scanGeneration || !dialog.open) return;
        discoveredItems = found;
        renderDiscovered();
        if (manualDetails && run === 1 && !userTouchedManual && !manualDetails.contains(document.activeElement) &&
            (profiles.length > 0 || discoveredItems.some((item) => !isDiscoveredConfigured(item)))) {
          manualDetails.open = false;
        }
      } finally {
        if (run === scanGeneration) discoverRefresh.disabled = false;
      }
    };

    if (discoverRefresh) discoverRefresh.onclick = () => void scanLocal();
    if (discoverAll) {
      discoverAll.onclick = async () => {
        discoverAll.disabled = true;
        try {
          const added = await setupAllDiscovered(discoveredItems);
          renderProfileList();
          renderDiscovered();
          if (added > 0) {
            const msg = t("ai.discoverAddedCount", { count: added });
            statusEl.textContent = msg;
            opts.status(msg, "success");
          }
        } finally {
          discoverAll.disabled = false;
        }
      };
    }

    statusEl.textContent = "";
    renderProfileList();
    fillForm(resolveProfile());
    if (manualDetails) manualDetails.open = profiles.length === 0;
    dialog.showModal();
    void scanLocal();
  };

  let sidebarSignature = "";
  const renderSidebar = (container: HTMLElement) => {
    // Called on every app render: rebuild only when what it shows changed, so buttons keep focus.
    const signature = JSON.stringify([getLocale(), profiles.length, vaultData.activeThreadId, vaultData.threads.map((thread) =>
      [thread.id, thread.title, thread.messages.at(-1)?.content.slice(0, 72) ?? ""])]);
    if (signature === sidebarSignature && container.childElementCount) return;
    sidebarSignature = signature;
    const newBtn = document.createElement("button");
    newBtn.type = "button";
    newBtn.id = "ai-new-thread";
    newBtn.className = "primary";
    newBtn.textContent = t("ai.newChatBtn");
    newBtn.onclick = () => {
      const profile = resolveProfile();
      const thread: LlmThread = {
        id: crypto.randomUUID(),
        title: t("ai.newChat"),
        profileId: profile?.id ?? "",
        updatedAt: Date.now(),
        messages: [],
      };
      vaultData.threads.unshift(thread);
      vaultData.activeThreadId = thread.id;
      void persistVault();
      opts.switchToAiView();
    };
    const cfgBtn = document.createElement("button");
    cfgBtn.type = "button";
    cfgBtn.id = "open-llm-settings";
    cfgBtn.textContent = t("ai.manageEndpoints", { count: profiles.length });
    cfgBtn.onclick = openSettingsDialog;
    const controls = document.createElement("div");
    controls.className = "dialog-form";
    controls.style.marginBottom = ".6rem";
    controls.append(newBtn, cfgBtn);

    const threadButtons = vaultData.threads.map((thread) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "entry";
      btn.setAttribute("aria-current", String(thread.id === vaultData.activeThreadId));
      const text = document.createElement("span");
      text.className = "entry-text";
      const title = document.createElement("strong");
      title.textContent = thread.title;
      const cap = document.createElement("span");
      cap.className = "entry-caption";
      cap.textContent = thread.messages.at(-1)?.content.replace(/\s+/gu, " ").slice(0, 72) || t("sidebar.noMessagesCaption");
      text.append(title, cap);
      btn.append(text);
      btn.onclick = () => {
        vaultData.activeThreadId = thread.id;
        void persistVault();
        renderSidebar(container);
        renderWorkspace();
      };
      return btn;
    });

    container.replaceChildren(controls, ...threadButtons);
  };

  const renderWorkspace = () => {
    const ws = document.getElementById("ai-workspace");
    if (!ws || ws.hidden) return;
    const profileSelect = document.getElementById("ai-profile-select") as HTMLSelectElement;
    const msgList = document.getElementById("ai-messages")!;
    const form = document.getElementById("ai-form") as HTMLFormElement;
    const draft = document.getElementById("ai-draft") as HTMLTextAreaElement;
    const sendBtn = document.getElementById("ai-send") as HTMLButtonElement;
    const stopBtn = document.getElementById("ai-stop") as HTMLButtonElement;
    const exportBtn = document.getElementById("ai-export-md") as HTMLButtonElement;
    const delThreadBtn = document.getElementById("ai-delete-thread") as HTMLButtonElement;

    const thread = ensureThread();
    const combinedProfiles = [...(embeddedProfile() ? [embeddedProfile()!] : []), ...profiles];
    const profileOptions = combinedProfiles.length
      ? combinedProfiles.map((p) => ({ value: p.id, label: `${p.name} · ${p.model || "?"}` }))
      : [{ value: "", label: t("ai.noProfileOption") }];
    if (profileSelect.options.length !== profileOptions.length || profileOptions.some(({ value, label }, index) => {
      const option = profileSelect.options[index];
      return option?.value !== value || option.text !== label;
    })) {
      profileSelect.replaceChildren(...profileOptions.map(({ value, label }) => new Option(label, value)));
    }
    const activeProfile = resolveProfile(thread?.profileId);
    if (activeProfile) profileSelect.value = activeProfile.id;
    profileSelect.onchange = () => {
      vaultData.activeProfileId = profileSelect.value;
      if (thread) thread.profileId = profileSelect.value;
      void persistVault();
    };

    document.getElementById("ai-manage-endpoints")!.onclick = openSettingsDialog;
    stopBtn.hidden = !streamingRequestId;
    sendBtn.hidden = Boolean(streamingRequestId);
    stopBtn.onclick = () => {
      if (streamingRequestId) void opts.platform.llmAbort?.(streamingRequestId);
    };
    delThreadBtn.disabled = !thread || Boolean(streamingThreadId);
    delThreadBtn.onclick = () => {
      if (!thread) return;
      vaultData.threads = vaultData.threads.filter((t) => t.id !== thread.id);
      vaultData.activeThreadId = vaultData.threads[0]?.id;
      void persistVault();
      renderWorkspace();
    };
    exportBtn.disabled = !thread?.messages.length;
    exportBtn.onclick = () => {
      if (!thread) return;
      const md = `# ${thread.title}\n\n` + thread.messages.map((m) =>
        `## ${m.role === "user" ? t("common.you") : m.model || t("common.aiShort")}\n\n${m.content}`,
      ).join("\n\n---\n\n");
      void opts.platform.download(`${thread.title.replace(/[^\w-]+/gu, "_")}.md`, new TextEncoder().encode(md));
    };

    if (!combinedProfiles.length) {
      renderedMessages = undefined;
      const box = document.createElement("div");
      box.className = "ai-welcome";
      const h = document.createElement("h2");
      h.textContent = t("ai.welcomeTitle");
      const p = document.createElement("p");
      p.textContent = t("ai.welcomeDesc");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary";
      btn.textContent = t("ai.configureEndpoint");
      btn.onclick = openSettingsDialog;
      box.append(h, p, btn);
      msgList.replaceChildren(box);
    } else if (!thread || !thread.messages.length) {
      renderedMessages = undefined;
      const box = document.createElement("div");
      box.className = "ai-welcome";
      const h = document.createElement("h2");
      h.textContent = activeProfile?.name || t("ai.welcomeChatFallback");
      const p = document.createElement("p");
      p.textContent = t("ai.welcomeStartHint");
      const chips = document.createElement("div");
      chips.className = "ai-welcome-chips";
      for (const sample of [t("ai.sample1"), t("ai.sample2"), t("ai.sample3")]) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.textContent = sample;
        chip.onclick = () => {
          draft.value = sample;
          draft.focus();
        };
        chips.append(chip);
      }
      box.append(h, p, chips);
      msgList.replaceChildren(box);
    } else if (renderedMessages?.list !== msgList || renderedMessages.threadId !== thread.id ||
        renderedMessages.locale !== getLocale() || renderedMessages.entries.length !== thread.messages.length ||
        thread.messages.some(({ id, role, content, stats, model }, index) => {
          const previous = renderedMessages?.entries[index];
          return previous?.id !== id || previous.role !== role || previous.content !== content ||
            previous.stats !== stats || previous.model !== model;
        })) {
      const scrollTop = msgList.scrollTop;
      const followNewest = renderedMessages?.threadId !== thread.id ||
        msgList.scrollHeight - scrollTop - msgList.clientHeight < 48;
      msgList.replaceChildren(...thread.messages.map((m) => {
        const card = document.createElement("article");
        card.className = `ai-msg ${m.role}`;
        const meta = document.createElement("div");
        meta.className = "ai-msg-meta";
        const author = document.createElement("strong");
        author.textContent = m.role === "user" ? t("common.you") : (m.model || t("common.aiShort"));
        meta.append(author);
        if (m.stats) {
          const stat = document.createElement("span");
          stat.textContent = m.stats;
          meta.append(stat);
        }
        card.append(meta);

        if (m.role === "assistant") {
          const parsed = parseThinkBlocks(m.content);
          if (parsed.reasoning) {
            const details = document.createElement("details");
            details.className = "ai-think-block";
            if (parsed.thinking) details.open = true;
            const summary = document.createElement("summary");
            summary.textContent = parsed.thinking ? t("ai.thinking") : t("ai.showThought");
            const body = document.createElement("div");
            body.className = "ai-think-body";
            body.textContent = parsed.reasoning;
            details.append(summary, body);
            card.append(details);
          }
          const body = document.createElement("div");
          body.className = "message-body formatted";
          body.innerHTML = parsed.answer ? format(parsed.answer) : (parsed.thinking ? "" : "…");
          opts.decorateCode(body);
          card.append(body);

          const actions = document.createElement("div");
          actions.className = "ai-msg-actions";
          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.textContent = t("common.copy");
          copyBtn.onclick = () => void opts.platform.copy(parsed.answer || m.content);
          const forkBtn = document.createElement("button");
          forkBtn.type = "button";
          forkBtn.textContent = t("ai.forkHere");
          forkBtn.onclick = () => {
            const forked = forkLlmThread(thread, m.id);
            vaultData.threads.unshift(forked);
            vaultData.activeThreadId = forked.id;
            void persistVault();
            renderWorkspace();
          };
          const shareBtn = document.createElement("button");
          shareBtn.type = "button";
          shareBtn.textContent = t("ai.shareToRoom");
          shareBtn.onclick = () => void opts.shareToRoom(parsed.answer || m.content);
          actions.append(copyBtn, forkBtn, shareBtn);
          card.append(actions);
        } else {
          const body = document.createElement("div");
          body.className = "message-body";
          body.textContent = m.content;
          card.append(body);
        }
        return card;
      }));
      renderedMessages = { list: msgList, threadId: thread.id, locale: getLocale(), entries: thread.messages.map((entry) => ({ ...entry })) };
      msgList.scrollTop = followNewest ? msgList.scrollHeight : scrollTop;
    }

    form.onsubmit = (event) => {
      event.preventDefault();
      const target = ensureThread();
      if (!target) {
        openSettingsDialog();
        return;
      }
      const prompt = draft.value;
      if (!prompt.trim()) return;
      draft.value = "";
      void sendThreadPrompt(target, prompt);
    };
    draft.onkeydown = (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    };
  };

    let embeddedMiniLlm: { installed: boolean; modelName: string; running: boolean; embeddingInstalled?: boolean; hasEmbeddingModel?: boolean; embeddingSize?: number } | undefined;
    const embeddedProfile = (): PublicLlmProfile | undefined => {
      if (!embeddedMiniLlm?.installed) return undefined;
      return {
        id: "__embedded_mini_llm__",
        name: t("extensions.miniLlmTitle"),
        baseUrl: "http://127.0.0.1/v1",
        model: embeddedMiniLlm.modelName || "Qwen3-1.7B-Q4_K_M.gguf",
        transcriptionModel: "",
        systemPrompt: "",
        temperature: 0.3,
        maxTokens: 256,
        alias: "",
        kind: "model",
        embeddingModel: embeddedMiniLlm.embeddingInstalled ? "Qwen3-Embedding-0.6B-Q8_0.gguf" : "",
        hasApiKey: false,
      };
    };
    const getHostConfig = (roomId: string, accountId?: string) =>
      vaultData.hostRooms[roomHostKey(roomId, accountId)] ?? vaultData.hostRooms[roomId];
    const resolveFastProfile = (roomId?: string, accountId?: string): PublicLlmProfile | undefined => {
      if (vaultData.fastProfileId === "none") return undefined;
      const localModels = profiles.filter((p) => p.model && isLocalEndpoint(p.baseUrl) && p.kind !== "agent");
      const embedded = embeddedProfile();
      if (vaultData.fastProfileId === "__embedded_mini_llm__" && embedded) return embedded;
      if (vaultData.fastProfileId) {
        const picked = localModels.find((p) => p.id === vaultData.fastProfileId);
        if (picked) return picked;
      }
      if (roomId) {
        const roomCfg = getHostConfig(roomId, accountId);
        const roomModel = localModels.find((p) => p.id === roomCfg?.profileId);
        if (roomModel) return roomModel;
      }
      return embedded ?? localModels[0];
    };
    const quickRunImpl = async (optsQuick: {
      channel?: string;
      messages: LlmChatMessage[];
      temperature?: number;
      maxTokens?: number;
      timeoutMs?: number;
      jsonObject?: boolean;
      grammar?: "yesNo" | "smartReplies" | "wordSuggestions";
      profile?: PublicLlmProfile;
    }): Promise<string | undefined> => {
      const profile = optsQuick.profile ?? resolveFastProfile();
      if (!profile || !profile.model || !isLocalEndpoint(profile.baseUrl) || profile.kind === "agent") return undefined;
      if (opts.platform.llmQuick) {
        const res = await opts.platform.llmQuick({
          channel: optsQuick.channel ?? "default",
          profileId: profile.id,
          messages: optsQuick.messages,
          temperature: optsQuick.temperature ?? 0.25,
          maxTokens: optsQuick.maxTokens ?? 120,
          timeoutMs: optsQuick.timeoutMs ?? 2_500,
          jsonObject: optsQuick.jsonObject,
          grammar: optsQuick.grammar,
          disableThinking: true,
          requireLocal: true,
        });
        return res.text;
      }
      return undefined;
    };
    return {
    async load(llmKey: string) {
      const generation = ++loadGeneration;
      vaultKey = llmKey;
      const [rawVault, loadedProfiles] = await Promise.all([
        opts.platform.load(llmKey).catch(() => null),
        opts.platform.llmListProfiles?.().catch(() => []) ?? Promise.resolve([]),
      ]);
      if (generation !== loadGeneration) return;
      vaultData = parseLlmVaultData(rawVault);
      profiles = loadedProfiles;
    },
    hasProfiles: () => Boolean(embeddedProfile()) || (profiles.length > 0 && profiles.some((p) => Boolean(p.model))),
    hasTranscriptionProfile: () => profiles.some((p) => Boolean(p.transcriptionModel)),
    profiles: () => profiles.slice(),
    allProfiles: () => [...(embeddedProfile() ? [embeddedProfile()!] : []), ...profiles],
    fastProfileId: () => vaultData.fastProfileId ?? "",
    threads: () => vaultData.threads.slice(),
    activeThreadId: () => vaultData.activeThreadId,
    selectThread(id: string) {
      vaultData.activeThreadId = id;
      void persistVault();
      renderWorkspace();
    },
    openSettingsDialog,
    renderSidebar,
    renderWorkspace,
    async openWithContext(title: string, prompt: string) {
      const profile = resolveProfile();
      if (!profile || !profile.model) {
        openSettingsDialog();
        return;
      }
      const thread: LlmThread = {
        id: crypto.randomUUID(),
        title: title.slice(0, 80) || t("ai.analysisTitle"),
        profileId: profile.id,
        updatedAt: Date.now(),
        messages: [],
      };
      vaultData.threads.unshift(thread);
      vaultData.activeThreadId = thread.id;
      await persistVault();
      opts.switchToAiView();
      await sendThreadPrompt(thread, prompt);
    },
    async runQuickAssist(prompt: string, onUpdate: (text: string, done: boolean, error?: string) => void) {
      const profile = resolveProfile();
      if (!profile || !profile.model) {
        onUpdate("", true, t("ai.noEndpointModelError"));
        openSettingsDialog();
        return;
      }
      const messages: LlmChatMessage[] = [
        ...(profile.systemPrompt.trim() ? [{ role: "system" as const, content: profile.systemPrompt.trim() }] : []),
        { role: "user", content: prompt },
      ];
      streamProfile(profile, messages, {
        onDelta: (full) => onUpdate(parseThinkBlocks(full).answer || full, false),
        onDone: (full) => onUpdate(parseThinkBlocks(full).answer || full, true),
        onError: (err) => onUpdate("", true, err),
      });
    },
    async transcribeAudio(bytes: Uint8Array, mime: string, name: string): Promise<string | undefined> {
      const profile = profiles.find((p) => p.id === vaultData.activeProfileId && p.transcriptionModel)
        ?? profiles.find((p) => Boolean(p.transcriptionModel));
      if (!profile || !opts.platform.llmTranscribe) {
        throw new Error(t("ai.configureTranscribeError"));
      }
      const { origin } = new URL(profile.baseUrl);
      const local = isLocalEndpoint(profile.baseUrl);
      if (!local &&
          !await confirmAction(t("ai.confirmExternalTranscription", { origin }))) return;
      const res = await opts.platform.llmTranscribe({
        profileId: profile.id,
        audioBytes: bytes,
        mimeType: mime,
        fileName: name,
      });
      return res.text;
    },
    getRoomHostConfig: (roomId: string, accountId?: string) => getHostConfig(roomId, accountId),
    roomProfile: (roomId: string, accountId?: string) => resolveProfile(getHostConfig(roomId, accountId)?.profileId),
    async setRoomProfile(roomId: string, profileId: string, accountId?: string) {
      const key = roomHostKey(roomId, accountId);
      const cfg = getHostConfig(roomId, accountId);
      vaultData.hostRooms[key] = { ...(cfg ?? { cooldownSec: 5 }), enabled: false, profileId };
      await persistVault();
    },
    roomConsents: (roomId: string, accountId?: string) => getHostConfig(roomId, accountId)?.consentOrigins?.slice() ?? [],
    async revokeRoomConsent(roomId: string, origin: string, accountId?: string) {
      const key = roomHostKey(roomId, accountId);
      const cfg = vaultData.hostRooms[key] ?? vaultData.hostRooms[roomId];
      if (!cfg) return;
      const consentOrigins = (cfg.consentOrigins ?? []).filter((entry) => entry !== origin);
      const { consentOrigin: _legacy, consentOrigins: _old, ...rest } = cfg;
      vaultData.hostRooms[key] = { ...rest, ...(consentOrigins.length ? { consentOrigin: consentOrigins[0], consentOrigins } : {}) };
      await persistVault();
    },
    aliases: () => profiles.filter((p) => p.alias && p.model).map((p) => p.alias),
    profileForAlias: (alias: string) => profiles.find((p) => p.alias === alias && p.model),
    embeddingProfile: () => profiles.find((p) => p.embeddingModel && isLocalEndpoint(p.baseUrl))
      ?? (embeddedMiniLlm?.installed && embeddedMiniLlm.embeddingInstalled ? embeddedProfile() : undefined),
    discoverLocal,
    isDiscoveredConfigured,
    setupDiscovered,
    setupAllDiscovered,
    async activateOllamaModel(baseUrl: string, model: string, kind: "chat" | "embedding"): Promise<PublicLlmProfile | undefined> {
      if (!opts.platform.llmSaveProfile) return undefined;
      const trimmedModel = model.trim();
      if (!trimmedModel) return undefined;
      const existing = profiles.find((p) => sameEndpoint(p.baseUrl, baseUrl) && (kind === "embedding" || p.model === trimmedModel))
        ?? (kind === "embedding" ? profiles.find((p) => sameEndpoint(p.baseUrl, baseUrl)) : undefined);
      const beforeIds = new Set(profiles.map((p) => p.id));
      const payload = kind === "embedding"
        ? {
          id: existing?.id,
          name: existing?.name || "Ollama",
          baseUrl,
          model: existing?.model || "",
          transcriptionModel: existing?.transcriptionModel || "",
          systemPrompt: existing?.systemPrompt || "",
          temperature: existing?.temperature ?? 0.7,
          maxTokens: existing?.maxTokens ?? 2048,
          alias: existing?.alias || "",
          kind: "model" as const,
          embeddingModel: trimmedModel,
        }
        : {
          id: existing?.id,
          name: existing?.name || `Ollama · ${trimmedModel}`,
          baseUrl,
          model: trimmedModel,
          transcriptionModel: existing?.transcriptionModel || "",
          systemPrompt: existing?.systemPrompt || "",
          temperature: existing?.temperature ?? 0.7,
          maxTokens: existing?.maxTokens ?? 2048,
          alias: existing?.alias || "",
          kind: "model" as const,
          embeddingModel: existing?.embeddingModel || "",
        };
      profiles = await opts.platform.llmSaveProfile(payload);
      const saved = existing
        ? profiles.find((p) => p.id === existing.id)
        : (profiles.find((p) => !beforeIds.has(p.id)) ?? profiles.find((p) => sameEndpoint(p.baseUrl, baseUrl) && (kind === "embedding" ? p.embeddingModel === trimmedModel : p.model === trimmedModel)));
      if (saved && kind === "chat") {
        vaultData.activeProfileId = saved.id;
        vaultData.fastProfileId = saved.id;
        await persistVault();
      }
      renderWorkspace();
      opts.onProfilesChanged?.();
      return saved;
    },
    fastProfile: () => resolveFastProfile(),
    async setFastProfile(profileId: string) {
      vaultData.fastProfileId = profileId || undefined;
      await persistVault();
    },
    setEmbeddedMiniLlm(state) {
      embeddedMiniLlm = state;
    },
    embeddedMiniLlm: () => embeddedMiniLlm,
    async stopEmbeddedMiniLlm() {
      await opts.platform.miniLlmStop?.();
    },
    ghostTextEnabled: () => vaultData.ghostTextEnabled === true,
    async setGhostTextEnabled(value: boolean) {
      vaultData.ghostTextEnabled = value || undefined;
      await persistVault();
    },
    async probeProfile(profileId: string) {
      if (!opts.platform.llmProbe) {
        return { ok: false, local: false, latencyMs: 0, jsonOk: false, fastEnough: false, error: t("ai.desktopRequiredStream") };
      }
      return opts.platform.llmProbe({ profileId });
    },
    contextScope: () => vaultData.contextScope ?? "related",
    async setContextScope(scope: AssistantContextScope) {
      vaultData.contextScope = scope;
      await persistVault();
    },
    labelShared: () => vaultData.labelShared === true,
    async setLabelShared(value: boolean) {
      vaultData.labelShared = value;
      await persistVault();
    },
    async askRoom(request, onUpdate, onContext) {
      const hostKey = roomHostKey(request.roomId, request.accountId);
      const cfg = getHostConfig(request.roomId, request.accountId);
      const profile = resolveProfile(request.profileId ?? cfg?.profileId);
      if (!profile || !profile.model) {
        onUpdate("", true, t("ai.noEndpointModelError"));
        openSettingsDialog();
        return false;
      }
      if (roomAsksInFlight.has(hostKey)) {
        onUpdate("", true, t("ai.assistantCooldown"));
        return false;
      }
      const scope = vaultData.contextScope ?? "related";
      const transcript = scope === "none" ? [] : request.transcript;
      const related = scope === "related" ? request.related ?? [] : [];
      const origin = new URL(profile.baseUrl).origin;
      const local = isLocalEndpoint(profile.baseUrl);
      if (!local && (transcript.length || related.length)) {
        const consents = cfg?.consentOrigins ?? [];
        if (!consents.includes(origin)) {
          const key = profile.kind === "agent" ? "ai.confirmRoomContextAgent" : "ai.confirmRoomContext";
          if (!await confirmAction(t(key, { origin, name: profile.name }), {
            confirmLabel: t("ai.confirmRoomContextAllow"), danger: true,
          })) return false;
          const latest = getHostConfig(request.roomId, request.accountId);
          const consentOrigins = Array.from(new Set([...(latest?.consentOrigins ?? []), origin])).slice(-8);
          vaultData.hostRooms[hostKey] = {
            enabled: false, profileId: latest?.profileId ?? profile.id,
            cooldownSec: latest?.cooldownSec ?? 5, consentOrigin: consentOrigins[0], consentOrigins,
          };
          await persistVault();
        }
      }
      const built = buildRoomAssistRequest({
        systemPrompt: profile.systemPrompt, roomName: request.roomName,
        question: request.question, transcript, related, now: formatContextNow(getLocale()),
      });
      onContext?.({
        profile, origin, local, recentCount: built.recentCount, relatedCount: built.relatedCount,
        chars: built.messages.reduce((sum, message) => sum + message.content.length, 0),
      });
      const finish = () => roomAsksInFlight.delete(hostKey);
      // Answers from chat history should be factual: low temperature. Reasoning models think before
      // answering, so the budget leaves room for that; an answer lost to reasoning is reported, not blank.
      const requestId = streamProfile(profile, built.messages, {
        onDelta: (full) => onUpdate(parseThinkBlocks(full).answer, false),
        onDone: (full) => {
          finish();
          const answer = parseThinkBlocks(full).answer.trim();
          if (!answer && full.trim()) onUpdate("", true, t("ai.answerCutOff"));
          else onUpdate(answer.slice(0, 12_000), true);
        },
        onError: (err) => { finish(); onUpdate("", true, err); },
      }, { maxTokens: Math.min(Math.max(profile.maxTokens, 2048), 4096), temperature: Math.min(profile.temperature, 0.3) });
      if (requestId) roomAsksInFlight.set(hostKey, requestId);
      return Boolean(requestId);
    },
    quickRun: (optsQuick) => quickRunImpl(optsQuick),
    abortQuick(channel: string) {
      void opts.platform.llmQuickAbort?.(channel);
    },
    async smartReplies(request) {
      const profile = resolveFastProfile(request.roomId, request.accountId);
      if (!profile) return undefined;
      const messages = buildSmartReplyMessages(request.transcript);
      if (!messages) return undefined;
      if (opts.platform.llmQuick) {
        const text = await quickRunImpl({
          channel: "smart-reply",
          profile,
          messages,
          maxTokens: 120,
          temperature: 0.45,
          timeoutMs: request.budgetMs,
          jsonObject: true,
          grammar: "smartReplies",
        }).catch(() => undefined);
        return text ? parseSmartReplies(text) : undefined;
      }
      const legacy = await this.quickReplies({ roomId: request.roomId, transcript: request.transcript, budgetMs: request.budgetMs });
      return legacy ? { replies: [legacy.yes, legacy.no] } : undefined;
    },
    async quickReplies(request) {
      const profile = resolveFastProfile(request.roomId, (request as { accountId?: string }).accountId);
      if (!profile?.model || !isLocalEndpoint(profile.baseUrl) || profile.kind === "agent") return undefined;
      const messages = buildQuickReplyMessages(request.transcript);
      if (!messages) return undefined;
      if (opts.platform.llmQuick) {
        const text = await quickRunImpl({
          channel: "smart-reply",
          profile,
          messages,
          maxTokens: 120,
          temperature: 0.45,
          timeoutMs: request.budgetMs,
          jsonObject: true,
        }).catch(() => undefined);
        return text ? parseQuickReplies(text) : undefined;
      }
      if (!opts.platform.llmStream) return undefined;
      return new Promise((resolve) => {
        let settled = false;
        const finish = (value: { yes: string; no: string } | undefined) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        };
        const requestId = streamProfile(profile, messages, {
          onDelta: () => {},
          onDone: (full) => finish(parseQuickReplies(parseThinkBlocks(full).answer)),
          onError: () => finish(undefined),
        }, { maxTokens: 160, temperature: 0.5 });
        const timer = setTimeout(() => {
          if (requestId) void opts.platform.llmAbort?.(requestId);
          finish(undefined);
        }, request.budgetMs);
      });
    },
    complete(profileId, messages, overrides, signal) {
      const profile = profiles.find((item) => item.id === profileId);
      if (!profile?.model) return Promise.reject(new Error(t("ai.configureFirstError")));
      return new Promise<string>((resolve, reject) => {
        if (signal?.aborted) { reject(signal.reason); return; }
        const requestId = streamProfile(profile, messages, {
          onDelta: () => {},
          onDone: (full) => { signal?.removeEventListener("abort", abort); resolve(full); },
          onError: (error) => { signal?.removeEventListener("abort", abort); reject(new Error(error)); },
        }, overrides);
        const abort = () => {
          if (requestId) void opts.platform.llmAbort?.(requestId);
          reject(signal!.reason);
        };
        signal?.addEventListener("abort", abort, { once: true });
      });
    },
    abortRoom(roomId: string, accountId?: string) {
      const hostKey = roomHostKey(roomId, accountId);
      const requestId = roomAsksInFlight.get(hostKey) ?? roomAsksInFlight.get(roomId);
      if (requestId) void opts.platform.llmAbort?.(requestId);
    },
    reset() {
      loadGeneration++;
      roomAsksInFlight.clear();
      for (const id of activeStreams.keys()) void opts.platform.llmAbort?.(id);
      activeStreams.clear();
      streamingThreadId = "";
      streamingRequestId = "";
      vaultKey = "";
      vaultData = { threads: [], hostRooms: {} };
      profiles = [];
      embeddedMiniLlm = undefined;
      renderedMessages?.list.replaceChildren();
      renderedMessages = undefined;
      sidebarSignature = "";
    },
  };
}
