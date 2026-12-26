import { attachmentLimit } from "./connector";
import type { Platform } from "./platform";
import { checkImageDimensions } from "./qr-image-size";

const maxCompressEdge = 1920;
const maxPersistentItemBytes = 10 * 1024 * 1024;
let persistentPlatform: Platform | undefined;
let persistentScope = "";

export function attachPersistentMediaCache(platform: Platform | undefined, scope: string) {
  persistentPlatform = platform?.mediaCacheGet && platform?.mediaCachePut ? platform : undefined;
  persistentScope = persistentPlatform ? scope : "";
}

export function detachPersistentMediaCache() {
  persistentPlatform = undefined;
  persistentScope = "";
}

function scopedPersistentKey(key: string): string {
  return `${persistentScope}:${key}`;
}

/**
 * Two pools (P-04): pictures, voice and video of messages share 48 entries up to the attachment
 * limit; profile pictures, map tiles and link previews are small and many, so they get their own
 * pool and no longer push each other out while the room list scrolls.
 */
type Pool = { maxEntries: number; maxBytes: number; entries: Map<string, Entry>; bytes: number };
type Entry = { url: string; blob: Blob; size: number };
const mediaPool: Pool = { maxEntries: 48, maxBytes: attachmentLimit, entries: new Map(), bytes: 0 };
/** Dedicated pool for full-resolution opened attachments so opening screenshots never evicts timeline thumbnails. */
const origPool: Pool = { maxEntries: 24, maxBytes: 32 * 1024 * 1024, entries: new Map(), bytes: 0 };
const smallPool: Pool = { maxEntries: 384, maxBytes: 24 * 1024 * 1024, entries: new Map(), bytes: 0 };
const maxTotalBytes = attachmentLimit;
const pending = new Map<string, Promise<string | undefined>>();
/** Failed loads wait before the next try: 30 s, doubling up to 10 minutes, instead of until restart. */
const failed = new Map<string, { until: number; attempts: number }>();
let generation = 0;

function poolFor(key: string): Pool {
  if (/^(?:avatar|tile|link):/u.test(key)) return smallPool;
  if (key.startsWith("orig:")) return origPool;
  return mediaPool;
}

function evictOverflow(pool: Pool) {
  while ((pool.entries.size > pool.maxEntries || pool.bytes > pool.maxBytes) && pool.entries.size > 0) {
    const oldestKey = pool.entries.keys().next().value!;
    const oldest = pool.entries.get(oldestKey)!;
    pool.entries.delete(oldestKey);
    pool.bytes -= oldest.size;
    URL.revokeObjectURL(oldest.url);
  }
}

function* allEntries(): Generator<[string, Entry, Pool]> {
  for (const pool of [mediaPool, origPool, smallPool]) for (const [key, entry] of pool.entries) yield [key, entry, pool];
}

export function clearMediaCache() {
  generation++;
  for (const pool of [mediaPool, origPool, smallPool]) {
    for (const entry of pool.entries.values()) URL.revokeObjectURL(entry.url);
    pool.entries.clear();
    pool.bytes = 0;
  }
  pending.clear();
  failed.clear();
}

export async function clearPersistentMediaCache(): Promise<void> {
  clearMediaCache();
  await persistentPlatform?.mediaCacheClear?.().catch(() => {});
}

export function mediaCacheStats(roomId?: string): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  for (const [key, entry] of allEntries()) {
    if (roomId && !key.includes(`${roomId}:`)) continue;
    count++;
    bytes += entry.size;
  }
  return { count, bytes };
}

export function clearRoomMedia(roomId: string) {
  for (const [key, entry, pool] of [...allEntries()]) {
    if (!key.includes(`${roomId}:`)) continue;
    URL.revokeObjectURL(entry.url);
    pool.bytes -= entry.size;
    pool.entries.delete(key);
  }
}

export function getCachedMediaUrl(key: string): string | undefined {
  const pool = poolFor(key);
  const hit = pool.entries.get(key);
  if (!hit) return undefined;
  pool.entries.delete(key);
  pool.entries.set(key, hit);
  return hit.url;
}

