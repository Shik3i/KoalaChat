import catalog from "../extensions/catalog.json" with { type: "json" };
import { validateAssetPack, type ValidatedAssetPack } from "./asset-pack";
import type { ExtensionCapability, KoalaExtension } from "./extension-host";
import { onLocaleChange, t } from "./i18n";

/**
 * "Extensions & AI" settings page (redesign): card list with tabs and search on the left, detail on
 * the right with rights, origin and checksums. The existing controls for Whisper, OCR, snippets and
 * the AI workspace stay where they are bound (their ids are unchanged); this module only moves them
 * into the selected detail and mirrors their state on the cards.
 */

type Kind = "bundled" | "official";
type Tab = "installed" | "official" | "own";
type Fact = { label: string; value: string; mono?: boolean; title?: string };
type Card = {
  id: string;
  kind: Kind;
  icon: string;
  name: string;
  short: string;
  meta: string;
  description: string;
  rights: string[];
  facts: Fact[];
  installed: boolean;
  installing: boolean;
  progress?: number;
  /** Absent when the card has no switch (always available). */
  enabled?: boolean;
  switchDisabled?: boolean;
  toggle?(): void;
  install?(): void;
  docsUrl?: string;
};

type CatalogFile = { name: string; size: number; sha256: string };
type CatalogEntry = {
  id: string; version: string; platform?: string; repository?: string;
  runtime?: { name: string; url: string; size: number; sha256: string };
  files: CatalogFile[];
};

const svg = (body: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const icons: Record<string, string> = {
  "qr-code": svg('<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 14h2M14 18v2M18 18h2v2"/>'),
  whisper: svg('<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/>'),
  "mini-llm": svg('<rect x="4" y="6" width="16" height="12" rx="3"/><path d="M9 11h.01M15 11h.01M9 15h6M12 3v3"/>'),
  ocr: svg('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 9h8M8 12h8M8 15h5"/>'),
  snippets: svg('<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>'),
  ai: svg('<path d="M12 3c.4 3.6 2.4 5.6 6 6-3.6.4-5.6 2.4-6 6-.4-3.6-2.4-5.6-6-6 3.6-.4 5.6-2.4 6-6zM18.5 15c.2 1.7 1 2.5 2.5 2.7-1.5.2-2.3 1-2.5 2.6-.2-1.6-1-2.4-2.5-2.6 1.5-.2 2.3-1 2.5-2.7z"/>'),
  extension: svg('<path d="M9 4h4v2.5a1.5 1.5 0 0 0 3 0V4h3v5h-2.5a1.5 1.5 0 0 0 0 3H19v7h-5v-2.5a1.5 1.5 0 0 0-3 0V19H5v-6h2.5a1.5 1.5 0 0 0 0-3H5V4z"/>'),
  file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 17v-6M9.5 13.5 12 11l2.5 2.5"/>'),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
};

let liveEntries: CatalogEntry[] = (catalog as { extensions: CatalogEntry[] }).extensions;
let miniLlmCatalogEntry = (catalog as {
  miniLlm?: {
    id: string;
    version: string;
    platform: string;
    runtime: { name: string; url: string; size: number; sha256: string };
    modelUrl: string;
    model: { name: string; size: number; sha256: string };
    files: CatalogFile[];
  };
}).miniLlm;
const entry = (id: string) => liveEntries.find((item) => item.id === id);

/** Updates the rendered card catalog dynamically after a signed catalog update without reloading. */
export function updateExtensionCardCatalog(nextCatalog: Record<string, unknown>): void {
  const isMac = /mac/iu.test(navigator.platform || navigator.userAgent);
  if (Array.isArray(nextCatalog.extensions)) {
    const base = nextCatalog.extensions as CatalogEntry[];
    if (isMac && nextCatalog.macWhisper && typeof nextCatalog.macWhisper === "object") {
      const macW = nextCatalog.macWhisper as CatalogEntry;
      liveEntries = base.map((item) => item.id === "whisper" ? macW : item);
    } else {
      liveEntries = base;
    }
  }
  const nextMini = isMac && nextCatalog.macMiniLlm && typeof nextCatalog.macMiniLlm === "object"
    ? nextCatalog.macMiniLlm
    : nextCatalog.miniLlm;
  if (nextMini && typeof nextMini === "object") {
    miniLlmCatalogEntry = nextMini as typeof miniLlmCatalogEntry;
  }
}

const ownPacksStorageKey = "koalachat.ownAssetPacks.v1";
const activePackIdsKey = "koalachat.activeAssetPacks.v1";

function loadOwnPacks(): ValidatedAssetPack[] {
  try {
    const raw = JSON.parse(localStorage.getItem(ownPacksStorageKey) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const valid: ValidatedAssetPack[] = [];
    for (const item of raw) {
      const check = validateAssetPack(JSON.stringify(item));
      if (check.ok) valid.push(check.pack);
    }
    return valid;
  } catch { return []; }
}

function saveOwnPacks(packs: ValidatedAssetPack[]): void {
  try { localStorage.setItem(ownPacksStorageKey, JSON.stringify(packs)); } catch {}
}

function loadActivePackIds(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(activePackIdsKey) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : []);
  } catch { return new Set(); }
}

