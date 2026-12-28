import { parsePreferences, type Preferences } from "./preferences";

/**
 * Quick-switch layout, visual, and sound profiles.
 * Security, privacy, device, and OS keys are deliberately excluded so switching profiles
 * never alters PIN lock, trusted devices, shortcuts, or autostart.
 */

export const profilePreferenceKeys = [
  "palette", "accentGradient", "avatarShape", "motionScale",
  "animMessageEnter", "animMessageSend", "animMessageDelete", "animMessageEdit", "animReplyJump",
  "animScroll", "animChatSwitch", "animReaction", "animModal", "animTyping",
  "chatStyle", "ownSide", "ownBubble", "metaPlacement", "sidebarWidth", "groupMessages",
  "customAccent", "customOwnBubble", "customOtherBubble", "customBg", "chatWallpaper",
  "wallpaperDim", "customWallpaperBlur", "customWallpaperFit",
  "modalBackdropStyle", "modalBackdropBlur", "modalBackdropDim",
  "fontFamily", "uiFont", "codeFont", "uiFontSize", "messageFontSize", "lineHeight", "codeFontSize",
  "bubbleRadius", "messageSpacing", "bubbleWidth", "showAllTimestamps", "showReadAvatars",
  "showTypingIndicator", "reduceMotion", "koalaPet", "powerLevelColors", "pauseAnimatedAvatars",
  "powerSavingMode", "sounds", "notificationSound", "notificationVolume",
  "overlayEnabled", "overlayCorner", "overlayOpacity", "overlayScale", "overlaySpeakingOnly", "overlayCompact",
] as const satisfies ReadonlyArray<keyof Preferences>;

export type ProfilePreferenceKey = typeof profilePreferenceKeys[number];
export type ProfileSnapshot = Partial<Pick<Preferences, ProfilePreferenceKey>>;

export type SavedProfile = {
  id: string;
  name: string;
  createdAt: number;
  preferences: ProfileSnapshot;
};

export type BuiltinProfile = {
  id: string;
  labelKey: string;
  preferences: ProfileSnapshot;
};

export const builtinProfiles: BuiltinProfile[] = [
  {
    id: "standard",
    labelKey: "profiles.builtin.standard",
    preferences: {
      palette: "koala",
      chatStyle: "bubbles",
      messageSpacing: "normal",
      reduceMotion: false,
      powerSavingMode: "auto",
      pauseAnimatedAvatars: false,
      powerLevelColors: false,
      overlayEnabled: false,
      notificationSound: true,
    },
  },
  {
    id: "gaming",
    labelKey: "profiles.builtin.gaming",
    preferences: {
      palette: "ocean",
      chatStyle: "flat",
      messageSpacing: "compact",
      powerLevelColors: true,
      overlayEnabled: true,
      overlayCorner: "top-left",
      overlayOpacity: 85,
      overlaySpeakingOnly: true,
      overlayCompact: true,
      notificationSound: true,
      notificationVolume: 65,
    },
  },
  {
    id: "focus",
    labelKey: "profiles.builtin.focus",
    preferences: {
      palette: "graphite",
      chatStyle: "flat",
      chatWallpaper: "none",
      wallpaperDim: 0,
      messageSpacing: "normal",
      koalaPet: false,
      pauseAnimatedAvatars: true,
      reduceMotion: true,
      notificationSound: false,
    },
  },
  {
    id: "minimal",
    labelKey: "profiles.builtin.minimal",
    preferences: {
      palette: "sepia",
      chatStyle: "irc",
      messageSpacing: "compact",
      chatWallpaper: "none",
      showReadAvatars: false,
      groupMessages: false,
      showAllTimestamps: true,
      koalaPet: false,
      powerSavingMode: "on",
    },
  },
  {
    id: "accessible",
    labelKey: "profiles.builtin.accessible",
    preferences: {
      palette: "contrast",
      chatStyle: "bubbles",
      messageSpacing: "relaxed",
      messageFontSize: 16,
      uiFontSize: 15,
      lineHeight: 150,
      reduceMotion: true,
      pauseAnimatedAvatars: true,
      showAllTimestamps: true,
    },
  },
];

export function captureProfileSnapshot(prefs: Preferences): ProfileSnapshot {
  const snapshot: Record<string, unknown> = {};
  for (const key of profilePreferenceKeys) {
    const value = prefs[key];
    snapshot[key] = value && typeof value === "object" ? JSON.parse(JSON.stringify(value)) : value;
  }
  return snapshot as ProfileSnapshot;
}

export function applyProfileSnapshot(current: Preferences, snapshot: ProfileSnapshot): Preferences {
  const next: Record<string, unknown> = { ...current };
  for (const key of profilePreferenceKeys) {
    if (Object.hasOwn(snapshot, key) && snapshot[key] !== undefined) {
      const value = snapshot[key];
      next[key] = value && typeof value === "object" ? JSON.parse(JSON.stringify(value)) : value;
    }
  }
  return next as Preferences;
}

export function parseSavedProfiles(raw: unknown): SavedProfile[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(profilePreferenceKeys);
  const result: SavedProfile[] = [];
  for (const item of raw.slice(0, 16)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && /^[a-z0-9-]{2,40}$/u.test(obj.id) ? obj.id : "";
    const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 40) : "";
    if (!id || !name || !obj.preferences || typeof obj.preferences !== "object" || Array.isArray(obj.preferences)) continue;
    const filtered: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj.preferences as Record<string, unknown>)) {
      if (allowed.has(k)) filtered[k] = v;
    }
    const validated = parsePreferences(filtered);
    const sanitized: Record<string, unknown> = {};
    for (const key of Object.keys(filtered)) {
      sanitized[key] = validated[key as keyof Preferences];
    }
    result.push({
      id,
      name,
      createdAt: typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now(),
      preferences: sanitized as ProfileSnapshot,
    });
  }
  return result;
}
