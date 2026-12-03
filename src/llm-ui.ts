import type { Connector, Conversation, Message } from "./connector";
import { format, safeHtml } from "./format";
import { confirmAction } from "./confirm-dialog";
import { getLocale, t } from "./i18n";
import { forkLlmThread, parseLlmVaultData, parseThinkBlocks, serializeLlmVaultData, type LlmMessage, type LlmThread, type LlmVaultData, type RoomAiHostConfig } from "./llm";
import type { LlmChatMessage, Platform, PublicLlmProfile } from "./platform";

type StreamTarget = {
  onDelta: (fullText: string, chunk: string) => void;
  onDone: (fullText: string, durationMs: number) => void;
  onError: (error: string) => void;
  buffer: string;
};

function getEndpointPreset(key: "hermes" | "ollama" | "lmstudio" | "custom") {
  if (key === "hermes") return { name: t("ai.presetHermes"), baseUrl: "https://openrouter.ai/api/v1", model: "nousresearch/hermes-3-llama-3.1-70b" };
  if (key === "ollama") return { name: t("ai.presetOllama"), baseUrl: "http://127.0.0.1:11434/v1", model: "" };
  if (key === "lmstudio") return { name: t("ai.presetLmStudioFull"), baseUrl: "http://127.0.0.1:1234/v1", model: "" };
  return { name: t("ai.presetCustom"), baseUrl: "", model: "" };
}

export type LlmController = {
  load(llmKey: string): Promise<void>;
  hasProfiles(): boolean;
  hasTranscriptionProfile(): boolean;
  profiles(): PublicLlmProfile[];
  threads(): LlmThread[];
  activeThreadId(): string | undefined;
  selectThread(id: string): void;
  openSettingsDialog(): void;
  renderSidebar(container: HTMLElement): void;
  renderWorkspace(): void;
  openWithContext(title: string, prompt: string): Promise<void>;
  runQuickAssist(prompt: string, onUpdate: (text: string, done: boolean, error?: string) => void): Promise<void>;
  transcribeAudio(bytes: Uint8Array, mime: string, name: string): Promise<string | undefined>;
  getRoomHostConfig(roomId: string): RoomAiHostConfig | undefined;
  setRoomHostConfig(roomId: string, config: RoomAiHostConfig): Promise<void>;
  handleRoomHostTrigger(room: Conversation, triggerMsg: Message, owner: Connector): Promise<void>;
  reset(): void;
};

