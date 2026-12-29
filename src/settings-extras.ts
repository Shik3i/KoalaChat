/**
 * Settings that are described by data instead of hand-wired markup: designs, type and size, date
 * notation, notification styles, sounds, per-room defaults, local storage and the setting search.
 * Every control applies at once, like the rest of the dialog.
 */
import { accentSwatches, contrastRatio, designPacks, paletteIds } from "./designs";
import { tDynamic } from "./i18n";
import { notifyStyles, type RoomNotificationRule } from "./notifications";
import type { Platform } from "./platform";
import { defaultPreferences, parseRtcService, type Preferences } from "./preferences";
import type { CallServer } from "./rtc-override";
import type { Appearance } from "./settings";
import { callSoundEvents, callToneVolume, playSound, soundEvents, soundIds, type SoundEvent, type SoundId } from "./sounds";
import { scrollIntoNearest } from "./scroll";
import { rankSettingsEntries, searchSettingsWithFallback, type SettingsSearchEntry } from "./settings-search";

export type RoomSetting = {
  key: string;
  name: string;
  rule?: RoomNotificationRule;
  /** Locally stored search index and loaded media of this chat. */
  messages: number;
  bytes: number;
};

export type RoomSettingsHandler = {
  list(): RoomSetting[];
  setRule(key: string, change: Partial<RoomNotificationRule>): Promise<void>;
  clear(key: string): Promise<void>;
};

type Key = keyof Preferences;
type Field =
  | { key: Key; kind: "select"; options: ReadonlyArray<string | number>; label: string; hint?: string; option?: string }
  | { key: Key; kind: "checkbox"; label: string; hint?: string }
  | { key: Key; kind: "range"; min: number; max: number; step: number; unit: string; scale?: number; label: string; hint?: string };

const fonts = ["default", "system", "rounded", "humanist", "serif", "verdana", "mono"];

const groups = {
  type: [
    { key: "uiFont", kind: "select", options: fonts, option: "extras.font", label: "extras.uiFont" },
    { key: "uiFontSize", kind: "range", min: 12, max: 18, step: 1, unit: "px", label: "extras.uiFontSize", hint: "extras.zeroFollows" },
    { key: "messageFontSize", kind: "range", min: 12, max: 22, step: 1, unit: "px", label: "extras.messageFontSize", hint: "extras.zeroFollows" },
    { key: "lineHeight", kind: "range", min: 120, max: 200, step: 10, unit: " %", label: "extras.lineHeight", hint: "extras.zeroFollows" },
    { key: "codeFontSize", kind: "range", min: 11, max: 20, step: 1, unit: "px", label: "extras.codeFontSize", hint: "extras.zeroFollows" },
    { key: "uiZoom", kind: "range", min: 70, max: 200, step: 5, unit: " %", label: "extras.uiZoom", hint: "extras.uiZoomHint" },
  ],
  chatDisplay: [
    { key: "showAllTimestamps", kind: "checkbox", label: "extras.showAllTimestamps", hint: "extras.showAllTimestampsHint" },
    { key: "messageSpacing", kind: "select", options: ["compact", "normal", "relaxed"], option: "extras.spacing", label: "extras.messageSpacing" },
    { key: "bubbleWidth", kind: "range", min: 55, max: 95, step: 5, unit: " %", label: "extras.bubbleWidth", hint: "extras.zeroFollows" },
    { key: "showReadAvatars", kind: "checkbox", label: "extras.showReadAvatars", hint: "extras.showReadAvatarsHint" },
    { key: "showTypingIndicator", kind: "checkbox", label: "extras.showTypingIndicator", hint: "extras.showTypingIndicatorHint" },
  ],
  notation: [
    { key: "timeFormat", kind: "select", options: ["system", "24h", "12h"], option: "extras.time", label: "extras.timeFormat" },
    { key: "dateFormat", kind: "select", options: ["system", "dmy", "mdy", "iso"], option: "extras.date", label: "extras.dateFormat" },
    { key: "spellcheck", kind: "checkbox", label: "extras.spellcheck", hint: "extras.spellcheckHint" },
  ],
  previews: [
    { key: "linkPreviews", kind: "checkbox", label: "previews.links", hint: "previews.linksHint" },
    { key: "linkPreviewsEncrypted", kind: "checkbox", label: "previews.encrypted", hint: "previews.encryptedHint" },
    { key: "mapPreviews", kind: "checkbox", label: "previews.maps", hint: "previews.mapsHint" },
  ],
  updates: [
    { key: "autoUpdateCheck", kind: "checkbox", label: "update.auto", hint: "update.autoHint" },
  ],
  styles: [
    { key: "messageStyle", kind: "select", options: notifyStyles, option: "extras.style", label: "extras.messageStyle" },
    { key: "mentionStyle", kind: "select", options: notifyStyles, option: "extras.style", label: "extras.mentionStyle" },
    { key: "callStyle", kind: "select", options: notifyStyles, option: "extras.style", label: "extras.callStyle" },
    { key: "quietHoursAllowMentions", kind: "checkbox", label: "extras.quietMentions" },
    { key: "newRoomMode", kind: "select", options: ["inherit", "all", "mentions", "off"], option: "extras.roomMode", label: "extras.newRoomMode", hint: "extras.newRoomModeHint" },
  ],
} satisfies Record<string, Field[]>;