function saveActivePackIds(ids: Set<string>): void {
  try { localStorage.setItem(activePackIdsKey, JSON.stringify([...ids])); } catch {}
}

const appliedPackVars = new Set<string>();

/** Applies CSS token overrides from enabled declarative asset packs safely (allowlisted `--koala-*` only). */
export function applyActiveAssetPackTokens(): void {
  const packs = loadOwnPacks();
  const activeIds = loadActivePackIds();
  const root = document.documentElement;
  for (const attr of appliedPackVars) {
    root.style.removeProperty(attr);
  }
  appliedPackVars.clear();
  for (const attr of [...root.style]) {
    if (attr.startsWith("--koala-pack-")) root.style.removeProperty(attr);
  }
  for (const pack of packs) {
    if (!activeIds.has(pack.id) || !pack.variables) continue;
    for (const [k, v] of Object.entries(pack.variables)) {
      if (k.startsWith("--koala-")) {
        root.style.setProperty(k, v);
        appliedPackVars.add(k);
      }
    }
  }
}

function mib(bytes: number) {
  return t("extensions.sizeMib", { size: (bytes / 1_048_576).toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1 }) });
}

function hash(file: { name: string; sha256: string }): Fact {
  return { label: file.name, value: `${file.sha256.slice(0, 16)}…`, mono: true, title: file.sha256 };
}

function repositoryOf(url: string) {
  const match = /github(?:usercontent)?\.com\/([^/]+\/[^/]+)/u.exec(url);
  return match?.[1] ?? new URL(url).host;
}

function rightLabels(capabilities: readonly ExtensionCapability[] | undefined) {
  return (capabilities ?? []).map((capability) => t(`extensions.rights.${capability}`));
}

export type ExtensionCardOptions = {
  bundled: readonly KoalaExtension[];
  isEnabled(id: string): boolean;
  setEnabled(id: string, enabled: boolean): void;
  openLink(url: string): void;
  signal?: AbortSignal;
};

