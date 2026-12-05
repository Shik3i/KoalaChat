import { parseSlashSnippets, type SlashSnippet } from "./extensions";
import { foldCase, getLocale, isSupportedLanguageSetting } from "./i18n";
import { applyThemeV2 } from "./theme-engine";
import { defaultShortcuts, parseShortcuts, type Shortcuts } from "./shortcuts";

export type SendKey = "enter" | "ctrl-enter";
export type LongMessageMode = "ask" | "split" | "file";
export type ChatStyle = "bubbles" | "bubbles-left" | "flat" | "irc";
export type OwnBubble = "accent" | "neutral";
export type MetaPlacement = "in" | "out";
export type SidebarWidth = "compact" | "normal" | "wide";
export type NotificationMode = "all" | "mentions" | "off";
export type ChatWallpaper = "none" | "aurora" | "dots" | "warm" | "grid" | "mesh";
export type FontFamilyChoice = "default" | "mono" | "rounded";
export type CodeFontChoice = "mono-system" | "cascadia" | "fira" | "jetbrains";

export type Preferences = {
  language: string;
  callAudioInput: string;
  callAudioOutput: string;
  callCamera: string;
  callOutputVolume: number;
  callRing: boolean;
  callNoiseSuppression: boolean;
  callEchoCancellation: boolean;
  callAutomaticGain: boolean;
  shortcuts: Shortcuts;
  readOnOpen: "manual" | "private" | "public";
  defaultMessageTtl: number;
  sendKey: SendKey;
  longMessageMode: LongMessageMode;
  chatStyle: ChatStyle;
  /** Own bubbles in the accent colour or neutral. */
  ownBubble: OwnBubble;
  /** Time and send state inside the bubble or next to it. */
  metaPlacement: MetaPlacement;
  sidebarWidth: SidebarWidth;
  groupMessages: boolean;
  customAccent: string;
  allowUnverifiedDevices: boolean;
  desktopNotifications: NotificationMode;
  notificationPreview: boolean;
  autoLoadImages: boolean;
  compressImages: boolean;
  sendTyping: boolean;
  closeToTray: boolean;
  launchAtLogin: boolean;
  startMinimized: boolean;
  notificationSound: boolean;
  notificationVolume: number;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  customOwnBubble: string;
  customOtherBubble: string;
  customBg: string;
  chatWallpaper: ChatWallpaper;
  wallpaperDim: number;
  fontFamily: FontFamilyChoice;
  codeFont: CodeFontChoice;
  bubbleRadius: number;
  reduceMotion: boolean;
  /** Pixel koala companion in the empty chat view. */
  koalaPet: boolean;
  keywordHighlights: string;
  lockPinHash: string;
  autoLockMinutes: number;
  customCssVars: string;
  slashSnippets: SlashSnippet[];
  /** Bundled extensions switched on or off by the owner; missing ids use the extension's default. */
  extensions: Record<string, boolean>;
};

export const defaultPreferences: Preferences = {
  language: "de",
  callAudioInput: "",
  callAudioOutput: "",
  callCamera: "",
  callOutputVolume: 100,
  callRing: true,
  callNoiseSuppression: true,
  callEchoCancellation: true,
  callAutomaticGain: true,
  shortcuts: defaultShortcuts,
  readOnOpen: "manual",
  defaultMessageTtl: 0,
  sendKey: "enter",
  longMessageMode: "ask",
  chatStyle: "bubbles",
  ownBubble: "accent",
  metaPlacement: "in",
  sidebarWidth: "normal",
  groupMessages: true,
  customAccent: "",
  allowUnverifiedDevices: false,
  desktopNotifications: "all",
  notificationPreview: true,
  autoLoadImages: true,
  compressImages: false,
  sendTyping: true,
  closeToTray: true,
  launchAtLogin: false,
  startMinimized: false,
  notificationSound: true,
  notificationVolume: 100,
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  customOwnBubble: "",
  customOtherBubble: "",
  customBg: "",
  chatWallpaper: "none",
  wallpaperDim: 0,
  fontFamily: "default",
  codeFont: "mono-system",
  bubbleRadius: 0,
  reduceMotion: false,
  koalaPet: true,
  keywordHighlights: "",
  lockPinHash: "",
  autoLockMinutes: 0,
  customCssVars: "",
  slashSnippets: [],
  extensions: {},
};