export function createLlmController(opts: {
  platform: Platform;
  decorateCode: (parent: HTMLElement) => void;
  switchToAiView: () => void;
  shareToRoom: (text: string) => Promise<void>;
  status: (message: string) => void;
}): LlmController {
  let vaultKey = "";
  let vaultData: LlmVaultData = { threads: [], hostRooms: {} };
  let profiles: PublicLlmProfile[] = [];
  let streamingThreadId = "";
  let streamingRequestId = "";
  let renderedMessages: { list: HTMLElement; threadId: string; locale: string; entries: LlmMessage[] } | undefined;
  const activeStreams = new Map<string, StreamTarget>();
  let loadGeneration = 0;
  const processedHostEvents = new Set<string>();
  const lastRoomHostTrigger = new Map<string, number>();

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
    let thread = vaultData.threads.find((t) => t.id === vaultData.activeThreadId) ?? vaultData.threads[0];
    if (!thread && profiles.length) {
      thread = {
        id: crypto.randomUUID(),
        title: t("ai.newChat"),
        profileId: vaultData.activeProfileId || profiles[0].id,
        updatedAt: Date.now(),
        messages: [],
      };
      vaultData.threads.unshift(thread);
      vaultData.activeThreadId = thread.id;
    }
    return thread;
  };

  const resolveProfile = (preferredId?: string): PublicLlmProfile | undefined => {
    return profiles.find((p) => p.id === preferredId) ??
      profiles.find((p) => p.id === vaultData.activeProfileId) ??
      profiles[0];
  };

  const streamProfile = (
    profile: PublicLlmProfile,
    messages: LlmChatMessage[],
    callbacks: Omit<StreamTarget, "buffer">,
    overrides?: { maxTokens?: number },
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
      messages,
      temperature: profile.temperature,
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
      opts.status(t("ai.configureFirstError"));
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
    const statusEl = document.getElementById("llm-settings-status")!;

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
      modelSelect.hidden = true;
    };

    const renderProfileList = () => {
      listEl.replaceChildren(...profiles.map((p) => {
        const li = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = `${p.name} · ${p.model || t("ai.noModelLabel")}`;
        const actions = document.createElement("div");
        actions.className = "member-actions";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.textContent = t("common.edit");
        edit.onclick = () => fillForm(p);
        const del = document.createElement("button");
        del.type = "button";
        del.className = "danger";
        del.textContent = t("common.delete");
        del.onclick = async () => {
          if (!opts.platform.llmDeleteProfile) return;
          profiles = await opts.platform.llmDeleteProfile(p.id);
          if (editingProfileId === p.id) fillForm();
          renderProfileList();
          renderWorkspace();
        };
        actions.append(edit, del);
        li.append(label, actions);
        return li;
      }));
    };

    for (const btn of dialog.querySelectorAll<HTMLButtonElement>("[data-llm-preset]")) {
      btn.onclick = () => {
        const key = btn.dataset.llmPreset as "hermes" | "ollama" | "lmstudio" | "custom";
        const preset = getEndpointPreset(key);
        fillForm();
        nameInput.value = preset.name;
        urlInput.value = preset.baseUrl;
        modelInput.value = preset.model;
        statusEl.textContent = t("ai.presetApplied", { name: preset.name });
      };
    }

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
      profiles = await opts.platform.llmSaveProfile({
        id: editingProfileId,
        name: nameInput.value,
        baseUrl: urlInput.value,
        clearApiKey: true,
        model: modelInput.value,
        transcriptionModel: whisperInput.value,
        systemPrompt: sysInput.value,
        temperature: Number(tempInput.value) || 0.7,
        maxTokens: Number(maxTokensInput.value) || 2048,
      });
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
        profiles = await opts.platform.llmSaveProfile({
          id: editingProfileId || undefined,
          name: nameInput.value.trim() || t("ai.defaultEndpointName"),
          baseUrl: urlInput.value.trim(),
          apiKey: keyInput.value.trim() || undefined,
          model: modelInput.value.trim(),
          transcriptionModel: whisperInput.value.trim(),
          systemPrompt: sysInput.value.trim(),
          temperature: Number(tempInput.value) || 0.7,
          maxTokens: Number(maxTokensInput.value) || 2048,
        });
        const saved = profiles.at(-1);
        if (saved && !vaultData.activeProfileId) vaultData.activeProfileId = saved.id;
        fillForm(saved && !editingProfileId ? saved : profiles.find((p) => p.id === editingProfileId));
        renderProfileList();
        await persistVault();
        renderWorkspace();
        statusEl.textContent = t("ai.endpointSaved");
      } catch (err) {
        statusEl.textContent = err instanceof Error ? err.message : t("ai.endpointSaveFailed");
      }
    };

    statusEl.textContent = "";
    renderProfileList();
    fillForm(resolveProfile());
    dialog.showModal();
  };

  const renderSidebar = (container: HTMLElement) => {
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
    const profileOptions = profiles.length
      ? profiles.map((p) => ({ value: p.id, label: `${p.name} · ${p.model || "?"}` }))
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

    if (!profiles.length) {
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
          body.innerHTML = parsed.answer ? safeHtml(format(parsed.answer)) : (parsed.thinking ? "" : "…");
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
    hasProfiles: () => profiles.length > 0 && profiles.some((p) => Boolean(p.model)),
    hasTranscriptionProfile: () => Boolean(resolveProfile()?.transcriptionModel),
    profiles: () => profiles.slice(),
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
      const profile = resolveProfile();
      if (!profile || !opts.platform.llmTranscribe) {
        throw new Error(t("ai.configureTranscribeError"));
      }
      const { hostname, origin } = new URL(profile.baseUrl);
      if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname) &&
          !await confirmAction(t("ai.confirmExternalTranscription", { origin }))) return;
      const res = await opts.platform.llmTranscribe({
        profileId: profile.id,
        audioBytes: bytes,
        mimeType: mime,
        fileName: name,
      });
      return res.text;
    },
    getRoomHostConfig: (roomId: string) => vaultData.hostRooms[roomId],
    async setRoomHostConfig(roomId: string, config: RoomAiHostConfig) {
      vaultData.hostRooms[roomId] = config;
      await persistVault();
    },
    async handleRoomHostTrigger(room: Conversation, triggerMsg: Message, owner: Connector) {
      const cfg = vaultData.hostRooms[room.id];
      if (!cfg?.enabled || !room.canSend || room.unencrypted) return;
      if (triggerMsg.sender === owner.account || triggerMsg.missingKeys || triggerMsg.encrypted === false) return;
      if (owner.ignoredUsers?.().includes(triggerMsg.sender)) return;
      if (processedHostEvents.has(triggerMsg.id)) return;
      const body = triggerMsg.body.trim();
      const match = /^(?:@(?:ki|ai)\b:?|\/(?:ki|ai)\b)\s*([\s\S]+)$/iu.exec(body);
      if (!match) return;
      const now = Date.now();
      const last = lastRoomHostTrigger.get(room.id) ?? 0;
      if (now - last < (cfg.cooldownSec || 5) * 1000) return;
      const profile = resolveProfile(cfg.profileId);
      if (!profile || !profile.model) return;
      processedHostEvents.add(triggerMsg.id);
      lastRoomHostTrigger.delete(room.id);
      lastRoomHostTrigger.set(room.id, now);
      if (lastRoomHostTrigger.size > 400) lastRoomHostTrigger.delete(lastRoomHostTrigger.keys().next().value!);
      if (processedHostEvents.size > 400) processedHostEvents.delete(processedHostEvents.values().next().value!);

      const recentContext = room.messages
        .filter((m) => !m.missingKeys && m.body.trim() && m.id !== triggerMsg.id)
        .slice(-10)
        .map((m) => `${m.senderName || m.sender}: ${m.body.trim().slice(0, 500)}`)
        .join("\n");
      const messages: LlmChatMessage[] = [
        {
          role: "system",
          content: (profile.systemPrompt ? profile.systemPrompt + "\n\n" : "") + t("ai.roomAssistantSystemPrompt"),
        },
        {
          role: "user",
          content: (recentContext ? t("ai.roomAssistantContextPrefix", { context: recentContext }) : "") +
            t("ai.roomAssistantQuestionPrefix", {
              sender: triggerMsg.senderName || triggerMsg.sender,
              question: match[1].trim(),
            }),
        },
      ];
      await new Promise<void>((resolve) => {
        streamProfile(profile, messages, {
          onDelta: () => {},
          onDone: (full) => {
            const answer = (parseThinkBlocks(full).answer || full).trim().slice(0, 12_000);
            const payload = `**🤖 ${profile.name} (${profile.model}):**\n\n${answer}`;
            void owner.send({
              id: crypto.randomUUID(),
              room: room.id,
              text: payload,
              markdown: true,
              asFile: false,
              replyTo: triggerMsg.id,
            }, async () => {}).finally(resolve);
          },
          onError: () => resolve(),
        }, { maxTokens: Math.min(profile.maxTokens, 1536) });
      });
    },
    reset() {
      loadGeneration++;
      processedHostEvents.clear();
      lastRoomHostTrigger.clear();
      for (const id of activeStreams.keys()) void opts.platform.llmAbort?.(id);
      activeStreams.clear();
      streamingThreadId = "";
      streamingRequestId = "";
      vaultKey = "";
      vaultData = { threads: [], hostRooms: {} };
      profiles = [];
      renderedMessages?.list.replaceChildren();
      renderedMessages = undefined;
    },
  };
}
