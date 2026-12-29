import { parsePreferences, type Preferences } from "./preferences";
import { parseAppearance, type Appearance } from "./settings";

/**
 * Strict allowlist of safe, non-sensitive preferences that may be exported and imported via
 * settings files. Security, network, privacy, secret, path, device, and automation keys stay
 * device-local by default so a shared theme/settings file can never weaken security or leak data.
 */
const portableKeys = [
  "language", "readOnOpen", "defaultMessageTtl", "sendKey", "longMessageMode",
  "chatStyle", "ownSide", "ownBubble", "metaPlacement",
  "sidebarWidth", "sidebarPx", "sidebarCollapsed", "sidebarRail",
  "groupMessages", "customAccent", "desktopNotifications",
  "notificationPreview", "notificationPreviewMode", "toastCorner", "toastDisplay", "toastSeconds",
  "autoLoadImages", "compressImages", "imageZoomAnchor", "sendTyping", "closeToTray",
  "notificationSound", "notificationVolume", "quietHoursEnabled", "quietHoursStart", "quietHoursEnd",
  "customOwnBubble", "customOtherBubble", "customBg", "chatWallpaper", "wallpaperDim",
  "modalBackdropStyle", "modalBackdropBlur", "modalBackdropDim",
  "fontFamily", "codeFont", "bubbleRadius", "reduceMotion", "palette", "accentGradient", "avatarShape",
  "motionScale", "animMessageEnter", "animMessageSend", "animMessageDelete", "animMessageEdit",
  "animReplyJump", "animScroll", "animChatSwitch", "animReaction", "animModal", "animTyping",
  "uiFont", "uiFontSize", "messageFontSize", "lineHeight", "codeFontSize", "uiZoom",
  "timeFormat", "dateFormat", "showAllTimestamps", "messageSpacing", "bubbleWidth",
  "showReadAvatars", "showTypingIndicator", "spellcheck", "spellcheckLanguages",
  "sounds", "messageStyle", "mentionStyle", "callStyle", "quietHoursAllowMentions",
  "newRoomMode", "composerExpanded", "koalaPet", "desktopPet", "desktopPetSize",
  "desktopPetAlwaysOnTop", "desktopPetLevel", "pausePetOnBattery",
  "keywordHighlights", "customCssVars", "customWallpaperBlur", "customWallpaperFit",
  "powerLevelColors", "pauseAnimatedAvatars", "powerSavingMode",
  "uiSaturation", "focusRingBoost", "autoplayGifs", "mirrorLocalVideo",
  "badgeIgnoreMuted", "badgeMentionsOnly", "flashFrameOnMessage",
  "callInputMode", "callPttKey", "callPttReleaseDelayMs", "callInputGain",
  "overlayCorner", "overlayOpacity", "overlayScale", "overlaySpeakingOnly", "overlayShowAvatars", "overlayCompact",
  "quickReactions", "transcriptLanguage", "transcriptQuality", "transcriptLiveView", "transcriptSections",
] as const satisfies ReadonlyArray<keyof Preferences>;

const portableKeySet = new Set<string>(portableKeys);

export function serializeSettings(appearance: Appearance, preferences: Preferences): string {
  const shared: Record<string, unknown> = {};
  for (const key of portableKeys) {
    if (Object.hasOwn(preferences, key)) shared[key] = preferences[key];
  }
  return JSON.stringify({ format: "koalachat.settings", version: 1, appearance, preferences: shared }, null, 2);
}

/** The file joined with the current settings, every value checked; undefined when it is no settings file. */
export function parseSettingsFile(raw: unknown, current: Preferences): { appearance: Appearance; preferences: Preferences } | undefined {
  if (!raw || typeof raw !== "object") return;
  const file = raw as { format?: unknown; version?: unknown; appearance?: unknown; preferences?: unknown };
  if (file.format !== "koalachat.settings" || file.version !== 1 || !file.preferences ||
      typeof file.preferences !== "object" || Array.isArray(file.preferences)) return;
  const appearance = parseAppearance(file.appearance);
  if (!appearance) return;
  const imported: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(file.preferences as Record<string, unknown>)) {
    if (portableKeySet.has(key)) imported[key] = value;
  }
  return { appearance, preferences: parsePreferences({ ...current, ...imported }) };
}
