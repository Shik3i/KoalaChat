import type { Preferences } from "./preferences";

/**
 * Strict allowlist of preferences safe to sync across the owner's own devices via `m.account_data`.
 * Explicitly excludes device-local, path, security, and executable-style keys (PIN, audio devices,
 * GPU/rendering flags, customCss, contentProtection, local room wallpapers, shortcuts, etc.).
 */
export const syncablePreferenceKeys = [
  "language",
  "chatStyle",
  "ownBubble",
  "ownSide",
  "metaPlacement",
  "groupMessages",
  "sendKey",
  "longMessageMode",
  "showReadAvatars",
  "showTypingIndicator",
  "sendTyping",
  "showAllTimestamps",
  "messageSpacing",
  "bubbleWidth",
  "palette",
  "fontFamily",
  "codeFont",
  "uiFont",
  "messageFontSize",
  "lineHeight",
  "codeFontSize",
  "uiFontSize",
  "reduceMotion",
  "uiSaturation",
  "focusRingBoost",
  "autoplayGifs",
  "notificationPreviewMode",
  "quietHoursEnabled",
  "quietHoursStart",
  "quietHoursEnd",
  "keywordHighlights",
  "quickReactions",
  "transcriptLanguage",
  "transcriptChips",
  "stripMediaMetadata",
] as const satisfies readonly (keyof Preferences)[];

const allowSet = new Set<string>(syncablePreferenceKeys);

export const syncedPrefsAccountDataType = "net.shik3i.koala.preferences.v1";

/** Extracts only allowlisted keys safe for cross-device Matrix account data sync. */
export function pickSyncablePreferences(prefs: Preferences): Partial<Preferences> {
  const out: Record<string, unknown> = {};
  for (const key of syncablePreferenceKeys) {
    out[key] = prefs[key];
  }
  return out as Partial<Preferences>;
}

/** Filters an incoming remote account-data object strictly to allowlisted keys. */
export function filterIncomingSyncedPreferences(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (allowSet.has(key)) out[key] = value;
  }
  return out;
}