export function bindExtensionCards(options: ExtensionCardOptions) {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const list = get("ext-cards");
  const details = get("ext-details");
  const search = get<HTMLInputElement>("ext-search");
  const own = get("ext-own");
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-ext-tab]"));
  let tab: Tab = "installed";
  let selected = "";

  /** Native controls of a downloadable extension (bound in whisper-tools / ocr-tools). */
  function packageState(id: "whisper" | "ocr") {
    const root = get(`${id}-extension`);
    if (root.hidden) return undefined;
    const toggle = get<HTMLButtonElement>(`${id}-toggle`);
    const install = get<HTMLButtonElement>(`${id}-install`);
    const progress = get<HTMLProgressElement>(`${id}-download-progress`);
    const cancel = get<HTMLButtonElement>(`${id}-cancel-install`);
    const installed = !toggle.hidden;
    return {
      installed,
      installing: !cancel.hidden || !progress.hidden,
      progress: progress.hasAttribute("value") && progress.max ? progress.value / progress.max : undefined,
      enabled: installed ? !get(`${id}-workbench`).hidden : undefined,
      supported: !install.hidden || installed,
      toggle: () => toggle.click(),
      install: install.hidden ? undefined : () => install.click(),
    };
  }

  function cards(): Card[] {
    const result: Card[] = options.bundled.map((extension) => {
      const hooks = [
        extension.messageActions?.length ? t("extensions.hooks.messageMenu") : "",
        extension.pasteHandlers?.length ? t("extensions.hooks.paste") : "",
        extension.commands?.length ? t("extensions.hooks.palette") : "",
        extension.composerActions?.length ? `Composer (${extension.composerActions.length})` : "",
      ].filter(Boolean);
      return {
        id: extension.id, kind: "bundled", icon: icons[extension.id] ?? icons.extension,
        name: extension.name(), short: extension.summary?.() ?? extension.description(),
        meta: t("extensions.kindBundled"), description: extension.description(),
        rights: rightLabels(extension.capabilities),
        facts: [
          { label: t("extensions.facts.source"), value: t("extensions.facts.included") },
          ...(hooks.length ? [{ label: t("extensions.facts.hooks"), value: hooks.join(", ") }] : []),
          { label: t("extensions.facts.processing"), value: t("extensions.facts.local") },
        ],
        installed: true, installing: false,
        enabled: options.isEnabled(extension.id),
        toggle: () => { options.setEnabled(extension.id, !options.isEnabled(extension.id)); render(); },
        docsUrl: extension.docsUrl,
      };
    });
    const isMac = /mac/iu.test(navigator.platform || navigator.userAgent);
    const platformLabel = isMac ? "macOS" : t("extensions.platformWindows");
    const whisper = packageState("whisper");
    const whisperEntry = entry("whisper");
    if (whisper && whisperEntry) {
      const model = whisperEntry.files.find((file) => file.name.endsWith(".bin"));
      const runtime = whisperEntry.runtime;
      result.push({
        id: "whisper", kind: "official", icon: icons.whisper, name: "Whisper",
        short: t("extensions.cards.whisper.short"), description: t("extensions.cards.whisper.description"),
        meta: [t("extensions.kindOfficial"), t("extensions.version", { version: whisperEntry.version }), whisper.supported ? platformLabel : t("extensions.unsupported")].join(" · "),
        rights: [t("extensions.rights.local"), t("extensions.rights.no-network-after-install"), t("extensions.rights.no-send")],
        facts: [
          ...(runtime ? [{ label: t("extensions.facts.runtime"), value: `whisper.cpp ${/download\/([^/]+)\//u.exec(runtime.url)?.[1] ?? ""} (${repositoryOf(runtime.url)})`.trim() }] : []),
          { label: t("extensions.facts.size"), value: [runtime ? `${t("extensions.facts.runtimePart")} ${mib(runtime.size)}` : "", model ? `${t("extensions.facts.modelPart")} ${mib(model.size)}` : ""].filter(Boolean).join(" · ") },
          { label: t("extensions.facts.check"), value: t("extensions.facts.checkBeforeInstall") },
          ...(runtime ? [hash(runtime)] : []),
          ...(model ? [hash(model)] : []),
          { label: t("extensions.facts.platform"), value: platformLabel },
        ],
        ...whisper,
      });
    }
    const ocr = packageState("ocr");
    const ocrEntry = entry("ocr");
    if (ocr && ocrEntry) {
      result.push({
        id: "ocr", kind: "official", icon: icons.ocr, name: t("extensions.ocrTitle"),
        short: t("extensions.cards.ocr.short"), description: t("extensions.cards.ocr.description"),
        meta: [t("extensions.kindOfficial"), t("extensions.version", { version: ocrEntry.version })].join(" · "),
        rights: [t("extensions.rights.local"), t("extensions.rights.no-send")],
        facts: [
          ...(ocrEntry.repository ? [{ label: t("extensions.facts.source"), value: repositoryOf(ocrEntry.repository) }] : []),
          { label: t("extensions.facts.size"), value: ocrEntry.files.map((file) => `${file.name.split(".")[0]} ${mib(file.size)}`).join(" · ") },
          { label: t("extensions.facts.check"), value: t("extensions.facts.checkEachFile") },
          ...ocrEntry.files.map(hash),
        ],
        ...ocr,
      });
    }
    const miniRoot = document.getElementById("mini-llm-extension");
    if (miniRoot && !miniRoot.hidden && miniLlmCatalogEntry) {
      const miniInstall = get<HTMLButtonElement>("mini-llm-install");
      const miniStart = get<HTMLButtonElement>("mini-llm-start");
      const miniStop = get<HTMLButtonElement>("mini-llm-stop");
      const miniUninstall = get<HTMLButtonElement>("mini-llm-uninstall");
      const miniProgress = get<HTMLProgressElement>("mini-llm-download-progress");
      const miniCancel = get<HTMLButtonElement>("mini-llm-cancel-install");
      const miniInstalled = !miniUninstall.hidden;
      const miniRunning = miniRoot.dataset.running === "true" || !miniStop.hidden;
      const miniEnabled = miniRoot.dataset.enabled !== undefined ? miniRoot.dataset.enabled === "true" : miniRunning;
      const miniLowMemory = miniRoot.dataset.lowMemory === "true" || (!miniRunning && miniStart.disabled && !miniStart.hidden);
      result.push({
        id: "mini-llm",
        kind: "official",
        icon: icons["mini-llm"],
        name: t("extensions.miniLlmTitle"),
        short: t("extensions.cards.miniLlm.short"),
        description: t("extensions.cards.miniLlm.description"),
        meta: [
          t("extensions.kindOfficial"),
          t("extensions.version", { version: miniLlmCatalogEntry.version }),
          platformLabel,
          ...(miniInstalled && miniEnabled ? [t(miniRunning ? "extensions.miniLlmRunning" : "extensions.active")] : []),
        ].join(" · "),
        rights: [
          t("extensions.rights.local"),
          t("extensions.rights.no-network-after-install"),
          t("extensions.rights.no-send"),
        ],
        facts: [
          { label: t("extensions.facts.runtime"), value: `llama.cpp ${/download\/([^/]+)\//u.exec(miniLlmCatalogEntry.runtime.url)?.[1] ?? ""} (${repositoryOf(miniLlmCatalogEntry.runtime.url)})`.trim() },
          { label: t("extensions.facts.modelPart"), value: `${miniLlmCatalogEntry.model.name} (Apache-2.0)` },
          { label: t("extensions.facts.size"), value: `${t("extensions.facts.runtimePart")} ${mib(miniLlmCatalogEntry.runtime.size)} · ${t("extensions.facts.modelPart")} ${mib(miniLlmCatalogEntry.model.size)}` },
          { label: t("extensions.facts.check"), value: t("extensions.facts.checkBeforeInstall") },
          hash(miniLlmCatalogEntry.runtime),
          hash(miniLlmCatalogEntry.model),
          { label: t("extensions.facts.platform"), value: platformLabel },
        ],
        installed: miniInstalled,
        installing: !miniCancel.hidden || !miniProgress.hidden,
        progress: miniProgress.hasAttribute("value") && miniProgress.max ? miniProgress.value / miniProgress.max : undefined,
        enabled: miniInstalled ? miniEnabled : undefined,
        switchDisabled: miniLowMemory && !miniEnabled,
        toggle: miniInstalled ? () => {
          window.dispatchEvent(new CustomEvent("koala:mini-llm-toggle", { detail: { enabled: !miniEnabled } }));
        } : undefined,
        install: miniInstall.hidden ? undefined : () => miniInstall.click(),
      });
    }
    result.push({
      id: "snippets", kind: "bundled", icon: icons.snippets, name: t("extensions.cards.snippets.name"),
      short: t("extensions.cards.snippets.short"), description: t("extensions.cards.snippets.description"),
      meta: t("extensions.kindBundled"), rights: [t("extensions.rights.no-network"), t("extensions.rights.no-send")],
      facts: [{ label: t("extensions.facts.source"), value: t("extensions.facts.included") }, { label: t("extensions.facts.storage"), value: t("extensions.facts.storageProfile") }],
      installed: true, installing: false,
    }, {
      id: "ai", kind: "bundled", icon: icons.ai, name: t("extensions.cards.ai.name"),
      short: t("extensions.cards.ai.short"), description: t("extensions.cards.ai.description"),
      meta: t("extensions.kindBundled"),
      rights: [t("extensions.rights.own-endpoint"), t("extensions.rights.key-vault"), t("extensions.rights.consent-per-chat")],
      facts: [
        { label: t("extensions.facts.templates"), value: "Hermes Agent, Ollama, LM Studio, DeepSeek, OpenRouter, OpenAI, Mistral" },
        { label: t("extensions.facts.localOnly"), value: t("extensions.facts.semanticLocal") },
      ],
      installed: true, installing: false,
    });
    return result;
  }

  function visible(all: Card[]) {
    const term = search.value.trim().toLocaleLowerCase();
    const inTab = tab === "installed" ? all.filter((card) => card.installed) : tab === "official" ? all.filter((card) => card.kind === "official") : [];
    return term ? inTab.filter((card) => `${card.name} ${card.short}`.toLocaleLowerCase().includes(term)) : inTab;
  }

  function switchButton(card: Card, label: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ext-switch";
    button.setAttribute("role", "switch");
    button.setAttribute("aria-checked", String(Boolean(card.enabled)));
    button.setAttribute("aria-label", label);
    button.dataset.extSwitch = card.id;
    button.disabled = Boolean(card.switchDisabled);
    button.onclick = (event) => { event.stopPropagation(); if (!button.disabled) card.toggle?.(); };
    return button;
  }

  function cardAction(card: Card): HTMLElement | undefined {
    if (card.installing) {
      const box = document.createElement("div");
      box.className = "ext-progress";
      const text = document.createElement("span");
      text.textContent = t("extensions.loading");
      const bar = document.createElement("div");
      bar.className = "ext-progress-bar";
      const fill = document.createElement("div");
      if (card.progress === undefined) fill.className = "indeterminate";
      else fill.style.width = `${Math.round(card.progress * 100)}%`;
      bar.append(fill);
      box.append(text, bar);
      return box;
    }
    if (card.installed && card.toggle && card.enabled !== undefined) return switchButton(card, t("extensions.switchLabel", { name: card.name }));
    if (!card.installed && card.install) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ext-install";
      button.textContent = t("extensions.installShort");
      button.onclick = (event) => { event.stopPropagation(); selected = card.id; card.install?.(); render(); };
      return button;
    }
    return undefined;
  }

  function renderCard(card: Card) {
    const item = document.createElement("li");
    item.className = "ext-card";
    item.dataset.extCard = card.id;
    item.setAttribute("aria-current", String(card.id === selected));
    const pick = document.createElement("button");
    pick.type = "button";
    pick.className = "ext-card-pick";
    pick.innerHTML = `<span class="ext-icon">${card.icon}</span><span class="ext-card-text"><span class="ext-card-title"><strong></strong><span class="ext-tag"></span></span><span class="ext-card-short"></span></span>`;
    pick.querySelector("strong")!.textContent = card.name;
    pick.querySelector(".ext-tag")!.textContent = card.kind === "official" ? t("extensions.kindOfficial") : t("extensions.kindBundled");
    pick.querySelector(".ext-card-short")!.textContent = card.short;
    pick.onclick = () => { selected = card.id; render(); };
    item.append(pick);
    const action = cardAction(card);
    if (action) item.append(action);
    return item;
  }

  function detailFor(id: string) {
    let detail = details.querySelector<HTMLElement>(`[data-ext-detail="${CSS.escape(id)}"]`);
    if (!detail) {
      detail = document.createElement("div");
      detail.className = "ext-detail";
      detail.dataset.extDetail = id;
      detail.hidden = true;
      details.prepend(detail);
    }
    let info = detail.querySelector<HTMLElement>(":scope > .ext-detail-info");
    if (!info) {
      info = document.createElement("div");
      info.className = "ext-detail-info";
      detail.prepend(info);
    }
    return { detail, info };
  }

  function renderDetail(card: Card, info: HTMLElement) {
    const head = document.createElement("div");
    head.className = "ext-detail-head";
    head.innerHTML = `<span class="ext-icon large">${card.icon}</span><div><h3></h3><p class="ext-meta"></p></div>`;
    head.querySelector("h3")!.textContent = card.name;
    head.querySelector(".ext-meta")!.textContent = card.meta;
    if (card.installed && card.toggle && card.enabled !== undefined && !card.installing) head.append(switchButton(card, t("extensions.switchLabel", { name: card.name })));
    const description = document.createElement("p");
    description.className = "ext-description";
    description.textContent = card.description;
    const rights = document.createElement("div");
    rights.className = "ext-block";
    if (card.rights.length) {
      const label = document.createElement("span");
      label.className = "ext-block-label";
      label.textContent = t("extensions.rightsTitle");
      const chips = document.createElement("ul");
      chips.className = "ext-rights";
      chips.setAttribute("aria-label", t("extensions.rightsTitle"));
      for (const right of card.rights) {
        const chip = document.createElement("li");
        chip.innerHTML = icons.check;
        chip.append(right);
        chips.append(chip);
      }
      rights.append(label, chips);
    }
    const origin = document.createElement("div");
    origin.className = "ext-block";
    const originLabel = document.createElement("span");
    originLabel.className = "ext-block-label";
    originLabel.textContent = t("extensions.originTitle");
    const facts = document.createElement("dl");
    facts.className = "ext-facts";
    for (const fact of card.facts) {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      term.textContent = fact.label;
      const value = document.createElement("dd");
      value.textContent = fact.value;
      if (fact.mono) value.className = "mono";
      if (fact.title) value.title = fact.title;
      row.append(term, value);
      facts.append(row);
    }
    origin.append(originLabel, facts);
    info.replaceChildren(head, description, rights, origin);
    if (card.docsUrl) {
      const docs = document.createElement("button");
      docs.type = "button";
      docs.className = "ext-secondary";
      docs.textContent = t("extensions.docs");
      docs.onclick = () => options.openLink(card.docsUrl!);
      const actions = document.createElement("div");
      actions.className = "ext-actions";
      actions.append(docs);
      info.append(actions);
    }
  }

  function render() {
    const all = cards();
    const shown = visible(all);
    for (const button of tabs) {
      const name = button.dataset.extTab as Tab;
      button.setAttribute("aria-selected", String(name === tab));
      button.tabIndex = name === tab ? 0 : -1;
      const count = name === "installed" ? all.filter((card) => card.installed).length : name === "official" ? all.filter((card) => card.kind === "official").length : loadOwnPacks().length;
      button.querySelector(".ext-tab-count")!.textContent = String(count);
    }
    if (!shown.some((card) => card.id === selected)) selected = shown[0]?.id ?? "";
    // Patch cards in place when order/ids match so .ext-switch thumb transitions & keyboard focus survive toggles.
    const existingCards = Array.from(list.children) as HTMLElement[];
    const canPatch = existingCards.length === shown.length &&
      existingCards.every((el, idx) => el.dataset.extCard === shown[idx].id);
    if (canPatch) {
      for (let i = 0; i < shown.length; i++) {
        const card = shown[i];
        const el = existingCards[i];
        el.setAttribute("aria-current", String(card.id === selected));
        const sw = el.querySelector<HTMLButtonElement>(".ext-switch");
        if (sw) {
          sw.setAttribute("aria-checked", String(Boolean(card.enabled)));
          sw.disabled = Boolean(card.switchDisabled);
        }
        const shortEl = el.querySelector<HTMLElement>(".ext-card-short");
        if (shortEl) shortEl.textContent = card.short;
      }
    } else {
      list.replaceChildren(...shown.map(renderCard));
    }
    list.hidden = tab === "own";
    own.hidden = tab !== "own";
    get("ext-empty").hidden = tab === "own" || shown.length > 0;
    if (tab === "own") renderOwnTab();
    for (const card of all) {
      const { detail, info } = detailFor(card.id);
      detail.hidden = card.id !== selected;
      if (!detail.hidden) renderDetail(card, info);
    }
    for (const detail of details.querySelectorAll<HTMLElement>("[data-ext-detail]")) {
      if (!all.some((card) => card.id === detail.dataset.extDetail)) detail.hidden = true;
    }
  }

  let ownBound = false;
  let ownStatus = "";
  function renderOwnTab() {
    let host = own.querySelector<HTMLElement>(".own-pack-manager");
    if (!host) {
      host = document.createElement("div");
      host.className = "own-pack-manager";
      own.append(host);
    }
    if (!ownBound) {
      ownBound = true;
      const bar = document.createElement("div");
      bar.className = "own-pack-bar";
      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = ".json,application/json";
      fileInput.hidden = true;
      const importBtn = document.createElement("button");
      importBtn.type = "button";
      importBtn.className = "primary";
      importBtn.textContent = t("auditUi.assetPackImport");
      importBtn.onclick = () => fileInput.click();
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0];
        fileInput.value = "";
        if (!file) return;
        const text = await file.text().catch(() => "");
        const check = validateAssetPack(text);
        if (!check.ok) {
          ownStatus = t("auditUi.assetPackError", { error: check.error });
          renderOwnTab();
          return;
        }
        const packs = loadOwnPacks().filter((p) => p.id !== check.pack.id);
        packs.push(check.pack);
        saveOwnPacks(packs);
        const ids = loadActivePackIds();
        ids.add(check.pack.id);
        saveActivePackIds(ids);
        applyActiveAssetPackTokens();
        ownStatus = t("auditUi.assetPackImported", { name: check.pack.name, version: check.pack.version });
        renderOwnTab();
      };
      bar.append(importBtn, fileInput);
      host.before(bar);
    }
    const packs = loadOwnPacks();
    const activeIds = loadActivePackIds();
    const nodes: Node[] = [];
    if (ownStatus) {
      const msg = document.createElement("p");
      msg.className = "setting-hint";
      msg.textContent = ownStatus;
      nodes.push(msg);
    }
    for (const pack of packs) {
      const card = document.createElement("article");
      card.className = "own-pack-card";
      const head = document.createElement("div");
      head.className = "own-pack-head";
      const title = document.createElement("strong");
      title.textContent = `${pack.name} v${pack.version}`;
      const meta = document.createElement("span");
      meta.className = "setting-hint";
      meta.textContent = `${pack.kind} · ${pack.license}`;
      head.append(title, meta);
      const actions = document.createElement("div");
      actions.className = "own-pack-actions";
      const isOn = activeIds.has(pack.id);
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.textContent = t(isOn ? "auditUi.assetPackDisable" : "auditUi.assetPackEnable");
      toggleBtn.onclick = () => {
        const next = loadActivePackIds();
        if (next.has(pack.id)) next.delete(pack.id);
        else next.add(pack.id);
        saveActivePackIds(next);
        applyActiveAssetPackTokens();
        renderOwnTab();
      };
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.textContent = t("auditUi.assetPackRemove");
      removeBtn.onclick = () => {
        saveOwnPacks(loadOwnPacks().filter((p) => p.id !== pack.id));
        const next = loadActivePackIds();
        next.delete(pack.id);
        saveActivePackIds(next);
        applyActiveAssetPackTokens();
        renderOwnTab();
      };
      actions.append(toggleBtn, removeBtn);
      card.append(head, actions);
      nodes.push(card);
    }
    host.replaceChildren(...nodes);
  }

  for (const button of tabs) {
    button.onclick = () => { tab = button.dataset.extTab as Tab; render(); };
    button.onkeydown = (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const next = tabs[(tabs.indexOf(button) + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      next.click();
      next.focus();
    };
  }
  search.oninput = render;
  // Mirror the native package controls (install, progress, toggle) on the cards.
  let queued = false;
  let unsubLocale: (() => void) | undefined;
  const observer = new MutationObserver(() => {
    if (!list.isConnected) { observer.disconnect(); unsubLocale?.(); return; }
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; if (list.isConnected) render(); });
  });
  for (const id of ["whisper-extension", "ocr-extension", "mini-llm-extension"]) {
    const el = document.getElementById(id);
    if (el) observer.observe(el, { attributes: true, attributeFilter: ["hidden", "value", "max", "disabled", "data-enabled", "data-running", "data-low-memory"], subtree: true, childList: true, characterData: true });
  }
  const onCardsRefresh = () => { if (list.isConnected) render(); };
  window.addEventListener("koala:ext-cards-refresh", onCardsRefresh, { signal: options.signal });
  applyActiveAssetPackTokens();
  unsubLocale = onLocaleChange(() => {
    if (!list.isConnected) { observer.disconnect(); unsubLocale?.(); return; }
    render();
  }, options.signal);
  options.signal?.addEventListener("abort", () => observer.disconnect(), { once: true });
  render();
  return {
    render,
    /** Selects a card, switching to a tab that shows it. */
    select(id: string) {
      const card = cards().find((item) => item.id === id);
      if (!card) return;
      tab = card.installed ? "installed" : "official";
      search.value = "";
      selected = id;
      render();
    },
  };
}
