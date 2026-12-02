import { parseSlashSnippets, type SlashSnippet } from "./extensions";
import { applyThemeV2 } from "./theme-engine";

export type SendKey = "enter" | "ctrl-enter";
export type LongMessageMode = "ask" | "split" | "file";
export type ChatStyle = "bubbles" | "bubbles-left" | "flat";
export type SidebarWidth = "compact" | "normal" | "wide";
export type NotificationMode = "all" | "mentions" | "off";
export type ChatWallpaper = "none" | "aurora" | "dots" | "warm";
export type FontFamilyChoice = "default" | "mono" | "rounded";

export type Preferences = {
  sendKey: SendKey;
  longMessageMode: LongMessageMode;
  chatStyle: ChatStyle;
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
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  customOwnBubble: string;
  customOtherBubble: string;
  customBg: string;
  chatWallpaper: ChatWallpaper;
  wallpaperDim: number;
  fontFamily: FontFamilyChoice;
  customCssVars: string;
  slashSnippets: SlashSnippet[];
};

export const defaultPreferences: Preferences = {
  sendKey: "enter",
  longMessageMode: "ask",
  chatStyle: "bubbles",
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
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  customOwnBubble: "",
  customOtherBubble: "",
  customBg: "",
  chatWallpaper: "none",
  wallpaperDim: 0,
  fontFamily: "default",
  customCssVars: "",
  slashSnippets: [],
};

const sendKeys = new Set<SendKey>(["enter", "ctrl-enter"]);
const longModes = new Set<LongMessageMode>(["ask", "split", "file"]);
const chatStyles = new Set<ChatStyle>(["bubbles", "bubbles-left", "flat"]);
const sidebarWidths = new Set<SidebarWidth>(["compact", "normal", "wide"]);
const notifyModes = new Set<NotificationMode>(["all", "mentions", "off"]);
const wallpapers = new Set<ChatWallpaper>(["none", "aurora", "dots", "warm"]);
const fontFamilies = new Set<FontFamilyChoice>(["default", "mono", "rounded"]);

function parseHexColor(value: unknown): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "";
}

export function parsePreferences(value: unknown): Preferences {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ...defaultPreferences };
  const input = value as Record<string, unknown>;
  return {
    sendKey: sendKeys.has(input.sendKey as SendKey) ? input.sendKey as SendKey : defaultPreferences.sendKey,
    longMessageMode: longModes.has(input.longMessageMode as LongMessageMode)
      ? input.longMessageMode as LongMessageMode : defaultPreferences.longMessageMode,
    chatStyle: chatStyles.has(input.chatStyle as ChatStyle)
      ? input.chatStyle as ChatStyle : defaultPreferences.chatStyle,
    sidebarWidth: sidebarWidths.has(input.sidebarWidth as SidebarWidth)
      ? input.sidebarWidth as SidebarWidth : defaultPreferences.sidebarWidth,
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
    customCssVars: typeof input.customCssVars === "string" ? input.customCssVars.slice(0, 4_000) : "",
    slashSnippets: parseSlashSnippets(input.slashSnippets),
  };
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
  if (prefs.customAccent) {
    root.style.setProperty("--accent", prefs.customAccent);
    root.style.setProperty("--accent-ink", contrastInk(prefs.customAccent));
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-ink");
  }
  applyThemeV2(prefs);
}