const sendKeys = new Set<SendKey>(["enter", "ctrl-enter"]);
const longModes = new Set<LongMessageMode>(["ask", "split", "file"]);
const chatStyles = new Set<ChatStyle>(["bubbles", "bubbles-left", "flat", "irc"]);
const sidebarWidths = new Set<SidebarWidth>(["compact", "normal", "wide"]);
const notifyModes = new Set<NotificationMode>(["all", "mentions", "off"]);
const wallpapers = new Set<ChatWallpaper>(["none", "aurora", "dots", "warm", "grid", "mesh"]);
const fontFamilies = new Set<FontFamilyChoice>(["default", "mono", "rounded"]);
const codeFonts = new Set<CodeFontChoice>(["mono-system", "cascadia", "fira", "jetbrains"]);
const autoLockChoices = new Set([0, 5, 15, 30]);

function parseHexColor(value: unknown): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "";
}

export function parsePreferences(value: unknown): Preferences {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ...defaultPreferences };
  const input = value as Record<string, unknown>;
  const rawLang = typeof input.language === "string" ? input.language.trim().toLowerCase() : "";
  return {
    language: isSupportedLanguageSetting(rawLang) ? rawLang : defaultPreferences.language,
    callAudioInput: typeof input.callAudioInput === "string" ? input.callAudioInput.slice(0, 256) : "",
    callAudioOutput: typeof input.callAudioOutput === "string" ? input.callAudioOutput.slice(0, 256) : "",
    callCamera: typeof input.callCamera === "string" ? input.callCamera.slice(0, 256) : "",
    callOutputVolume: typeof input.callOutputVolume === "number" && Number.isFinite(input.callOutputVolume)
      ? Math.min(100, Math.max(0, Math.round(input.callOutputVolume))) : defaultPreferences.callOutputVolume,
    callRing: input.callRing !== false,
    callNoiseSuppression: input.callNoiseSuppression !== false,
    callEchoCancellation: input.callEchoCancellation !== false,
    callAutomaticGain: input.callAutomaticGain !== false,
    shortcuts: parseShortcuts(input.shortcuts),
    readOnOpen: input.readOnOpen === "private" || input.readOnOpen === "public" ? input.readOnOpen : "manual",
    defaultMessageTtl: typeof input.defaultMessageTtl === "number" &&
      [60_000, 3_600_000, 86_400_000].includes(input.defaultMessageTtl) ? input.defaultMessageTtl : 0,
    sendKey: sendKeys.has(input.sendKey as SendKey) ? input.sendKey as SendKey : defaultPreferences.sendKey,
    longMessageMode: longModes.has(input.longMessageMode as LongMessageMode)
      ? input.longMessageMode as LongMessageMode : defaultPreferences.longMessageMode,
    chatStyle: chatStyles.has(input.chatStyle as ChatStyle)
      ? input.chatStyle as ChatStyle : defaultPreferences.chatStyle,
    sidebarWidth: sidebarWidths.has(input.sidebarWidth as SidebarWidth)
      ? input.sidebarWidth as SidebarWidth : defaultPreferences.sidebarWidth,
    ownBubble: input.ownBubble === "neutral" ? "neutral" : "accent",
    metaPlacement: input.metaPlacement === "out" ? "out" : "in",
    groupMessages: typeof input.groupMessages === "boolean" ? input.groupMessages : defaultPreferences.groupMessages,
    customAccent: parseHexColor(input.customAccent),
    allowUnverifiedDevices: typeof input.allowUnverifiedDevices === "boolean"
      ? input.allowUnverifiedDevices : defaultPreferences.allowUnverifiedDevices,
    desktopNotifications: notifyModes.has(input.desktopNotifications as NotificationMode)
      ? input.desktopNotifications as NotificationMode : defaultPreferences.desktopNotifications,
    notificationPreview: typeof input.notificationPreview === "boolean"
      ? input.notificationPreview : defaultPreferences.notificationPreview,
    autoLoadImages: typeof input.autoLoadImages === "boolean"
      ? input.autoLoadImages : defaultPreferences.autoLoadImages,
    compressImages: typeof input.compressImages === "boolean"
      ? input.compressImages : defaultPreferences.compressImages,
    sendTyping: typeof input.sendTyping === "boolean"
      ? input.sendTyping : defaultPreferences.sendTyping,
    closeToTray: typeof input.closeToTray === "boolean"
      ? input.closeToTray : defaultPreferences.closeToTray,
    launchAtLogin: typeof input.launchAtLogin === "boolean"
      ? input.launchAtLogin : defaultPreferences.launchAtLogin,
    startMinimized: typeof input.startMinimized === "boolean"
      ? input.startMinimized : defaultPreferences.startMinimized,
    notificationSound: typeof input.notificationSound === "boolean"
      ? input.notificationSound : defaultPreferences.notificationSound,
    notificationVolume: typeof input.notificationVolume === "number" && Number.isFinite(input.notificationVolume)
      ? Math.min(100, Math.max(0, Math.round(input.notificationVolume))) : defaultPreferences.notificationVolume,
    quietHoursEnabled: typeof input.quietHoursEnabled === "boolean"
      ? input.quietHoursEnabled : defaultPreferences.quietHoursEnabled,
    quietHoursStart: typeof input.quietHoursStart === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.quietHoursStart)
      ? input.quietHoursStart : defaultPreferences.quietHoursStart,
    quietHoursEnd: typeof input.quietHoursEnd === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.quietHoursEnd)
      ? input.quietHoursEnd : defaultPreferences.quietHoursEnd,
    customOwnBubble: parseHexColor(input.customOwnBubble),
    customOtherBubble: parseHexColor(input.customOtherBubble),
    customBg: parseHexColor(input.customBg),
    chatWallpaper: wallpapers.has(input.chatWallpaper as ChatWallpaper)
      ? input.chatWallpaper as ChatWallpaper : defaultPreferences.chatWallpaper,
    wallpaperDim: typeof input.wallpaperDim === "number" && Number.isFinite(input.wallpaperDim)
      ? Math.max(0, Math.min(80, Math.round(input.wallpaperDim))) : defaultPreferences.wallpaperDim,
    fontFamily: fontFamilies.has(input.fontFamily as FontFamilyChoice)
      ? input.fontFamily as FontFamilyChoice : defaultPreferences.fontFamily,
    codeFont: codeFonts.has(input.codeFont as CodeFontChoice)
      ? input.codeFont as CodeFontChoice : defaultPreferences.codeFont,
    bubbleRadius: typeof input.bubbleRadius === "number" && Number.isFinite(input.bubbleRadius) && input.bubbleRadius >= 4
      ? Math.max(4, Math.min(22, Math.round(input.bubbleRadius))) : 0,
    reduceMotion: typeof input.reduceMotion === "boolean" ? input.reduceMotion : defaultPreferences.reduceMotion,
    koalaPet: typeof input.koalaPet === "boolean" ? input.koalaPet : defaultPreferences.koalaPet,
    keywordHighlights: typeof input.keywordHighlights === "string" ? input.keywordHighlights.slice(0, 500) : "",
    lockPinHash: typeof input.lockPinHash === "string" && /^[0-9a-f]{64}$/i.test(input.lockPinHash)
      ? input.lockPinHash.toLowerCase() : "",
    autoLockMinutes: typeof input.autoLockMinutes === "number" && autoLockChoices.has(input.autoLockMinutes)
      ? input.autoLockMinutes : 0,
    customCssVars: typeof input.customCssVars === "string" ? input.customCssVars.slice(0, 4_000) : "",
    slashSnippets: parseSlashSnippets(input.slashSnippets),
    extensions: parseExtensionSwitches(input.extensions),
  };
}

