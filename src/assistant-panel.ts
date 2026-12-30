import type { ToastKind } from "./toast";
import type { Conversation } from "./connector";
import { format } from "./format";
import { t } from "./i18n";
import { setKoalaState, upgradeKoala } from "./koala";
import { isLocalEndpoint, type AssistantContextScope, type RoomTranscriptLine } from "./llm";
import type { AssistantContextInfo, LlmController } from "./llm-ui";
import type { DiscoveredLlmEndpoint } from "./platform";
import type { MuteSensitivity, SemanticIndex, SmartFeature } from "./semantic-index";

/**
 * Personal AI panel on the right of a chat. Questions come only from the owner (composer "@ki"/"@alias",
 * this panel, or "Summarize"); answers stay here until the owner moves them into the draft or sends
 * them, which makes them ordinary messages of the owner. Nothing in the room can start a request.
 */

type Entry = {
  id: string;
  question: string;
  title?: string;
  profileName: string;
  answer: string;
  done: boolean;
  error?: string;
  context?: string;
};

export type AssistantPanelDeps = {
  llm: () => LlmController;
  semantic: () => SemanticIndex | undefined;
  selected: () => Conversation | undefined;
  roomKey: (room: Conversation) => string;
  transcript: (room: Conversation) => RoomTranscriptLine[];
  related: (room: Conversation, question: string) => Promise<RoomTranscriptLine[]>;
  /** Puts text into the composer; appends when a draft already exists. */
  insertDraft: (text: string) => void;
  /** Sends text as the owner's message; resolves false when the composer is busy or the room is read-only. */
  sendText: (text: string) => Promise<boolean>;
  copy: (text: string) => Promise<void>;
  decorateCode: (parent: HTMLElement) => void;
  status: (message: string, kind?: ToastKind) => void;
  onToggle: (open: boolean) => void;
  openMiniLlmSettings?: () => void;
  openManualSettings?: () => void;
};

const maxEntriesPerRoom = 20;

