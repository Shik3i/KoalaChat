/**
 * Sprite sheets of the pixel koala. scripts/build-koala-sprites.mjs imports the hand-off art (one
 * sheet per animation, square cells laid out row by row, frame indices from 0) and writes atlas.json
 * from its manifest: grid, frame count, fps, loop range, follow-up clips, edge and overlay anchors,
 * idle trigger hints, the frames a loop may be left at and which transitions are seamless.
 *
 * Sheets hold only each clip's bounding box per cell. They are decoded lazily into ImageBitmaps the
 * first time a clip is needed (all of them together take about 175 MB decoded) and released again,
 * least recently drawn first, only if a budget is exceeded.
 */
import data from "./atlas.json" with { type: "json" };

export type ClipName =
  | "idle" | "walk" | "walk-start" | "walk-stop" | "look-around" | "happy"
  | "grabbed" | "grabbed-left" | "grabbed-right" | "grabbed-struggle"
  | "fall-start" | "fall-start-left" | "fall-start-right" | "fall" | "land" | "dizzy" | "getup"
  | "cover-eyes" | "cover-eyes-exit"
  | "call-out-start" | "call-out" | "call-out-accepted" | "call-in-start" | "call-in" | "call-in-accepted"
  | "talking" | "hangup"
  | "sleep" | "wake" | "agent-speak" | "yes" | "no"
  | "idle-sneeze" | "idle-doze-jolt" | "idle-scratch" | "idle-blink" | "idle-ear-twitch"
  | "throw-left" | "throw-right" | "throw-up" | "throw-down"
  | "impact-left" | "impact-right" | "impact-up" | "impact-down"
  | "impact-left-exit" | "impact-right-exit" | "impact-up-exit" | "impact-down-exit";

export type ClipInfo = {
  columns: number;
  /** Part of the cell stored in the sheet (union of all frames): x, y, width, height. */
  box: [number, number, number, number];
  frames: number;
  fps: number;
  loop: boolean;
  /** Looping part [start, end) of a loop with an intro (sleep). */
  loopRange?: [number, number];
  /** Loop frames that match the loop's rest pose: where it can be left without a jump. */
  exits?: number[];
  /** Holds the last frame until something else takes over. */
  hold?: boolean;
  /** Held clips: before this frame, letting go plays the clip back instead of its exit. */
  pivot?: number;
  next?: ClipName;
  /** Event follow-ups from the manifest (release, accepted, hangup, wake, impact, recover). */
  on?: Partial<Record<string, ClipName>>;
  /** Point of the cell that touches a window edge on impact. */
  edge?: { x?: number; y?: number };
  /** Anchor for an overlay such as the thought bubble. */
  overlay?: { x: number; y: number; kind?: string };
  /** When an idle interlude may play: after `min` idle seconds, at most every `cooldown` seconds. */
  trigger?: { event: string; min: number; cooldown: number; rare: boolean };
  /** First frame equals the idle pose. */
  head: boolean;
  /** Rest pose (last frame, or loop start) equals the idle pose. */
  tail: boolean;
  /** Follow-ups whose first frame continues the rest pose. */
  seams?: Partial<Record<ClipName, boolean>>;
};

export const ATLAS = data as unknown as { cell: number; ground: number; clips: Record<ClipName, ClipInfo> };
/** Cell size in sprite pixels. */
export const CELL = ATLAS.cell;
/** Row below the feet of a standing koala (exclusive). */
export const GROUND = ATLAS.ground;
export const CLIP_NAMES = Object.keys(ATLAS.clips) as ClipName[];

export function clipInfo(name: ClipName): ClipInfo {
  return ATLAS.clips[name];
}
/** Length of one pass in seconds (loops: intro plus one loop). */
export function clipDuration(name: ClipName): number {
  const clip = ATLAS.clips[name];
  return clip.frames / clip.fps;
}
/** Frame index for `t` seconds into the clip: loops wrap inside their loop range, one-shots hold. */
export function frameAt(name: ClipName, t: number): number {
  const clip = ATLAS.clips[name];
  const i = Math.floor(t * clip.fps + 1e-6);
  if (!clip.loop) return Math.min(clip.frames - 1, Math.max(0, i));
  const [start, end] = clip.loopRange ?? [0, clip.frames];
  if (i < end) return Math.max(0, i);
  return start + ((i - start) % (end - start));
}
/** Clip time at which frame `frame` starts. */
export function timeOf(name: ClipName, frame: number): number {
  return frame / ATLAS.clips[name].fps;
}
/** True if the transition from the rest pose of `from` into `to` needs no cross-fade. */
export function seamless(from: ClipName, to: ClipName): boolean {
  if (from === to) return true;
  const a = ATLAS.clips[from];
  if (a.seams?.[to] !== undefined) return a.seams[to]!;
  return a.tail && ATLAS.clips[to].head;
}

// ---- Sheets ---------------------------------------------------------------------------------------

type Entry = { bitmap: ImageBitmap | null; bytes: number; used: number; loading?: Promise<void> };
const sheets = new Map<ClipName, Entry>();
const listeners = new Set<() => void>();
/** Decoded sheets kept around (bytes); desktop keeps 64 MiB so call/pet loops don't thrash. */
const BUDGET = 64 * 1024 * 1024;
let decoded = 0;

function notify() {
  for (const listener of listeners) listener();
}

function load(clip: ClipName, entry: Entry) {
  entry.loading = fetch(`/koala/sprites/${clip}.webp`)
    .then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.blob();
    })
    .then((blob) => createImageBitmap(blob))
    .then((bitmap) => {
      if (sheets.get(clip) !== entry) {
        bitmap.close();
        return;
      }
      entry.bitmap = bitmap;
      entry.bytes = bitmap.width * bitmap.height * 4;
      decoded += entry.bytes;
      entry.loading = undefined;
      trim();
      notify();
    })
    .catch(() => {
      if (sheets.get(clip) === entry) sheets.delete(clip);
    });
}

/** Releases the least recently drawn sheets while over budget; anything drawn in the last 2 s stays. */
function trim() {
  if (decoded <= BUDGET) return;
  const now = performance.now();
  const loaded = [...sheets.entries()].filter(([, e]) => e.bitmap && now - e.used > 2000).sort((a, b) => a[1].used - b[1].used);
  for (const [clip, entry] of loaded) {
    if (decoded <= BUDGET * 0.75) break;
    entry.bitmap!.close();
    decoded -= entry.bytes;
    sheets.delete(clip);
  }
}

/** The decoded sheet of a clip, or null while it loads; starts the load on first use. */
export function sheet(clip: ClipName): ImageBitmap | null {
  let entry = sheets.get(clip);
  if (!entry) {
    entry = { bitmap: null, bytes: 0, used: performance.now() };
    sheets.set(clip, entry);
    load(clip, entry);
  }
  entry.used = performance.now();
  return entry.bitmap;
}

/** Warms the sheets of clips a view is likely to play next, a few at a time in idle moments. */
export function prefetch(clips: readonly ClipName[]) {
  const queue = clips.filter((clip) => !sheets.has(clip));
  const step = () => {
    for (let k = 0; k < 2 && queue.length; k++) sheet(queue.shift()!);
    if (queue.length) setTimeout(step, 150);
  };
  setTimeout(step, 60);
}

/** Called when a sheet finished loading. */
export function onAtlasChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function releaseUnusedSheets() {
  const now = performance.now();
  for (const [clip, entry] of sheets) {
    if (entry.bitmap && now - entry.used > 500) {
      entry.bitmap.close();
      decoded -= entry.bytes;
      sheets.delete(clip);
    }
  }
}
