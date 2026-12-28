export const defaultShortcuts = {
  palette: "Mod+P",
  filter: "Mod+K",
  settings: "Mod+,",
  lock: "Mod+L",
  sidebar: "Mod+Shift+B",
  unread: "Mod+Shift+U",
};

export type ShortcutAction = keyof typeof defaultShortcuts;
export type Shortcuts = Record<ShortcutAction, string>;
export const shortcutActions = Object.keys(defaultShortcuts) as ShortcutAction[];

const shortcutPattern = /^(?:Mod\+(?:Alt\+)?|Alt\+)(?:Shift\+)?[A-Z0-9,./]$/u;

export function parseShortcuts(value: unknown): Shortcuts {
  if (!value || typeof value !== "object") return { ...defaultShortcuts };
  const saved = value as Partial<Shortcuts>;
  const combos = shortcutActions.map((action) => {
    const combo = saved[action];
    return typeof combo === "string" && shortcutPattern.test(combo) ? combo : defaultShortcuts[action];
  });
  if (new Set(combos).size !== combos.length) return { ...defaultShortcuts };
  return Object.fromEntries(shortcutActions.map((action, index) => [action, combos[index]])) as Shortcuts;
}

export function shortcutForKey(event: KeyboardEvent): string | undefined {
  if (event.isComposing || event.getModifierState?.("AltGraph")) return;
  const combo = (event.ctrlKey || event.metaKey ? "Mod+" : "") +
    (event.altKey ? "Alt+" : "") + (event.shiftKey ? "Shift+" : "") + event.key.toUpperCase();
  return shortcutPattern.test(combo) ? combo : undefined;
}

export function shortcutLabel(combo: string) {
  return combo.replace("Mod+", navigator.platform.startsWith("Mac") ? "⌘+" : "Ctrl+");
}

/** System-wide shortcuts. "" switches one off. The defaults avoid AltGr combinations and common apps. */
export const defaultGlobalShortcuts = {
  focus: "Mod+Alt+Shift+K",
  reply: "Mod+Alt+Shift+J",
  toggleMute: "Mod+Alt+Shift+M",
  toggleDeafen: "Mod+Alt+Shift+D",
  toggleOverlay: "Mod+Alt+Shift+O",
  toggleCamera: "",
  toggleScreenShare: "",
  hangup: "",
  pttToggle: "",
};
export type GlobalShortcutAction = keyof typeof defaultGlobalShortcuts;
export type GlobalShortcuts = Record<GlobalShortcutAction, string>;
export const globalShortcutActions = Object.keys(defaultGlobalShortcuts) as GlobalShortcutAction[];

const globalPattern = /^Mod\+(?:Alt\+)?(?:Shift\+)?[A-Z0-9]$/u;

export function parseGlobalShortcuts(value: unknown): GlobalShortcuts {
  const saved = (value && typeof value === "object" ? value : {}) as Partial<GlobalShortcuts>;
  const result = { ...defaultGlobalShortcuts };
  const seen = new Set<string>();
  for (const key of globalShortcutActions) {
    const raw = saved[key];
    const candidate = raw === "" || (typeof raw === "string" && globalPattern.test(raw))
      ? raw : defaultGlobalShortcuts[key];
    if (candidate && seen.has(candidate)) {
      result[key] = "";
    } else {
      result[key] = candidate;
      if (candidate) seen.add(candidate);
    }
  }
  return result;
}

/** Reads the physical key, because Ctrl+Alt changes `event.key` on many keyboard layouts. */
export function globalShortcutForKey(event: KeyboardEvent): string | undefined {
  const key = /^(?:Key([A-Z])|Digit([0-9]))$/u.exec(event.code);
  if (!key || !(event.ctrlKey || event.metaKey)) return;
  const combo = "Mod+" + (event.altKey ? "Alt+" : "") + (event.shiftKey ? "Shift+" : "") + (key[1] ?? key[2]);
  return globalPattern.test(combo) ? combo : undefined;
}
