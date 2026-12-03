export const defaultShortcuts = {
  palette: "Mod+P",
  filter: "Mod+K",
  settings: "Mod+,",
  lock: "Mod+L",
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