export type FieldGroup = keyof typeof groups;
const allFields: Field[] = Object.values(groups).flat();

const label = (key: string) => `<span data-i18n="${key}">${tDynamic(key)}</span>`;
const hint = (key?: string) => key ? `<small class="setting-hint" data-i18n="${key}">${tDynamic(key)}</small>` : "";
const option = (value: string | number, key: string) => `<option value="${value}" data-i18n="${key}">${tDynamic(key)}</option>`;

export function renderFields(group: FieldGroup): string {
  return `<div class="setting-list">${(groups[group] as Field[]).map((field) => {
    const id = `pref-x-${field.key}`;
    if (field.kind === "checkbox") {
      return `<label class="setting-checkbox" data-pref="${field.key}"><input id="${id}" type="checkbox"> ${label(field.label)}${hint(field.hint)}</label>`;
    }
    const control = field.kind === "select"
      ? `<select id="${id}">${field.options.map((value) => option(value, `${field.option}.${value}`)).join("")}</select>`
      : `<span class="range-field"><input id="${id}" type="range" min="${field.min - field.step}" max="${field.max}" step="${field.step}"><span class="range-value"></span></span>`;
    return `<label class="setting-field" data-pref="${field.key}">${label(field.label)}${control}${hint(field.hint)}</label>`;
  }).join("")}</div>`;
}

export function renderDesignPicker(): string {
  const swatchDot = (palette: string) => `<span class="palette-swatch" data-palette="${palette}" aria-hidden="true"><i class="ps-bg"></i><i class="ps-panel"></i><i class="ps-accent"></i></span>`;
  const modes = ["system", "light", "dark"].map((mode) =>
    `<button type="button" data-mode-choice="${mode}" aria-pressed="false" data-i18n="settings.appearanceFields.mode.${mode}">${tDynamic(`settings.appearanceFields.mode.${mode}`)}</button>`).join("");
  return `
    <div class="design-top-row">
      <div class="design-mode-block">
        <h3 data-i18n="extras.modeTitle">${tDynamic("extras.modeTitle")}</h3>
        <div class="segmented" id="mode-choice">${modes}</div>
      </div>
      <div class="design-accent-block">
        <h3 data-i18n="extras.accentTitle">${tDynamic("extras.accentTitle")}</h3>
        <div class="swatch-row">${accentSwatches.map((color) =>
          `<button type="button" class="swatch" data-swatch="${color}" aria-label="${color}" title="${color}" aria-pressed="false"></button>`).join("")}
          <button type="button" id="swatch-default" data-i18n="settings.usePreset">${tDynamic("settings.usePreset")}</button></div>
      </div>
    </div>
    <h3 data-i18n="extras.packTitle">${tDynamic("extras.packTitle")}</h3>
    <div class="pack-grid">${designPacks.map((pack) =>
      `<button type="button" class="design-card pack-card" data-pack="${pack.id}" data-radius="${pack.preferences.bubbleRadius ?? 0}">${swatchDot(pack.palette)}<span class="design-card-label" data-i18n="extras.pack.${pack.id}">${tDynamic(`extras.pack.${pack.id}`)}</span></button>`).join("")}</div>
    <h3 data-i18n="extras.paletteTitle">${tDynamic("extras.paletteTitle")}</h3>
    <div class="palette-grid">${paletteIds.map((id) =>
      `<button type="button" class="design-card palette-chip" data-palette-choice="${id}" aria-pressed="false" title="${tDynamic(`extras.palette.${id}`)}">${swatchDot(id)}<span class="design-card-label" data-i18n="extras.palette.${id}">${tDynamic(`extras.palette.${id}`)}</span></button>`).join("")}</div>
    <p id="contrast-warning" class="setting-hint contrast-warning" role="status" hidden></p>`;
}

