import { parsePreferences, type Preferences } from "./preferences";
import { parseAppearance, type Appearance } from "./settings";

/**
 * Settings that stay on their device. Some describe this computer (start at login, microphone), some
 * are secrets or name accounts, and some protect the owner: a file must never loosen those.
 */
const deviceOnly = [
  "lockPinHash", "autoLockMinutes", "launchAtLogin", "startMinimized", "disableGpu",
  "customCssEnabled", "customCss", "customWallpaperFile", "customSounds", "overlayDisplay", "overlayHookMode",
  "callAudioInput", "callAudioOutput", "callCamera",
  "callFloatX", "callFloatY",
  "rtcServiceUrl", "allowUnverifiedDevices", "accountNotifications", "readDefaultsVersion", "extensions",
  "gifSearchEnabled", "gifSearchEndpoint", "gifSearchApiKey", "lastSeenVersion",
] as const satisfies ReadonlyArray<keyof Preferences>;

export function serializeSettings(appearance: Appearance, preferences: Preferences): string {
  const shared: Partial<Preferences> = { ...preferences };
  for (const key of deviceOnly) delete shared[key];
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
  const kept = Object.fromEntries(deviceOnly.map((key) => [key, current[key]]));
  return { appearance, preferences: parsePreferences({ ...current, ...file.preferences, ...kept }) };
}