let lastKeywordRaw: string | undefined;
let lastKeywordLocale: string | undefined;
let lastKeywordList: string[] = [];

export function parseKeywordTerms(raw: string): string[] {
  const locale = getLocale();
  if (raw === lastKeywordRaw && locale === lastKeywordLocale) return lastKeywordList;
  lastKeywordRaw = raw;
  lastKeywordLocale = locale;
  lastKeywordList = raw.split(",").map((s) => foldCase(s.trim())).filter((s) => s.length >= 2).slice(0, 24);
  return lastKeywordList;
}

function contrastInk(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 155 ? "#14151e" : "#ffffff";
}

export function applyPreferences(prefs: Preferences) {
  const root = document.documentElement;
  root.dataset.chatStyle = prefs.chatStyle;
  root.dataset.sidebar = prefs.sidebarWidth;
  root.dataset.grouped = String(prefs.groupMessages);
  root.dataset.ownBubble = prefs.ownBubble;
  root.dataset.meta = prefs.metaPlacement;
  if (prefs.customAccent) {
    root.style.setProperty("--accent", prefs.customAccent);
    root.style.setProperty("--accent-ink", contrastInk(prefs.customAccent));
    root.dataset.customAccent = "true";
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-ink");
    delete root.dataset.customAccent;
  }
  applyThemeV2(prefs);
}

function parseExtensionSwitches(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, boolean> = {};
  for (const [id, enabled] of Object.entries(value as Record<string, unknown>).slice(0, 32)) {
    if (/^[a-z0-9-]{2,40}$/u.test(id) && typeof enabled === "boolean") result[id] = enabled;
  }
  return result;
}