let callServer: (() => Promise<CallServer>) | undefined;

/** The signed-in account answers where its calls would run. */
export function setCallServerProvider(provider: () => Promise<CallServer>) {
  callServer = provider;
}

export function renderCallServer(): string {
  return `<div id="call-server" hidden>
    <details id="call-server-disclosure" class="settings-disclosure">
      <summary data-i18n="callServer.title">${tDynamic("callServer.title")}</summary>
      <p id="call-server-found" class="setting-hint" aria-live="polite"></p>
      <label class="setting-field">${label("callServer.own")}
        <span class="setting-control-row"><input id="call-server-url" type="url" spellcheck="false" placeholder="https://livekit.example.org/livekit/jwt"><button id="call-server-check" type="button" data-i18n="callServer.check">${tDynamic("callServer.check")}</button></span>
      </label>
      <p id="call-server-result" class="setting-hint" aria-live="polite"></p>
      <p class="setting-hint" data-i18n="callServer.hint">${tDynamic("callServer.hint")}</p>
    </details>
  </div>`;
}

function bindCallServer(dialog: HTMLDialogElement, context: Context) {
  const $ = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const section = $("#call-server");
  const found = $("#call-server-found");
  const input = $<HTMLInputElement>("#call-server-url");
  const result = $("#call-server-result");
  const check = $<HTMLButtonElement>("#call-server-check");
  section.hidden = !context.platform.rtcToken || !context.platform.rtcCheck;
  if (section.hidden) return;
  let discovered = "";
  const describe = async () => {
    if (!callServer) return;
    found.textContent = tDynamic("callServer.looking");
    const server = await callServer().catch(() => ({ source: "none" as const, url: undefined }));
    discovered = server.url ?? "";
    found.textContent = tDynamic(`callServer.source.${server.source}`, { url: discovered });
  };
  // Asked each time the Calls page comes into view; the answer depends on servers outside this app.
  let visible = false;
  new IntersectionObserver((entries) => {
    const now = entries.some((entry) => entry.isIntersecting);
    // Only on the way in: a layout shift caused by a result must not wipe that result again.
    const entered = now && !visible;
    visible = now;
    if (!entered) return;
    input.value = context.current().prefs.rtcServiceUrl;
    result.textContent = "";
    void describe();
  }).observe(section.closest(".settings-content") ?? section.querySelector("h3")!);
  const verify = async (typed: string) => {
    // Nothing typed: check the server the homeserver names, so the button always answers.
    const value = typed || discovered.replace(/^wss:/u, "https:").replace(/^ws:/u, "http:");
    if (!value) { result.textContent = tDynamic("callServer.result.none"); return; }
    result.textContent = tDynamic("callServer.looking");
    const outcome = await context.platform.rtcCheck!(value).catch(() => "unreachable" as const);
    result.textContent = tDynamic(`callServer.result.${outcome}`);
  };
  input.onchange = () => {
    const entered = input.value.trim();
    const value = parseRtcService(entered);
    if (entered && !value) { result.textContent = tDynamic("callServer.result.invalid"); return; }
    context.change({ rtcServiceUrl: value });
    void verify(value).then(describe);
  };
  check.onclick = () => { void verify(input.value.trim()).then(describe); };
}

