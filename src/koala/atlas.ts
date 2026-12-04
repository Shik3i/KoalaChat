/**
 * Shared sprite atlas of the pixel koala. scripts/build-koala-sprites.mjs bakes every clip of
 * src/koala/engine.ts into one indexed PNG per theme plus atlas.json (clip → frame indices). The
 * runtime loads each sheet once and every koala view draws from it.
 */
import data from "./atlas.json" with { type: "json" };
import type { ClipName } from "./engine";

export type Theme = "light" | "dark";
export type ClipInfo = { fps: number; loop: boolean; frames: number[] };

export const ATLAS = data as { size: number; ground: number; columns: number; count: number; clips: Record<ClipName, ClipInfo> };
export const FRAME = ATLAS.size;

export function clipInfo(name: ClipName): ClipInfo {
  return ATLAS.clips[name];
}
export function clipDuration(name: ClipName): number {
  const clip = ATLAS.clips[name];
  return clip.frames.length / clip.fps;
}
/** Atlas frame for a clip at time `t` seconds; one-shot clips hold their last frame. */
export function frameAt(name: ClipName, t: number): number {
  const clip = ATLAS.clips[name];
  const n = clip.frames.length;
  let i = Math.floor(t * clip.fps);
  i = clip.loop ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i));
  return clip.frames[i];
}

const sheets = new Map<Theme, HTMLImageElement | null>();
const listeners = new Set<() => void>();

/** The loaded sheet for a theme, or null while it is loading; starts the load on first use. */
export function sheet(theme: Theme): HTMLImageElement | null {
  if (sheets.has(theme)) return sheets.get(theme)!;
  sheets.set(theme, null);
  const image = new Image();
  image.decoding = "async";
  image.src = `/koala/koala-atlas-${theme}.png`;
  void image.decode().then(() => {
    sheets.set(theme, image);
    for (const listener of listeners) listener();
  }, () => sheets.delete(theme));
  return null;
}

let theme: Theme | undefined;
let watching = false;

function detectTheme(): Theme {
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  if (scheme.includes("light") && scheme.includes("dark")) {
    return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  if (scheme.includes("light")) return "light";
  if (scheme.includes("dark")) return "dark";
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Current UI theme, following `color-scheme` on the root element (KoalaChat's mode switch). */
export function currentTheme(): Theme {
  if (!watching) {
    watching = true;
    const refresh = () => {
      const next = detectTheme();
      if (next === theme) return;
      theme = next;
      for (const listener of listeners) listener();
    };
    new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode", "class", "style"] });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refresh);
  }
  theme ??= detectTheme();
  return theme;
}

/** Called when a sheet finished loading or the theme changed. */
export function onAtlasChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
