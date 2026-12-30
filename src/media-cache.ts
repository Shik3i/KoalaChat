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

/** Losslessly strips JPEG APP1 (EXIF/XMP/GPS), APP2 (MPF/ICC), APP12, APP13 (IPTC), COM and trailing bytes after EOI. */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let pos = 2;
  let removed = false;
  let unexpected = false;
  while (pos + 1 < bytes.length) {
    if (bytes[pos] !== 0xff) { unexpected = true; break; }
    let markerStart = pos;
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) { unexpected = true; break; }
    const marker = bytes[pos++];
    // Start of Scan (DA): copy scan data up to and including the final EOI marker (FF D9), dropping trailing bytes.
    if (marker === 0xda) {
      let eoi = -1;
      for (let i = bytes.length - 2; i >= markerStart; i--) {
        if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) { eoi = i + 2; break; }
      }
      if (eoi > 0 && eoi < bytes.length) {
        parts.push(bytes.subarray(markerStart, eoi));
        removed = true;
      } else {
        parts.push(bytes.subarray(markerStart));
      }
      pos = bytes.length;
      break;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(markerStart, pos));
      if (pos < bytes.length) removed = true;
      pos = bytes.length;
      break;
    }
    // Standalone markers without length
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      parts.push(bytes.subarray(markerStart, pos));
      continue;
    }
    if (pos + 2 > bytes.length) { unexpected = true; break; }
    const length = (bytes[pos] << 8) | bytes[pos + 1];
    if (length < 2 || pos + length > bytes.length) {
      unexpected = true;
      break;
    }
    const segEnd = pos + length;
    // Strip APP1..APP15 (EXIF/GPS/XMP/ICC/IPTC/extended metadata) and COM.
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      removed = true;
    } else {
      parts.push(bytes.subarray(markerStart, segEnd));
    }
    pos = segEnd;
  }
  if (unexpected) throw new Error("JPEG metadata stripping failed on unexpected marker layout");
  if (!removed) return bytes;
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

/** True when a JPEG contains an APP1 segment (may hold EXIF orientation) anywhere before SOS. */
function jpegHasApp1(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let pos = 2;
  while (pos + 2 <= bytes.length) {
    if (bytes[pos] !== 0xff) return false;
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) return false;
    const marker = bytes[pos++];
    if (marker === 0xda || marker === 0xd9) return false;
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (pos + 2 > bytes.length) return true;
    const len = (bytes[pos] << 8) | bytes[pos + 1];
    if (len < 2 || pos + len > bytes.length) return true;
    if (marker === 0xe1) return true;
    pos += len;
  }
  return false;
}

function sniffMimeFromMagic(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "image/gif" | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return "image/gif";
  return undefined;
}

/** True when a PNG contains metadata chunks (eXIf, tEXt, zTXt, iTXt, tIME). */
function pngHasMetadata(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return false;
  let pos = 8;
  while (pos + 8 <= bytes.length) {
    const len = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0;
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    if (type === "eXIf" || type === "tEXt" || type === "zTXt" || type === "iTXt" || type === "tIME") return true;
    if (type === "IEND" || pos + 12 + len > bytes.length) break;
    pos += 12 + len;
  }
  return false;
}

/** Re-encodes image files to drop EXIF/GPS/XMP metadata when requested; fail-closed if stripping fails. */
export async function stripImageMetadata(file: File, enabled: boolean): Promise<File> {
  if (!enabled) return file;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detectedMime = sniffMimeFromMagic(bytes);
  const effectiveType = detectedMime ?? file.type;
  if (!compressibleTypes.has(effectiveType)) return file;
  if (effectiveType === "image/png" && !pngHasMetadata(bytes)) return file;
  if (effectiveType === "image/jpeg" && !jpegHasApp1(bytes)) {
    const cleaned = stripJpegMetadata(bytes);
    if (cleaned === bytes) return file;
    const copy = new Uint8Array(cleaned.byteLength);
    copy.set(cleaned);
    return new File([copy], file.name, { type: "image/jpeg", lastModified: file.lastModified });
  }
  // Check dimensions before decoding to prevent decompression bombs.
  checkImageDimensions(bytes);
  const sourceUrl = URL.createObjectURL(file);
  try {
    let source: ImageBitmap | HTMLImageElement;
    let width = 0;
    let height = 0;
    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    } else {
      const element = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("decode failed"));
        img.src = sourceUrl;
      });
      source = element;
      width = element.naturalWidth;
      height = element.naturalHeight;
    }
    try {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas context unavailable for metadata stripping");
      context.drawImage(source, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, file.type, 0.92));
      canvas.width = 0;
      canvas.height = 0;
      if (!blob || blob.type !== file.type) throw new Error("Metadata stripping re-encode failed");
      return new File([blob], file.name, { type: file.type, lastModified: file.lastModified });
    } finally {
      if ("close" in source && typeof source.close === "function") source.close();
    }
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export async function maybeCompressImage(file: File, enabled: boolean, stripMetadata = true): Promise<File> {
  const prepared = await stripImageMetadata(file, stripMetadata);
  if (!enabled || !compressibleTypes.has(prepared.type)) return prepared;
  try {
    const bytes = new Uint8Array(await prepared.arrayBuffer());
    const [width, height] = checkImageDimensions(bytes);
    if (width <= maxCompressEdge && height <= maxCompressEdge) return prepared;
    const scale = maxCompressEdge / Math.max(width, height);
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const sourceUrl = URL.createObjectURL(prepared);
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
      if (!context) return prepared;
      context.drawImage(image, 0, 0, targetWidth, targetHeight);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
      canvas.width = 0;
      canvas.height = 0;
      if (!blob || blob.type !== "image/webp" || blob.size >= prepared.size) return prepared;
      const baseName = prepared.name.replace(/\.[^.]+$/u, "") || "bild";
      return new File([blob], `${baseName}.webp`, { type: "image/webp", lastModified: prepared.lastModified });
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  } catch {
    return prepared;
  }
}