export function renderSoundSettings(): string {
  return `<div class="sound-list">${soundEvents.map((event) => `<div class="sound-row" data-sound-event="${event}">
    ${label(`extras.event.${event}`)}
    <select data-sound data-i18n-aria-label="extras.event.${event}" aria-label="${tDynamic(`extras.event.${event}`)}">${soundIds.map((id) => option(id, `extras.sound.${id}`)).join("")}</select>
    <input data-volume type="range" min="0" max="100" data-i18n-aria-label="settings.notificationVolume" aria-label="${tDynamic("settings.notificationVolume")}">
    <button type="button" data-preview data-i18n="extras.listen">${tDynamic("extras.listen")}</button>
  </div>`).join("")}</div>`;
}

type Context = {
  platform: Platform;
  current(): { prefs: Preferences; appearance: Appearance };
  change(prefs: Partial<Preferences>, appearance?: Partial<Appearance>): void;
  rooms?: RoomSettingsHandler;
  message(text: string): void;
};

export function bindSettingsExtras(dialog: HTMLDialogElement, context: Context) {
  bindCallServer(dialog, context);
  const $ = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const all = <T extends HTMLElement>(selector: string) => Array.from(dialog.querySelectorAll<T>(selector));
  if (!context.platform.setZoom) $('[data-pref="uiZoom"]').hidden = true;
  // Set through the CSSOM: the content security policy blocks style attributes in markup.
  for (const swatch of all<HTMLElement>("[data-swatch]")) swatch.style.setProperty("--swatch", swatch.dataset.swatch!);

  for (const field of allFields) {
    const input = $<HTMLInputElement & HTMLSelectElement>(`#pref-x-${field.key}`);
    const apply = () => {
      const value = field.kind === "checkbox" ? input.checked
        : field.kind === "range" ? (Number(input.value) < field.min ? 0 : Number(input.value)) : input.value;
      context.change({ [field.key]: field.key === "uiZoom" && !value ? 100 : value } as Partial<Preferences>);
    };
    // Zoom moves the control under the pointer, so it applies only when the slider is released.
    if (field.kind === "range" && field.key !== "uiZoom") input.oninput = apply;
    input.onchange = apply;
  }

  for (const button of all<HTMLButtonElement>("[data-mode-choice]")) {
    button.onclick = () => context.change({}, { mode: button.dataset.modeChoice as Appearance["mode"] });
  }
  for (const button of all<HTMLButtonElement>("[data-palette-choice]")) {
    button.onclick = () => context.change({ palette: button.dataset.paletteChoice as Preferences["palette"],
      customAccent: "", customBg: "", customOwnBubble: "", customOtherBubble: "" }, { accent: "violet" });
  }
  for (const button of all<HTMLButtonElement>("[data-pack]")) {
    button.style.setProperty("--round", `${Number(button.dataset.radius) || 12}px`);
    button.onclick = () => {
      const pack = designPacks.find((item) => item.id === button.dataset.pack)!;
      context.change({ ...pack.preferences, palette: pack.palette }, pack.appearance);
    };
  }
  for (const button of all<HTMLButtonElement>("[data-swatch]")) {
    button.onclick = () => context.change({ customAccent: button.dataset.swatch! });
  }
  $("#swatch-default").onclick = () => context.change({ customAccent: "" });

  for (const row of all("[data-sound-event]")) {
    const event = row.dataset.soundEvent as SoundEvent;
    const select = row.querySelector<HTMLSelectElement>("[data-sound]")!;
    const volume = row.querySelector<HTMLInputElement>("[data-volume]")!;
    const apply = () => context.change({ sounds: { ...context.current().prefs.sounds,
      [event]: { sound: select.value as SoundId, volume: Number(volume.value) } } });
    select.onchange = volume.onchange = apply;
    row.querySelector<HTMLButtonElement>("[data-preview]")!.onclick = () => {
      const prefs = context.current().prefs;
      const isCallSound = callSoundEvents.has(event);
      const gain = isCallSound ? callToneVolume(prefs.callOutputVolume, Number(volume.value)) : prefs.notificationVolume * Number(volume.value) / 10_000;
      void playSound(select.value as SoundId, gain,
        isCallSound ? prefs.callAudioOutput : "").catch(() => context.message(tDynamic("settings.callDeviceTestFailed")));
    };
  }

  let roomFilterTerm = "";
  const openRoomKeys = new Set<string>();
  function renderRooms() {
    const handler = context.rooms;
    if (!handler) return;
    const rooms = handler.list();
    const rules = $("#room-rule-list");
    const filterHost = dialog.querySelector<HTMLInputElement>("#room-rule-filter");
    if (filterHost) {
      filterHost.hidden = rooms.length <= 4;
      filterHost.oninput = () => { roomFilterTerm = filterHost.value.trim().toLocaleLowerCase(); renderRooms(); };
    }
    const visible = roomFilterTerm ? rooms.filter((r) => r.name.toLocaleLowerCase().includes(roomFilterTerm)) : rooms;
    rules.replaceChildren(...visible.map((room) => {
      const item = document.createElement("li");
      item.className = "room-rule-item";
      const details = document.createElement("details");
      details.className = "room-rule-row";
      details.open = openRoomKeys.has(room.key);
      details.ontoggle = () => { if (details.open) openRoomKeys.add(room.key); else openRoomKeys.delete(room.key); };

      const muted = (room.rule?.mutedUntil ?? 0) > Date.now();
      const modeKey = room.rule?.notifyMode ?? room.rule?.mode ?? "inherit";
      const summary = document.createElement("summary");
      const name = document.createElement("strong");
      name.textContent = room.name;
      name.title = room.name;
      const badge = document.createElement("span");
      const badgeParts: string[] = [];
      if (muted) badgeParts.push(tDynamic("extras.muteActive"));
      else if (modeKey !== "inherit") badgeParts.push(modeKey === "keywords" ? tDynamic("roomRules.notifyKeywords") : tDynamic(`extras.roomMode.${modeKey}`));
      else badgeParts.push(tDynamic("extras.roomMode.inherit"));
      if (room.rule?.silent) badgeParts.push(tDynamic("extras.roomSilent"));
      if (room.rule?.isBotRoom) badgeParts.push("Bot");
      if (room.rule?.readMode === "silent-unread") badgeParts.push("Silent");
      badge.className = "room-rule-badge" + (muted || modeKey === "off" ? " is-muted" : modeKey !== "inherit" ? " is-custom" : "");
      badge.textContent = badgeParts.join(" · ");
      summary.append(name, badge);

      const field = (key: string, control: HTMLElement) => {
        const labelEl = document.createElement("label");
        labelEl.className = "room-rule-field";
        const span = document.createElement("span");
        span.textContent = tDynamic(key);
        labelEl.append(span, control);
        return labelEl;
      };
      const choose = (key: string, options: Array<[string, string]>, value: string, apply: (next: string) => Partial<RoomNotificationRule>) => {
        const select = document.createElement("select");
        select.setAttribute("aria-label", `${room.name}: ${tDynamic(key)}`);
        select.append(...options.map(([id, text]) => new Option(tDynamic(text), id)));
        select.value = value;
        select.onchange = () => void handler.setRule(room.key, apply(select.value)).then(renderRooms);
        return field(key, select);
      };
      const check = (key: "silent" | "allowMentions", text: string) => {
        const wrap = document.createElement("label");
        wrap.className = "setting-checkbox room-rule-check";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = Boolean(room.rule?.[key]);
        input.onchange = () => void handler.setRule(room.key, { [key]: input.checked || undefined }).then(renderRooms);
        wrap.append(input, document.createTextNode(" " + tDynamic(text)));
        return wrap;
      };

      const body = document.createElement("div");
      body.className = "room-rule-body";
      body.append(
        choose("extras.newRoomMode", ["inherit", "all", "mentions", "off"].map((id) => [id, `extras.roomMode.${id}`]),
          room.rule?.notifyMode && room.rule.notifyMode !== "keywords" ? room.rule.notifyMode : room.rule?.mode ?? "inherit",
          (next) => ({ mode: next === "inherit" ? undefined : next as RoomNotificationRule["mode"], notifyMode: undefined })),
        choose("extras.mute", [["0", "extras.muteOff"], ...(muted ? [["current", "extras.muteActive"] as [string, string]] : []),
          ["1", "extras.mute1h"], ["8", "extras.mute8h"], ["24", "extras.mute24h"], ["168", "extras.mute7d"]],
          muted ? "current" : "0", (next) => next === "current" ? {} : { mutedUntil: Number(next) ? Date.now() + Number(next) * 3_600_000 : undefined }),
        choose("extras.roomSound", [["", "person.soundDefault"], ...soundIds.map((id) => [id, `extras.sound.${id}`] as [string, string])],
          room.rule?.messageSound ?? "", (next) => ({ messageSound: (next || undefined) as RoomNotificationRule["messageSound"] })),
        choose("extras.roomConfirm", [["modal", "extras.roomConfirmModal"], ["inline", "extras.roomConfirmInline"]],
          room.rule?.confirm ?? "modal", (next) => ({ confirm: next === "inline" ? "inline" : undefined })),
      );
      const checks = document.createElement("div");
      checks.className = "room-rule-checks";
      checks.append(check("silent", "extras.roomSilent"), check("allowMentions", "extras.roomAllowMentions"));
      body.append(checks);

      details.append(summary, body);
      item.append(details);
      return item;
    }));
    const storage = $("#room-storage-list");
    storage.replaceChildren(...rooms.filter((room) => room.bytes > 0).sort((a, b) => b.bytes - a.bytes).map((room) => {
      const item = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = tDynamic("extras.storageRow", { name: room.name, count: room.messages, kib: Math.ceil(room.bytes / 1024) });
      const clear = document.createElement("button");
      clear.type = "button";
      clear.textContent = tDynamic("extras.storageClear");
      clear.onclick = () => {
        clear.disabled = true;
        void handler.clear(room.key).then(() => { context.message(tDynamic("extras.storageCleared", { name: room.name })); renderRooms(); },
          () => { clear.disabled = false; context.message(tDynamic("common.actionFailed")); });
      };
      item.append(text, clear);
      return item;
    }));
    $("#room-storage-empty").hidden = storage.childElementCount > 0;
  }

  function sync(prefs: Preferences, appearance: Appearance) {
    for (const field of allFields) {
      const input = $<HTMLInputElement & HTMLSelectElement>(`#pref-x-${field.key}`);
      const value = prefs[field.key];
      if (field.kind === "checkbox") input.checked = Boolean(value);
      else if (field.kind === "select") input.value = String(value);
      else {
        input.value = String(Number(value) || field.min - field.step);
        input.parentElement!.querySelector(".range-value")!.textContent = Number(value) ? `${value}${field.unit}` : tDynamic("extras.auto");
      }
    }
    for (const marked of all("[data-pref]")) {
      const key = marked.dataset.pref as Key;
      marked.toggleAttribute("data-changed", prefs[key] !== defaultPreferences[key]);
    }
    for (const button of all("[data-mode-choice]")) button.setAttribute("aria-pressed", String(button.dataset.modeChoice === appearance.mode));
    for (const button of all("[data-palette-choice]")) button.setAttribute("aria-pressed", String(button.dataset.paletteChoice === prefs.palette));
    for (const button of all("[data-swatch]")) button.setAttribute("aria-pressed", String(button.dataset.swatch === prefs.customAccent));
    for (const row of all("[data-sound-event]")) {
      const choice = prefs.sounds[row.dataset.soundEvent as SoundEvent];
      const select = row.querySelector<HTMLSelectElement>("[data-sound]")!;
      for (const old of Array.from(select.querySelectorAll("option[data-custom-sound]"))) old.remove();
      for (const custom of prefs.customSounds) {
        const opt = new Option(`♪ ${custom.name}`, `custom:${custom.id}`);
        opt.dataset.customSound = "true";
        select.append(opt);
      }
      select.value = [...select.options].some((o) => o.value === choice.sound) ? choice.sound : "none";
      row.querySelector<HTMLInputElement>("[data-volume]")!.value = String(choice.volume);
    }
    requestAnimationFrame(() => checkContrast(prefs));
  }

  /** Warns when a freely chosen accent or background leaves text hard to read. */
  function checkContrast(prefs: Preferences) {
    const warning = $("#contrast-warning");
    const probe = document.createElement("canvas").getContext("2d");
    const hex = (color: string) => {
      if (!probe) return "";
      probe.fillStyle = "#000000";
      probe.fillStyle = color;
      return /^#[0-9a-f]{6}$/iu.test(probe.fillStyle) ? probe.fillStyle : "";
    };
    const page = hex(getComputedStyle(document.body).backgroundColor);
    const ink = hex(getComputedStyle(document.body).color);
    const weak = page && ((prefs.customAccent && contrastRatio(prefs.customAccent, page) < 3) ||
      (prefs.customBg && ink && contrastRatio(ink, page) < 4.5));
    warning.hidden = !weak;
    warning.textContent = weak ? tDynamic("extras.contrastWarning") : "";
  }

  const search = $<HTMLInputElement>("#settings-search");
  const results = $("#settings-search-results");
  let searchSeq = 0;
  function renderHits(found: SettingsSearchEntry[], open: (section: string) => void) {
    const buttons = found.map((entry) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "search-hit";
      button.textContent = entry.label;
      button.onclick = () => {
        open(entry.section);
        for (let node = entry.element.parentElement; node; node = node.parentElement) {
          if (node instanceof HTMLDetailsElement) node.open = true;
        }
        const row = entry.element.closest<HTMLElement>("label, fieldset, details") ?? entry.element;
        scrollIntoNearest(row, { block: "center" });
        row.classList.remove("search-flash");
        void row.offsetWidth;
        row.classList.add("search-flash");
      };
      return button;
    });
    results.replaceChildren(...buttons);
  }
  function searchFields(open: (section: string) => void) {
    const term = search.value.trim();
    const seq = ++searchSeq;
    if (term.length < 2) {
      results.replaceChildren();
      return;
    }
    const entries: SettingsSearchEntry[] = [];
    for (const target of all(".settings-pages :is(.setting-field > span:first-child, .setting-checkbox > span, h3, legend, summary)")) {
      const label = target.textContent?.trim() ?? "";
      if (!label || target.closest("[data-pref][hidden]")) continue;
      const sectionEl = target.closest<HTMLElement>(".settings-content");
      if (!sectionEl) continue;
      const host = target.closest<HTMLElement>("label, fieldset, details") ?? target;
      const hintEl = host.nextElementSibling?.classList.contains("setting-hint")
        ? host.nextElementSibling
        : host.querySelector?.(".setting-hint");
      const description = hintEl?.textContent?.trim().slice(0, 220) || undefined;
      entries.push({
        id: `${sectionEl.id}:${entries.length}`,
        label,
        section: sectionEl.id.replace(/^settings-/u, ""),
        element: target,
        description,
      });
    }
    renderHits(rankSettingsEntries(term, entries, 16), open);
    void searchSettingsWithFallback(term, entries, 16).then((asyncHits) => {
      if (seq === searchSeq && search.value.trim() === term) renderHits(asyncHits, open);
    });
  }

  return { sync, renderRooms, searchFields };
}
