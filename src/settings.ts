import { renderTranscriptSettings } from "./call-transcript-settings";
import { headSections } from "./call-transcript-doc";
import { confirmAction } from "./confirm-dialog";
import { appVersion, openAboutDialog } from "./changelog";
import { setKoalaState, upgradeKoala } from "./koala";
import { scrollIntoNearest } from "./scroll";
import { bundledExtensions } from "./extensions/index";
import { bindExtensionCards } from "./extension-cards";
import { getBuiltinSlashCommands, parseSlashSnippets } from "./extensions";
import { parseSettingsFile, serializeSettings } from "./settings-file";
import { availableLocales, formatClock, formatLongDay, getLocaleMeta, onLocaleChange, setLocale, systemPreferredLocale, t, tDynamic } from "./i18n";
import { clearMediaCache, clearPersistentMediaCache, mediaCacheStats } from "./media-cache";
import { notificationProfiles, playNotificationChime } from "./notifications";
import type { Platform } from "./platform";
import { applyPreferences, defaultPreferences, parsePreferences, type NotificationMode, type Preferences } from "./preferences";
import {
  accentGradientIds, animChatSwitchIds, animMessageDeleteIds, animMessageEditIds,
  animMessageEnterIds, animMessageSendIds, animModalIds, animReactionIds, animReplyJumpIds,
  animScrollIds, animTypingIds, avatarShapeIds, motionPresets,
} from "./designs";
import { replay } from "./motion";
import { applyProfileSnapshot, builtinProfiles, captureProfileSnapshot } from "./profiles";
import { parseThemePack, resetVisualPreferences, serializeThemePack } from "./theme-engine";
import { icon } from "./workspace";
import { bindCallDeviceTests } from "./call-settings";
import { setNoiseGateThreshold } from "./noise-gate";
import { renderProfileProtection } from "./profile-protection";
import { bindSettingsExtras, renderCallServer, renderDesignPicker, renderFields, renderSoundSettings, type RoomSettingsHandler } from "./settings-extras";
import { bindInstallButton } from "./pwa";
import { bindUpdateSettings, getUpdateState } from "./updates";
import { defaultGlobalShortcuts, defaultShortcuts, globalShortcutActions, globalShortcutForKey, shortcutActions, shortcutForKey, shortcutLabel } from "./shortcuts";

const shortcutLabels = {
  palette: "settings.shortcutPalette",
  filter: "settings.shortcutFilter",
  settings: "settings.shortcutSettings",
  lock: "settings.shortcutLock",
  sidebar: "settings.shortcutSidebar",
  unread: "settings.shortcutUnread",
} as const;

const choices = {
  mode: ["system", "dark", "light"],
  accent: ["violet", "mint", "blue", "rose", "amber"],
  density: ["comfortable", "compact"],
  text: ["small", "normal", "large"],
  bubbles: ["rounded", "square"],
  font: ["system", "serif"],
  width: ["reading", "wide"],
} as const;

type Choice = keyof typeof choices;
export type Appearance = { [K in Choice]: typeof choices[K][number] };

export const defaultAppearance: Appearance = {
  mode: "dark", accent: "violet", density: "comfortable", text: "normal",
  bubbles: "rounded", font: "system", width: "reading",
};

const keys = Object.keys(choices) as Choice[];

const pinIterations = 210_000;
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

async function derivePin(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

/** PBKDF2-SHA-256 with a random salt (S-07), stored as `pbkdf2$iterations$salt$hash`. */
export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const saltText = btoa(String.fromCharCode(...salt));
  return `pbkdf2$${pinIterations}$${saltText}$${await derivePin(pin, salt, pinIterations)}`;
}

/** True when the PIN matches; `upgrade` is set for a hash from before 0.7.0 that should be stored anew. */
export async function verifyPin(pin: string, stored: string): Promise<{ ok: boolean; upgrade: boolean }> {
  const parts = /^pbkdf2\$(\d{5,7})\$([A-Za-z0-9+/=]{16,64})\$([0-9a-f]{64})$/u.exec(stored);
  let actual: string;
  if (parts) {
    const salt = Uint8Array.from(atob(parts[2]), (char) => char.charCodeAt(0));
    actual = await derivePin(pin, salt, Number(parts[1]));
  } else {
    actual = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("koala-lock:" + pin)));
  }
  const expected = parts ? parts[3] : stored;
  let difference = actual.length ^ expected.length;
  for (let index = 0; index < Math.min(actual.length, expected.length); index++) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  const ok = difference === 0;
  return { ok, upgrade: ok && !parts };
}

export function parseAppearance(value: unknown): Appearance | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== keys.length || !keys.every((key) =>
    Object.hasOwn(input, key) && (choices[key] as readonly unknown[]).includes(input[key]))) return;
  return Object.fromEntries(keys.map((key) => [key, input[key]])) as Appearance;
}

export function applyAppearance(appearance: Appearance) {
  for (const field of keys) document.documentElement.dataset[field] = appearance[field];
}

function renderAppearanceFields(): string {
  return keys.map((field) => {
    const titleKey = `settings.appearanceFields.${field}.title`;
    const options = choices[field].map((value) => {
      const valKey = `settings.appearanceFields.${field}.${value}`;
      return `<option value="${value}" data-i18n="${valKey}">${t(valKey as never)}</option>`;
    }).join("");
    return `<label class="setting-field"><span data-i18n="${titleKey}">${t(titleKey as never)}</span><select name="${field}">${options}</select></label>`;
  }).join("");
}

function renderLanguageOptions(): string {
  const sysMeta = getLocaleMeta(systemPreferredLocale());
  const sysLabel = t("settings.languageSystem", { name: sysMeta.name });
  const explicit = availableLocales().map((loc) =>
    `<option value="${loc.code}">${loc.name}${loc.englishName !== loc.name ? ` (${loc.englishName})` : ""}</option>`).join("");
  return `<option value="system">${sysLabel}</option>${explicit}`;
}

/** Eight pages grouped by task; some pages show several sections one below the other. */
const settingsGroups: Record<string, string[]> = {
  appearance: ["appearance"],
  behavior: ["behavior"],
  notifications: ["notifications"],
  calls: ["calls", "transcripts"],
  security: ["security", "devices", "recovery"],
  account: ["account"],
  data: ["profiles"],
  extensions: ["extensions"],
};
const settingsSections = Object.values(settingsGroups).flat();
const sectionsOf = (page: string) => settingsGroups[page] ?? [page];
export function settingsGroupOf(section: string): string {
  return Object.keys(settingsGroups).find((page) => settingsGroups[page].includes(section)) ?? section;
}
export let openSettingsAt: (target: string) => void = () => {};
let transcriptSettingsShown: () => void = () => {};
/** F-46: the transcript list reloads whenever the calls page opens. */
export function setTranscriptSettingsShown(handler: () => void) { transcriptSettingsShown = handler; }

const previewSendStateSvg = `<span class="send-state-icon" aria-hidden="true">`
  + `<svg class="tick tick-1" viewBox="0 0 16 16"><path d="m3 8.5 3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  + `<svg class="tick tick-2" viewBox="0 0 16 16"><path d="m3 8.5 3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  + `</span>`;

const previewDay = 1766073600000;
const previewTimes = [1766073660000, 1766073720000, 1766073780000, 1766073840000] as const;

function renderChatPreview(): string {
  return `
        <div class="appearance-preview" data-i18n-aria-label="settings.previewAria" aria-label="${t("settings.previewAria")}">
          <span class="list-label" data-i18n="settings.previewLabel">${t("settings.previewLabel")}</span>
          <div class="chat-preview-timeline">
            <div class="date-separator" data-preview-date="${previewDay}">${formatLongDay(previewDay)}</div>
            <article class="sample-message">
              <div class="message-meta"><strong data-i18n="settings.sampleSender">${t("settings.sampleSender")}</strong><time class="meta-time" data-preview-time="${previewTimes[0]}">${formatClock(previewTimes[0])}</time></div>
              <div class="message-body" data-i18n="settings.sampleIncoming">${t("settings.sampleIncoming")}</div>
              <span class="message-foot"><time data-preview-time="${previewTimes[0]}">${formatClock(previewTimes[0])}</time></span>
            </article>
            <article class="sample-message grouped group-end last-by-sender">
              <div class="message-meta"><strong data-i18n="settings.sampleSender">${t("settings.sampleSender")}</strong><time class="meta-time" data-preview-time="${previewTimes[1]}">${formatClock(previewTimes[1])}</time></div>
              <div class="message-body"><code>const koala = "eukalyptus"; // 0O 1lI</code></div>
              <span class="message-foot"><time data-preview-time="${previewTimes[1]}">${formatClock(previewTimes[1])}</time></span>
            </article>
            <article class="sample-message outgoing">
              <div class="message-meta"><strong data-i18n="settings.sampleSelf">${t("settings.sampleSelf")}</strong><time class="meta-time" data-preview-time="${previewTimes[2]}">${formatClock(previewTimes[2])}</time></div>
              <div class="message-body" data-i18n="settings.sampleOutgoing">${t("settings.sampleOutgoing")}</div>
              <span class="message-foot" data-state="read"><time data-preview-time="${previewTimes[2]}">${formatClock(previewTimes[2])}</time>${previewSendStateSvg}</span>
              <div class="read-receipt" aria-hidden="true"><span class="avatar" data-color="1">A</span></div>
            </article>
            <article class="sample-message outgoing grouped group-end last-by-sender">
              <div class="message-meta"><strong data-i18n="settings.sampleSelf">${t("settings.sampleSelf")}</strong><time class="meta-time" data-preview-time="${previewTimes[3]}">${formatClock(previewTimes[3])}</time></div>
              <div class="message-body" data-i18n="settings.sampleOutgoingSent">${t("settings.sampleOutgoingSent")}</div>
              <span class="message-foot" data-state="sent"><time data-preview-time="${previewTimes[3]}">${formatClock(previewTimes[3])}</time>${previewSendStateSvg}</span>
            </article>
            <div class="typing-indicator preview-typing"><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span><span data-i18n="settings.sampleTyping">${t("settings.sampleTyping")}</span></div>
          </div>
        </div>`;
}

function refreshChatPreviews(dialog: ParentNode) {
  for (const el of dialog.querySelectorAll<HTMLElement>("[data-preview-date]")) {
    const ms = Number(el.dataset.previewDate);
    if (Number.isFinite(ms)) el.textContent = formatLongDay(ms);
  }
  for (const el of dialog.querySelectorAll<HTMLElement>("[data-preview-time]")) {
    const ms = Number(el.dataset.previewTime);
    if (Number.isFinite(ms)) el.textContent = formatClock(ms);
  }
}