export function createAssistantPanel(deps: AssistantPanelDeps) {
  const entries = new Map<string, Entry[]>();
  /** Entries already on screen; only new ones get the enter animation. */
  const shown = new Set<string>();
  const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  let generation = 0;
  let discoveryState: {
    scanning: boolean;
    items: DiscoveredLlmEndpoint[];
    pendingQuestion?: string;
    roomKey?: string;
  } | undefined;

  const panel = () => byId("ai-panel");
  const isOpen = () => !panel().hidden;

  const roomEntries = (room: Conversation) => {
    const key = deps.roomKey(room);
    let list = entries.get(key);
    if (!list) entries.set(key, list = []);
    return list;
  };

  const describeContext = (info: AssistantContextInfo) => {
    const target = info.local ? t("assistant.targetLocal", { origin: info.origin }) : t("assistant.targetRemote", { origin: info.origin });
    const lines = info.relatedCount
      ? t("assistant.contextWithRelated", { recent: info.recentCount, related: info.relatedCount })
      : info.recentCount ? t("assistant.contextRecent", { count: info.recentCount }) : t("assistant.contextNone");
    return `${lines} · ${t("assistant.contextChars", { chars: info.chars.toLocaleString() })} → ${target}`;
  };

  const shareText = (entry: Entry) => {
    const answer = entry.answer.trim();
    return deps.llm().labelShared() ? `${t("assistant.sharedPrefix", { name: entry.profileName })}\n\n${answer}` : answer;
  };

  const renderSettings = (room: Conversation) => {
    const llm = deps.llm();
    const profiles = (llm.allProfiles ? llm.allProfiles() : llm.profiles()).filter((p) => p.model);
    const select = byId<HTMLSelectElement>("ai-panel-profile");
    const current = llm.roomProfile(room.id, room.accountId);
    select.replaceChildren(...profiles.map((p) => new Option(
      [p.name, p.alias ? `@${p.alias}` : "", isLocalEndpoint(p.baseUrl) ? t("ai.localBadge") : ""].filter(Boolean).join(" · "), p.id)));
    if (current) select.value = current.id;
    select.onchange = () => { void llm.setRoomProfile(room.id, select.value, room.accountId).then(render); };

    const fastSelect = document.getElementById("ai-panel-fast-profile") as HTMLSelectElement | null;
    if (fastSelect) {
      const localModels = llm.profiles().filter((p) => p.model && isLocalEndpoint(p.baseUrl) && p.kind !== "agent");
      const embedded = llm.embeddedMiniLlm?.();
      const configuredFast = llm.fastProfileId?.() ?? "";
      fastSelect.replaceChildren(
        new Option(t("smart.fastModelAuto"), ""),
        new Option(t("smart.fastModelOff"), "none"),
        ...(embedded?.installed ? [new Option(t("extensions.miniLlmEmbeddedOption", { model: embedded.modelName || "Qwen3-1.7B" }), "__embedded_mini_llm__")] : []),
        ...localModels.map((p) => new Option(`${p.name} · ${p.model}`, p.id)),
      );
      fastSelect.value = configuredFast === "none" ? "none" : (configuredFast || "");
      fastSelect.disabled = !localModels.length && !embedded?.installed;
      fastSelect.onchange = () => { void llm.setFastProfile(fastSelect.value).then(render); };
    }
    const probeBtn = document.getElementById("ai-panel-probe-fast") as HTMLButtonElement | null;
    const unloadBtn = document.getElementById("ai-panel-unload-fast") as HTMLButtonElement | null;
    const probeStatus = document.getElementById("ai-panel-probe-status");
    if (unloadBtn) {
      const activeFast = llm.fastProfile();
      unloadBtn.hidden = !activeFast;
      unloadBtn.onclick = () => {
        for (const ch of ["smart-reply", "live-chips", "rewrite", "digest", "ghost", "translate", "ocr"]) llm.abortQuick?.(ch);
        void llm.stopEmbeddedMiniLlm?.();
        if (probeStatus) probeStatus.textContent = t("smart.fastModelUnloaded");
      };
    }
    if (probeBtn && probeStatus) {
      const activeFast = llm.fastProfile();
      probeBtn.disabled = !activeFast;
      probeBtn.onclick = async () => {
        if (!activeFast) return;
        probeBtn.disabled = true;
        probeStatus.textContent = t("smart.fastModelProbing");
        const res = await llm.probeProfile(activeFast.id).catch((err) => ({
          ok: false, local: false, latencyMs: 0, jsonOk: false, fastEnough: false,
          error: err instanceof Error ? err.message : String(err),
        }));
        probeStatus.textContent = res.ok
          ? t("smart.fastModelProbeOk", {
            ms: res.latencyMs,
            json: t(res.jsonOk ? "smart.fastModelJsonOk" : "smart.fastModelJsonWarn"),
            speed: t(res.fastEnough ? "smart.fastModelProbeFast" : "smart.fastModelProbeSlow"),
          })
          : t("smart.fastModelProbeFail", { error: res.error ?? "—" });
        probeBtn.disabled = false;
      };
    }
    const ghostBox = document.getElementById("ai-panel-ghost-toggle") as HTMLInputElement | null;
    if (ghostBox) {
      ghostBox.checked = llm.ghostTextEnabled();
      ghostBox.disabled = !llm.fastProfile();
      ghostBox.onchange = () => { void llm.setGhostTextEnabled(ghostBox.checked); };
    }

    const scope = byId<HTMLSelectElement>("ai-panel-scope");
    scope.value = llm.contextScope();
    scope.onchange = () => { void llm.setContextScope(scope.value as AssistantContextScope).then(render); };

    const privacy = byId("ai-panel-privacy");
    if (!current) privacy.textContent = t("assistant.noProfile");
    else {
      const local = isLocalEndpoint(current.baseUrl);
      const origin = new URL(current.baseUrl).origin;
      privacy.textContent = [
        local ? t("assistant.privacyLocal") : llm.roomConsents(room.id, room.accountId).includes(origin)
          ? t("assistant.privacyRemoteAllowed", { origin }) : t("assistant.privacyRemoteAsk", { origin }),
        current.kind === "agent" ? t("assistant.privacyAgent") : "",
        t("assistant.privacyTrigger", { aliases: ["@ki", ...llm.aliases().map((alias) => `@${alias}`)].join(", ") }),
      ].filter(Boolean).join(" ");
    }

    const label = byId<HTMLInputElement>("ai-panel-label-shared");
    label.checked = llm.labelShared();
    label.onchange = () => { void llm.setLabelShared(label.checked); };

    const semantic = deps.semantic();
    const embedding = llm.embeddingProfile();
    const toggle = byId<HTMLInputElement>("ai-panel-semantic-toggle");
    const semanticStatus = byId("ai-panel-semantic-status");
    const enabled = Boolean(semantic?.isEnabled(room.id, room.accountId));
    toggle.checked = enabled;
    toggle.disabled = !semantic || (!embedding && !enabled);
    semanticStatus.textContent = !semantic ? t("assistant.semanticUnavailable")
      : !embedding ? t("assistant.semanticNeedsProfile")
      : semantic.error && enabled ? t("assistant.semanticError", { error: semantic.error })
      : enabled ? t(semantic.busy ? "assistant.semanticIndexing" : "assistant.semanticReady", {
        count: semantic.count(room.id, room.accountId), name: embedding.name, model: embedding.embeddingModel,
      })
      : t("assistant.semanticOff", { name: embedding.name, model: embedding.embeddingModel });
    const embedded = llm.embeddedMiniLlm?.();
    const installEmbBtnId = "ai-panel-install-embedding";
    let installEmbBtn = document.getElementById(installEmbBtnId) as HTMLButtonElement | null;
    if (!embedding && embedded?.installed && embedded.hasEmbeddingModel && !embedded.embeddingInstalled && deps.openMiniLlmSettings) {
      if (!installEmbBtn) {
        installEmbBtn = document.createElement("button");
        installEmbBtn.id = installEmbBtnId;
        installEmbBtn.type = "button";
        installEmbBtn.className = "primary";
        const mb = Math.round((embedded.embeddingSize ?? 0) / 1_000_000);
        installEmbBtn.textContent = mb > 0 ? t("auditUi.embeddingEnableSize", { mb }) : t("auditUi.embeddingEnable");
        installEmbBtn.onclick = () => deps.openMiniLlmSettings?.();
        semanticStatus.insertAdjacentElement("afterend", installEmbBtn);
      }
      installEmbBtn.hidden = false;
    } else if (installEmbBtn) {
      installEmbBtn.hidden = true;
    }
    toggle.onchange = () => {
      if (!semantic) return;
      semantic.setEnabled(room.id, room.accountId, toggle.checked);
      if (toggle.checked) semantic.ingest([room]);
      deps.status(toggle.checked ? t("assistant.semanticEnabled") : t("assistant.semanticDisabled"));
      render();
    };

    // Local helpers on top of the chat's vectors; "suggest" works independently with a local fast model.
    const smart = byId<HTMLFieldSetElement>("ai-panel-smart");
    const hasFast = Boolean(llm.fastProfile());
    smart.disabled = !semantic && !hasFast;
    for (const box of smart.querySelectorAll<HTMLInputElement>("[data-smart-feature]")) {
      const feature = box.dataset.smartFeature as SmartFeature;
      if (feature === "suggest") {
        box.disabled = !hasFast;
        box.checked = hasFast && (semantic ? semantic.featureEnabled(room.id, room.accountId, feature) : true);
      } else {
        box.disabled = !semantic || !enabled;
        box.checked = Boolean(semantic?.featureEnabled(room.id, room.accountId, feature));
      }
      box.onchange = () => semantic?.setFeature(room.id, room.accountId, feature, box.checked);
    }
    const fastNow = llm.fastProfile();
    byId("ai-panel-suggest-hint").textContent = fastNow
      ? t("smart.suggestHint", { name: fastNow.name }) : t("smart.suggestNeedsLocal");
    const topicsBox = byId<HTMLFieldSetElement>("ai-panel-topics");
    topicsBox.disabled = !semantic || !embedding;
    byId("ai-panel-topic-list").replaceChildren(...(semantic?.mutedTopics() ?? []).map((label) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "topic-chip";
      chip.textContent = `${label} ×`;
      chip.setAttribute("aria-label", t("smart.topicsRemove", { label }));
      chip.onclick = () => semantic?.removeMutedTopic(label);
      return chip;
    }));
    const sensitivity = byId<HTMLSelectElement>("ai-panel-topic-sensitivity");
    sensitivity.value = semantic?.muteSensitivity() ?? "medium";
    sensitivity.onchange = () => semantic?.setMuteSensitivity(sensitivity.value as MuteSensitivity);
    byId<HTMLFormElement>("ai-panel-topic-form").onsubmit = async (event) => {
      event.preventDefault();
      const input = byId<HTMLInputElement>("ai-panel-topic-input");
      const label = input.value.trim();
      if (!label || !semantic) return;
      const added = await semantic.addMutedTopic(label).catch(() => false);
      deps.status(added ? t("smart.topicsAdded", { label }) : t("smart.topicsAddFailed"), added ? "success" : "error");
      if (added) input.value = "";
    };

    const consents = byId("ai-panel-consents");
    consents.replaceChildren(...llm.roomConsents(room.id, room.accountId).map((origin) => {
      const row = document.createElement("div");
      row.className = "ai-panel-consent";
      const text = document.createElement("span");
      text.textContent = t("panels.roomAiHostConsent", { origin });
      const revoke = document.createElement("button");
      revoke.type = "button";
      revoke.className = "danger";
      revoke.textContent = t("panels.roomAiHostRevoke");
      revoke.onclick = () => { void llm.revokeRoomConsent(room.id, origin, room.accountId).then(render); };
      row.append(text, revoke);
      return row;
    }));
  };

  const buildDiscoveryCard = (room: Conversation) => {
    const llm = deps.llm();
    const card = document.createElement("article");
    card.className = "ai-panel-entry ai-panel-discover";
    const title = document.createElement("p");
    title.className = "ai-panel-question";
    title.textContent = t("ai.discoverTitle");
    const activeDiscovery = discoveryState?.roomKey === deps.roomKey(room);
    const statusLine = document.createElement("p");
    statusLine.className = "setting-hint";
    statusLine.textContent = activeDiscovery && discoveryState?.scanning
      ? t("ai.discoverScanning")
      : activeDiscovery && discoveryState?.items.length
        ? t("ai.discoverFound", { count: discoveryState.items.length })
        : t("ai.discoverNone");
    card.append(title, statusLine);

    if (activeDiscovery && discoveryState?.items.length) {
      const list = document.createElement("ul");
      list.className = "snippet-list";
      for (const item of discoveryState.items) {
        const li = document.createElement("li");
        li.className = "llm-discover-item";
        const info = document.createElement("div");
        info.className = "llm-discover-info";
        const name = document.createElement("strong");
        name.textContent = [item.name, item.kind === "agent" ? t("ai.kindAgent") : "", t("ai.localBadge")].filter(Boolean).join(" · ");
        const meta = document.createElement("span");
        meta.className = "setting-hint";
        meta.textContent = [item.baseUrl, item.recommendedModel || item.models[0] || t("ai.noModelLabel")].filter(Boolean).join(" · ");
        info.append(name, meta);

        const actions = document.createElement("div");
        actions.className = "member-actions";
        if (llm.isDiscoveredConfigured(item)) {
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
              deps.status(t("ai.discoverNeedsKey"), "error");
              return;
            }
            setupBtn.disabled = true;
            try {
              const saved = await llm.setupDiscovered(item, keyField?.value);
              if (saved) {
                const pending = discoveryState?.roomKey === deps.roomKey(room) ? discoveryState.pendingQuestion : undefined;
                discoveryState = undefined;
                deps.status(t("ai.discoverAdded", { name: saved.name }), "success");
                if (pending) void ask(room, pending, { profileId: saved.id });
                else render();
              }
            } finally {
              setupBtn.disabled = false;
            }
          };
          actions.append(setupBtn);
        }
        li.append(info, actions);
        list.append(li);
      }
      card.append(list);
    }

    const actions = document.createElement("div");
    actions.className = "ai-panel-actions";
    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.textContent = t("ai.discoverRefresh");
    refreshBtn.disabled = Boolean(discoveryState?.scanning);
    refreshBtn.onclick = () => { void scanAndShow(room, discoveryState?.pendingQuestion); };
    actions.append(refreshBtn);
    if (deps.openMiniLlmSettings) {
      const miniBtn = document.createElement("button");
      miniBtn.type = "button";
      miniBtn.className = "primary";
      miniBtn.textContent = t("ai.discoverMiniLlm");
      miniBtn.onclick = deps.openMiniLlmSettings;
      actions.append(miniBtn);
    }
    if (deps.openManualSettings) {
      const manualBtn = document.createElement("button");
      manualBtn.type = "button";
      manualBtn.textContent = t("ai.discoverManual");
      manualBtn.onclick = deps.openManualSettings;
      actions.append(manualBtn);
    }
    card.append(actions);
    return card;
  };

  const scanAndShow = async (room: Conversation, pendingQuestion?: string, preloaded?: DiscoveredLlmEndpoint[]) => {
    const runGeneration = generation;
    const key = deps.roomKey(room);
    if (preloaded) {
      discoveryState = { scanning: false, items: preloaded, pendingQuestion, roomKey: key };
      open();
      return;
    }
    discoveryState = { scanning: true, items: [], pendingQuestion, roomKey: key };
    open();
    const found = await deps.llm().discoverLocal().catch(() => []);
    if (runGeneration !== generation) return;
    discoveryState = { scanning: false, items: found, pendingQuestion, roomKey: key };
    if (deps.selected()?.id === room.id) render();
  };

  const renderEntries = (room: Conversation) => {
    const list = byId("ai-panel-entries");
    const items = roomEntries(room);
    const activeDiscovery = discoveryState?.roomKey === deps.roomKey(room);
    const showDiscoveryCard = activeDiscovery || (!items.length && !deps.llm().hasProfiles());
    if (!items.length && !showDiscoveryCard) {
      const empty = document.createElement("p");
      empty.className = "setting-hint";
      empty.textContent = t("assistant.empty");
      list.replaceChildren(empty);
      return;
    }
    const canSend = Boolean(room.canSend);
    const nodes: HTMLElement[] = items.map((entry) => {
      const card = document.createElement("article");
      card.className = "ai-panel-entry";
      card.dataset.entry = entry.id;
      if (!shown.has(entry.id)) {
        shown.add(entry.id);
        card.classList.add("entering");
      }
      const question = document.createElement("p");
      question.className = "ai-panel-question";
      question.textContent = entry.title ?? entry.question;
      const meta = document.createElement("p");
      meta.className = "ai-panel-meta";
      meta.textContent = [entry.profileName, entry.context].filter(Boolean).join(" · ");
      const body = document.createElement("div");
      body.className = "ai-panel-answer message-body formatted";
      if (entry.error) body.textContent = entry.error;
      else if (!entry.answer) body.textContent = t("panels.aiSummaryRunning");
      else {
        body.innerHTML = format(entry.answer);
        deps.decorateCode(body);
      }
      card.append(question, meta, body);
      if (entry.done && !entry.error && entry.answer.trim()) {
        const actions = document.createElement("div");
        actions.className = "ai-panel-actions";
        const toDraft = document.createElement("button");
        toDraft.type = "button";
        toDraft.className = "primary";
        toDraft.textContent = t("assistant.toDraft");
        toDraft.disabled = !canSend;
        toDraft.onclick = () => deps.insertDraft(shareText(entry));
        const send = document.createElement("button");
        send.type = "button";
        send.textContent = t("assistant.send");
        send.disabled = !canSend;
        send.onclick = async () => {
          send.disabled = true;
          if (await deps.sendText(shareText(entry))) deps.status(t("ai.assistantShared"), "success");
          else send.disabled = false;
        };
        const copy = document.createElement("button");
        copy.type = "button";
        copy.textContent = t("common.copy");
        copy.onclick = () => { void deps.copy(entry.answer.trim()).then(() => deps.status(t("assistant.copied"), "success")); };
        actions.append(toDraft, send, copy);
        card.append(actions);
      }
      return card;
    });
    if (showDiscoveryCard) nodes.push(buildDiscoveryCard(room));
    list.replaceChildren(...nodes);
    list.scrollTop = list.scrollHeight;
  };

  let renderFrame: number | undefined;
  const schedulePanelRender = () => {
    if (renderFrame !== undefined) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = undefined;
      render();
    });
  };
  function render() {
    const room = deps.selected();
    if (!isOpen() || !room) return;
    renderSettings(room);
    const items = roomEntries(room);
    const list = byId("ai-panel-entries");
    const last = items[items.length - 1];
    if (last && !last.done && list.children.length === items.length) {
      const card = list.lastElementChild as HTMLElement | null;
      if (card?.dataset.entry === last.id) {
        const body = card.querySelector<HTMLElement>(".ai-panel-answer");
        if (body) {
          if (last.error) body.textContent = last.error;
          else if (!last.answer) body.textContent = t("panels.aiSummaryRunning");
          else {
            body.innerHTML = format(last.answer);
            deps.decorateCode(body);
          }
          list.scrollTop = list.scrollHeight;
          const busy = items.some((entry) => !entry.done);
          byId("ai-panel-stop").hidden = !busy;
          byId("ai-panel-ask").hidden = busy;
          return;
        }
      }
    }
    renderEntries(room);
    const busy = items.some((entry) => !entry.done);
    byId("ai-panel-stop").hidden = !busy;
    byId("ai-panel-ask").hidden = busy;
    byId("toggle-ai-panel").setAttribute("aria-expanded", "true");
  }

  const open = () => {
    if (!deps.selected()) return;
    panel().hidden = false;
    setPanelKoala("idle");
    deps.onToggle(true);
    render();
  };

  const close = () => {
    panel().hidden = true;
    byId("toggle-ai-panel").setAttribute("aria-expanded", "false");
    deps.onToggle(false);
  };

  const setPanelKoala = (state: "idle" | "speaking" | "happy" | "no") => {
    const el = document.getElementById("ai-panel-koala");
    if (!el) return;
    upgradeKoala(el);
    setKoalaState(el, state);
  };

  /** `transcript` replaces the room history (e.g. only a message and what led up to it) and disables older matches. */
  const ask = async (room: Conversation, question: string, options: { profileId?: string; title?: string; transcript?: RoomTranscriptLine[] } = {}) => {
    const llm = deps.llm();
    const profile = options.profileId ? llm.profiles().find((p) => p.id === options.profileId) : llm.roomProfile(room.id);
    const list = roomEntries(room);
    const entry: Entry = {
      id: crypto.randomUUID(), question, title: options.title, profileName: profile?.name ?? t("common.aiShort"), answer: "", done: false,
    };
    list.push(entry);
    if (list.length > maxEntriesPerRoom) list.splice(0, list.length - maxEntriesPerRoom);
    open();
    setPanelKoala("speaking");
    const runGeneration = generation;
    const related = !options.transcript && llm.contextScope() === "related" ? await deps.related(room, question).catch(() => []) : [];
    if (runGeneration !== generation) return;
    const started = await llm.askRoom({
      roomId: room.id, accountId: room.accountId, roomName: room.name, question, transcript: options.transcript ?? deps.transcript(room), related, profileId: options.profileId,
    }, (text, done, error) => {
      if (runGeneration !== generation) return;
      entry.answer = text;
      entry.done = done;
      if (error) entry.error = error;
      if (done) setPanelKoala(error ? "no" : "happy");
      else setPanelKoala("speaking");
      if (deps.selected()?.id === room.id) schedulePanelRender();
    }, (info) => {
      entry.profileName = info.profile.name;
      entry.context = describeContext(info);
      if (deps.selected()?.id === room.id) render();
    });
    if (!started && runGeneration === generation) {
      entry.done = true;
      setPanelKoala("no");
      if (!entry.error && !entry.answer) list.splice(list.indexOf(entry), 1);
      render();
    }
  };

  byId("toggle-ai-panel").onclick = () => (isOpen() ? close() : open());
  byId("close-ai-panel").onclick = close;
  byId<HTMLFormElement>("ai-panel-form").onsubmit = (event) => {
    event.preventDefault();
    const room = deps.selected();
    const input = byId<HTMLInputElement>("ai-panel-input");
    const question = input.value.trim();
    if (!room || !question) return;
    input.value = "";
    void ask(room, question);
  };
  byId("ai-panel-stop").onclick = () => {
    const room = deps.selected();
    if (room) deps.llm().abortRoom(room.id, room.accountId);
  };

  return {
    isOpen,
    open,
    close,
    ask,
    render,
    showDiscovery: scanAndShow,
    /** Hides the panel without touching other panels (room switch keeps per-room answers in memory). */
    hide() {
      panel().hidden = true;
      byId("toggle-ai-panel").setAttribute("aria-expanded", "false");
    },
    reset() {
      generation++;
      discoveryState = undefined;
      entries.clear();
      shown.clear();
      panel().hidden = true;
      byId("ai-panel-entries").replaceChildren();
    },
  };
}

export type AssistantPanel = ReturnType<typeof createAssistantPanel>;
