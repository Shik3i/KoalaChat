import { attachmentLimit } from "./connector";
import { checkImageDimensions } from "./qr-image-size";

const maxEntries = 48;
const maxTotalBytes = attachmentLimit;
const maxSingleCachedBytes = 5 * 1024 * 1024;
const maxCompressEdge = 1920;

type Entry = { url: string; size: number };
const cache = new Map<string, Entry>();
const pending = new Map<string, Promise<string | undefined>>();
const failed = new Set<string>();
let totalBytes = 0;
let generation = 0;

function evictOverflow() {
  while ((cache.size > maxEntries || totalBytes > maxTotalBytes) && cache.size > 0) {
    const oldestKey = cache.keys().next().value!;
    const oldest = cache.get(oldestKey)!;
    cache.delete(oldestKey);
    totalBytes -= oldest.size;
    URL.revokeObjectURL(oldest.url);
  }
}

export function clearMediaCache() {
  generation++;
  for (const entry of cache.values()) URL.revokeObjectURL(entry.url);
  cache.clear();
  pending.clear();
  failed.clear();
  totalBytes = 0;
}

export function mediaCacheStats(roomId?: string): { count: number; bytes: number } {
  if (!roomId) return { count: cache.size, bytes: totalBytes };
  let count = 0;
  let bytes = 0;
  for (const [key, entry] of cache) {
    if (!key.includes(`${roomId}:`)) continue;
    count++;
    bytes += entry.size;
  }
  return { count, bytes };
}

export function clearRoomMedia(roomId: string) {
  for (const [key, entry] of cache) {
    if (!key.includes(`${roomId}:`)) continue;
    URL.revokeObjectURL(entry.url);
    totalBytes -= entry.size;
    cache.delete(key);
  }
}

export function getCachedMediaUrl(key: string): string | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  cache.delete(key);
  cache.set(key, hit);
  return hit.url;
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
  if (failed.has(key)) return undefined;
  const active = pending.get(key);
  if (active) return active;
  const started = generation;
  const promise = Promise.resolve().then(async () => {
    try {
      const loaded = await loader();
      if (started !== generation || !loaded || !loaded.bytes.byteLength || loaded.bytes.byteLength > maxTotalBytes) return undefined;
      if (checkDimensions) checkImageDimensions(loaded.bytes);
      const { bytes, mime } = loaded;
      const blobBytes = bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : new Uint8Array(bytes);
      const url = URL.createObjectURL(new Blob([blobBytes], { type: mime }));
      cache.set(key, { url, size: loaded.bytes.byteLength });
      totalBytes += loaded.bytes.byteLength;
      evictOverflow();
      return url;
    } catch {
      if (started === generation) {
        failed.add(key);
        if (failed.size > 256) failed.delete(failed.values().next().value!);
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
