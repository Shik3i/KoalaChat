import type { Preferences } from "./preferences";
import { parseAppearance, type Appearance } from "./settings";
import { defaultPreferences, parsePreferences } from "./preferences";

const safeVarLine = /^\s*(--koala-[a-z0-9-]+)\s*:\s*([^;{}\\]+)\s*;?\s*$/iu;
const forbiddenCss = /(?:url\s*\(|@import|expression\s*\(|javascript:|data:)/iu;

export function parseSafeCssVars(input: string): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const rawLine of input.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = safeVarLine.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const val = match[2].trim();
    if (!val || val.length > 120 || forbiddenCss.test(val) || seen.has(key)) continue;
    seen.add(key);
    entries.push([key, val]);
    if (entries.length >= 24) break;
  }
  return entries;
}

const appliedCustomVarKeys = new Set<string>();

function setOrRemove(style: CSSStyleDeclaration, prop: string, value: string) {
  if (value) style.setProperty(prop, value);
  else style.removeProperty(prop);
}

const wallpaperGradients: Record<Preferences["chatWallpaper"], string> = {
  none: "",
  aurora: "radial-gradient(circle at 18% 20%, color-mix(in srgb, var(--accent) 22%, transparent), transparent 52%), radial-gradient(circle at 82% 78%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 48%)",
  dots: "radial-gradient(color-mix(in srgb, var(--ink) 11%, transparent) 1px, transparent 1px)",
  warm: "linear-gradient(140deg, color-mix(in srgb, var(--accent) 12%, transparent), color-mix(in srgb, #e08d4f 10%, transparent))",
  grid: "linear-gradient(to right, color-mix(in srgb, var(--ink) 7%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--ink) 7%, transparent) 1px, transparent 1px)",
  mesh: "radial-gradient(at 15% 15%, color-mix(in srgb, var(--accent) 20%, transparent), transparent 50%), radial-gradient(at 88% 25%, color-mix(in srgb, #52b7ff 14%, transparent), transparent 48%), radial-gradient(at 55% 88%, color-mix(in srgb, #e06ca8 12%, transparent), transparent 55%)",
  custom: "",
};

let lastSavedCss = "";
let cssRequestToken = 0;
let cssVersion = 0;
let userCssLink: HTMLLinkElement | undefined;

export function clearUserStylesheet() {
  cssRequestToken++;
  lastSavedCss = "";
  userCssLink?.remove();
  userCssLink = undefined;
}

function applyUserStylesheet(prefs: Preferences) {
  if (!prefs.customCssEnabled || !prefs.customCss.trim()) {
    clearUserStylesheet();
    return;
  }
  if (prefs.customCss === lastSavedCss && userCssLink?.isConnected) return;
  const targetCss = prefs.customCss;
  const token = ++cssRequestToken;
  const save = window.koalaPlatform?.saveCustomCss;
  if (!save) return;
  void save(targetCss).then((url) => {
    if (token !== cssRequestToken || !url) return;
    lastSavedCss = targetCss;
    if (!userCssLink) {
      userCssLink = document.createElement("link");
      userCssLink.id = "koala-user-css";
      userCssLink.rel = "stylesheet";
      document.head.append(userCssLink);
    }
    userCssLink.href = `${url}?v=${++cssVersion}`;
  }).catch(() => {});
}