/** Returns the cached Blob directly (avoids `fetch(blob:)` which renderer CSP blocks). */
export function getCachedMediaBlob(key: string): Blob | undefined {
  const pool = poolFor(key);
  const hit = pool.entries.get(key);
  if (!hit) return undefined;
  pool.entries.delete(key);
  pool.entries.set(key, hit);
  return hit.blob;
}

export async function loadCachedImageUrl(
  key: string,
  loader: () => Promise<{ bytes: Uint8Array; mime: string } | undefined>,
): Promise<string | undefined> {
  return loadCachedUrl(key, loader, true);
}

export async function loadCachedAudioUrl(
  key: string,
  loader: () => Promise<{ bytes: Uint8Array; mime: string } | undefined>,
): Promise<string | undefined> {
  return loadCachedUrl(key, loader, false);
}

async function loadCachedUrl(
  key: string,
  loader: () => Promise<{ bytes: Uint8Array; mime: string } | undefined>,
  checkDimensions: boolean,
): Promise<string | undefined> {
  const existing = getCachedMediaUrl(key);
  if (existing) return existing;
  const failure = failed.get(key);
  if (failure && failure.until > Date.now()) return undefined;
  const active = pending.get(key);
  if (active) return active;
  const started = generation;
  const persist = persistentPlatform;
  const persistKey = persist ? scopedPersistentKey(key) : "";
  const promise = Promise.resolve().then(async () => {
    try {
      const pool = poolFor(key);
      let loaded: { bytes: Uint8Array; mime: string } | undefined;
      let fromPersistent = false;
      if (persist && persist.mediaCacheGet) {
        try {
          const hit = await persist.mediaCacheGet(persistKey);
          if (started !== generation) return undefined;
          if (hit && hit.bytes.byteLength && hit.bytes.byteLength <= pool.maxBytes) {
            loaded = hit;
            fromPersistent = true;
          }
        } catch { /* fall through to loader; never fall back to plaintext */ }
      }
      if (started !== generation) return undefined;
      if (!loaded) {
        loaded = await loader();
      }
      if (started !== generation || !loaded || !loaded.bytes.byteLength || loaded.bytes.byteLength > pool.maxBytes) return undefined;
      if (checkDimensions) checkImageDimensions(loaded.bytes);
      const { bytes, mime } = loaded;
      if (!fromPersistent && persist?.mediaCachePut && bytes.byteLength <= maxPersistentItemBytes) {
        void persist.mediaCachePut(persistKey, mime, bytes).catch(() => {});
      }
      const blobBytes = bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : new Uint8Array(bytes);
      const blob = new Blob([blobBytes], { type: mime });
      const url = URL.createObjectURL(blob);
      pool.entries.set(key, { url, blob, size: loaded.bytes.byteLength });
      pool.bytes += loaded.bytes.byteLength;
      failed.delete(key);
      evictOverflow(pool);
      return url;
    } catch {
      if (started === generation) {
        const attempts = (failed.get(key)?.attempts ?? 0) + 1;
        failed.delete(key);
        failed.set(key, { attempts, until: Date.now() + Math.min(600_000, 30_000 * 2 ** (attempts - 1)) });
        if (failed.size > 256) failed.delete(failed.keys().next().value!);
      }
      return undefined;
    } finally {
      if (started === generation) pending.delete(key);
    }
  });
  pending.set(key, promise);
  return promise;
}

const compressibleTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function maybeCompressImage(file: File, enabled: boolean): Promise<File> {
  if (!enabled || !compressibleTypes.has(file.type)) return file;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const [width, height] = checkImageDimensions(bytes);
    if (width <= maxCompressEdge && height <= maxCompressEdge) return file;
    const scale = maxCompressEdge / Math.max(width, height);
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const sourceUrl = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error("decode failed"));
        element.src = sourceUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const context = canvas.getContext("2d");
      if (!context) return file;
      context.drawImage(image, 0, 0, targetWidth, targetHeight);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
      canvas.width = 0;
      canvas.height = 0;
      if (!blob || blob.type !== "image/webp" || blob.size >= file.size) return file;
      const baseName = file.name.replace(/\.[^.]+$/u, "") || "bild";
      return new File([blob], `${baseName}.webp`, { type: "image/webp", lastModified: file.lastModified });
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  } catch {
    return file;
  }
}
