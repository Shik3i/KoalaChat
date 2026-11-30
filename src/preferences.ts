export type SendKey = "enter" | "ctrl-enter";
export type LongMessageMode = "ask" | "split" | "file";
export type ChatStyle = "bubbles" | "bubbles-left" | "flat";
export type SidebarWidth = "compact" | "normal" | "wide";
export type NotificationMode = "all" | "mentions" | "off";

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
};

const sendKeys = new Set<SendKey>(["enter", "ctrl-enter"]);
const longModes = new Set<LongMessageMode>(["ask", "split", "file"]);
const chatStyles = new Set<ChatStyle>(["bubbles", "bubbles-left", "flat"]);
const sidebarWidths = new Set<SidebarWidth>(["compact", "normal", "wide"]);
const notifyModes = new Set<NotificationMode>(["all", "mentions", "off"]);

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
    customAccent: typeof input.customAccent === "string" && /^#[0-9a-f]{6}$/i.test(input.customAccent)
      ? input.customAccent.toLowerCase() : "",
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
}