export function applyThemeV2(prefs: Preferences) {
  const root = document.documentElement;
  const style = root.style;
  root.dataset.wallpaper = prefs.chatWallpaper;
  root.dataset.modalBackdrop = prefs.modalBackdropStyle;
  root.dataset.fontFamily = prefs.fontFamily;
  root.dataset.codeFont = prefs.codeFont;
  root.dataset.reduceMotion = String(prefs.reduceMotion);
  root.dataset.koalaPet = String(prefs.koalaPet);
  root.dataset.powerLevelColors = String(prefs.powerLevelColors);
  root.dataset.pauseAvatars = String(prefs.pauseAnimatedAvatars);
  root.dataset.powerSaving = prefs.powerSavingMode;
  root.dataset.accentGradient = prefs.accentGradient;
  root.dataset.avatarShape = prefs.avatarShape;
  const motionScaleFactor = prefs.motionScale === "fast" ? "0.6" : prefs.motionScale === "relaxed" ? "1.4" : "1";
  style.setProperty("--motion-scale", motionScaleFactor);
  root.dataset.animEnter = prefs.animMessageEnter;
  root.dataset.animSend = prefs.animMessageSend;
  root.dataset.animDelete = prefs.animMessageDelete;
  root.dataset.animEdit = prefs.animMessageEdit;
  root.dataset.animReply = prefs.animReplyJump;
  root.dataset.animScroll = prefs.animScroll;
  root.dataset.animChatSwitch = prefs.animChatSwitch;
  root.dataset.animReaction = prefs.animReaction;
  root.dataset.animModal = prefs.animModal;
  root.dataset.animTyping = prefs.animTyping;
  setOrRemove(style, "--own-bubble", prefs.customOwnBubble);
  setOrRemove(style, "--other-bubble", prefs.customOtherBubble);
  setOrRemove(style, "--custom-page", prefs.customBg);
  if (prefs.chatWallpaper === "custom" && prefs.customWallpaperFile) {
    style.setProperty("--chat-wallpaper-bg", `url("koala://app/custom-asset/wallpaper/${prefs.customWallpaperFile}")`);
    style.setProperty("--wallpaper-blur", `${Math.max(0, Math.min(30, prefs.customWallpaperBlur))}px`);
    root.dataset.wallpaperFit = prefs.customWallpaperFit;
  } else {
    setOrRemove(style, "--chat-wallpaper-bg", wallpaperGradients[prefs.chatWallpaper]);
    style.setProperty("--wallpaper-blur", "0px");
    delete root.dataset.wallpaperFit;
  }
  applyUserStylesheet(prefs);
  style.setProperty("--wallpaper-dim", String(Math.max(0, Math.min(80, prefs.wallpaperDim)) / 100));
  const backdropBlur = Math.max(0, Math.min(32, prefs.modalBackdropBlur));
  const backdropAlpha = Math.max(0, Math.min(90, prefs.modalBackdropDim)) / 100;
  style.setProperty("--modal-backdrop-alpha", backdropAlpha.toFixed(2));
  const backdropFilter = prefs.modalBackdropStyle === "dim" || backdropBlur === 0
    ? "none"
    : prefs.modalBackdropStyle === "frost"
      ? `blur(${backdropBlur}px) saturate(145%)`
      : `blur(${backdropBlur}px)`;
  style.setProperty("--modal-backdrop-filter", backdropFilter);
  if (prefs.bubbleRadius >= 4) style.setProperty("--round", `${prefs.bubbleRadius}px`);
  else style.removeProperty("--round");

  for (const oldKey of appliedCustomVarKeys) style.removeProperty(oldKey);
  appliedCustomVarKeys.clear();
  for (const [key, val] of parseSafeCssVars(prefs.customCssVars)) {
    style.setProperty(key, val);
    appliedCustomVarKeys.add(key);
  }
}

export type ThemePack = {
  format: "koalachat.theme";
  version: 1;
  appearance: Appearance;
  preferences: Preferences;
};

const visualPreferenceKeys = [
  "palette", "accentGradient", "avatarShape", "motionScale",
  "animMessageEnter", "animMessageSend", "animMessageDelete", "animMessageEdit", "animReplyJump",
  "animScroll", "animChatSwitch", "animReaction", "animModal", "animTyping",
  "chatStyle", "ownSide", "ownBubble", "metaPlacement", "sidebarWidth", "groupMessages",
  "customAccent", "customOwnBubble", "customOtherBubble", "customBg", "chatWallpaper",
  "wallpaperDim", "customWallpaperBlur", "customWallpaperFit",
  "modalBackdropStyle", "modalBackdropBlur", "modalBackdropDim", "fontFamily", "uiFont", "codeFont", "uiFontSize", "messageFontSize",
  "lineHeight", "codeFontSize", "bubbleRadius", "reduceMotion", "koalaPet", "powerLevelColors", "pauseAnimatedAvatars", "customCssVars",
] as const satisfies ReadonlyArray<keyof Preferences>;

function pickVisualPreferences(source: Preferences, base: Preferences): Preferences {
  const result: Preferences = { ...base, allowUnverifiedDevices: base.allowUnverifiedDevices };
  const target = result as Record<string, unknown>;
  const from = source as Record<string, unknown>;
  for (const key of visualPreferenceKeys) target[key] = from[key];
  return result;
}

/** Resets only appearance/visual settings, preserving security, shortcuts, audio, and OS preferences. */
export function resetVisualPreferences(current: Preferences): Preferences {
  return pickVisualPreferences(defaultPreferences, current);
}

export function serializeThemePack(appearance: Appearance, preferences: Preferences): string {
  const safePrefs = pickVisualPreferences(preferences, { ...defaultPreferences, allowUnverifiedDevices: false });
  return JSON.stringify({
    format: "koalachat.theme",
    version: 1,
    appearance,
    preferences: safePrefs,
  } satisfies ThemePack, null, 2);
}

export function parseThemePack(input: unknown, fallbackPrefs: Preferences = defaultPreferences): ThemePack | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const raw = input as Record<string, unknown>;
  if (raw.format !== "koalachat.theme" || raw.version !== 1) return undefined;
  const appearance = parseAppearance(raw.appearance);
  if (!appearance) return undefined;
  const importedPrefs = parsePreferences(raw.preferences);
  // Importing a visual theme pack must never leak or alter security, privacy, or device settings.
  return {
    format: "koalachat.theme",
    version: 1,
    appearance,
    preferences: pickVisualPreferences(importedPrefs, fallbackPrefs),
  };
}