export function renderSettingsTemplate(): string {
  return `
  <dialog id="settings" class="settings" aria-labelledby="settings-title">
    <header class="dialog-head"><h2 id="settings-title" data-i18n="settings.title">${t("settings.title")}</h2><form method="dialog"><button id="settings-close" class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button></form></header>
    <div class="settings-layout">
      <nav id="settings-nav" data-i18n-aria-label="settings.navAria" aria-label="${t("settings.navAria")}">
        <input id="settings-search" type="search" data-i18n-aria-label="settings.searchSettings"
          aria-label="${t("settings.searchSettings")}" data-i18n-placeholder="auditUi.searchKeywordPlaceholder"
          placeholder="${t("auditUi.searchKeywordPlaceholder")}" autocomplete="off">
        <p id="settings-search-empty" data-i18n="settings.searchEmpty" hidden>${t("settings.searchEmpty")}</p>
        <span class="nav-group" data-i18n="extras.nav.app">${t("extras.nav.app")}</span>
        <button type="button" data-settings-page="appearance" data-i18n="settings.groups.appearance" aria-current="true">${t("settings.groups.appearance")}</button>
        <button type="button" data-settings-page="behavior" data-i18n="settings.groups.behavior" aria-current="false">${t("settings.groups.behavior")}</button>
        <button type="button" data-settings-page="notifications" data-i18n="settings.groups.notifications" aria-current="false">${t("settings.groups.notifications")}</button>
        <button type="button" data-settings-page="calls" data-i18n="settings.groups.calls" aria-current="false">${t("settings.groups.calls")}</button>
        <span class="nav-group" data-i18n="extras.nav.account">${t("extras.nav.account")}</span>
        <button type="button" data-settings-page="security" data-i18n="settings.groups.security" aria-current="false">${t("settings.groups.security")}</button>
        <button type="button" data-settings-page="account" data-i18n="settings.groups.account" aria-current="false">${t("settings.groups.account")}</button>
        <button type="button" data-settings-page="data" data-i18n="settings.groups.data" aria-current="false">${t("settings.groups.data")}</button>
        <span class="nav-group" data-i18n="extras.nav.more">${t("extras.nav.more")}</span>
        <button type="button" data-settings-page="extensions" data-i18n="settings.groups.extensions" aria-current="false">${t("settings.groups.extensions")}</button>
        <div id="settings-search-results"></div>
        <div class="settings-nav-footer">
          <button id="settings-version-link" class="settings-version-link" type="button"
            data-i18n-aria-label="about.openAria" aria-label="${t("about.openAria")}">
            KoalaChat ${appVersion()} · Apache-2.0
          </button>
          <button id="settings-changelog-link" class="settings-changelog-link" type="button"
            data-i18n="changelog.open">${t("changelog.open")}</button>
        </div>
      </nav>
      <div id="settings-pages" class="settings-pages">
      <section id="settings-appearance" class="settings-content" data-i18n-aria-label="settings.pages.appearance" aria-label="${t("settings.pages.appearance")}">
        ${renderChatPreview()}
        ${renderDesignPicker()}
        <h3 data-i18n="extras.typeTitle">${t("extras.typeTitle")}</h3>
        <div class="settings-card">
          <div class="setting-list">
            <label class="setting-field"><span data-i18n="settings.fontStyle">${t("settings.fontStyle")}</span>
              <select id="pref-font-family">
                <option value="default" data-i18n="extras.font.default">${t("extras.font.default")}</option>
                <option value="system" data-i18n="extras.font.system">${t("extras.font.system")}</option>
                <option value="rounded" data-i18n="extras.font.rounded">${t("extras.font.rounded")}</option>
                <option value="humanist" data-i18n="extras.font.humanist">${t("extras.font.humanist")}</option>
                <option value="serif" data-i18n="extras.font.serif">${t("extras.font.serif")}</option>
                <option value="verdana" data-i18n="extras.font.verdana">${t("extras.font.verdana")}</option>
                <option value="mono" data-i18n="extras.font.mono">${t("extras.font.mono")}</option>
              </select>
            </label>
            <label class="setting-field"><span data-i18n="settings.codeFont">${t("settings.codeFont")}</span>
              <select id="pref-code-font">
                <option value="mono-system" data-i18n="settings.codeFontSystem">${t("settings.codeFontSystem")}</option>
                <option value="cascadia" data-i18n="settings.codeFontCascadia">${t("settings.codeFontCascadia")}</option>
                <option value="consolas">Consolas</option>
                <option value="courier">Courier New</option>
                <option value="fira" data-i18n="settings.codeFontFira">${t("settings.codeFontFira")}</option>
                <option value="jetbrains" data-i18n="settings.codeFontJetbrains">${t("settings.codeFontJetbrains")}</option>
              </select>
            </label>
          </div>
          ${renderFields("type")}
        </div>
        <h3 data-i18n="extras.detailTitle">${t("extras.detailTitle")}</h3>
        <div class="settings-card">
          <div class="custom-appearance-grid">
            <label class="setting-field"><span data-i18n="customStyle.accentGradient">${t("customStyle.accentGradient")}</span>
              <select id="pref-accent-gradient">
                ${accentGradientIds.map((id) => `<option value="${id}" data-i18n="customStyle.gradient.${id}">${tDynamic(`customStyle.gradient.${id}`)}</option>`).join("")}
              </select>
            </label>
            <label class="setting-field"><span data-i18n="customStyle.avatarShape">${t("customStyle.avatarShape")}</span>
              <select id="pref-avatar-shape">
                ${avatarShapeIds.map((id) => `<option value="${id}" data-i18n="customStyle.shape.${id}">${tDynamic(`customStyle.shape.${id}`)}</option>`).join("")}
              </select>
            </label>
          </div>
          <form id="appearance-form">${renderAppearanceFields()}</form>
        </div>
        <details id="modal-backdrop-disclosure" class="settings-disclosure">
          <summary data-i18n="settings.modalBackdropSection">${t("settings.modalBackdropSection")}</summary>
          <div class="setting-list">
            <label class="setting-field"><span data-i18n="settings.modalBackdropStyle">${t("settings.modalBackdropStyle")}</span>
              <select id="pref-modal-backdrop-style">
                <option value="frost" data-i18n="settings.modalBackdropFrost">${t("settings.modalBackdropFrost")}</option>
                <option value="blur" data-i18n="settings.modalBackdropBlurStyle">${t("settings.modalBackdropBlurStyle")}</option>
                <option value="dim" data-i18n="settings.modalBackdropDimStyle">${t("settings.modalBackdropDimStyle")}</option>
              </select>
            </label>
            <label class="setting-field"><span data-i18n="settings.modalBackdropBlur">${t("settings.modalBackdropBlur")}</span>
              <div class="range-row">
                <input id="pref-modal-backdrop-blur" type="range" min="0" max="32" step="1" value="12">
                <span id="modal-backdrop-blur-value" class="setting-value">12 px</span>
              </div>
            </label>
            <label class="setting-field"><span data-i18n="settings.modalBackdropDim">${t("settings.modalBackdropDim")}</span>
              <div class="range-row">
                <input id="pref-modal-backdrop-dim" type="range" min="0" max="90" step="5" value="52">
                <span id="modal-backdrop-dim-value" class="setting-value">52 %</span>
              </div>
            </label>
          </div>
        </details>
        <details id="appearance-advanced" class="settings-disclosure">
          <summary data-i18n="settings.advancedAppearance">${t("settings.advancedAppearance")}</summary>
        <div class="custom-appearance-grid">
          <label class="setting-field"><span data-i18n="settings.chatStyle">${t("settings.chatStyle")}</span>
            <select id="pref-chat-style">
              <option value="bubbles" data-i18n="settings.chatBubbles">${t("settings.chatBubbles")}</option>
              <option value="flat" data-i18n="settings.chatFlat">${t("settings.chatFlat")}</option>
              <option value="irc" data-i18n="settings.chatIrc">${t("settings.chatIrc")}</option>
            </select>
          </label>
          <label class="setting-field"><span data-i18n="settings.ownSide">${t("settings.ownSide")}</span>
            <select id="pref-own-side">
              <option value="right" data-i18n="settings.ownSideRight">${t("settings.ownSideRight")}</option>
              <option value="left" data-i18n="settings.ownSideLeft">${t("settings.ownSideLeft")}</option>
            </select>
          </label>
          <label class="setting-field"><span data-i18n="settings.ownBubble">${t("settings.ownBubble")}</span>
            <select id="pref-own-bubble">
              <option value="accent" data-i18n="settings.ownBubbleAccent">${t("settings.ownBubbleAccent")}</option>
              <option value="neutral" data-i18n="settings.ownBubbleNeutral">${t("settings.ownBubbleNeutral")}</option>
            </select>
          </label>
          <label class="setting-field"><span data-i18n="settings.metaPlacement">${t("settings.metaPlacement")}</span>
            <select id="pref-meta-placement">
              <option value="in" data-i18n="settings.metaIn">${t("settings.metaIn")}</option>
              <option value="out" data-i18n="settings.metaOut">${t("settings.metaOut")}</option>
            </select>
          </label>
          <label class="setting-field"><span data-i18n="settings.sidebarWidth">${t("settings.sidebarWidth")}</span>
            <select id="pref-sidebar-width">
              <option value="compact" data-i18n="settings.sidebarCompact">${t("settings.sidebarCompact")}</option>
              <option value="normal" data-i18n="settings.sidebarNormal">${t("settings.sidebarNormal")}</option>
              <option value="wide" data-i18n="settings.sidebarWide">${t("settings.sidebarWide")}</option>
            </select>
          </label>
          <label class="setting-field"><span data-i18n="settings.customAccent">${t("settings.customAccent")}</span>
            <div class="accent-picker-row">
              <input id="pref-custom-accent" type="color" value="#8c7ae6" data-i18n-aria-label="settings.customAccent" aria-label="${t("settings.customAccent")}">
              <button id="pref-clear-accent" type="button" data-i18n="settings.usePreset">${t("settings.usePreset")}</button>
            </div>
          </label>
          <label class="setting-checkbox"><input id="pref-group-messages" type="checkbox" checked> <span data-i18n="settings.groupMessages">${t("settings.groupMessages")}</span></label>
          <label class="setting-field"><span data-i18n="settings.wallpaper">${t("settings.wallpaper")}</span>
            <select id="pref-wallpaper">
              <option value="none" data-i18n="settings.wallpaperNone">${t("settings.wallpaperNone")}</option>
              <option value="aurora" data-i18n="settings.wallpaperAurora">${t("settings.wallpaperAurora")}</option>
              <option value="dots" data-i18n="settings.wallpaperDots">${t("settings.wallpaperDots")}</option>
              <option value="grid" data-i18n="settings.wallpaperGrid">${t("settings.wallpaperGrid")}</option>
              <option value="mesh" data-i18n="settings.wallpaperMesh">${t("settings.wallpaperMesh")}</option>
              <option value="warm" data-i18n="settings.wallpaperWarm">${t("settings.wallpaperWarm")}</option>
              <option value="custom" data-i18n="settings.wallpaperCustom">${t("settings.wallpaperCustom")}</option>
            </select>
          </label>
          <div id="custom-wallpaper-controls" class="custom-asset-row" hidden>
            <input id="custom-wallpaper-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
            <button id="custom-wallpaper-upload" type="button" data-i18n="settings.wallpaperUpload">${t("settings.wallpaperUpload")}</button>
            <button id="custom-wallpaper-remove" type="button" data-i18n="settings.wallpaperRemove">${t("settings.wallpaperRemove")}</button>
            <label class="setting-field"><span data-i18n="settings.wallpaperBlur">${t("settings.wallpaperBlur")}</span>
              <input id="pref-wallpaper-blur" type="range" min="0" max="30" step="1" value="0">
            </label>
            <label class="setting-field"><span data-i18n="settings.wallpaperFit">${t("settings.wallpaperFit")}</span>
              <select id="pref-wallpaper-fit">
                <option value="cover" data-i18n="settings.wallpaperFitCover">${t("settings.wallpaperFitCover")}</option>
                <option value="contain" data-i18n="settings.wallpaperFitContain">${t("settings.wallpaperFitContain")}</option>
                <option value="tile" data-i18n="settings.wallpaperFitTile">${t("settings.wallpaperFitTile")}</option>
              </select>
            </label>
          </div>
          <label class="setting-field"><span data-i18n="settings.wallpaperDim">${t("settings.wallpaperDim")}</span>
            <input id="pref-wallpaper-dim" type="range" min="0" max="80" step="5" value="0">
          </label>
          <label class="setting-field"><span data-i18n="settings.bubbleRadius">${t("settings.bubbleRadius")}</span>
            <input id="pref-bubble-radius" type="range" min="3" max="22" step="1" value="3">
          </label>
          <label class="setting-checkbox"><input id="pref-reduce-motion" type="checkbox"> <span data-i18n="settings.reduceMotion">${t("settings.reduceMotion")}</span></label>
          <div class="accent-picker-row">
            <label class="setting-field"><span data-i18n="settings.bgColor">${t("settings.bgColor")}</span><input id="pref-custom-bg" type="color" value="#14151e"></label>
            <label class="setting-field"><span data-i18n="settings.ownBubbleColor">${t("settings.ownBubbleColor")}</span><input id="pref-custom-own-bubble" type="color" value="#2c284a"></label>
            <label class="setting-field"><span data-i18n="settings.otherBubbleColor">${t("settings.otherBubbleColor")}</span><input id="pref-custom-other-bubble" type="color" value="#1b1c28"></label>
            <button id="pref-clear-theme-colors" type="button" data-i18n="settings.resetColors">${t("settings.resetColors")}</button>
          </div>
        </div>
        <label class="setting-field"><span data-i18n="settings.customCssVars">${t("settings.customCssVars")}</span>
          <textarea id="pref-custom-css-vars" rows="2" placeholder="--koala-custom: 1"></textarea>
        </label>
        <div class="setting-list">
          <label class="setting-checkbox"><input id="pref-power-level-colors" type="checkbox"> <span data-i18n="settings.powerLevelColors">${t("settings.powerLevelColors")}</span></label>
          <label class="setting-checkbox"><input id="pref-pause-avatars" type="checkbox"> <span data-i18n="settings.pauseAnimatedAvatars">${t("settings.pauseAnimatedAvatars")}</span></label>
          <label class="setting-field"><span data-i18n="settings.powerSavingMode">${t("settings.powerSavingMode")}</span>
            <select id="pref-power-saving">
              <option value="off" data-i18n="settings.powerSavingOff">${t("settings.powerSavingOff")}</option>
              <option value="auto" data-i18n="settings.powerSavingAuto">${t("settings.powerSavingAuto")}</option>
              <option value="on" data-i18n="settings.powerSavingOn">${t("settings.powerSavingOn")}</option>
            </select>
          </label>
          <label class="setting-checkbox"><input id="pref-focus-ring-boost" type="checkbox"> <span data-i18n="roadmap.focusRingBoost">${t("roadmap.focusRingBoost")}</span></label>
          <label class="setting-field"><span data-i18n="roadmap.uiSaturation">${t("roadmap.uiSaturation")}</span>
            <span class="range-field"><input id="pref-ui-saturation" type="range" min="0" max="100" step="5" value="100"><output id="pref-ui-saturation-label" for="pref-ui-saturation" class="range-value">100 %</output></span>
          </label>
          <label class="setting-field"><span data-i18n="roadmap.autoplayGifs">${t("roadmap.autoplayGifs")}</span>
            <select id="pref-autoplay-gifs">
              <option value="always" data-i18n="roadmap.autoplayAlways">${t("roadmap.autoplayAlways")}</option>
              <option value="hover" data-i18n="roadmap.autoplayHover">${t("roadmap.autoplayHover")}</option>
              <option value="never" data-i18n="roadmap.autoplayNever">${t("roadmap.autoplayNever")}</option>
            </select>
          </label>
          <label class="setting-checkbox"><input id="pref-pause-pet-battery" type="checkbox" checked> <span data-i18n="roadmap.pausePetOnBattery">${t("roadmap.pausePetOnBattery")}</span></label>
        </div>
        </details>
        <details id="custom-css-disclosure" class="settings-disclosure">
          <summary data-i18n="settings.customCssTitle">${t("settings.customCssTitle")}</summary>
          <p class="setting-hint" data-i18n="settings.customCssWarning">${t("settings.customCssWarning")}</p>
          <label class="setting-checkbox"><input id="pref-custom-css-enabled" type="checkbox"> <span data-i18n="settings.customCssEnable">${t("settings.customCssEnable")}</span></label>
          <textarea id="pref-custom-css" rows="6" spellcheck="false" placeholder="/* Custom CSS */"></textarea>
        </details>
        <h3 data-i18n="motion.title">${t("motion.title")}</h3>
        <div class="settings-card motion-studio" id="motion-settings-card">
          <div class="motion-studio-bar">
            <div class="profile-chip-row motion-presets">
              ${motionPresets.map((p) => `<button type="button" data-motion-preset="${p.id}" data-i18n="motion.preset.${p.id}">${tDynamic(`motion.preset.${p.id}`)}</button>`).join("")}
            </div>
            <label class="motion-speed-inline"><span data-i18n="motion.scale">${t("motion.scale")}</span>
              <select id="pref-motion-scale">
                <option value="fast" data-i18n="motion.scaleFast">${t("motion.scaleFast")}</option>
                <option value="normal" data-i18n="motion.scaleNormal">${t("motion.scaleNormal")}</option>
                <option value="relaxed" data-i18n="motion.scaleRelaxed">${t("motion.scaleRelaxed")}</option>
              </select>
            </label>
          </div>
          <div class="anim-preview-stage" aria-live="polite">
            <div class="anim-preview-row">
              <article id="anim-preview-article" class="message anim-preview-bubble" data-anim-test="enter" title="${t("motion.previewEnter")}">${t("motion.previewSample")}</article>
              <button id="anim-preview-react" type="button" class="reaction-chip" data-anim-test="reaction" title="${t("motion.previewReaction")}">👍 1</button>
              <span class="anim-preview-typing-wrap"><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span><span data-i18n="settings.sampleTyping">${t("settings.sampleTyping")}</span></span>
            </div>
            <div class="anim-preview-minis">
              <button type="button" class="anim-preview-mini" data-anim-test="scroll"><div id="anim-preview-scroll" class="anim-preview-scrollbox"><div>1 · Eukalyptus</div><div>2 · Koala</div><div>3 · Chat</div></div></button>
              <button type="button" class="anim-preview-mini" data-anim-test="chatSwitch"><span id="anim-preview-switch" class="anim-preview-switch-label">#general</span></button>
              <button type="button" class="anim-preview-mini" data-anim-test="modal"><span id="anim-preview-modal" class="anim-preview-modal-pill">Dialog</span></button>
            </div>
          </div>
          <div class="anim-grid motion-matrix">
            <div class="motion-row"><label for="pref-anim-enter" data-i18n="motion.enter">${t("motion.enter")}</label><select id="pref-anim-enter">${animMessageEnterIds.map((id) => `<option value="${id}">${tDynamic(`motion.enterOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="enter" data-icon="play" aria-label="${t("motion.previewEnter")}" title="${t("motion.previewEnter")}"></button></div>
            <div class="motion-row"><label for="pref-anim-send" data-i18n="motion.send">${t("motion.send")}</label><select id="pref-anim-send">${animMessageSendIds.map((id) => `<option value="${id}">${tDynamic(`motion.sendOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="send" data-icon="play" aria-label="${t("motion.previewSend")}" title="${t("motion.previewSend")}"></button></div>
            <div class="motion-row"><label for="pref-anim-delete" data-i18n="motion.delete">${t("motion.delete")}</label><select id="pref-anim-delete">${animMessageDeleteIds.map((id) => `<option value="${id}">${tDynamic(`motion.deleteOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="delete" data-icon="play" aria-label="${t("motion.previewDelete")}" title="${t("motion.previewDelete")}"></button></div>
            <div class="motion-row"><label for="pref-anim-edit" data-i18n="motion.edit">${t("motion.edit")}</label><select id="pref-anim-edit">${animMessageEditIds.map((id) => `<option value="${id}">${tDynamic(`motion.editOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="edit" data-icon="play" aria-label="${t("motion.previewEdit")}" title="${t("motion.previewEdit")}"></button></div>
            <div class="motion-row"><label for="pref-anim-reply" data-i18n="motion.reply">${t("motion.reply")}</label><select id="pref-anim-reply">${animReplyJumpIds.map((id) => `<option value="${id}">${tDynamic(`motion.replyOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="reply" data-icon="play" aria-label="${t("motion.previewReply")}" title="${t("motion.previewReply")}"></button></div>
            <div class="motion-row"><label for="pref-anim-reaction" data-i18n="motion.reaction">${t("motion.reaction")}</label><select id="pref-anim-reaction">${animReactionIds.map((id) => `<option value="${id}">${tDynamic(`motion.reactionOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="reaction" data-icon="play" aria-label="${t("motion.previewReaction")}" title="${t("motion.previewReaction")}"></button></div>
            <div class="motion-row"><label for="pref-anim-scroll" data-i18n="motion.scroll">${t("motion.scroll")}</label><select id="pref-anim-scroll">${animScrollIds.map((id) => `<option value="${id}">${tDynamic(`motion.scrollOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="scroll" data-icon="play" aria-label="${t("motion.previewScroll")}" title="${t("motion.previewScroll")}"></button></div>
            <div class="motion-row"><label for="pref-anim-chat-switch" data-i18n="motion.chatSwitch">${t("motion.chatSwitch")}</label><select id="pref-anim-chat-switch">${animChatSwitchIds.map((id) => `<option value="${id}">${tDynamic(`motion.chatSwitchOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="chatSwitch" data-icon="play" aria-label="${t("motion.previewChatSwitch")}" title="${t("motion.previewChatSwitch")}"></button></div>
            <div class="motion-row"><label for="pref-anim-modal" data-i18n="motion.modal">${t("motion.modal")}</label><select id="pref-anim-modal">${animModalIds.map((id) => `<option value="${id}">${tDynamic(`motion.modalOpt.${id}`)}</option>`).join("")}</select><button type="button" class="motion-play" data-anim-test="modal" data-icon="play" aria-label="${t("motion.previewModal")}" title="${t("motion.previewModal")}"></button></div>
            <div class="motion-row"><label for="pref-anim-typing" data-i18n="motion.typing">${t("motion.typing")}</label><select id="pref-anim-typing">${animTypingIds.map((id) => `<option value="${id}">${tDynamic(`motion.typingOpt.${id}`)}</option>`).join("")}</select><span class="motion-play-spacer" aria-hidden="true"></span></div>
          </div>
          <p class="setting-hint motion-hint-foot" data-i18n="motion.hint">${t("motion.hint")}</p>
        </div>
        <details id="koala-pet-disclosure" class="settings-disclosure">
          <summary data-i18n="settings.petSection">${t("settings.petSection")}</summary>
          <div class="koala-settings-preview">
            <span id="settings-koala-preview" class="koala" data-koala="idle" aria-hidden="true"></span>
            <button id="settings-koala-wave" type="button" data-i18n="koala.petLabel">${t("koala.petLabel")}</button>
          </div>
          <label class="setting-checkbox"><input id="pref-koala-pet" type="checkbox" checked> <span data-i18n="settings.koalaPet">${t("settings.koalaPet")}</span></label>
          <div id="desktop-pet-settings">
            <label class="setting-checkbox"><input id="pref-desktop-pet" type="checkbox"> <span data-i18n="settings.desktopPet">${t("settings.desktopPet")}</span></label>
            <label class="setting-field"><span data-i18n="settings.desktopPetSize">${t("settings.desktopPetSize")}</span>
              <select id="pref-desktop-pet-size">
                <option value="small" data-i18n="settings.desktopPetSmall">${t("settings.desktopPetSmall")}</option>
                <option value="medium" data-i18n="settings.desktopPetMedium">${t("settings.desktopPetMedium")}</option>
                <option value="large" data-i18n="settings.desktopPetLarge">${t("settings.desktopPetLarge")}</option>
              </select>
            </label>
            <label class="setting-checkbox"><input id="pref-desktop-pet-on-top" type="checkbox"> <span data-i18n="settings.desktopPetAlwaysOnTop">${t("settings.desktopPetAlwaysOnTop")}</span></label>
            <label class="setting-field"><span data-i18n="settings.desktopPetLevel">${t("settings.desktopPetLevel")}</span>
              <select id="pref-desktop-pet-level">
                <option value="floating" data-i18n="settings.desktopPetFloating">${t("settings.desktopPetFloating")}</option>
                <option value="screen-saver" data-i18n="settings.desktopPetAboveFullscreen">${t("settings.desktopPetAboveFullscreen")}</option>
              </select>
            </label>
          </div>
        </details>
        <button id="appearance-reset" class="settings-reset" type="button" data-i18n="settings.resetDefault">${t("settings.resetDefault")}</button>
      </section>
      <section id="settings-behavior" class="settings-content" data-i18n-aria-label="settings.pages.behavior" aria-label="${t("settings.pages.behavior")}" hidden>
        <div class="settings-card">
          <div class="preferences-form">
            <label class="setting-field"><span data-i18n="settings.languageLabel">${t("settings.languageLabel")}</span>
              <select id="pref-language">${renderLanguageOptions()}</select>
            </label>
            <label class="setting-field"><span data-i18n="settings.sendKey">${t("settings.sendKey")}</span>
              <select id="pref-send-key">
                <option value="enter" data-i18n="settings.sendKeyEnter">${t("settings.sendKeyEnter")}</option>
                <option value="ctrl-enter" data-i18n="settings.sendKeyCtrlEnter">${t("settings.sendKeyCtrlEnter")}</option>
              </select>
            </label>
            <label class="setting-field"><span data-i18n="settings.longMode">${t("settings.longMode")}</span>
              <select id="pref-long-mode">
                <option value="ask" data-i18n="settings.longModeAsk">${t("settings.longModeAsk")}</option>
                <option value="split" data-i18n="settings.longModeSplit">${t("settings.longModeSplit")}</option>
                <option value="file" data-i18n="settings.longModeFile">${t("settings.longModeFile")}</option>
              </select>
            </label>
          </div>
        </div>
        <h3 data-i18n="previews.title">${t("previews.title")}</h3>
        <div class="settings-card">${renderFields("previews")}</div>
        <details id="gif-search-disclosure" class="settings-disclosure">
          <summary data-i18n="gifSearch.title">${t("gifSearch.title")}</summary>
          <p class="setting-hint" data-i18n="gifSearch.privacyHint">${t("gifSearch.privacyHint")}</p>
          <label class="setting-checkbox"><input id="pref-gif-search-enabled" type="checkbox"> <span data-i18n="gifSearch.enable">${t("gifSearch.enable")}</span></label>
          <label class="setting-field"><span data-i18n="gifSearch.endpoint">${t("gifSearch.endpoint")}</span>
            <input id="pref-gif-search-endpoint" type="url" placeholder="https://api.example.org/v2/search">
          </label>
          <label class="setting-field"><span data-i18n="gifSearch.apiKey">${t("gifSearch.apiKey")}</span>
            <input id="pref-gif-search-key" type="password" autocomplete="off" data-i18n-placeholder="gifSearch.apiKeyPlaceholder" placeholder="${t("gifSearch.apiKeyPlaceholder")}">
          </label>
        </details>
        <h3 data-i18n="extras.chatDisplayTitle">${t("extras.chatDisplayTitle")}</h3>
        <div class="settings-card">${renderFields("chatDisplay")}</div>
        <h3 data-i18n="extras.notationTitle">${t("extras.notationTitle")}</h3>
        <div class="settings-card">${renderFields("notation")}</div>
        <h3 data-i18n="extras.storageTitle">${t("extras.storageTitle")}</h3>
        <div class="settings-card">
          <p class="setting-hint" data-i18n="extras.storageHint">${t("extras.storageHint")}</p>
          <div class="settings-actions">
            <span id="media-cache-stats" class="setting-hint"></span>
            <button id="clear-media-cache" type="button" data-i18n="settings.clearMediaCache">${t("settings.clearMediaCache")}</button>
          </div>
          <p id="room-storage-empty" class="setting-hint" data-i18n="extras.storageEmpty">${t("extras.storageEmpty")}</p>
          <ul id="room-storage-list" class="snippet-list"></ul>
        </div>
        <details id="behavior-advanced" class="settings-disclosure">
          <summary data-i18n="settings.advancedBehavior">${t("settings.advancedBehavior")}</summary>
          <div class="preferences-form">
          <label class="setting-checkbox" id="row-close-tray"><input id="pref-close-tray" type="checkbox" checked> <span data-i18n="settings.closeToTray">${t("settings.closeToTray")}</span></label>
          <label class="setting-checkbox" id="row-launch-at-login"><input id="pref-launch-at-login" type="checkbox"> <span data-i18n="settings.launchAtLogin">${t("settings.launchAtLogin")}</span></label>
          <p id="portable-autostart-hint" class="setting-hint" data-i18n="settings.launchAtLoginPortableHint" hidden>${t("settings.launchAtLoginPortableHint")}</p>
          <label class="setting-checkbox" id="row-start-minimized"><input id="pref-start-minimized" type="checkbox"> <span data-i18n="settings.startMinimized">${t("settings.startMinimized")}</span></label>
          <label class="setting-checkbox" id="row-disable-gpu"><input id="pref-disable-gpu" type="checkbox"> <span data-i18n="settings.disableGpu">${t("settings.disableGpu")}</span></label>
          <label class="setting-checkbox"><input id="pref-auto-load-images" type="checkbox" checked> <span data-i18n="settings.autoLoadImages">${t("settings.autoLoadImages")}</span></label>
          <label class="setting-checkbox"><input id="pref-compress-images" type="checkbox"> <span data-i18n="settings.compressImages">${t("settings.compressImages")}</span></label>
          <label class="setting-checkbox"><input id="pref-strip-metadata" type="checkbox" checked> <span data-i18n="phase1.stripMediaMetadata">${t("phase1.stripMediaMetadata")}</span></label>
          <p class="setting-hint" data-i18n="phase1.stripMediaMetadataHint">${t("phase1.stripMediaMetadataHint")}</p>
          <div id="spellcheck-languages-row" class="setting-field" hidden>
            <span data-i18n="phase1.spellcheckLanguages">${t("phase1.spellcheckLanguages")}</span>
            <div id="spellcheck-languages-list" class="spellcheck-lang-list"></div>
          </div>
          <label class="setting-field"><span data-i18n="settings.imageZoomAnchor">${t("settings.imageZoomAnchor")}</span>
            <select id="pref-image-zoom-anchor">
              <option value="center" data-i18n="settings.imageZoomCenter">${t("settings.imageZoomCenter")}</option>
              <option value="cursor" data-i18n="settings.imageZoomCursor">${t("settings.imageZoomCursor")}</option>
            </select>
          </label>
          <label class="setting-checkbox"><input id="pref-send-typing" type="checkbox" checked> <span data-i18n="settings.sendTyping">${t("settings.sendTyping")}</span></label>
          <label class="setting-field"><span data-i18n="settings.keywordHighlights">${t("settings.keywordHighlights")}</span>
            <input id="pref-keywords" type="text" maxlength="500" data-i18n-placeholder="settings.keywordPlaceholder" placeholder="${t("settings.keywordPlaceholder")}">
          </label>
          <label class="setting-checkbox"><input id="pref-developer-mode" type="checkbox"> <span data-i18n="phase1.developerMode">${t("phase1.developerMode")}</span></label>
          <p class="setting-hint" data-i18n="phase1.developerModeHint">${t("phase1.developerModeHint")}</p>
          <label class="setting-checkbox"><input id="pref-streamer-mode" type="checkbox"> <span data-i18n="roadmap.streamerMode">${t("roadmap.streamerMode")}</span></label>
          <p class="setting-hint" data-i18n="roadmap.streamerModeHint">${t("roadmap.streamerModeHint")}</p>
        </div>
        </details>
        <details id="shortcut-options" class="settings-disclosure">
          <summary data-i18n="settings.shortcutsTitle">${t("settings.shortcutsTitle")}</summary>
        <div class="setting-fields behavior-fields">
          ${shortcutActions.map((action) => `<label class="setting-field">
            <span data-i18n="${shortcutLabels[action]}">${t(shortcutLabels[action])}</span>
            <input id="shortcut-${action}" type="text" readonly data-i18n-title="settings.shortcutRecordHint"
              title="${t("settings.shortcutRecordHint")}">
          </label>`).join("")}
          ${globalShortcutActions.map((action) => `<label class="setting-field global-shortcut" hidden>
            <span data-i18n="globalShortcuts.${action}">${t(`globalShortcuts.${action}`)}</span>
            <input id="global-shortcut-${action}" type="text" readonly data-i18n-title="globalShortcuts.hint"
              title="${t("globalShortcuts.hint")}">
          </label>`).join("")}
          <button id="reset-shortcuts" type="button" data-i18n="settings.resetShortcuts">${t("settings.resetShortcuts")}</button>
        </div>
        <ul class="builtin-commands">
          <li><code data-i18n="settings.shortcutKeysFormat">${t("settings.shortcutKeysFormat")}</code> · <span data-i18n="settings.shortcutFormat">${t("settings.shortcutFormat")}</span></li>
          <li><code data-i18n="settings.shortcutKeysPaste">${t("settings.shortcutKeysPaste")}</code> · <span data-i18n="settings.shortcutPaste">${t("settings.shortcutPaste")}</span></li>
          <li><code data-i18n="settings.shortcutKeysSend">${t("settings.shortcutKeysSend")}</code> · <span data-i18n="settings.shortcutSend">${t("settings.shortcutSend")}</span></li>
          <li><code data-i18n="settings.shortcutKeysNav">${t("settings.shortcutKeysNav")}</code> · <span data-i18n="settings.shortcutNav">${t("settings.shortcutNav")}</span></li>
          <li><code data-i18n="settings.shortcutKeysEsc">${t("settings.shortcutKeysEsc")}</code> · <span data-i18n="settings.shortcutEsc">${t("settings.shortcutEsc")}</span></li>
        </ul>
        </details>
      </section>
      <section id="settings-notifications" class="settings-content" data-i18n-aria-label="settings.groups.notifications" aria-label="${t("settings.groups.notifications")}" hidden>
        <h3 class="settings-section-title" data-i18n="settings.groups.notifications">${t("settings.groups.notifications")}</h3>
        <div class="settings-card">
          <div class="preferences-form">
            <label class="setting-field"><span data-i18n="settings.desktopNotifications">${t("settings.desktopNotifications")}</span>
              <select id="pref-notifications">
                <option value="all" data-i18n="settings.notifyAll">${t("settings.notifyAll")}</option>
                <option value="mentions" data-i18n="settings.notifyMentions">${t("settings.notifyMentions")}</option>
                <option value="off" data-i18n="settings.notifyOff">${t("settings.notifyOff")}</option>
              </select>
            </label>
            <fieldset id="notification-profiles">
              <legend data-i18n="settings.notificationProfiles">${t("settings.notificationProfiles")}</legend>
              <p class="setting-hint" data-i18n="settings.notificationProfilesHint">${t("settings.notificationProfilesHint")}</p>
              <div class="settings-actions">
                <button type="button" data-notification-profile="all" data-i18n="settings.notifyAll">${t("settings.notifyAll")}</button>
                <button type="button" data-notification-profile="mentions" data-i18n="settings.notifyMentions">${t("settings.notifyMentions")}</button>
                <button type="button" data-notification-profile="focus" data-i18n="settings.notificationFocus">${t("settings.notificationFocus")}</button>
                <button type="button" data-notification-profile="quiet" data-i18n="settings.notificationQuiet">${t("settings.notificationQuiet")}</button>
              </div>
            </fieldset>
            <label class="setting-checkbox"><input id="pref-notification-preview" type="checkbox" checked> <span data-i18n="settings.notifyPreview">${t("settings.notifyPreview")}</span></label>
            <label class="setting-checkbox"><input id="pref-badge-mentions-only" type="checkbox"> <span data-i18n="roadmap.badgeMentionsOnly">${t("roadmap.badgeMentionsOnly")}</span></label>
            <label class="setting-field"><span data-i18n="phase1.notifyPreviewMode">${t("phase1.notifyPreviewMode")}</span>
              <select id="pref-notification-preview-mode">
                <option value="full" data-i18n="phase1.notifyPreviewFull">${t("phase1.notifyPreviewFull")}</option>
                <option value="name" data-i18n="phase1.notifyPreviewName">${t("phase1.notifyPreviewName")}</option>
                <option value="none" data-i18n="phase1.notifyPreviewNone">${t("phase1.notifyPreviewNone")}</option>
              </select>
            </label>
            <label class="setting-checkbox"><input id="pref-notification-sound" type="checkbox" checked> <span data-i18n="settings.notifySound">${t("settings.notifySound")}</span></label>
            <label class="setting-field"><span data-i18n="settings.notificationVolume">${t("settings.notificationVolume")}</span>
              <input id="pref-notification-volume" type="range" min="0" max="100">
            </label>
            <div class="settings-actions">
              <button id="pref-test-sound" type="button" data-i18n="settings.testSound">${t("settings.testSound")}</button>
              <button id="pref-test-notification" type="button" data-i18n="settings.testNotification">${t("settings.testNotification")}</button>
            </div>
            <label class="setting-checkbox"><input id="pref-quiet-hours" type="checkbox"> <span data-i18n="settings.quietHours">${t("settings.quietHours")}</span></label>
            <div class="custom-appearance-grid">
              <label class="setting-field"><span data-i18n="settings.quietStart">${t("settings.quietStart")}</span><input id="pref-quiet-start" type="time" value="22:00"></label>
              <label class="setting-field"><span data-i18n="settings.quietEnd">${t("settings.quietEnd")}</span><input id="pref-quiet-end" type="time" value="07:00"></label>
            </div>
            <fieldset id="notification-placement">
              <legend data-i18n="settings.notificationPlacement">${t("settings.notificationPlacement")}</legend>
              <p class="setting-hint" data-i18n="settings.notificationPlacementHint">${t("settings.notificationPlacementHint")}</p>
              <div class="notification-placement-grid">
                <label class="setting-field"><span data-i18n="settings.toastCorner">${t("settings.toastCorner")}</span>
                  <select id="pref-toast-corner">
                    <option value="bottom-right" data-i18n="settings.toastCornerBottomRight">${t("settings.toastCornerBottomRight")}</option>
                    <option value="top-right" data-i18n="settings.toastCornerTopRight">${t("settings.toastCornerTopRight")}</option>
                    <option value="bottom-left" data-i18n="settings.toastCornerBottomLeft">${t("settings.toastCornerBottomLeft")}</option>
                    <option value="top-left" data-i18n="settings.toastCornerTopLeft">${t("settings.toastCornerTopLeft")}</option>
                  </select>
                </label>
                <label class="setting-field"><span data-i18n="settings.toastDisplay">${t("settings.toastDisplay")}</span>
                  <select id="pref-toast-display"></select>
                </label>
                <label class="setting-field"><span data-i18n="settings.toastSeconds">${t("settings.toastSeconds")}</span>
                  <input id="pref-toast-seconds" type="number" min="3" max="30" step="1" inputmode="numeric">
                </label>
              </div>
            </fieldset>
          </div>
        </div>
        <section id="account-notifications" hidden>
          <h3 data-i18n="settings.accountNotifications">${t("settings.accountNotifications")}</h3>
          <ul id="account-rule-list" class="room-rule-list account-rule-list"></ul>
        </section>
        <h3 data-i18n="extras.styleTitle">${t("extras.styleTitle")}</h3>
        <div class="settings-card">${renderFields("styles")}</div>
        <details id="sound-settings-disclosure" class="settings-disclosure">
          <summary data-i18n="extras.soundTitle">${t("extras.soundTitle")}</summary>
          ${renderSoundSettings()}
          <div id="custom-sounds-box">
            <h4 data-i18n="customStyle.soundsTitle">${t("customStyle.soundsTitle")}</h4>
            <p class="setting-hint" data-i18n="customStyle.soundHint">${t("customStyle.soundHint")}</p>
            <input id="custom-sound-file" type="file" accept="audio/wav,audio/ogg,audio/mpeg,audio/mp4" hidden>
            <div class="custom-asset-row"><button id="custom-sound-upload" type="button" data-i18n="customStyle.soundUpload">${t("customStyle.soundUpload")}</button></div>
            <ul id="custom-sound-list" class="custom-sound-list"></ul>
          </div>
        </details>
        <div class="room-rules-head">
          <h3 data-i18n="extras.roomsTitle">${t("extras.roomsTitle")}</h3>
          <input id="room-rule-filter" class="room-rule-filter" type="search" data-i18n-placeholder="common.search" placeholder="${t("common.search")}" hidden>
        </div>
        <ul id="room-rule-list" class="room-rule-list"></ul>
      </section>
      <section id="settings-calls" class="settings-content" aria-labelledby="settings-calls-heading" hidden>
        <h3 id="settings-calls-heading" class="settings-section-title" data-i18n="settings.pages.calls">${t("settings.pages.calls")}</h3>
        <div class="settings-card">
          <div class="setting-fields behavior-fields">
            <label class="setting-field"><span data-i18n="settings.callMicrophone">${t("settings.callMicrophone")}</span>
              <span class="setting-control-row"><select id="pref-call-microphone"></select><button id="test-call-microphone" type="button">${t("settings.testMicrophone")}</button></span>
            </label>
            <meter id="call-microphone-level" min="0" max="1" value="0" data-i18n-aria-label="settings.microphoneLevel" aria-label="${t("settings.microphoneLevel")}" hidden></meter>
            <label class="setting-checkbox"><input id="pref-call-gate" type="checkbox"> <span data-i18n="settings.callNoiseGate">${t("settings.callNoiseGate")}</span></label>
            <label class="setting-field"><span data-i18n="settings.callNoiseGateThreshold">${t("settings.callNoiseGateThreshold")}</span>
              <span class="range-field"><input id="pref-call-gate-threshold" type="range" min="-70" max="-20" step="1"><output id="pref-call-gate-threshold-label" for="pref-call-gate-threshold" class="range-value"></output></span>
            </label>
            <p class="setting-hint" data-i18n="settings.callNoiseGateHint">${t("settings.callNoiseGateHint")}</p>
            <label class="setting-checkbox"><input id="pref-call-muted-speaking-notify" type="checkbox"> <span data-i18n="settings.callMutedSpeakingNotify">${t("settings.callMutedSpeakingNotify")}</span></label>
            <label class="setting-checkbox"><input id="pref-call-muted-speaking-sound" type="checkbox"> <span data-i18n="settings.callMutedSpeakingSound">${t("settings.callMutedSpeakingSound")}</span></label>
            <label class="setting-checkbox"><input id="pref-call-muted-speaking-overlay" type="checkbox"> <span data-i18n="settings.callMutedSpeakingOverlay">${t("settings.callMutedSpeakingOverlay")}</span></label>
            <label class="setting-field"><span data-i18n="settings.callSpeaker">${t("settings.callSpeaker")}</span>
              <span class="setting-control-row"><select id="pref-call-speaker"></select><button id="test-call-speaker" type="button" data-i18n="settings.testSpeaker">${t("settings.testSpeaker")}</button></span>
            </label>
            <label class="setting-field"><span data-i18n="settings.callVolume">${t("settings.callVolume")}</span>
              <span class="range-field"><input id="pref-call-volume" type="range" min="1" max="300" step="1"><output id="pref-call-volume-label" for="pref-call-volume" class="range-value"></output></span>
            </label>
            <label class="setting-checkbox"><input id="pref-call-compression" type="checkbox"> <span data-i18n="settings.callSpeechCompression">${t("settings.callSpeechCompression")}</span></label>
            <label class="setting-checkbox"><input id="pref-call-clarity" type="checkbox"> <span data-i18n="settings.callSpeechClarity">${t("settings.callSpeechClarity")}</span></label>
            <p class="setting-hint" data-i18n="settings.callPlaybackHint">${t("settings.callPlaybackHint")}</p>
            <div class="settings-actions"><button id="reset-call-playback" type="button" data-i18n="settings.callPlaybackReset">${t("settings.callPlaybackReset")}</button></div>
            <label class="setting-field"><span data-i18n="settings.callCamera">${t("settings.callCamera")}</span>
              <span class="setting-control-row"><select id="pref-call-camera"></select><button id="test-call-camera" type="button">${t("settings.testCamera")}</button></span>
            </label>
            <label class="setting-checkbox"><input id="pref-mirror-local-video" type="checkbox" checked> <span data-i18n="roadmap.mirrorLocalVideo">${t("roadmap.mirrorLocalVideo")}</span></label>
            <video id="call-camera-preview" autoplay muted playsinline hidden></video>
            <div class="settings-actions"><button id="refresh-call-devices" type="button" data-i18n="settings.refreshCallDevices">${t("settings.refreshCallDevices")}</button></div>
          </div>
          <p id="call-device-test-status" class="setting-hint" role="status"></p>
        </div>
        <div class="settings-card">
          <div class="setting-list">
            <label class="setting-checkbox"><input id="pref-call-ring" type="checkbox"> <span data-i18n="settings.callRing">${t("settings.callRing")}</span></label>
            <label class="setting-checkbox"><input id="pref-call-noise" type="checkbox"> <span data-i18n="settings.callNoise">${t("settings.callNoise")}</span></label>
            <label class="setting-checkbox"><input id="pref-call-echo" type="checkbox"> <span data-i18n="settings.callEcho">${t("settings.callEcho")}</span></label>
            <label class="setting-checkbox"><input id="pref-call-gain" type="checkbox"> <span data-i18n="settings.callGain">${t("settings.callGain")}</span></label>
            <label class="setting-field"><span data-i18n="phase1.callInputGain">${t("phase1.callInputGain")}</span>
              <span class="range-field"><input id="pref-call-input-gain" type="range" min="0" max="200" step="5" value="100"><output id="pref-call-input-gain-label" for="pref-call-input-gain" class="range-value">100 %</output></span>
            </label>
            <label class="setting-checkbox"><input id="pref-force-turn" type="checkbox"> <span data-i18n="phase1.forceTurnRelay">${t("phase1.forceTurnRelay")}</span></label>
            <p class="setting-hint" data-i18n="phase1.forceTurnRelayHint">${t("phase1.forceTurnRelayHint")}</p>
          </div>
        </div>
        <details id="voice-advanced-disclosure" class="settings-disclosure">
          <summary data-i18n="voiceAdvanced.title">${t("voiceAdvanced.title")}</summary>
          <div class="setting-fields behavior-fields">
            <label class="setting-field"><span data-i18n="voiceAdvanced.inputMode">${t("voiceAdvanced.inputMode")}</span>
              <select id="pref-call-input-mode">
                <option value="vad" data-i18n="voiceAdvanced.modeVad">${t("voiceAdvanced.modeVad")}</option>
                <option value="ptt" data-i18n="voiceAdvanced.modePtt">${t("voiceAdvanced.modePtt")}</option>
              </select>
            </label>
            <label class="setting-field"><span data-i18n="voiceAdvanced.pttKey">${t("voiceAdvanced.pttKey")}</span>
              <input id="pref-call-ptt-key" type="text" maxlength="24" placeholder="Space">
            </label>
            <label class="setting-field"><span data-i18n="voiceAdvanced.pttDelay">${t("voiceAdvanced.pttDelay")}</span>
              <input id="pref-call-ptt-delay" type="number" min="0" max="500" step="10" value="120">
            </label>
          </div>
        </details>
        <details id="overlay-settings-disclosure" class="settings-disclosure">
          <summary data-i18n="overlay.title">${t("overlay.title")}</summary>
          <div id="overlay-settings-card">
            <p class="setting-hint" data-i18n="overlay.hint">${t("overlay.hint")}</p>
            <div class="setting-list">
              <label class="setting-checkbox"><input id="pref-overlay-enabled" type="checkbox"> <span data-i18n="overlay.enabled">${t("overlay.enabled")}</span></label>
              <label class="setting-field"><span data-i18n="overlay.corner">${t("overlay.corner")}</span>
                <select id="pref-overlay-corner">
                  <option value="top-left">${t("settings.toastCornerTopLeft")}</option>
                  <option value="top-right">${t("settings.toastCornerTopRight")}</option>
                  <option value="bottom-left">${t("settings.toastCornerBottomLeft")}</option>
                  <option value="bottom-right">${t("settings.toastCornerBottomRight")}</option>
                </select>
              </label>
              <label class="setting-field"><span data-i18n="overlay.display">${t("overlay.display")}</span>
                <select id="pref-overlay-display">
                  <option value="primary">${t("settings.toastDisplayPrimary")}</option>
                  <option value="cursor">${t("settings.toastDisplayCursor")}</option>
                  <option value="window">${t("settings.toastDisplayWindow")}</option>
                </select>
              </label>
              <label class="setting-field"><span data-i18n="overlay.opacity">${t("overlay.opacity")}</span>
                <input id="pref-overlay-opacity" type="range" min="30" max="100" step="5" value="90">
              </label>
              <label class="setting-field"><span data-i18n="overlay.scale">${t("overlay.scale")}</span>
                <input id="pref-overlay-scale" type="range" min="75" max="150" step="5" value="100">
              </label>
              <label class="setting-checkbox"><input id="pref-overlay-speaking-only" type="checkbox"> <span data-i18n="overlay.speakingOnly">${t("overlay.speakingOnly")}</span></label>
              <label class="setting-checkbox"><input id="pref-overlay-show-avatars" type="checkbox" checked> <span data-i18n="overlay.showAvatars">${t("overlay.showAvatars")}</span></label>
              <label class="setting-checkbox"><input id="pref-overlay-locked" type="checkbox" checked> <span data-i18n="overlay.locked">${t("overlay.locked")}</span></label>
              <label class="setting-checkbox"><input id="pref-overlay-compact" type="checkbox"> <span data-i18n="overlay.compact">${t("overlay.compact")}</span></label>
            </div>
            <div class="settings-actions">
              <button id="overlay-toggle-btn" type="button" data-i18n="overlay.toggleNow">${t("overlay.toggleNow")}</button>
              <button id="overlay-lock-btn" type="button" data-i18n="overlay.unlockDrag">${t("overlay.unlockDrag")}</button>
            </div>
          </div>
        </details>
        ${renderCallServer()}
      </section>
      ${renderTranscriptSettings()}
      <section id="settings-extensions" class="settings-content" data-i18n-aria-label="settings.pages.extensions" aria-label="${t("settings.pages.extensions")}" hidden>
        <div class="ext-toolbar">
          <p class="setting-hint" data-i18n="extensions.updateSource">${t("extensions.updateSource")}</p>
          <button id="extension-update" type="button" class="ext-secondary" data-i18n="extensions.checkUpdates" hidden>${t("extensions.checkUpdates")}</button>
        </div>
        <p id="extension-update-status" role="status"></p>
        <div class="ext-layout">
          <div class="ext-list-column">
            <div class="ext-tabs" role="tablist" data-i18n-aria-label="settings.groups.extensions" aria-label="${t("settings.groups.extensions")}">
              <button type="button" role="tab" data-ext-tab="installed" aria-selected="true"><span data-i18n="extensions.tabInstalled">${t("extensions.tabInstalled")}</span><span class="ext-tab-count"></span></button>
              <button type="button" role="tab" data-ext-tab="official" aria-selected="false" tabindex="-1"><span data-i18n="extensions.tabOfficial">${t("extensions.tabOfficial")}</span><span class="ext-tab-count"></span></button>
              <button type="button" role="tab" data-ext-tab="own" aria-selected="false" tabindex="-1"><span data-i18n="extensions.tabOwn">${t("extensions.tabOwn")}</span><span class="ext-tab-count"></span></button>
            </div>
            <input id="ext-search" type="search" autocomplete="off" data-i18n-placeholder="extensions.search" placeholder="${t("extensions.search")}" data-i18n-aria-label="extensions.search" aria-label="${t("extensions.search")}">
            <ul id="ext-cards" class="ext-cards"></ul>
            <p id="ext-empty" class="setting-hint" data-i18n="extensions.noMatch" hidden>${t("extensions.noMatch")}</p>
            <div id="ext-own" class="ext-own" hidden>
              <span class="ext-own-icon" aria-hidden="true"></span>
              <strong data-i18n="extensions.ownTitle">${t("extensions.ownTitle")}</strong>
              <p class="setting-hint" data-i18n="extensions.ownText">${t("extensions.ownText")}</p>
              <p class="setting-hint" data-i18n="extensions.bundledHint">${t("extensions.bundledHint")}</p>
              <button type="button" class="ext-secondary" disabled data-i18n="extensions.ownChoose">${t("extensions.ownChoose")}</button>
            </div>
          </div>
          <div id="ext-details" class="ext-details">
            <div class="ext-detail" data-ext-detail="whisper" hidden>
            <section id="whisper-extension" hidden>
              <p id="whisper-status" role="status"></p>
              <p class="setting-hint" data-i18n="extensions.whisperSource">${t("extensions.whisperSource")}</p>
              <button type="button" id="whisper-install" data-i18n="extensions.install">${t("extensions.install")}</button>
              <button type="button" id="whisper-cancel-install" data-i18n="common.cancel" hidden>${t("common.cancel")}</button>
              <progress id="whisper-download-progress" data-i18n-aria-label="extensions.downloadProgress" aria-label="${t("extensions.downloadProgress")}" hidden></progress>
              <button type="button" id="whisper-toggle" hidden></button>
              <button type="button" id="whisper-uninstall" data-i18n="extensions.uninstall" hidden>${t("extensions.uninstall")}</button>
              <div id="whisper-cuda-ext-box" hidden></div>
              <div id="whisper-model-catalog" class="model-catalog-grid"></div>
              <div id="whisper-workbench" class="dialog-form" hidden>
                <label><span data-i18n="extensions.audioFile">${t("extensions.audioFile")}</span>
                  <input id="whisper-file" type="file" accept="audio/*,.webm,.ogg,.wav,.mp3,.m4a">
                </label>
                <label><span data-i18n="extensions.speechLanguage">${t("extensions.speechLanguage")}</span>
                  <select id="whisper-language">
                    <option value="auto" data-i18n="extensions.speechAuto">${t("extensions.speechAuto")}</option>
                    <option value="de" data-i18n="extensions.speechGerman">${t("extensions.speechGerman")}</option>
                    <option value="en" data-i18n="extensions.speechEnglish">${t("extensions.speechEnglish")}</option>
                  </select>
                </label>
                <button type="button" id="whisper-start" data-i18n="timeline.transcribe">${t("timeline.transcribe")}</button>
                <button type="button" id="whisper-cancel" data-i18n="common.cancel" hidden>${t("common.cancel")}</button>
                <p id="whisper-job-status" role="status"></p>
                <label><span data-i18n="extensions.transcript">${t("extensions.transcript")}</span>
                  <textarea id="whisper-output" rows="5"></textarea>
                </label>
                <button type="button" id="whisper-copy" data-i18n="common.copy" disabled>${t("common.copy")}</button>
                <button type="button" id="whisper-export" disabled data-i18n="extensions.exportText">${t("extensions.exportText")}</button>
                <button type="button" id="whisper-export-srt" disabled data-i18n="extensions.exportSrt">${t("extensions.exportSrt")}</button>
              </div>
            </section>
            </div>
            <div class="ext-detail" data-ext-detail="ocr" hidden>
            <section id="ocr-extension" hidden>
              <p id="ocr-status" role="status"></p>
              <p class="setting-hint" data-i18n="extensions.ocrSource">${t("extensions.ocrSource")}</p>
              <button type="button" id="ocr-install" data-i18n="extensions.install">${t("extensions.install")}</button>
              <button type="button" id="ocr-cancel-install" data-i18n="common.cancel" hidden>${t("common.cancel")}</button>
              <progress id="ocr-download-progress" data-i18n-aria-label="extensions.downloadProgress" aria-label="${t("extensions.downloadProgress")}" hidden></progress>
              <button type="button" id="ocr-toggle" hidden></button>
              <button type="button" id="ocr-uninstall" data-i18n="extensions.uninstall" hidden>${t("extensions.uninstall")}</button>
              <div id="ocr-workbench" class="dialog-form" hidden>
                <label><span data-i18n="extensions.ocrImage">${t("extensions.ocrImage")}</span>
                  <input id="ocr-image" type="file" accept="image/png,image/jpeg,image/webp,image/gif">
                </label>
                <button type="button" id="ocr-start" data-i18n="extensions.ocrStart">${t("extensions.ocrStart")}</button>
                <button type="button" id="ocr-cancel" data-i18n="common.cancel" hidden>${t("common.cancel")}</button>
                <p id="ocr-job-status" role="status"></p>
                <label><span data-i18n="extensions.ocrResult">${t("extensions.ocrResult")}</span>
                  <textarea id="ocr-result" rows="5"></textarea>
                </label>
              </div>
            </section>
            </div>
            <div class="ext-detail" data-ext-detail="mini-llm" hidden>
            <section id="mini-llm-extension" hidden>
              <p id="mini-llm-status" role="status"></p>
              <p class="setting-hint" data-i18n="extensions.miniLlmSource">${t("extensions.miniLlmSource")}</p>
              <div class="setting-actions">
                <button type="button" id="mini-llm-install" data-i18n="extensions.install">${t("extensions.install")}</button>
                <button type="button" id="mini-llm-cancel-install" data-i18n="common.cancel" hidden>${t("common.cancel")}</button>
                <button type="button" id="mini-llm-start" data-i18n="extensions.miniLlmStart" hidden>${t("extensions.miniLlmStart")}</button>
                <button type="button" id="mini-llm-stop" data-i18n="extensions.miniLlmStop" hidden>${t("extensions.miniLlmStop")}</button>
                <button type="button" id="mini-llm-test" data-i18n="smart.fastModelProbe" hidden>${t("smart.fastModelProbe")}</button>
                <button type="button" id="mini-llm-uninstall" data-i18n="extensions.uninstall" hidden>${t("extensions.uninstall")}</button>
              </div>
              <progress id="mini-llm-download-progress" data-i18n-aria-label="extensions.downloadProgress" aria-label="${t("extensions.downloadProgress")}" hidden></progress>
              <p id="mini-llm-test-status" class="setting-hint" role="status"></p>
              <div id="mini-llm-active-box" class="model-active-box" hidden></div>
              <div id="mini-llm-catalog" class="model-catalog-sections"></div>
            </section>
            </div>
            <div class="ext-detail" data-ext-detail="snippets" hidden>
            <h3 data-i18n="settings.builtinSlashTitle">${t("settings.builtinSlashTitle")}</h3>
            <ul id="builtin-slash-list" class="builtin-commands">
              ${getBuiltinSlashCommands().map((cmd) => `<li><code>/${cmd.trigger}</code> · ${cmd.description}</li>`).join("")}
            </ul>
            <h3 data-i18n="settings.customSnippetsTitle">${t("settings.customSnippetsTitle")}</h3>
            <div class="dialog-form">
              <label><span data-i18n="settings.snippetTrigger">${t("settings.snippetTrigger")}</span><input id="snippet-trigger" maxlength="32" data-i18n-placeholder="settings.snippetTriggerPlaceholder" placeholder="${t("settings.snippetTriggerPlaceholder")}"></label>
              <label><span data-i18n="settings.snippetExpansion">${t("settings.snippetExpansion")}</span><input id="snippet-expansion" maxlength="4000" data-i18n-placeholder="settings.snippetExpansionPlaceholder" placeholder="${t("settings.snippetExpansionPlaceholder")}"></label>
              <button id="snippet-add" type="button" data-i18n="settings.snippetAdd">${t("settings.snippetAdd")}</button>
            </div>
            <ul id="snippet-list" class="snippet-list"></ul>
            </div>
            <div class="ext-detail" data-ext-detail="ai" hidden>
              <div class="ext-actions"><button id="settings-open-ai" type="button" class="ext-secondary" data-i18n="commands.openAiWorkspace">${t("commands.openAiWorkspace")}</button></div>
            </div>
          </div>
        </div>
      </section>
      <section id="settings-profiles" class="settings-content" data-i18n-aria-label="settings.pages.profiles" aria-label="${t("settings.pages.profiles")}" hidden>
        <h3 class="settings-section-title" data-i18n="settings.groups.data">${t("settings.groups.data")}</h3>
        <h3 data-i18n="profiles.title">${t("profiles.title")}</h3>
        <div class="settings-card" id="profiles-quick-card">
          <p class="setting-hint" data-i18n="profiles.hint">${t("profiles.hint")}</p>
          <div class="profile-chip-row">
            ${builtinProfiles.map((p) => `<button type="button" data-builtin-profile="${p.id}" data-i18n="${p.labelKey}">${tDynamic(p.labelKey)}</button>`).join("")}
          </div>
          <div id="saved-profiles-list" class="profile-chip-row"></div>
          <div class="custom-asset-row inline-save-row">
            <input id="saved-profile-name" type="text" maxlength="40" data-i18n-placeholder="profiles.saveName" placeholder="${t("profiles.saveName")}">
            <button id="saved-profile-add" type="button" data-i18n="profiles.saveCurrent">${t("profiles.saveCurrent")}</button>
          </div>
        </div>
        <h3 data-i18n="settings.profileFileTitle">${t("settings.profileFileTitle")}</h3>
        <div class="settings-card">
          <div class="settings-actions profile-actions">
            <button id="profile-import-button" type="button" data-i18n="settings.importBtn">${t("settings.importBtn")}</button>
            <input id="profile-import" type="file" accept=".json,application/json" hidden>
            <button id="profile-export" type="button" data-i18n="settings.exportBtn">${t("settings.exportBtn")}</button>
          </div>
        </div>
        <h3 data-i18n="settings.settingsFileTitle">${t("settings.settingsFileTitle")}</h3>
        <div class="settings-card">
          <p class="setting-hint" data-i18n="settings.settingsFileHint">${t("settings.settingsFileHint")}</p>
          <div class="settings-actions profile-actions">
            <button id="settings-import-button" type="button" data-i18n="settings.settingsImportBtn">${t("settings.settingsImportBtn")}</button>
            <input id="settings-import" type="file" accept=".json,application/json" hidden>
            <button id="settings-export" type="button" data-i18n="settings.settingsExportBtn">${t("settings.settingsExportBtn")}</button>
          </div>
        </div>
        <h3 data-i18n="settings.themePackTitle">${t("settings.themePackTitle")}</h3>
        <div class="settings-card">
          <div class="settings-actions profile-actions">
            <button id="theme-pack-import-button" type="button" data-i18n="settings.themeImportBtn">${t("settings.themeImportBtn")}</button>
            <input id="theme-pack-import" type="file" accept=".json,application/json" hidden>
            <button id="theme-pack-export" type="button" data-i18n="settings.themeExportBtn">${t("settings.themeExportBtn")}</button>
          </div>
        </div>
      </section>
      <section id="settings-security" class="settings-content" data-i18n-aria-label="settings.pages.security" aria-label="${t("settings.pages.security")}" hidden>
        <div id="this-device-card" class="this-device-card" data-trust="unknown">
          <span class="this-device-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2.5 19h19"/></svg></span>
          <div class="this-device-text">
            <div class="this-device-title"><strong data-i18n="settings.thisDevice">${t("settings.thisDevice")}</strong><span id="this-device-state" class="this-device-chip" data-trust="unknown"></span></div>
            <p id="this-device-text" class="setting-hint"></p>
            <p id="this-device-id" class="setting-hint mono"></p>
          </div>
          <button id="this-device-verify" type="button" class="this-device-verify" data-i18n="trust.verifyNow" hidden>${t("trust.verifyNow")}</button>
        </div>
        ${renderProfileProtection()}
        <h3 data-i18n="settings.groups.security">${t("settings.groups.security")}</h3>
        <div class="settings-card">
          <div class="setting-fields">
            <label class="setting-field"><span data-i18n="settings.readOnOpen">${t("settings.readOnOpen")}</span>
              <select id="pref-read-on-open">
                <option value="manual" data-i18n="settings.readManual">${t("settings.readManual")}</option>
                <option value="private" data-i18n="chat.markReadPrivate">${t("chat.markReadPrivate")}</option>
                <option value="public" data-i18n="chat.markReadPublic">${t("chat.markReadPublic")}</option>
              </select>
            </label>
            <label class="setting-field"><span data-i18n="settings.defaultMessageTtl">${t("settings.defaultMessageTtl")}</span>
              <select id="pref-message-ttl">
                <option value="0" data-i18n="composer.ephemeralNone">${t("composer.ephemeralNone")}</option>
                <option value="60000" data-i18n="composer.ephemeral1m">${t("composer.ephemeral1m")}</option>
                <option value="3600000" data-i18n="composer.ephemeral1h">${t("composer.ephemeral1h")}</option>
                <option value="86400000" data-i18n="composer.ephemeral24h">${t("composer.ephemeral24h")}</option>
              </select>
            </label>
          </div>
          <div class="security-banner warn">
            <div>
              <strong data-i18n="settings.policyTitle">${t("settings.policyTitle")}</strong>
              <p data-i18n="settings.policyText">${t("settings.policyText")}</p>
            </div>
          </div>
          <label class="setting-checkbox"><input id="pref-allow-unverified" type="checkbox"> <span data-i18n="settings.allowUnverified">${t("settings.allowUnverified")}</span></label>
          <label class="setting-checkbox" id="row-content-protection"><input id="pref-content-protection" type="checkbox"> <span data-i18n="phase1.contentProtection">${t("phase1.contentProtection")}</span></label>
          <p class="setting-hint" data-i18n="phase1.contentProtectionHint">${t("phase1.contentProtectionHint")}</p>
          <label class="setting-checkbox"><input id="pref-blur-unfocus" type="checkbox"> <span data-i18n="phase1.blurOnUnfocus">${t("phase1.blurOnUnfocus")}</span></label>
          <p class="setting-hint" data-i18n="phase1.blurOnUnfocusHint">${t("phase1.blurOnUnfocusHint")}</p>
          <label class="setting-checkbox"><input id="pref-sync-prefs" type="checkbox"> <span data-i18n="roadmap.syncPreferences">${t("roadmap.syncPreferences")}</span></label>
          <p class="setting-hint" data-i18n="roadmap.syncPreferencesHint">${t("roadmap.syncPreferencesHint")}</p>
          <label class="setting-field"><span data-i18n="roadmap.proxyLabel">${t("roadmap.proxyLabel")}</span>
            <input id="pref-proxy-rules" type="text" maxlength="256" spellcheck="false" data-i18n-placeholder="roadmap.proxyPlaceholder" placeholder="${t("roadmap.proxyPlaceholder")}">
          </label>
          <p class="setting-hint" data-i18n="roadmap.proxyHint">${t("roadmap.proxyHint")}</p>
          <label class="setting-field"><span data-i18n="roadmap.mediaCacheLimit">${t("roadmap.mediaCacheLimit")}</span>
            <span class="range-field"><input id="pref-media-cache-limit" type="range" min="64" max="1024" step="64" value="256"><output id="pref-media-cache-limit-label" for="pref-media-cache-limit" class="range-value">256 MiB</output></span>
          </label>
        </div>
        <h3 data-i18n="settings.appLockTitle">${t("settings.appLockTitle")}</h3>
        <p class="setting-hint" data-i18n="settings.appLockPrivacyHint">${t("settings.appLockPrivacyHint")}</p>
        <div class="settings-card">
          <div class="dialog-form">
            <div class="settings-actions">
              <input id="lock-pin-input" type="password" inputmode="numeric" maxlength="32" data-i18n-placeholder="settings.pinPlaceholder" placeholder="${t("settings.pinPlaceholder")}">
              <button id="save-lock-pin" type="button" data-i18n="settings.setPin">${t("settings.setPin")}</button>
              <button id="clear-lock-pin" type="button" data-i18n="settings.clearPin">${t("settings.clearPin")}</button>
            </div>
            <label class="setting-field"><span data-i18n="settings.autoLockLabel">${t("settings.autoLockLabel")}</span>
              <select id="pref-autolock-minutes">
                <option value="0" data-i18n="settings.autoLockOff">${t("settings.autoLockOff")}</option>
                <option value="5">${t("settings.autoLockMin", { minutes: 5 })}</option>
                <option value="15">${t("settings.autoLockMin", { minutes: 15 })}</option>
                <option value="30">${t("settings.autoLockMin", { minutes: 30 })}</option>
              </select>
            </label>
            <span id="lock-pin-status" class="setting-hint"></span>
          </div>
        </div>
        <div id="update-settings" hidden>
          <h3 data-i18n="update.title">${t("update.title")}</h3>
          <div class="settings-card">
            ${renderFields("updates")}
            <p id="update-manual-hint" class="setting-hint" data-i18n="update.manualHint" hidden>${t("update.manualHint")}</p>
            <p id="update-state" class="setting-hint" aria-live="polite"></p>
            <div class="settings-actions">
              <button id="check-updates" type="button" data-i18n="update.check">${t("update.check")}</button>
              <button id="install-update" type="button" hidden></button>
            </div>
          </div>
        </div>
        <details id="diagnostics-disclosure" class="settings-disclosure">
          <summary data-i18n="settings.diagnosticsTitle">${t("settings.diagnosticsTitle")}</summary>
          <p class="setting-hint" data-i18n="settings.diagnosticsHint">${t("settings.diagnosticsHint")}</p>
          <div class="settings-actions">
            <button id="copy-diagnostics" type="button" data-i18n="settings.copyDiagnostics" hidden>${t("settings.copyDiagnostics")}</button>
            <button id="save-diagnostics" type="button" data-i18n="diagnostics.save" hidden>${t("diagnostics.save")}</button>
            <button id="install-app" type="button" data-i18n="settings.installApp" hidden>${t("settings.installApp")}</button>
          </div>
        </details>
      </section>
      <section id="settings-account" class="settings-content" data-i18n-aria-label="settings.pages.account" aria-label="${t("settings.pages.account")}" hidden>
        <div class="settings-card">
          <dl class="account-details">
            <dt data-i18n="settings.matrixId">${t("settings.matrixId")}</dt><dd id="settings-user"></dd>
            <dt data-i18n="settings.homeserver">${t("settings.homeserver")}</dt><dd id="settings-homeserver"></dd>
            <dt data-i18n="settings.deviceId">${t("settings.deviceId")}</dt><dd id="settings-device"></dd>
          </dl>
          <div class="settings-actions">
            <button id="settings-copy-id" type="button" data-i18n="settings.copyId">${t("settings.copyId")}</button>
            <button id="settings-qr-toggle" type="button" data-i18n="optionA.profileQrShow">${t("optionA.profileQrShow")}</button>
          </div>
          <div id="settings-qr-wrap" class="profile-qr-wrap" hidden>
            <canvas id="settings-qr-canvas" role="img" data-i18n-aria-label="optionA.profileQrShow" aria-label="${t("optionA.profileQrShow")}"></canvas>
            <p id="settings-qr-link" class="setting-hint"></p>
          </div>
        </div>
        <h3 data-i18n="settings.extraAccountsTitle">${t("settings.extraAccountsTitle")}</h3>
        <div class="settings-card">
          <ul id="extra-account-list" class="snippet-list"></ul>
          <details id="extra-account-disclosure" class="settings-disclosure">
            <summary data-i18n="settings.extraConnect">${t("settings.extraConnect")}</summary>
            <div id="extra-account-form" class="dialog-form">
              <label><span data-i18n="settings.extraServer">${t("settings.extraServer")}</span><input id="extra-server" type="url" placeholder="https://matrix.example.org"></label>
              <label><span data-i18n="settings.extraUser">${t("settings.extraUser")}</span><input id="extra-user" autocomplete="off"></label>
              <label><span data-i18n="settings.extraPassword">${t("settings.extraPassword")}</span><input id="extra-password" type="password" autocomplete="off"></label>
              <div class="settings-actions"><button id="extra-connect" type="button" data-i18n="settings.extraConnect">${t("settings.extraConnect")}</button></div>
            </div>
          </details>
        </div>
        <h3 data-i18n="settings.editProfileTitle">${t("settings.editProfileTitle")}</h3>
        <div class="settings-card">
          <div class="dialog-form">
            <label><span data-i18n="settings.displayName">${t("settings.displayName")}</span><input id="profile-displayname" maxlength="128" data-i18n-placeholder="settings.displayNamePlaceholder" placeholder="${t("settings.displayNamePlaceholder")}"></label>
            <label><span data-i18n="settings.newAvatarLabel">${t("settings.newAvatarLabel")}</span><input id="profile-avatar-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>
            <div class="settings-actions"><button id="profile-save" type="button" data-i18n="settings.saveProfile">${t("settings.saveProfile")}</button></div>
          </div>
        </div>
        <h3 data-i18n="settings.sessionTitle">${t("settings.sessionTitle")}</h3>
        <div class="settings-card">
          <label class="setting-checkbox"><input id="keep-drafts" type="checkbox" checked> <span data-i18n="settings.keepDrafts">${t("settings.keepDrafts")}</span></label>
          <div class="settings-actions">
            <button id="logout" type="button" data-i18n="settings.logout">${t("settings.logout")}</button>
            <button id="remove-profile" type="button" class="danger" data-i18n="settings.removeProfile">${t("settings.removeProfile")}</button>
          </div>
        </div>
      </section>
      <section id="settings-devices" class="settings-content" data-i18n-aria-label="settings.pages.devices" aria-label="${t("settings.pages.devices")}" hidden>
        <h3 class="settings-section-title" data-i18n="settings.pages.devices">${t("settings.pages.devices")}</h3>
        <h3 data-i18n="devices.identityTitle">${t("devices.identityTitle")}</h3>
        <div class="settings-card">
          <p id="identity-status" class="setting-hint" role="status"></p>
          <div class="settings-actions">
            <button id="identity-start" type="button" data-i18n="devices.setupIdentity" hidden>${t("devices.setupIdentity")}</button>
          </div>
          <form id="identity-setup" class="dialog-form" hidden>
            <label><span data-i18n="devices.setupPassword">${t("devices.setupPassword")}</span><input id="identity-password" type="password" autocomplete="current-password" required></label>
            <div class="settings-actions">
              <button type="submit" data-i18n="devices.confirmSetup">${t("devices.confirmSetup")}</button>
              <button id="identity-cancel" type="button" data-i18n="devices.cancelSetup">${t("devices.cancelSetup")}</button>
            </div>
          </form>
          <div class="settings-actions">
            <button id="refresh-devices" type="button" data-i18n="devices.refreshDevices">${t("devices.refreshDevices")}</button>
          </div>
          <p id="device-status" class="setting-hint" role="status"></p>
          <ul id="device-list"></ul>
        </div>
      </section>
      <section id="settings-recovery" class="settings-content" data-i18n-aria-label="settings.pages.recovery" aria-label="${t("settings.pages.recovery")}" hidden>
        <h3 class="settings-section-title" data-i18n="settings.pages.recovery">${t("settings.pages.recovery")}</h3>
        <div class="settings-card">
          <p id="recovery-status" class="setting-hint" role="status"></p>
          <div class="settings-actions">
            <button id="recovery-generate" type="button" data-i18n="recovery.generateKey" hidden>${t("recovery.generateKey")}</button>
          </div>
          <form id="recovery-activate" class="dialog-form" hidden>
            <label><span data-i18n="recovery.newKeyLabel">${t("recovery.newKeyLabel")}</span><input id="recovery-generated" type="password" autocomplete="off" readonly></label>
            <div class="settings-actions"><button id="recovery-show" type="button" aria-pressed="false">${t("recovery.showKey")}</button></div>
            <label class="setting-checkbox"><input id="recovery-saved" type="checkbox" required> <span data-i18n="recovery.savedConfirm">${t("recovery.savedConfirm")}</span></label>
            <div class="settings-actions"><button type="submit" data-i18n="recovery.activateBackup">${t("recovery.activateBackup")}</button></div>
          </form>
          <form id="recovery-restore" class="dialog-form" hidden>
            <label><span data-i18n="recovery.keyLabel">${t("recovery.keyLabel")}</span><input id="recovery-input" type="password" autocomplete="off" required></label>
            <div class="settings-actions"><button type="submit">${t("recovery.restoreBackup")}</button></div>
          </form>
          <div class="settings-actions">
            <button id="recovery-refresh" type="button" data-i18n="recovery.refreshStatus">${t("recovery.refreshStatus")}</button>
          </div>
        </div>
      </section>
      </div>
    </div>
    <footer class="settings-footer">
      <p id="settings-status" role="status"></p>
      <button id="settings-undo" type="button" data-i18n="extras.undo" disabled>${t("extras.undo")}</button>
      <span id="settings-autosave" class="settings-autosave">${t("settings.appliesImmediately")}</span>
    </footer>
  </dialog>`;
}


export type ProfileHandler = {
  load(): Promise<{ displayName: string }>;
  save(displayName: string, avatar?: { bytes: Uint8Array; mime: string; name: string }): Promise<void>;
};

export type ExtraAccountsHandler = {
  list(): Array<{ userId: string; baseUrl: string; primary: boolean; ready: boolean }>;
  connect(server: string, user: string, password: string): Promise<void>;
  disconnect(userId: string): Promise<void>;
  keysAtRiskOnLogout?(userId: string): Promise<boolean>;
};

let diagnosticsReport: (() => Promise<string>) | undefined;
let diagnosticsSave: (() => void) | undefined;
/** The session supplies the full report (counts, flags and a redacted problem log) and the file export. */
export function setDiagnosticsProvider(report: () => Promise<string>, save: () => void) {
  diagnosticsReport = report;
  diagnosticsSave = save;
}

let notificationAccounts: () => string[] = () => [];
/** Accounts for the notification rules; with a single one the general setting is enough. */
export function setNotificationAccounts(accounts: () => string[]) {
  notificationAccounts = accounts;
}

let settingsListenersAbort: AbortController | undefined;

export function bindSettings(platform: Platform, current: () => Appearance,
  currentPrefs: () => Preferences,
  save: (value: Appearance, prefs: Preferences) => Promise<void>, homeserver: string, user: string, device: string,
  showDevices: () => void, showRecovery: () => void, profileHandler?: ProfileHandler,
  extraAccountsHandler?: ExtraAccountsHandler, roomHandler?: RoomSettingsHandler) {
  settingsListenersAbort?.abort();
  settingsListenersAbort = new AbortController();
  const bindSignal = settingsListenersAbort.signal;
  const sectionTextCache = new Map<string, string>();
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const $ = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const form = $<HTMLFormElement>("#appearance-form");
  const fields = Array.from(form.querySelectorAll("select"));
  const status = $<HTMLElement>("#settings-status");
  const file = $<HTMLInputElement>("#profile-import");
  const themeFile = $<HTMLInputElement>("#theme-pack-import");
  const navigation = Array.from(dialog.querySelectorAll<HTMLButtonElement>("[data-settings-page]"));
  const search = $<HTMLInputElement>("#settings-search");
  const readOnOpen = $<HTMLSelectElement>("#pref-read-on-open");
  const messageTtl = $<HTMLSelectElement>("#pref-message-ttl");
  const languageSelect = $<HTMLSelectElement>("#pref-language");
  const notificationVolume = $<HTMLInputElement>("#pref-notification-volume");
  const callMicrophone = $<HTMLSelectElement>("#pref-call-microphone");
  const callSpeaker = $<HTMLSelectElement>("#pref-call-speaker");
  const callCamera = $<HTMLSelectElement>("#pref-call-camera");
  const callVolume = $<HTMLInputElement>("#pref-call-volume");
  const callCompression = $<HTMLInputElement>("#pref-call-compression");
  const callClarity = $<HTMLInputElement>("#pref-call-clarity");
  callVolume.addEventListener("input", () => { $("#pref-call-volume-label").textContent = callVolume.value + " %"; });
  const callRing = $<HTMLInputElement>("#pref-call-ring");
  const callNoise = $<HTMLInputElement>("#pref-call-noise");
  const callEcho = $<HTMLInputElement>("#pref-call-echo");
  const callGain = $<HTMLInputElement>("#pref-call-gain");
  const callInputGain = $<HTMLInputElement>("#pref-call-input-gain");
  const forceTurn = $<HTMLInputElement>("#pref-force-turn");
  callInputGain.addEventListener("input", () => { $("#pref-call-input-gain-label").textContent = callInputGain.value + " %"; });
  const callGate = $<HTMLInputElement>("#pref-call-gate");
  const callGateThreshold = $<HTMLInputElement>("#pref-call-gate-threshold");
  const callMutedSpeakingNotify = $<HTMLInputElement>("#pref-call-muted-speaking-notify");
  const callMutedSpeakingSound = $<HTMLInputElement>("#pref-call-muted-speaking-sound");
  const callMutedSpeakingOverlay = $<HTMLInputElement>("#pref-call-muted-speaking-overlay");
  const syncCallGate = () => {
    callGateThreshold.disabled = !callGate.checked;
    $("#pref-call-gate-threshold-label").textContent = callGateThreshold.value + " dB";
  };
  const transcriptAuto = $<HTMLInputElement>("#pref-transcript-auto");
  const transcriptChips = $<HTMLInputElement>("#pref-transcript-chips");
  const transcriptLanguage = $<HTMLSelectElement>("#pref-transcript-language");
  const transcriptQuality = $<HTMLSelectElement>("#pref-transcript-quality");
  const transcriptVad = $<HTMLInputElement>("#pref-transcript-vad");
  const transcriptGlossary = $<HTMLInputElement>("#pref-transcript-glossary");
  const dictationCommands = $<HTMLInputElement>("#pref-dictation-commands");
  const transcriptBaseDeHint = $<HTMLElement>("#transcript-base-de-hint");
  const syncTranscriptBaseHint = () => {
    transcriptBaseDeHint.hidden = !(transcriptLanguage.value === "de" && transcriptQuality.value === "base");
  };
  const transcriptRetention = $<HTMLSelectElement>("#pref-transcript-retention");
  const transcriptAudio = $<HTMLSelectElement>("#pref-transcript-audio");
  const transcriptProfile = $<HTMLSelectElement>("#pref-transcript-summary-profile");
  const transcriptSectionBoxes = headSections.map((section) => [section, $<HTMLInputElement>(`#pref-transcript-section-${section}`)] as const);
  const refreshCallDevicesButton = $<HTMLButtonElement>("#refresh-call-devices");
  const canChooseOutput = "setSinkId" in HTMLMediaElement.prototype;
  let audioDevices: MediaDeviceInfo[] = [];
  const chatStyle = $<HTMLSelectElement>("#pref-chat-style");
  const sidebarWidth = $<HTMLSelectElement>("#pref-sidebar-width");
  const customAccent = $<HTMLInputElement>("#pref-custom-accent");
  const clearAccent = $<HTMLButtonElement>("#pref-clear-accent");
  const customBg = $<HTMLInputElement>("#pref-custom-bg");
  const customOwnBubble = $<HTMLInputElement>("#pref-custom-own-bubble");
  const customOtherBubble = $<HTMLInputElement>("#pref-custom-other-bubble");
  const clearThemeColors = $<HTMLButtonElement>("#pref-clear-theme-colors");
  const wallpaper = $<HTMLSelectElement>("#pref-wallpaper");
  const wallpaperDim = $<HTMLInputElement>("#pref-wallpaper-dim");
  const modalBackdropStyle = $<HTMLSelectElement>("#pref-modal-backdrop-style");
  const modalBackdropBlur = $<HTMLInputElement>("#pref-modal-backdrop-blur");
  const modalBackdropDim = $<HTMLInputElement>("#pref-modal-backdrop-dim");
  const modalBackdropBlurValue = $<HTMLElement>("#modal-backdrop-blur-value");
  const modalBackdropDimValue = $<HTMLElement>("#modal-backdrop-dim-value");
  const syncBackdropLabels = () => {
    modalBackdropBlur.disabled = modalBackdropStyle.value === "dim";
    modalBackdropBlurValue.textContent = `${modalBackdropBlur.value} px`;
    modalBackdropDimValue.textContent = `${modalBackdropDim.value} %`;
  };
  const bubbleRadius = $<HTMLInputElement>("#pref-bubble-radius");
  const reduceMotion = $<HTMLInputElement>("#pref-reduce-motion");
  const koalaPet = $<HTMLInputElement>("#pref-koala-pet");
  const desktopPet = $<HTMLInputElement>("#pref-desktop-pet");
  const desktopPetSize = $<HTMLSelectElement>("#pref-desktop-pet-size");
  const desktopPetAlwaysOnTop = $<HTMLInputElement>("#pref-desktop-pet-on-top");
  const desktopPetLevel = $<HTMLSelectElement>("#pref-desktop-pet-level");
  $<HTMLElement>("#desktop-pet-settings").hidden = !platform.configureDesktopPet;
  desktopPet.addEventListener("koala:desktop-pet", () => { prefDraft = { ...prefDraft, desktopPet: desktopPet.checked }; });
  const fontFamily = $<HTMLSelectElement>("#pref-font-family");
  const codeFont = $<HTMLSelectElement>("#pref-code-font");
  const customCssVars = $<HTMLTextAreaElement>("#pref-custom-css-vars");
  const groupMessages = $<HTMLInputElement>("#pref-group-messages");
  const ownBubble = $<HTMLSelectElement>("#pref-own-bubble");
  const ownSide = $<HTMLSelectElement>("#pref-own-side");
  const metaPlacement = $<HTMLSelectElement>("#pref-meta-placement");
  const sendKey = $<HTMLSelectElement>("#pref-send-key");
  const longMode = $<HTMLSelectElement>("#pref-long-mode");
  const notifications = $<HTMLSelectElement>("#pref-notifications");
  const notificationPreview = $<HTMLInputElement>("#pref-notification-preview");
  const notificationPreviewMode = $<HTMLSelectElement>("#pref-notification-preview-mode");
  const notificationSound = $<HTMLInputElement>("#pref-notification-sound");
  const quietHoursEnabled = $<HTMLInputElement>("#pref-quiet-hours");
  const quietHoursStart = $<HTMLInputElement>("#pref-quiet-start");
  const quietHoursEnd = $<HTMLInputElement>("#pref-quiet-end");
  const toastCorner = $<HTMLSelectElement>("#pref-toast-corner");
  const toastDisplay = $<HTMLSelectElement>("#pref-toast-display");
  const toastSeconds = $<HTMLInputElement>("#pref-toast-seconds");
  // The web build has no desktop toasts to place.
  if (!platform.configureDesktop) $<HTMLElement>("#notification-placement").hidden = true;
  const closeToTray = $<HTMLInputElement>("#pref-close-tray");
  const launchAtLogin = $<HTMLInputElement>("#pref-launch-at-login");
  const startMinimized = $<HTMLInputElement>("#pref-start-minimized");
  const rowCloseTray = $<HTMLElement>("#row-close-tray");
  const rowLaunchAtLogin = $<HTMLElement>("#row-launch-at-login");
  const rowStartMinimized = $<HTMLElement>("#row-start-minimized");
  const portableAutostartHint = $<HTMLElement>("#portable-autostart-hint");
  const syncStartMinimizedState = () => {
    startMinimized.disabled = launchAtLogin.disabled || !launchAtLogin.checked;
  };
  if (!platform.configureDesktop) {
    rowCloseTray.hidden = true;
    rowLaunchAtLogin.hidden = true;
    rowStartMinimized.hidden = true;
  }
  const keywordHighlights = $<HTMLInputElement>("#pref-keywords");
  const lockPinInput = $<HTMLInputElement>("#lock-pin-input");
  const saveLockPinBtn = $<HTMLButtonElement>("#save-lock-pin");
  const clearLockPinBtn = $<HTMLButtonElement>("#clear-lock-pin");
  const autoLockMinutes = $<HTMLSelectElement>("#pref-autolock-minutes");
  const lockPinStatus = $<HTMLElement>("#lock-pin-status");
  const mediaCacheStatsEl = $<HTMLElement>("#media-cache-stats");
  const clearMediaCacheBtn = $<HTMLButtonElement>("#clear-media-cache");
  const builtinSlashList = $<HTMLUListElement>("#builtin-slash-list");
  const refreshDynamicText = () => {
    const stats = mediaCacheStats();
    mediaCacheStatsEl.textContent = t("settings.mediaCacheStats", {
      count: stats.count,
      mib: (stats.bytes / (1024 * 1024)).toFixed(1),
    });
    lockPinStatus.textContent = prefDraft.lockPinHash ? t("settings.pinActiveHint") : t("settings.pinNoneHint");
    const sysOpt = languageSelect.querySelector<HTMLOptionElement>('option[value="system"]');
    if (sysOpt) {
      sysOpt.textContent = t("settings.languageSystem", { name: getLocaleMeta(systemPreferredLocale()).name });
    }
    for (const min of [5, 15, 30]) {
      const opt = autoLockMinutes.querySelector<HTMLOptionElement>(`option[value="${min}"]`);
      if (opt) opt.textContent = t("settings.autoLockMin", { minutes: min });
    }
    builtinSlashList.replaceChildren(...getBuiltinSlashCommands().map((cmd) => {
      const li = document.createElement("li");
      const code = document.createElement("code");
      code.textContent = `/${cmd.trigger}`;
      li.append(code, document.createTextNode(` · ${cmd.description}`));
      return li;
    }));
    refreshChatPreviews(dialog);
  };
  clearMediaCacheBtn.onclick = () => {
    void clearPersistentMediaCache().then(() => {
      refreshDynamicText();
      status.textContent = t("settings.mediaCacheCleared");
    });
  };
  const autoLoadImages = $<HTMLInputElement>("#pref-auto-load-images");
  const compressImages = $<HTMLInputElement>("#pref-compress-images");
  const stripMetadata = $<HTMLInputElement>("#pref-strip-metadata");
  const contentProtection = $<HTMLInputElement>("#pref-content-protection");
  const blurOnUnfocus = $<HTMLInputElement>("#pref-blur-unfocus");
  const developerMode = $<HTMLInputElement>("#pref-developer-mode");
  const streamerMode = $<HTMLInputElement>("#pref-streamer-mode");
  const syncPrefs = $<HTMLInputElement>("#pref-sync-prefs");
  const focusRingBoost = $<HTMLInputElement>("#pref-focus-ring-boost");
  const uiSaturation = $<HTMLInputElement>("#pref-ui-saturation");
  uiSaturation.addEventListener("input", () => { $("#pref-ui-saturation-label").textContent = uiSaturation.value + " %"; });
  const autoplayGifs = $<HTMLSelectElement>("#pref-autoplay-gifs");
  const badgeMentionsOnly = $<HTMLInputElement>("#pref-badge-mentions-only");
  const pausePetOnBattery = $<HTMLInputElement>("#pref-pause-pet-battery");
  const mirrorLocalVideo = $<HTMLInputElement>("#pref-mirror-local-video");
  const proxyRules = $<HTMLInputElement>("#pref-proxy-rules");
  const mediaCacheLimit = $<HTMLInputElement>("#pref-media-cache-limit");
  mediaCacheLimit.addEventListener("input", () => { $("#pref-media-cache-limit-label").textContent = mediaCacheLimit.value + " MiB"; });
  if (!platform.configureDesktop) $<HTMLElement>("#row-content-protection").hidden = true;
  const spellcheckLangsRow = $<HTMLElement>("#spellcheck-languages-row");
  const spellcheckLangsList = $<HTMLElement>("#spellcheck-languages-list");
  let availableSpellcheckLangs: string[] = [];
  const renderSpellcheckLangs = (selected: readonly string[]) => {
    if (!availableSpellcheckLangs.length) { spellcheckLangsRow.hidden = true; return; }
    spellcheckLangsRow.hidden = false;
    spellcheckLangsList.replaceChildren(...availableSpellcheckLangs.map((code) => {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = code;
      box.checked = selected.includes(code);
      box.onchange = () => {
        const chosen = Array.from(spellcheckLangsList.querySelectorAll<HTMLInputElement>("input:checked")).map((el) => el.value);
        preview(draft, { ...readPrefs(), spellcheckLanguages: chosen });
      };
      label.append(box, document.createTextNode(code));
      return label;
    }));
  };
  if (platform.spellcheckLanguages) {
    void platform.spellcheckLanguages().then((info) => {
      availableSpellcheckLangs = info.available ?? [];
      renderSpellcheckLangs(prefDraft.spellcheckLanguages);
    }).catch(() => {});
  }
  const imageZoomAnchor = $<HTMLSelectElement>("#pref-image-zoom-anchor");
  const sendTyping = $<HTMLInputElement>("#pref-send-typing");
  const allowUnverified = $<HTMLInputElement>("#pref-allow-unverified");
  const profileName = $<HTMLInputElement>("#profile-displayname");
  const profileAvatar = $<HTMLInputElement>("#profile-avatar-input");
  const profileSave = $<HTMLButtonElement>("#profile-save");
  const snippetTrigger = $<HTMLInputElement>("#snippet-trigger");
  const snippetExpansion = $<HTMLInputElement>("#snippet-expansion");
  const snippetAdd = $<HTMLButtonElement>("#snippet-add");
  const snippetList = $<HTMLElement>("#snippet-list");
  const extraAccountList = $<HTMLElement>("#extra-account-list");
  const extraServer = $<HTMLInputElement>("#extra-server");
  const extraUser = $<HTMLInputElement>("#extra-user");
  const extraPassword = $<HTMLInputElement>("#extra-password");
  const extraConnect = $<HTMLButtonElement>("#extra-connect");
  const copyDiagnostics = $<HTMLButtonElement>("#copy-diagnostics");
  copyDiagnostics.hidden = !platform.exportDiagnostics;
  bindInstallButton($<HTMLButtonElement>("#install-app"));
  bindUpdateSettings($("#update-settings"), $("#update-state"), $<HTMLButtonElement>("#check-updates"), $<HTMLButtonElement>("#install-update"));
  const saveReport = $<HTMLButtonElement>("#save-diagnostics");
  saveReport.hidden = !platform.exportDiagnostics;
  saveReport.onclick = () => diagnosticsSave?.();
  copyDiagnostics.onclick = async () => {
    try {
      await platform.copy(await (diagnosticsReport?.() ?? platform.exportDiagnostics!()));
      status.textContent = t("settings.diagnosticsCopied");
    } catch {
      status.textContent = t("settings.diagnosticsFailed");
    }
  };

  let draft = current();
  let prefDraft = currentPrefs();
  let saving = false;
  let importRequest = 0;
  // Settings apply immediately: every change is previewed and saved shortly after (no "Apply").
  let loading = false;
  let saveTimer: number | undefined;
  let saveChain = Promise.resolve();
  // Every applied change can be taken back; quick successive changes (sliders) count as one step.
  const history: Array<[Appearance, Preferences]> = [];
  let remembered = 0;
  const undoButton = $<HTMLButtonElement>("#settings-undo");
  function remember() {
    if (loading) return;
    const now = Date.now();
    if (now - remembered > 700) history.push([current(), currentPrefs()]);
    if (history.length > 30) history.shift();
    remembered = now;
    undoButton.disabled = !history.length;
  }
  function scheduleSave() {
    if (loading) return;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(flushSave, 300);
  }
  const extensionCards = bindExtensionCards({
    bundled: bundledExtensions,
    isEnabled: (id) => prefDraft.extensions[id] ?? bundledExtensions.find((extension) => extension.id === id)?.enabledByDefault ?? false,
    setEnabled: (id, enabled) => {
      prefDraft = { ...prefDraft, extensions: { ...prefDraft.extensions, [id]: enabled } };
      scheduleSave();
    },
    openLink: (url) => void platform.openLink(url),
  });
  function flushSave() {
    if (saveTimer === undefined) return;
    clearTimeout(saveTimer);
    saveTimer = undefined;
    // Apply right away (state, locale, shortcuts); persist() serialises the writes itself. The chain
    // only keeps the confirmations in order.
    const pending = save(draft, prefDraft);
    pending.catch(() => {});
    saveChain = saveChain.then(async () => {
      saving = true;
      try {
        await pending;
        // A quiet confirmation next to the hint; #settings-status stays for messages of actions.
        const note = $("#settings-autosave");
        note.textContent = t("settings.saved");
        window.setTimeout(() => { if (note.textContent === t("settings.saved")) note.textContent = t("settings.appliesImmediately"); }, 1800);
      } catch {
        status.textContent = t("settings.saveAppearanceFailed");
      } finally {
        saving = false;
      }
    });
  }

  function filterSettings() {
    const term = search.value.trim().toLocaleLowerCase();
    for (const button of navigation) {
      const text = sectionsOf(button.dataset.settingsPage!).map((name) => $(`#settings-${name}`).textContent).join(" ");
      button.hidden = Boolean(term && !`${button.textContent} ${text}`.toLocaleLowerCase().includes(term));
    }
    $("#settings-search-empty").hidden = navigation.some((button) => !button.hidden);
  }
  search.oninput = () => { filterSettings(); extras.searchFields(showPage); };
  search.onkeydown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    navigation.find((button) => !button.hidden)?.click();
  };
  for (const action of shortcutActions) {
    $<HTMLInputElement>(`#shortcut-${action}`).onkeydown = (event) => {
      const combo = shortcutForKey(event);
      if (!combo) return;
      event.preventDefault();
      if (shortcutActions.some((key) => key !== action && prefDraft.shortcuts[key] === combo)) {
        status.textContent = t("settings.shortcutInUse");
        return;
      }
      status.textContent = "";
      preview(draft, { ...prefDraft, shortcuts: { ...prefDraft.shortcuts, [action]: combo } });
    };
  }
  for (const action of globalShortcutActions) {
    const input = $<HTMLInputElement>(`#global-shortcut-${action}`);
    input.closest<HTMLElement>("label")!.hidden = !platform.setGlobalShortcuts;
    input.onkeydown = (event) => {
      const clear = event.key === "Backspace" || event.key === "Delete";
      const combo = clear ? "" : globalShortcutForKey(event);
      if (combo === undefined) return;
      event.preventDefault();
      if (combo && globalShortcutActions.some((other) => other !== action && prefDraft.globalShortcuts[other] === combo)) {
        status.textContent = t("settings.shortcutInUse");
        return;
      }
      status.textContent = "";
      preview(draft, { ...prefDraft, globalShortcuts: { ...prefDraft.globalShortcuts, [action]: combo } });
    };
  }
  $("#reset-shortcuts").onclick = () => preview(draft, { ...prefDraft, shortcuts: { ...defaultShortcuts }, globalShortcuts: { ...defaultGlobalShortcuts } });

  function renderCallDevices() {
    callSpeaker.disabled = !canChooseOutput || saving;
    for (const [select, kind, currentId] of [
      [callMicrophone, "audioinput", prefDraft.callAudioInput],
      [callSpeaker, "audiooutput", prefDraft.callAudioOutput],
      [callCamera, "videoinput", prefDraft.callCamera],
    ] as const) {
      const options = audioDevices
        .filter((device) => device.kind === kind && device.deviceId && device.deviceId !== "default")
        .map((device, index) => new Option(device.label || t("settings.callDeviceNumber", { index: index + 1 }), device.deviceId));
      if (currentId && !options.some((option) => option.value === currentId)) {
        options.push(new Option(t("settings.callDeviceUnavailable"), currentId));
      }
      select.replaceChildren(new Option(t("settings.callDeviceDefault"), ""), ...options);
      select.value = currentId;
    }
  }

  let deviceRequest = 0;
  async function refreshCallDevices() {
    // Only the newest enumeration counts: a slower earlier one must not overwrite a device change.
    const request = ++deviceRequest;
    const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
    if (request !== deviceRequest) return;
    audioDevices = devices;
    if (dialog.open) renderCallDevices();
  }
  const callTests = bindCallDeviceTests(dialog, refreshCallDevices, readPrefs);

  refreshCallDevicesButton.onclick = async () => {
    refreshCallDevicesButton.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      await refreshCallDevices();
      status.textContent = "";
    } catch {
      status.textContent = t("calls.permissionDenied");
    } finally {
      refreshCallDevicesButton.disabled = saving;
    }
  };
  navigator.mediaDevices?.addEventListener("devicechange", () => {
    if (dialog.open) void refreshCallDevices();
  }, { signal: bindSignal });

  onLocaleChange(() => {
    if (bindSignal.aborted || !dialog.isConnected) return;
    sectionTextCache.clear();
    refreshDynamicText();
    renderCallDevices();
    callTests.updateLabels();
    filterSettings();
    renderSnippets();
    renderExtraAccounts();
  });
  document.addEventListener("koala:formats", () => {
    if (!bindSignal.aborted && dialog.isConnected) refreshChatPreviews(dialog);
  }, { signal: bindSignal });

  function renderSnippets() {
    extensionCards.render();
    snippetList.replaceChildren(...prefDraft.slashSnippets.map((item) => {
      const li = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `/${item.trigger} → ${item.expansion.slice(0, 80)}`;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = t("common.remove");
      del.onclick = () => {
        prefDraft = { ...prefDraft, slashSnippets: prefDraft.slashSnippets.filter((s) => s.trigger !== item.trigger) };
        scheduleSave();
        renderSnippets();
      };
      li.append(text, del);
      return li;
    }));
  }

  function renderExtraAccounts() {
    if (!extraAccountsHandler) return;
    const extras = extraAccountsHandler.list().filter((acc) => !acc.primary);
    extraAccountList.replaceChildren(...extras.map((acc) => {
      const li = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `${acc.userId} (${acc.ready ? t("common.connected") : t("common.connecting")})`;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "danger";
      del.textContent = t("settings.disconnect");
      del.onclick = async () => {
        const atRisk = await extraAccountsHandler.keysAtRiskOnLogout?.(acc.userId).catch(() => false);
        const base = t("settings.confirmDisconnectExtra", { user: acc.userId });
        const msg = atRisk ? `${base}\n\n${t("settings.logoutKeysAtRisk")}` : base;
        if (!await confirmAction(msg, { confirmLabel: atRisk ? t("settings.logoutAnyway") : t("settings.disconnect"), danger: true })) return;
        del.disabled = true;
        try {
          await extraAccountsHandler.disconnect(acc.userId);
          renderExtraAccounts();
          status.textContent = t("settings.extraDisconnected", { user: acc.userId });
        } catch {
          status.textContent = t("settings.extraDisconnectFailed");
          del.disabled = false;
        }
      };
      li.append(text, del);
      return li;
    }));
  }

  function showPage(target: string) {
    const page = settingsGroupOf(target);
    for (const button of navigation) button.setAttribute("aria-current", String(button.dataset.settingsPage === page));
    for (const name of settingsSections) $(`#settings-${name}`).hidden = !sectionsOf(page).includes(name);
    if (target !== page) scrollIntoNearest($(`#settings-${target}`), { block: "start" });
    else $("#settings-pages").scrollTop = 0;
    if (page === "security") {
      showDevices();
      showRecovery();
    }
    if (page === "notifications" || page === "behavior") extras.renderRooms();
    if (page === "notifications") renderAccountRules();
    if (page === "calls") {
      void refreshCallDevices();
      transcriptSettingsShown();
    }
    else callTests.stop();
    if (page === "extensions") {
      refreshDynamicText();
      renderSnippets();
      window.dispatchEvent(new Event("koala:extensions-opened"));
    }
    if (page === "account") {
      renderExtraAccounts();
      if (profileHandler) {
        void profileHandler.load().then((info) => {
          if (dialog.open) profileName.value = info.displayName;
        }).catch(() => {});
      }
    }
  }

  function renderAccountRules() {
    const accounts = notificationAccounts();
    $("#account-notifications").hidden = accounts.length < 2;
    $("#account-rule-list").replaceChildren(...accounts.map((userId) => {
      const item = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = userId;
      const select = document.createElement("select");
      select.setAttribute("aria-label", `${t("settings.accountNotifications")}: ${userId}`);
      select.append(...([["", "settings.accountNotifyDefault"], ["all", "settings.notifyAll"], ["mentions", "settings.notifyMentions"],
        ["off", "settings.notifyOff"]] as const).map(([value, label]) => new Option(t(label), value)));
      select.value = prefDraft.accountNotifications[userId] ?? "";
      select.onchange = () => {
        remember();
        const rules = { ...prefDraft.accountNotifications };
        if (select.value) rules[userId] = select.value as NotificationMode;
        else delete rules[userId];
        prefDraft = { ...readPrefs(), accountNotifications: rules };
        scheduleSave();
      };
      item.append(name, select);
      return item;
    }));
  }

  /** The monitor list comes from the main process; the three presets work everywhere. */
  let toastDisplays: { id: string; label: string; primary: boolean }[] = [];
  function fillToastDisplays(selected: string) {
    const options: HTMLOptionElement[] = [];
    const add = (value: string, label: string) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      options.push(option);
    };
    add("primary", t("settings.toastDisplayPrimary"));
    add("cursor", t("settings.toastDisplayCursor"));
    add("window", t("settings.toastDisplayWindow"));
    for (const display of toastDisplays) {
      add(display.id, display.primary ? `${display.label} · ${t("settings.toastDisplayPrimary")}` : display.label);
    }
    toastDisplay.replaceChildren(...options);
    toastDisplay.value = options.some((option) => option.value === selected) ? selected : "primary";
  }
  function refreshToastDisplays() {
    const request = platform.displays?.();
    if (!request) { fillToastDisplays(toastDisplay.value || prefDraft.toastDisplay); return; }
    void request.then((list) => {
      toastDisplays = list;
      fillToastDisplays(prefDraft.toastDisplay || toastDisplay.value);
    }).catch(() => fillToastDisplays(prefDraft.toastDisplay));
  }

  function preview(value: Appearance, prefs = prefDraft) {
    remember();
    draft = value;
    prefDraft = prefs;
    scheduleSave();
    for (const select of fields) select.value = value[select.name as Choice];
    languageSelect.value = prefs.language;
    setLocale(prefs.language);
    renderCallDevices();
    callVolume.value = String(prefs.callOutputVolume);
    callCompression.checked = prefs.callSpeechCompression;
    callClarity.checked = prefs.callSpeechClarity;
    $("#pref-call-volume-label").textContent = prefs.callOutputVolume + " %";
    callRing.checked = prefs.callRing;
    callNoise.checked = prefs.callNoiseSuppression;
    callEcho.checked = prefs.callEchoCancellation;
    callGain.checked = prefs.callAutomaticGain;
    callInputGain.value = String(prefs.callInputGain);
    $("#pref-call-input-gain-label").textContent = prefs.callInputGain + " %";
    forceTurn.checked = prefs.forceTurnRelay;
    callGate.checked = prefs.callNoiseGate;
    callGateThreshold.value = String(prefs.callNoiseGateThreshold);
    callMutedSpeakingNotify.checked = prefs.callMutedSpeakingNotify;
    callMutedSpeakingSound.checked = prefs.callMutedSpeakingSound;
    callMutedSpeakingOverlay.checked = prefs.callMutedSpeakingOverlay;
    syncCallGate();
    syncAdvancedCustomization(prefs);
    transcriptAuto.checked = prefs.transcriptAuto;
    transcriptChips.checked = prefs.transcriptChips;
    transcriptLanguage.value = prefs.transcriptLanguage;
    transcriptQuality.value = prefs.transcriptQuality;
    transcriptVad.checked = prefs.transcriptVad;
    transcriptGlossary.value = prefs.transcriptGlossary;
    dictationCommands.checked = prefs.dictationVoiceCommands;
    syncTranscriptBaseHint();
    transcriptRetention.value = String(prefs.transcriptRetentionDays);
    transcriptAudio.value = String(prefs.transcriptAudioDays);
    transcriptAudio.dataset.confirmed = transcriptAudio.value;
    if (prefs.transcriptSummaryProfile !== "none" && prefs.transcriptSummaryProfile &&
        ![...transcriptProfile.options].some((option) => option.value === prefs.transcriptSummaryProfile)) {
      transcriptProfile.append(new Option(prefs.transcriptSummaryProfile, prefs.transcriptSummaryProfile));
    }
    transcriptProfile.value = prefs.transcriptSummaryProfile;
    for (const [section, box] of transcriptSectionBoxes) box.checked = prefs.transcriptSections[section];
    readOnOpen.value = prefs.readOnOpen;
    messageTtl.value = String(prefs.defaultMessageTtl);
    for (const action of shortcutActions) $<HTMLInputElement>(`#shortcut-${action}`).value = shortcutLabel(prefs.shortcuts[action]);
    for (const action of globalShortcutActions) {
      const combo = prefs.globalShortcuts[action];
      $<HTMLInputElement>(`#global-shortcut-${action}`).value = combo ? shortcutLabel(combo) : t("globalShortcuts.off");
    }
    chatStyle.value = prefs.chatStyle;
    sidebarWidth.value = prefs.sidebarWidth;
    customAccent.value = prefs.customAccent || "#8c7ae6";
    clearAccent.disabled = !prefs.customAccent;
    customBg.value = prefs.customBg || "#14151e";
    customOwnBubble.value = prefs.customOwnBubble || "#2c284a";
    customOtherBubble.value = prefs.customOtherBubble || "#1b1c28";
    clearThemeColors.disabled = !prefs.customBg && !prefs.customOwnBubble && !prefs.customOtherBubble;
    wallpaper.value = prefs.chatWallpaper;
    wallpaperDim.value = String(prefs.wallpaperDim);
    modalBackdropStyle.value = prefs.modalBackdropStyle;
    modalBackdropBlur.value = String(prefs.modalBackdropBlur);
    modalBackdropDim.value = String(prefs.modalBackdropDim);
    syncBackdropLabels();
    bubbleRadius.value = String(prefs.bubbleRadius >= 4 ? prefs.bubbleRadius : 3);
    reduceMotion.checked = prefs.reduceMotion;
    koalaPet.checked = prefs.koalaPet;
    desktopPet.checked = prefs.desktopPet;
    desktopPetSize.value = prefs.desktopPetSize;
    desktopPetAlwaysOnTop.checked = prefs.desktopPetAlwaysOnTop;
    desktopPetLevel.value = prefs.desktopPetLevel;
    desktopPetLevel.disabled = !prefs.desktopPetAlwaysOnTop;
    fontFamily.value = prefs.fontFamily;
    codeFont.value = prefs.codeFont;
    customCssVars.value = prefs.customCssVars;
    groupMessages.checked = prefs.groupMessages;
    ownBubble.value = prefs.ownBubble;
    ownSide.value = prefs.ownSide;
    metaPlacement.value = prefs.metaPlacement;
    sendKey.value = prefs.sendKey;
    longMode.value = prefs.longMessageMode;
    notifications.value = prefs.desktopNotifications;
    notificationPreview.checked = prefs.notificationPreview;
    notificationPreviewMode.value = prefs.notificationPreviewMode;
    notificationSound.checked = prefs.notificationSound;
    notificationVolume.value = String(prefs.notificationVolume);
    quietHoursEnabled.checked = prefs.quietHoursEnabled;
    quietHoursStart.value = prefs.quietHoursStart;
    quietHoursEnd.value = prefs.quietHoursEnd;
    toastCorner.value = prefs.toastCorner;
    toastSeconds.value = String(prefs.toastSeconds);
    fillToastDisplays(prefs.toastDisplay);
    closeToTray.checked = prefs.closeToTray;
    launchAtLogin.checked = prefs.launchAtLogin;
    startMinimized.checked = prefs.startMinimized;
    syncStartMinimizedState();
    keywordHighlights.value = prefs.keywordHighlights;
    autoLockMinutes.value = String(prefs.autoLockMinutes);
    clearLockPinBtn.disabled = !prefs.lockPinHash;
    refreshDynamicText();
    autoLoadImages.checked = prefs.autoLoadImages;
    compressImages.checked = prefs.compressImages;
    stripMetadata.checked = prefs.stripMediaMetadata;
    contentProtection.checked = prefs.contentProtection;
    blurOnUnfocus.checked = prefs.blurOnUnfocus;
    developerMode.checked = prefs.developerMode;
    streamerMode.checked = prefs.streamerMode;
    syncPrefs.checked = prefs.syncPreferencesEnabled;
    focusRingBoost.checked = prefs.focusRingBoost;
    uiSaturation.value = String(prefs.uiSaturation);
    $("#pref-ui-saturation-label").textContent = prefs.uiSaturation + " %";
    autoplayGifs.value = prefs.autoplayGifs;
    badgeMentionsOnly.checked = prefs.badgeMentionsOnly;
    pausePetOnBattery.checked = prefs.pausePetOnBattery;
    mirrorLocalVideo.checked = prefs.mirrorLocalVideo;
    proxyRules.value = prefs.proxyRules;
    mediaCacheLimit.value = String(prefs.mediaCacheLimitMb);
    $("#pref-media-cache-limit-label").textContent = prefs.mediaCacheLimitMb + " MiB";
    renderSpellcheckLangs(prefs.spellcheckLanguages);
    imageZoomAnchor.value = prefs.imageZoomAnchor;
    sendTyping.checked = prefs.sendTyping;
    allowUnverified.checked = prefs.allowUnverifiedDevices;
    applyAppearance(value);
    applyPreferences(prefs);
    extras.sync(prefs, value);
  }

  const extras = bindSettingsExtras(dialog, {
    platform,
    current: () => ({ prefs: prefDraft, appearance: draft }),
    change: (prefs, appearance) => preview({ ...draft, ...appearance }, parsePreferences({ ...readPrefs(), ...prefs })),
    rooms: roomHandler,
    message: (text) => { status.textContent = text; },
  });
  undoButton.onclick = () => {
    const step = history.pop();
    if (!step) return;
    // The restored state must not become a new undo step.
    const [appearance, prefs] = step;
    loading = true;
    try { preview(appearance, prefs); } finally { loading = false; }
    scheduleSave();
    remembered = 0;
    undoButton.disabled = !history.length;
  };

  function readPrefs(): Preferences {
    return parsePreferences({
      // Preferences without a field in this dialog (composer, sidebar, bots ...) are kept as they are.
      ...prefDraft,
      language: languageSelect.value,
      callAudioInput: callMicrophone.value,
      callAudioOutput: callSpeaker.value,
      callCamera: callCamera.value,
      callOutputVolume: Number(callVolume.value),
      callSpeechCompression: callCompression.checked,
      callSpeechClarity: callClarity.checked,
      callRing: callRing.checked,
      callNoiseSuppression: callNoise.checked,
      callEchoCancellation: callEcho.checked,
      callAutomaticGain: callGain.checked,
      callInputGain: Number(callInputGain.value),
      forceTurnRelay: forceTurn.checked,
      callNoiseGate: callGate.checked,
      callNoiseGateThreshold: Number(callGateThreshold.value),
      callMutedSpeakingNotify: callMutedSpeakingNotify.checked,
      callMutedSpeakingSound: callMutedSpeakingSound.checked,
      callMutedSpeakingOverlay: callMutedSpeakingOverlay.checked,
      transcriptAuto: transcriptAuto.checked,
      transcriptChips: transcriptChips.checked,
      transcriptLanguage: transcriptLanguage.value,
      transcriptQuality: transcriptQuality.value,
      transcriptVad: transcriptVad.checked,
      transcriptGlossary: transcriptGlossary.value,
      dictationVoiceCommands: dictationCommands.checked,
      transcriptRetentionDays: Number(transcriptRetention.value),
      transcriptAudioDays: Number(transcriptAudio.value),
      transcriptSummaryProfile: transcriptProfile.value,
      transcriptSections: Object.fromEntries(transcriptSectionBoxes.map(([section, box]) => [section, box.checked])),
      shortcuts: prefDraft.shortcuts,
      globalShortcuts: prefDraft.globalShortcuts,
      readOnOpen: readOnOpen.value,
      defaultMessageTtl: Number(messageTtl.value),
      chatStyle: chatStyle.value,
      sidebarWidth: sidebarWidth.value,
      // Picking a preset width replaces a dragged one.
      sidebarPx: sidebarWidth.value === prefDraft.sidebarWidth ? prefDraft.sidebarPx : 0,
      groupMessages: groupMessages.checked,
      ownBubble: ownBubble.value,
      ownSide: ownSide.value,
      metaPlacement: metaPlacement.value,
      customAccent: prefDraft.customAccent,
      customBg: prefDraft.customBg,
      customOwnBubble: prefDraft.customOwnBubble,
      customOtherBubble: prefDraft.customOtherBubble,
      chatWallpaper: wallpaper.value,
      wallpaperDim: Number(wallpaperDim.value),
      modalBackdropStyle: modalBackdropStyle.value as Preferences["modalBackdropStyle"],
      modalBackdropBlur: Number(modalBackdropBlur.value),
      modalBackdropDim: Number(modalBackdropDim.value),
      bubbleRadius: Number(bubbleRadius.value) >= 4 ? Number(bubbleRadius.value) : 0,
      reduceMotion: reduceMotion.checked,
      koalaPet: koalaPet.checked,
      desktopPet: desktopPet.checked,
      desktopPetSize: desktopPetSize.value as Preferences["desktopPetSize"],
      desktopPetAlwaysOnTop: desktopPetAlwaysOnTop.checked,
      desktopPetLevel: desktopPetLevel.value as Preferences["desktopPetLevel"],
      fontFamily: fontFamily.value,
      codeFont: codeFont.value,
      customCssVars: customCssVars.value,
      slashSnippets: prefDraft.slashSnippets,
      extensions: prefDraft.extensions,
      accountNotifications: prefDraft.accountNotifications,
      sendKey: sendKey.value,
      longMessageMode: longMode.value,
      desktopNotifications: notifications.value,
      notificationPreview: notificationPreview.checked,
      notificationPreviewMode: notificationPreviewMode.value as Preferences["notificationPreviewMode"],
      notificationSound: notificationSound.checked,
      notificationVolume: Number(notificationVolume.value),
      quietHoursEnabled: quietHoursEnabled.checked,
      quietHoursStart: quietHoursStart.value,
      quietHoursEnd: quietHoursEnd.value,
      toastCorner: toastCorner.value,
      toastDisplay: toastDisplay.value || "primary",
      toastSeconds: Number(toastSeconds.value) || prefDraft.toastSeconds,
      dismissedUpdate: prefDraft.dismissedUpdate,
      closeToTray: closeToTray.checked,
      launchAtLogin: launchAtLogin.checked,
      startMinimized: startMinimized.checked,
      keywordHighlights: keywordHighlights.value,
      lockPinHash: prefDraft.lockPinHash,
      autoLockMinutes: Number(autoLockMinutes.value),
      autoLoadImages: autoLoadImages.checked,
      compressImages: compressImages.checked,
      stripMediaMetadata: stripMetadata.checked,
      contentProtection: contentProtection.checked,
      blurOnUnfocus: blurOnUnfocus.checked,
      developerMode: developerMode.checked,
      streamerMode: streamerMode.checked,
      syncPreferencesEnabled: syncPrefs.checked,
      focusRingBoost: focusRingBoost.checked,
      uiSaturation: Number(uiSaturation.value),
      autoplayGifs: autoplayGifs.value as Preferences["autoplayGifs"],
      badgeMentionsOnly: badgeMentionsOnly.checked,
      pausePetOnBattery: pausePetOnBattery.checked,
      mirrorLocalVideo: mirrorLocalVideo.checked,
      proxyRules: proxyRules.value,
      mediaCacheLimitMb: Number(mediaCacheLimit.value),
      spellcheckLanguages: prefDraft.spellcheckLanguages,
      imageZoomAnchor: imageZoomAnchor.value === "cursor" ? "cursor" : "center",
      sendTyping: sendTyping.checked,
      allowUnverifiedDevices: allowUnverified.checked,
      ...readAdvancedCustomization(),
    });
  }

  document.querySelector<HTMLButtonElement>("#open-settings")!.onclick = () => {
    for (const section of dialog.querySelectorAll<HTMLDetailsElement>(".settings-disclosure")) section.open = false;
    status.textContent = "";
    search.value = "";
    filterSettings();
    extras.searchFields(showPage);
    history.length = 0;
    remembered = 0;
    undoButton.disabled = true;
    loading = true;
    try {
      preview(current(), currentPrefs());
    } finally {
      loading = false;
    }
    showPage("appearance");
    dialog.showModal();
    $("#settings-pages").scrollTop = 0;
    refreshToastDisplays();
    // The system's own switch (Task Manager, macOS settings) decides, not the stored choice.
    const shown = launchAtLogin.checked;
    void platform.launchAtLogin?.().then((actual) => {
      if (actual === null || actual === shown || launchAtLogin.checked !== shown) return;
      launchAtLogin.checked = actual;
      prefDraft = { ...prefDraft, launchAtLogin: actual };
      syncStartMinimizedState();
    }).catch(() => {});
    void platform.desktopCapabilities?.().then((caps) => {
      rowCloseTray.hidden = !caps.closeToTray;
      if (caps.portable) {
        rowLaunchAtLogin.hidden = false;
        rowStartMinimized.hidden = false;
        launchAtLogin.disabled = true;
        portableAutostartHint.hidden = false;
      } else {
        rowLaunchAtLogin.hidden = !caps.autostart;
        rowStartMinimized.hidden = !caps.startMinimized;
        launchAtLogin.disabled = !caps.autostart;
        portableAutostartHint.hidden = true;
      }
      syncStartMinimizedState();
    }).catch(() => {});
  };
  // The dialog's "close" event arrives a task later; apply on the close button and on Escape right
  // away so a shortcut pressed directly afterwards already sees the new preferences.
  function finishClose() {
    flushSave();
    // Changes are saved already (or are being saved): keep showing what the owner chose.
    setLocale(prefDraft.language);
    applyAppearance(draft);
    applyPreferences(prefDraft);
  }
  $("#settings-close").addEventListener("click", finishClose);
  dialog.addEventListener("cancel", finishClose);
  dialog.onclose = () => {
    finishClose();
    callTests.stop();
    importRequest++;
  };
  for (const button of navigation) button.onclick = () => {
    const page = button.dataset.settingsPage!;
    showPage(page);
    const term = search.value.trim().toLocaleLowerCase();
    if (term) {
      for (const name of sectionsOf(page)) {
        for (const section of $(`#settings-${name}`).querySelectorAll<HTMLDetailsElement>(".settings-disclosure")) {
          if (section.textContent?.toLocaleLowerCase().includes(term)) section.open = true;
        }
      }
    }
  };
  /** Opens settings on a page or a sub-section ("devices", "recovery", "profiles"). */
  openSettingsAt = (target: string) => {
    if (!dialog.open) document.querySelector<HTMLButtonElement>("#open-settings")!.click();
    showPage(target);
  };
  form.onchange = () => {
    const value = parseAppearance(Object.fromEntries(new FormData(form)));
    if (value) preview(value, prefDraft);
  };
  for (const input of [languageSelect, callMicrophone, callSpeaker, callCamera, callRing, callNoise, callEcho, callGain, callCompression, callClarity,
      transcriptAuto, transcriptChips, transcriptLanguage, transcriptQuality, transcriptVad, transcriptGlossary, dictationCommands, transcriptRetention, transcriptProfile, ...transcriptSectionBoxes.map(([, box]) => box),
      readOnOpen, messageTtl,
      chatStyle, ownSide, ownBubble, metaPlacement, sidebarWidth, wallpaper, fontFamily, codeFont, groupMessages, reduceMotion, koalaPet,
      desktopPet, desktopPetSize, desktopPetAlwaysOnTop, desktopPetLevel,
      sendKey, longMode, notifications, notificationPreview, notificationPreviewMode, notificationSound, quietHoursEnabled, quietHoursStart,
      quietHoursEnd, toastCorner, toastDisplay, closeToTray, launchAtLogin, startMinimized, autoLoadImages, compressImages,
      stripMetadata, contentProtection, blurOnUnfocus, developerMode, streamerMode, syncPrefs,
      focusRingBoost, autoplayGifs, badgeMentionsOnly, pausePetOnBattery, mirrorLocalVideo, proxyRules, forceTurn, imageZoomAnchor, sendTyping,
      allowUnverified, keywordHighlights, autoLockMinutes]) {
    input.onchange = () => {
      if (input === launchAtLogin) syncStartMinimizedState();
      if (input === transcriptLanguage || input === transcriptQuality) syncTranscriptBaseHint();
      preview(draft, readPrefs());
    };
  }
  // F-46 M3: audio is kept longer than seven days only after an explicit confirmation.
  transcriptAudio.onchange = async () => {
    const days = Number(transcriptAudio.value);
    if (days > 7 && days > Number(transcriptAudio.dataset.confirmed ?? 0) &&
        !await confirmAction(t("transcripts.audioConfirm", { days }), { confirmLabel: t("transcripts.audioConfirmYes") })) {
      transcriptAudio.value = transcriptAudio.dataset.confirmed ?? "0";
      return;
    }
    transcriptAudio.dataset.confirmed = transcriptAudio.value;
    preview(draft, readPrefs());
  };
  for (const button of dialog.querySelectorAll<HTMLButtonElement>("[data-notification-profile]")) {
    button.onclick = () => {
      const profile = notificationProfiles[button.dataset.notificationProfile as keyof typeof notificationProfiles];
      notifications.value = profile.desktopNotifications;
      notificationSound.checked = profile.notificationSound;
      quietHoursEnabled.checked = profile.quietHoursEnabled;
      preview(draft, readPrefs());
    };
  }
  wallpaperDim.oninput = () => preview(draft, readPrefs());
  modalBackdropStyle.onchange = () => { syncBackdropLabels(); preview(draft, readPrefs()); };
  modalBackdropBlur.oninput = modalBackdropDim.oninput = () => { syncBackdropLabels(); preview(draft, readPrefs()); };
  toastSeconds.oninput = () => preview(draft, readPrefs());
  callVolume.oninput = notificationVolume.oninput = callInputGain.oninput = uiSaturation.oninput = mediaCacheLimit.oninput = () => { remember(); prefDraft = readPrefs(); scheduleSave(); };
  callGate.onchange = () => { syncCallGate(); preview(draft, readPrefs()); };
  callGateThreshold.oninput = () => {
    syncCallGate();
    setNoiseGateThreshold(Number(callGateThreshold.value));
    remember();
    prefDraft = readPrefs();
    scheduleSave();
  };
  $("#reset-call-playback").onclick = () => {
    callVolume.value = String(defaultPreferences.callOutputVolume);
    callCompression.checked = defaultPreferences.callSpeechCompression;
    callClarity.checked = defaultPreferences.callSpeechClarity;
    preview(draft, readPrefs());
  };
  bubbleRadius.oninput = () => preview(draft, readPrefs());
  saveLockPinBtn.onclick = async () => {
    const raw = lockPinInput.value.trim();
    if (raw.length < 4) {
      status.textContent = t("settings.pinTooShort");
      return;
    }
    const lockPinHash = await hashPin(raw);
    lockPinInput.value = "";
    preview(draft, { ...readPrefs(), lockPinHash });
    status.textContent = t("settings.pinPrepared");
  };
  clearLockPinBtn.onclick = async () => {
    if (!await confirmAction(t("settings.confirmRemovePin"), { confirmLabel: t("common.remove"), danger: true })) return;
    lockPinInput.value = "";
    preview(draft, { ...readPrefs(), lockPinHash: "", autoLockMinutes: 0 });
    status.textContent = t("settings.pinRemoved");
  };
  customCssVars.onchange = () => preview(draft, readPrefs());
  customBg.oninput = () => preview(draft, { ...readPrefs(), customBg: customBg.value });
  customOwnBubble.oninput = () => preview(draft, { ...readPrefs(), customOwnBubble: customOwnBubble.value });
  customOtherBubble.oninput = () => preview(draft, { ...readPrefs(), customOtherBubble: customOtherBubble.value });
  clearThemeColors.onclick = () => preview(draft, { ...readPrefs(), customBg: "", customOwnBubble: "", customOtherBubble: "" });
  snippetAdd.onclick = () => {
    const nextList = parseSlashSnippets([...prefDraft.slashSnippets, {
      trigger: snippetTrigger.value, expansion: snippetExpansion.value,
    }]);
    if (nextList.length === prefDraft.slashSnippets.length) {
      status.textContent = t("settings.snippetInvalid");
      return;
    }
    prefDraft = { ...prefDraft, slashSnippets: nextList };
    scheduleSave();
    snippetTrigger.value = "";
    snippetExpansion.value = "";
    renderSnippets();
    status.textContent = t("settings.snippetAdded");
  };
  extraConnect.onclick = async () => {
    if (!extraAccountsHandler) return;
    extraConnect.disabled = true;
    try {
      const pw = extraPassword.value;
      extraPassword.value = "";
      await extraAccountsHandler.connect(extraServer.value, extraUser.value, pw);
      extraUser.value = "";
      renderExtraAccounts();
      status.textContent = t("settings.extraConnected");
    } catch {
      status.textContent = t("settings.extraConnectFailed");
    } finally {
      extraConnect.disabled = false;
    }
  };
  $<HTMLButtonElement>("#pref-test-sound").onclick = () => playNotificationChime(Number(notificationVolume.value) / 100);
  $<HTMLButtonElement>("#pref-test-notification").onclick = () => {
    if (notificationSound.checked) playNotificationChime(Number(notificationVolume.value) / 100);
    document.dispatchEvent(new CustomEvent("koala:test-notification"));
    void platform.notify?.(t("common.appName"), t("settings.testNotificationBody"));
  };
  profileSave.onclick = async () => {
    if (!profileHandler) return;
    profileSave.disabled = true;
    try {
      const selected = profileAvatar.files?.[0];
      const avatar = selected ? {
        bytes: new Uint8Array(await selected.arrayBuffer()),
        mime: selected.type || "application/octet-stream",
        name: selected.name,
      } : undefined;
      await profileHandler.save(profileName.value, avatar);
      profileAvatar.value = "";
      status.textContent = t("settings.profileUpdated");
    } catch {
      status.textContent = t("settings.profileUpdateFailed");
    } finally {
      profileSave.disabled = false;
    }
  };
  customAccent.oninput = () => preview(draft, { ...readPrefs(), customAccent: customAccent.value });
  clearAccent.onclick = () => preview(draft, { ...readPrefs(), customAccent: "" });
  // Reset only appearance/visual settings — never wipe PIN, shortcuts, audio devices, or OS toggles.
  $<HTMLButtonElement>("#appearance-reset").onclick = () => preview(defaultAppearance, resetVisualPreferences(readPrefs()));
  $<HTMLButtonElement>("#profile-import-button").onclick = () => file.click();
  file.onchange = async () => {
    const request = ++importRequest;
    const selected = file.files?.[0];
    file.value = "";
    if (!selected) return;
    try {
      if (selected.size > 16_384) throw new Error("Profile file too large");
      const profile = JSON.parse(await selected.text());
      if (request !== importRequest || !dialog.open || saving) return;
      const appearance = profile?.format === "koalachat.appearance" && profile.version === 1 &&
        parseAppearance(profile.appearance);
      if (!appearance) throw new Error("Invalid profile");
      preview(appearance, prefDraft);
      showPage("appearance");
      status.textContent = t("settings.profileLoaded");
    } catch {
      if (request === importRequest && dialog.open) status.textContent = t("settings.profileInvalid");
    }
  };
  $<HTMLButtonElement>("#profile-export").onclick = () => {
    const content = JSON.stringify({ format: "koalachat.appearance", version: 1, appearance: draft }, null, 2);
    void platform.download(t("settings.profileExportFilename"), new TextEncoder().encode(content)).catch(() => {
      status.textContent = t("settings.profileExportFailed");
    });
  };
  const settingsFile = $<HTMLInputElement>("#settings-import");
  $<HTMLButtonElement>("#settings-import-button").onclick = () => settingsFile.click();
  settingsFile.onchange = async () => {
    const request = ++importRequest;
    const selected = settingsFile.files?.[0];
    settingsFile.value = "";
    if (!selected) return;
    try {
      if (selected.size > 262_144) throw new Error("Settings file too large");
      const raw = JSON.parse(await selected.text());
      if (request !== importRequest || !dialog.open || saving) return;
      const loaded = parseSettingsFile(raw, prefDraft);
      if (!loaded) throw new Error("Invalid settings file");
      preview(loaded.appearance, loaded.preferences);
      renderSnippets();
      status.textContent = t("settings.settingsLoaded");
    } catch {
      if (request === importRequest && dialog.open) status.textContent = t("settings.settingsInvalid");
    }
  };
  $<HTMLButtonElement>("#settings-export").onclick = () => {
    void platform.download(t("settings.settingsExportFilename"), new TextEncoder().encode(serializeSettings(draft, prefDraft))).catch(() => {
      status.textContent = t("settings.profileExportFailed");
    });
  };
  $<HTMLButtonElement>("#theme-pack-import-button").onclick = () => themeFile.click();
  themeFile.onchange = async () => {
    const request = ++importRequest;
    const selected = themeFile.files?.[0];
    themeFile.value = "";
    if (!selected) return;
    try {
      if (selected.size > 32_768) throw new Error("Theme file too large");
      const raw = JSON.parse(await selected.text());
      if (request !== importRequest || !dialog.open || saving) return;
      const pack = parseThemePack(raw, prefDraft);
      if (!pack) throw new Error("Invalid theme pack");
      preview(pack.appearance, pack.preferences);
      renderSnippets();
      showPage("appearance");
      status.textContent = t("settings.themeLoaded");
    } catch {
      if (request === importRequest && dialog.open) status.textContent = t("settings.themeInvalid");
    }
  };
  $<HTMLButtonElement>("#theme-pack-export").onclick = () => {
    const content = serializeThemePack(draft, prefDraft);
    void platform.download(t("settings.themeExportFilename"), new TextEncoder().encode(content)).catch(() => {
      status.textContent = t("settings.themeExportFailed");
    });
  };
  $("#settings-user").textContent = user;
  $("#settings-homeserver").textContent = homeserver;
  $("#settings-device").textContent = device;
  $<HTMLButtonElement>("#settings-copy-id").onclick = async () => {
    try { await platform.copy(user); status.textContent = t("settings.idCopied"); }
    catch { status.textContent = t("settings.idCopyFailed"); }
  };
  const qrToggle = $<HTMLButtonElement>("#settings-qr-toggle");
  const qrWrap = $<HTMLElement>("#settings-qr-wrap");
  const qrCanvas = $<HTMLCanvasElement>("#settings-qr-canvas");
  const qrLinkEl = $<HTMLElement>("#settings-qr-link");
  qrToggle.onclick = async () => {
    const show = qrWrap.hidden;
    qrWrap.hidden = !show;
    qrToggle.textContent = t(show ? "optionA.profileQrHide" : "optionA.profileQrShow");
    if (!show || !user) return;
    const url = `https://matrix.to/#/${encodeURIComponent(user)}`;
    qrLinkEl.textContent = url;
    try {
      const qr = await import("qrcode");
      await qr.toCanvas(qrCanvas, url, { width: 180, margin: 1 });
    } catch {
      qrWrap.hidden = true;
    }
  };

  // --- Deep Customization, Profiles, GPU, Push-to-Talk & In-Game Voice Overlay ---
  const customWallpaperControls = $<HTMLElement>("#custom-wallpaper-controls");
  const customWallpaperFileInput = $<HTMLInputElement>("#custom-wallpaper-file");
  const customWallpaperUpload = $<HTMLButtonElement>("#custom-wallpaper-upload");
  const customWallpaperRemove = $<HTMLButtonElement>("#custom-wallpaper-remove");
  const wallpaperBlur = $<HTMLInputElement>("#pref-wallpaper-blur");
  const wallpaperFit = $<HTMLSelectElement>("#pref-wallpaper-fit");
  const powerLevelColorsBox = $<HTMLInputElement>("#pref-power-level-colors");
  const pauseAvatarsBox = $<HTMLInputElement>("#pref-pause-avatars");
  const powerSavingSelect = $<HTMLSelectElement>("#pref-power-saving");
  const customCssEnabledBox = $<HTMLInputElement>("#pref-custom-css-enabled");
  const customCssArea = $<HTMLTextAreaElement>("#pref-custom-css");
  const disableGpuBox = $<HTMLInputElement>("#pref-disable-gpu");
  const savedProfilesList = $<HTMLElement>("#saved-profiles-list");
  const savedProfileName = $<HTMLInputElement>("#saved-profile-name");
  const savedProfileAdd = $<HTMLButtonElement>("#saved-profile-add");
  const callInputMode = $<HTMLSelectElement>("#pref-call-input-mode");
  const callPttKey = $<HTMLInputElement>("#pref-call-ptt-key");
  const callPttDelay = $<HTMLInputElement>("#pref-call-ptt-delay");
  const overlayEnabledBox = $<HTMLInputElement>("#pref-overlay-enabled");
  const overlayCorner = $<HTMLSelectElement>("#pref-overlay-corner");
  const overlayDisplay = $<HTMLSelectElement>("#pref-overlay-display");
  const accentGradient = $<HTMLSelectElement>("#pref-accent-gradient");
  const avatarShape = $<HTMLSelectElement>("#pref-avatar-shape");
  const motionScale = $<HTMLSelectElement>("#pref-motion-scale");
  const animEnter = $<HTMLSelectElement>("#pref-anim-enter");
  const animSend = $<HTMLSelectElement>("#pref-anim-send");
  const animDelete = $<HTMLSelectElement>("#pref-anim-delete");
  const animEdit = $<HTMLSelectElement>("#pref-anim-edit");
  const animReply = $<HTMLSelectElement>("#pref-anim-reply");
  const animScroll = $<HTMLSelectElement>("#pref-anim-scroll");
  const animChatSwitch = $<HTMLSelectElement>("#pref-anim-chat-switch");
  const animReaction = $<HTMLSelectElement>("#pref-anim-reaction");
  const animModal = $<HTMLSelectElement>("#pref-anim-modal");
  const animTyping = $<HTMLSelectElement>("#pref-anim-typing");
  const gifSearchEnabled = $<HTMLInputElement>("#pref-gif-search-enabled");
  const gifSearchEndpoint = $<HTMLInputElement>("#pref-gif-search-endpoint");
  const gifSearchKey = $<HTMLInputElement>("#pref-gif-search-key");
  const customSoundBox = $<HTMLElement>("#custom-sounds-box");
  const customSoundFileInput = $<HTMLInputElement>("#custom-sound-file");
  const customSoundUpload = $<HTMLButtonElement>("#custom-sound-upload");
  const customSoundList = $<HTMLElement>("#custom-sound-list");
  if (!platform.saveCustomSound) customSoundBox.hidden = true;
  if (platform.displays) {
    void platform.displays().then((list) => {
      for (const old of Array.from(overlayDisplay.querySelectorAll("option[data-monitor]"))) old.remove();
      for (const d of list) {
        const opt = new Option(d.label || d.id, d.id);
        opt.dataset.monitor = "true";
        overlayDisplay.append(opt);
      }
      overlayDisplay.value = [...overlayDisplay.options].some((o) => o.value === prefDraft.overlayDisplay)
        ? prefDraft.overlayDisplay : "primary";
    }).catch(() => {});
  }
  function renderCustomSounds(prefs: Preferences) {
    customSoundList.textContent = "";
    for (const s of prefs.customSounds) {
      const li = document.createElement("li");
      const labelEl = document.createElement("span");
      labelEl.textContent = `♪ ${s.name}`;
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = t("customStyle.soundRemove");
      delBtn.onclick = () => {
        void platform.removeCustomSound?.(s.file).catch(() => {});
        const nextSounds = prefDraft.customSounds.filter((item) => item.id !== s.id);
        preview(draft, { ...prefDraft, customSounds: nextSounds });
      };
      li.append(labelEl, delBtn);
      customSoundList.append(li);
    }
  }
  customSoundUpload.onclick = () => customSoundFileInput.click();
  customSoundFileInput.onchange = async () => {
    const fileItem = customSoundFileInput.files?.[0];
    customSoundFileInput.value = "";
    if (!fileItem || !platform.saveCustomSound) return;
    if (fileItem.size > 4 * 1024 * 1024) {
      status.textContent = t("customStyle.soundInvalid");
      return;
    }
    try {
      const name = fileItem.name.replace(/\.[^.]+$/u, "").slice(0, 48) || "Sound";
      const saved = await platform.saveCustomSound(name, new Uint8Array(await fileItem.arrayBuffer()));
      const nextSounds = [...prefDraft.customSounds, { id: saved.id, name: saved.name, file: saved.file }];
      preview(draft, { ...prefDraft, customSounds: nextSounds });
      status.textContent = t("customStyle.soundAdded");
    } catch {
      status.textContent = t("customStyle.soundInvalid");
    }
  };
  for (const btn of dialog.querySelectorAll<HTMLButtonElement>("[data-motion-preset]")) {
    btn.onclick = () => {
      const found = motionPresets.find((item) => item.id === btn.dataset.motionPreset);
      if (found) preview(draft, { ...prefDraft, ...found.preferences });
    };
  }
  const koalaDisclosure = dialog.querySelector<HTMLDetailsElement>("#koala-pet-disclosure");
  const koalaPreviewEl = dialog.querySelector<HTMLElement>("#settings-koala-preview");
  const koalaWaveBtn = dialog.querySelector<HTMLButtonElement>("#settings-koala-wave");
  if (koalaDisclosure && koalaPreviewEl && koalaWaveBtn) {
    koalaDisclosure.addEventListener("toggle", () => {
      if (koalaDisclosure.open) upgradeKoala(koalaPreviewEl);
    });
    koalaWaveBtn.onclick = () => {
      upgradeKoala(koalaPreviewEl);
      setKoalaState(koalaPreviewEl, "happy");
    };
  }
  const versionLink = dialog.querySelector<HTMLButtonElement>("#settings-version-link");
  if (versionLink) {
    const upd = getUpdateState();
    const hasUpdate = upd?.phase === "available" || upd?.phase === "ready" || upd?.phase === "downloading";
    versionLink.toggleAttribute("data-update", Boolean(hasUpdate));
    versionLink.onclick = () => openAboutDialog(platform, undefined, { mode: "about" });
  }
  const changelogLink = dialog.querySelector<HTMLButtonElement>("#settings-changelog-link");
  if (changelogLink) {
    changelogLink.onclick = () => openAboutDialog(platform, undefined, { mode: "about", focusSection: "changelog" });
  }
  const previewArticle = $<HTMLElement>("#anim-preview-article");
  const previewReact = $<HTMLElement>("#anim-preview-react");
  const previewScroll = dialog.querySelector<HTMLElement>("#anim-preview-scroll");
  const previewSwitch = dialog.querySelector<HTMLElement>("#anim-preview-switch");
  const previewModal = dialog.querySelector<HTMLElement>("#anim-preview-modal");
  let deletePreviewTimer: number | undefined;
  let switchToggle = false;
  const runAnimTest = (kind: string) => {
    if (deletePreviewTimer !== undefined) { window.clearTimeout(deletePreviewTimer); deletePreviewTimer = undefined; }
    previewArticle.classList.remove("message-dissolving");
    if (kind === "enter") { previewArticle.classList.remove("outgoing"); replay(previewArticle, "message-arrive"); }
    else if (kind === "send") { previewArticle.classList.add("outgoing"); replay(previewArticle, "message-arrive"); }
    else if (kind === "delete") {
      void previewArticle.offsetWidth;
      previewArticle.classList.add("message-dissolving");
      deletePreviewTimer = window.setTimeout(() => {
        previewArticle.classList.remove("message-dissolving");
        deletePreviewTimer = undefined;
      }, 750);
    } else if (kind === "edit") replay(previewArticle, "message-edited-flash");
    else if (kind === "reply") replay(previewArticle, "jump-highlight");
    else if (kind === "reaction") replay(previewReact, "anim-preview");
    else if (kind === "scroll" && previewScroll) {
      const targetTop = previewScroll.scrollTop > 10 ? 0 : previewScroll.scrollHeight;
      const mode = document.documentElement.dataset.animScroll;
      previewScroll.scrollTo({ top: targetTop, behavior: mode === "instant" ? "instant" : "smooth" });
    } else if (kind === "chatSwitch" && previewSwitch) {
      switchToggle = !switchToggle;
      previewSwitch.textContent = switchToggle ? "#dev-chat" : "#general";
      replay(previewSwitch, "anim-switch-play");
    } else if (kind === "modal" && previewModal) {
      replay(previewModal, "anim-modal-play");
    }
  };
  for (const btn of dialog.querySelectorAll<HTMLElement>("[data-anim-test]")) {
    btn.onclick = () => runAnimTest(btn.dataset.animTest ?? "");
  }
  for (const [el, kind] of [
    [animEnter, "enter"], [animSend, "send"], [animDelete, "delete"], [animEdit, "edit"],
    [animReply, "reply"], [animScroll, "scroll"], [animChatSwitch, "chatSwitch"],
    [animReaction, "reaction"], [animModal, "modal"],
  ] as const) {
    el.addEventListener("change", () => window.setTimeout(() => runAnimTest(kind), 20));
  }
  const overlayOpacity = $<HTMLInputElement>("#pref-overlay-opacity");
  const overlayScale = $<HTMLInputElement>("#pref-overlay-scale");
  const overlaySpeakingOnly = $<HTMLInputElement>("#pref-overlay-speaking-only");
  const overlayShowAvatars = $<HTMLInputElement>("#pref-overlay-show-avatars");
  const overlayLocked = $<HTMLInputElement>("#pref-overlay-locked");
  const overlayCompact = $<HTMLInputElement>("#pref-overlay-compact");
  const overlayToggleBtn = $<HTMLButtonElement>("#overlay-toggle-btn");
  const overlayLockBtn = $<HTMLButtonElement>("#overlay-lock-btn");
  const overlayCard = $<HTMLElement>("#overlay-settings-card");
  if (!platform.configureOverlay) overlayCard.hidden = true;
  if (!platform.configureDesktop) $<HTMLElement>("#row-disable-gpu").hidden = true;
  if (!platform.saveCustomWallpaper) {
    customWallpaperUpload.hidden = true;
    customWallpaperRemove.hidden = true;
  }

  function renderSavedProfiles(prefs: Preferences) {
    savedProfilesList.textContent = "";
    for (const prof of prefs.savedProfiles) {
      const wrap = document.createElement("span");
      wrap.className = "profile-chip";
      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.textContent = prof.name;
      applyBtn.onclick = () => {
        preview(draft, applyProfileSnapshot(prefDraft, prof.preferences));
        status.textContent = t("profiles.applied");
      };
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "icon-only-mask";
      delBtn.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;
      delBtn.setAttribute("aria-label", `${t("profiles.delete")}: ${prof.name}`);
      delBtn.onclick = () => {
        const nextProfiles = prefDraft.savedProfiles.filter((item) => item.id !== prof.id);
        preview(draft, { ...prefDraft, savedProfiles: nextProfiles });
      };
      wrap.append(applyBtn, delBtn);
      savedProfilesList.append(wrap);
    }
  }

  function syncAdvancedCustomization(prefs: Preferences) {
    customWallpaperControls.hidden = prefs.chatWallpaper !== "custom";
    customWallpaperRemove.disabled = !prefs.customWallpaperFile;
    wallpaperBlur.value = String(prefs.customWallpaperBlur);
    wallpaperFit.value = prefs.customWallpaperFit;
    powerLevelColorsBox.checked = prefs.powerLevelColors;
    pauseAvatarsBox.checked = prefs.pauseAnimatedAvatars;
    powerSavingSelect.value = prefs.powerSavingMode;
    customCssEnabledBox.checked = prefs.customCssEnabled;
    customCssArea.value = prefs.customCss;
    customCssArea.disabled = !prefs.customCssEnabled;
    disableGpuBox.checked = prefs.disableGpu;
    callInputMode.value = prefs.callInputMode;
    callPttKey.value = prefs.callPttKey;
    callPttDelay.value = String(prefs.callPttReleaseDelayMs);
    overlayEnabledBox.checked = prefs.overlayEnabled;
    overlayCorner.value = prefs.overlayCorner;
    overlayDisplay.value = [...overlayDisplay.options].some((o) => o.value === prefs.overlayDisplay) ? prefs.overlayDisplay : "primary";
    accentGradient.value = prefs.accentGradient;
    avatarShape.value = prefs.avatarShape;
    motionScale.value = prefs.motionScale;
    animEnter.value = prefs.animMessageEnter;
    animSend.value = prefs.animMessageSend;
    animDelete.value = prefs.animMessageDelete;
    animEdit.value = prefs.animMessageEdit;
    animReply.value = prefs.animReplyJump;
    animScroll.value = prefs.animScroll;
    animChatSwitch.value = prefs.animChatSwitch;
    animReaction.value = prefs.animReaction;
    animModal.value = prefs.animModal;
    animTyping.value = prefs.animTyping;
    gifSearchEnabled.checked = prefs.gifSearchEnabled;
    gifSearchEndpoint.value = prefs.gifSearchEndpoint;
    gifSearchKey.value = prefs.gifSearchApiKey;
    renderCustomSounds(prefs);
    overlayOpacity.value = String(prefs.overlayOpacity);
    overlayScale.value = String(prefs.overlayScale);
    overlaySpeakingOnly.checked = prefs.overlaySpeakingOnly;
    overlayShowAvatars.checked = prefs.overlayShowAvatars;
    overlayLocked.checked = prefs.overlayLocked;
    overlayCompact.checked = prefs.overlayCompact;
    overlayLockBtn.textContent = prefs.overlayLocked ? t("overlay.unlockDrag") : t("overlay.lockDrag");
    renderSavedProfiles(prefs);
  }

  function readAdvancedCustomization(): Partial<Preferences> {
    return {
      customWallpaperFile: prefDraft.customWallpaperFile,
      customWallpaperBlur: Number(wallpaperBlur.value),
      customWallpaperFit: wallpaperFit.value as Preferences["customWallpaperFit"],
      powerLevelColors: powerLevelColorsBox.checked,
      pauseAnimatedAvatars: pauseAvatarsBox.checked,
      powerSavingMode: powerSavingSelect.value as Preferences["powerSavingMode"],
      customCssEnabled: customCssEnabledBox.checked,
      customCss: customCssArea.value,
      disableGpu: disableGpuBox.checked,
      customSounds: prefDraft.customSounds,
      savedProfiles: prefDraft.savedProfiles,
      callInputMode: callInputMode.value as Preferences["callInputMode"],
      callPttKey: callPttKey.value.trim() || "Space",
      callPttReleaseDelayMs: Math.max(0, Math.min(500, Math.round(Number(callPttDelay.value) || 0))),
      callInputGain: prefDraft.callInputGain,
      callStereoMode: prefDraft.callStereoMode,
      callUserVolumes: prefDraft.callUserVolumes,
      callUserMuted: prefDraft.callUserMuted,
      overlayEnabled: overlayEnabledBox.checked,
      overlayCorner: overlayCorner.value as Preferences["overlayCorner"],
      overlayDisplay: overlayDisplay.value || "primary",
      accentGradient: accentGradient.value as Preferences["accentGradient"],
      avatarShape: avatarShape.value as Preferences["avatarShape"],
      motionScale: motionScale.value as Preferences["motionScale"],
      animMessageEnter: animEnter.value as Preferences["animMessageEnter"],
      animMessageSend: animSend.value as Preferences["animMessageSend"],
      animMessageDelete: animDelete.value as Preferences["animMessageDelete"],
      animMessageEdit: animEdit.value as Preferences["animMessageEdit"],
      animReplyJump: animReply.value as Preferences["animReplyJump"],
      animScroll: animScroll.value as Preferences["animScroll"],
      animChatSwitch: animChatSwitch.value as Preferences["animChatSwitch"],
      animReaction: animReaction.value as Preferences["animReaction"],
      animModal: animModal.value as Preferences["animModal"],
      animTyping: animTyping.value as Preferences["animTyping"],
      gifSearchEnabled: gifSearchEnabled.checked,
      gifSearchEndpoint: gifSearchEndpoint.value.trim(),
      gifSearchApiKey: gifSearchKey.value.trim(),
      overlayOpacity: Number(overlayOpacity.value),
      overlayScale: Number(overlayScale.value),
      overlaySpeakingOnly: overlaySpeakingOnly.checked,
      overlayShowAvatars: overlayShowAvatars.checked,
      overlayLocked: overlayLocked.checked,
      overlayCompact: overlayCompact.checked,
      overlayHookMode: prefDraft.overlayHookMode,
    };
  }

  wallpaper.addEventListener("change", () => {
    customWallpaperControls.hidden = wallpaper.value !== "custom";
  });
  customWallpaperUpload.onclick = () => customWallpaperFileInput.click();
  customWallpaperFileInput.onchange = async () => {
    const fileItem = customWallpaperFileInput.files?.[0];
    customWallpaperFileInput.value = "";
    if (!fileItem || !platform.saveCustomWallpaper) return;
    if (fileItem.size > 8 * 1024 * 1024) {
      status.textContent = t("settings.themeInvalid");
      return;
    }
    try {
      const saved = await platform.saveCustomWallpaper(new Uint8Array(await fileItem.arrayBuffer()), "global");
      wallpaper.value = "custom";
      preview(draft, { ...readPrefs(), chatWallpaper: "custom", customWallpaperFile: saved.file });
    } catch {
      status.textContent = t("settings.themeInvalid");
    }
  };
  customWallpaperRemove.onclick = () => {
    const oldFile = prefDraft.customWallpaperFile;
    if (oldFile) void platform.removeCustomWallpaper?.(oldFile).catch(() => {});
    preview(draft, { ...readPrefs(), customWallpaperFile: "", chatWallpaper: "none" });
  };
  for (const btn of dialog.querySelectorAll<HTMLButtonElement>("[data-builtin-profile]")) {
    btn.onclick = () => {
      const found = builtinProfiles.find((item) => item.id === btn.dataset.builtinProfile);
      if (!found) return;
      preview(draft, applyProfileSnapshot(prefDraft, found.preferences));
      status.textContent = t("profiles.applied");
    };
  }
  savedProfileAdd.onclick = () => {
    const name = savedProfileName.value.trim().slice(0, 40);
    if (!name) return;
    const entry = {
      id: `p-${crypto.randomUUID().slice(0, 12)}`,
      name,
      createdAt: Date.now(),
      preferences: captureProfileSnapshot(readPrefs()),
    };
    const nextList = [...prefDraft.savedProfiles.slice(0, 15), entry];
    savedProfileName.value = "";
    preview(draft, { ...prefDraft, savedProfiles: nextList });
    status.textContent = t("profiles.saved");
  };
  for (const ctrl of [
    wallpaperBlur, wallpaperFit, powerLevelColorsBox, pauseAvatarsBox, powerSavingSelect,
    customCssEnabledBox, customCssArea, disableGpuBox, callInputMode, callPttKey, callPttDelay,
    overlayEnabledBox, overlayCorner, overlayDisplay, overlayOpacity, overlayScale,
    overlaySpeakingOnly, overlayShowAvatars, overlayLocked, overlayCompact,
    accentGradient, avatarShape, motionScale, animEnter, animSend, animDelete,
    animEdit, animReply, animScroll, animChatSwitch, animReaction, animModal, animTyping,
    gifSearchEnabled, gifSearchEndpoint, gifSearchKey,
  ]) {
    ctrl.onchange = () => {
      customCssArea.disabled = !customCssEnabledBox.checked;
      preview(draft, readPrefs());
    };
  }
  let sliderRaf: number | undefined;
  const scheduleSliderPreview = () => {
    if (sliderRaf !== undefined) return;
    sliderRaf = requestAnimationFrame(() => {
      sliderRaf = undefined;
      preview(draft, readPrefs());
    });
  };
  wallpaperBlur.oninput = overlayOpacity.oninput = overlayScale.oninput = scheduleSliderPreview;
  overlayToggleBtn.onclick = () => {
    overlayEnabledBox.checked = !overlayEnabledBox.checked;
    preview(draft, readPrefs());
  };
  overlayLockBtn.onclick = () => {
    overlayLocked.checked = !overlayLocked.checked;
    overlayLockBtn.textContent = overlayLocked.checked ? t("overlay.unlockDrag") : t("overlay.lockDrag");
    preview(draft, readPrefs());
  };
  syncAdvancedCustomization(prefDraft);
}
