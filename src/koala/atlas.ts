/**
 * Sprite sheets of the pixel koala. scripts/build-koala-sprites.mjs bakes every clip of
 * src/koala/engine.ts into one PNG per clip and theme plus atlas.json (frame size, ground row and
 * per clip the frame rate, loop flag, sheet columns and frame sequence). Sheets load lazily the first
 * time a clip is needed, so a view only decodes the clips it actually plays; every view shares them.
 */
import data from "./atlas.json" with { type: "json" };
import type { ClipName } from "./engine";

export type Theme = "light" | "dark";
export type ClipInfo = { fps: number; loop: boolean; columns: number; frames: number[] };

export const ATLAS = data as { size: number; ground: number; unit: number; clips: Record<ClipName, ClipInfo> };
/** Frame size in sprite pixels. */
export const FRAME = ATLAS.size;

export function clipInfo(name: ClipName): ClipInfo {
  return ATLAS.clips[name];
}
export function clipDuration(name: ClipName): number {
  const clip = ATLAS.clips[name];
  return clip.frames.length / clip.fps;
}
/** Cell in the clip's sheet for time `t` seconds; one-shot clips hold their last frame. */
export function frameAt(name: ClipName, t: number): number {
  const clip = ATLAS.clips[name];
  const n = clip.frames.length;
  let i = Math.floor(t * clip.fps + 1e-6);
  i = clip.loop ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i));
  return clip.frames[i];
}

const sheets = new Map<string, HTMLImageElement | null>();
const listeners = new Set<() => void>();

/** The loaded sheet of a clip, or null while it loads; starts the load on first use. */
export function sheet(theme: Theme, clip: ClipName): HTMLImageElement | null {
  const key = `${theme}/${clip}`;
  if (sheets.has(key)) return sheets.get(key)!;
  sheets.set(key, null);
  const image = new Image();
  image.decoding = "async";
  image.src = `/koala/${key}.png`;
  void image.decode().then(() => {
    sheets.set(key, image);
    for (const listener of listeners) listener();
  }, () => sheets.delete(key));
  return null;
}

/** Warms the sheets of clips a view is likely to play next, a few at a time in idle moments. */
export function prefetch(clips: readonly ClipName[]) {
  const queue = [...clips];
  const step = () => {
    const theme = currentTheme();
    for (let k = 0; k < 3 && queue.length; k++) sheet(theme, queue.shift()!);
    if (queue.length) setTimeout(step, 120);
  };
  setTimeout(step, 60);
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
