import { createHash } from "node:crypto";
import { lstat, open, stat, statfs, unlink, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { atomicRenameWithRetry } from "./atomic-write.cjs";
import { getMainProxyConfig, httpFetch } from "./http-client.cjs";
import { mt } from "./i18n.cjs";
import type { ExtensionAsset } from "./extension-catalog.cjs";

export type DownloadProgressMetrics = { bytesPerSec: number };
export type DownloadProgressHandler = (received: number, metrics?: DownloadProgressMetrics) => void;

const CHUNK_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;
const RETRY_DELAYS_MS = [500, 1500, 3000];
const MAX_REDIRECT_HOPS = 5;

function normalizeOrigins(allowedOrigins: string | readonly string[]): ReadonlySet<string> {
  return new Set(typeof allowedOrigins === "string" ? [allowedOrigins] : allowedOrigins);
}

/**
 * Checks that `targetDir` has at least `requiredBytes * 1.25` free space before downloading large packages.
 * Ignores unsupported filesystem errors (`ENOSYS`) gracefully.
 */
export async function ensureDiskSpace(targetDir: string, requiredBytes: number): Promise<void> {
  if (!Number.isFinite(requiredBytes) || requiredBytes <= 0) return;
  const needed = Math.ceil(requiredBytes * 1.25);
  try {
    const stats = await statfs(targetDir);
    const available = Number(stats.bavail) * Number(stats.bsize);
    if (Number.isFinite(available) && available < needed) {
      const needMb = Math.ceil(needed / (1024 * 1024));
      const freeMb = Math.max(0, Math.floor(available / (1024 * 1024)));
      throw new Error(`${mt("extensions.downloadFailed")} (${freeMb} MiB frei, ${needMb} MiB benötigt)`);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOSYS" || code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM") return;
    if (error instanceof Error && error.message.includes("MiB benötigt")) throw error;
  }
}

async function officialAsset(
  url: string,
  allowedOrigins: ReadonlySet<string>,
  signal: AbortSignal,
  rangeStart = 0,
  etag?: string,
): Promise<Response> {
  let target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password) {
    throw new Error(mt("extensions.downloadFailed"));
  }
  const initialOrigin = target.origin;
  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    const headers: Record<string, string> = {};
    if (rangeStart > 0) {
      headers.Range = `bytes=${rangeStart}-`;
      if (etag) headers["If-Range"] = etag;
    }
    const response = await httpFetch(target, { signal, headers, redirect: "manual" });
    if (response.status < 300 || response.status >= 400) return response;
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (!location) throw new Error(mt("extensions.downloadFailed"));
    const next = new URL(location, target);
    if (next.protocol !== "https:" || next.username || next.password ||
        (next.origin !== initialOrigin && !allowedOrigins.has(next.origin))) {
      throw new Error(mt("extensions.downloadFailed"));
    }
    target = next;
  }
  throw new Error(mt("extensions.downloadFailed"));
}

async function readChunkWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  outerSignal: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Download chunk idle timeout")), CHUNK_TIMEOUT_MS);
  });
  const abort = new Promise<never>((_, reject) => {
    if (outerSignal.aborted) { reject(outerSignal.reason ?? new Error("aborted")); return; }
    onAbort = () => reject(outerSignal.reason ?? new Error("aborted"));
    outerSignal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([reader.read(), timeout, abort]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) outerSignal.removeEventListener("abort", onAbort);
  }
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason ?? new Error("aborted")); };
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function hashExistingFile(filePath: string, expectedSize: number): Promise<{ size: number; sha256: string }> {
  const handle = await open(filePath, "r");
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(256 * 1024);
    let size = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      size += bytesRead;
      if (size > expectedSize) return { size, sha256: "" };
      hash.update(buffer.subarray(0, bytesRead));
    }
    return { size, sha256: hash.digest("hex") };
  } finally {
    await handle.close();
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

export async function downloadAsset(
  asset: ExtensionAsset,
  url: string,
  redirectOrigins: string | readonly string[],
  target: string,
  signal: AbortSignal,
  progress?: DownloadProgressHandler,
): Promise<void> {
  await ensureDiskSpace(target, asset.size);
  const allowedOrigins = normalizeOrigins(redirectOrigins);
  const finalPath = join(target, asset.name);
  const partPath = `${finalPath}.part`;
  let etag: string | undefined;
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    signal.throwIfAborted();
    let offset = 0;
    try {
      const info = await lstat(partPath);
      if (info.isSymbolicLink()) {
        await unlink(partPath).catch(() => {});
        offset = 0;
      } else if (info.isFile() && info.size > 0 && info.size < asset.size) {
        offset = info.size;
      } else if (info.size >= asset.size) {
        await unlink(partPath).catch(() => {});
      }
    } catch {
      offset = 0;
    }

    let response: Response;
    try {
      response = await officialAsset(url, allowedOrigins, signal, offset, etag);
    } catch (error) {
      lastError = error;
      if (signal.aborted || attempt + 1 >= MAX_RETRIES) throw error;
      await sleep(RETRY_DELAYS_MS[attempt] ?? 3000, signal);
      continue;
    }

    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      // Stale/corrupted .part beyond EOF: remove it and retry cleanly from byte 0.
      if (offset > 0 && response.status === 416 && attempt + 1 < MAX_RETRIES) {
        await unlink(partPath).catch(() => {});
        etag = undefined;
        continue;
      }
      if (isRetryableStatus(response.status) && attempt + 1 < MAX_RETRIES) {
        await sleep(RETRY_DELAYS_MS[attempt] ?? 3000, signal);
        continue;
      }
      throw new Error(`${mt("extensions.packageUnavailable")} (HTTP ${response.status})`);
    }

    const nextEtag = response.headers.get("etag") ?? undefined;
    const contentRange = response.headers.get("content-range") ?? "";
    const rangeMatches = contentRange.startsWith(`bytes ${offset}-`);
    const resumed = offset > 0 && response.status === 206 && rangeMatches;
    if (offset > 0 && !resumed) offset = 0;
    if (nextEtag) etag = nextEtag;

    const reader = response.body.getReader();
    let file: FileHandle | undefined;
    const hash = resumed ? undefined : createHash("sha256");
    let total = offset;
    let reported = total;
    const startedAt = Date.now();
    const startBytes = total;
    let failedTransient = false;

    try {
      file = await open(partPath, resumed ? "a" : "w", 0o600);
      const pending: Uint8Array[] = [];
      let pendingBytes = 0;
      const flushPending = async () => {
        if (!pendingBytes) return;
        await file!.writeFile(Buffer.concat(pending, pendingBytes));
        pending.length = 0;
        pendingBytes = 0;
      };
      for (;;) {
        const { done, value } = await readChunkWithTimeout(reader, signal);
        if (done) break;
        total += value.byteLength;
        if (total > asset.size) {
          await file.close().catch(() => {});
          file = undefined;
          await unlink(partPath).catch(() => {});
          throw new Error(mt("extensions.integrityFailed"));
        }
        hash?.update(value);
        pending.push(value);
        pendingBytes += value.byteLength;
        if (pendingBytes >= 256 * 1024) await flushPending();
        if (total - reported >= 512 * 1024) {
          reported = total;
          const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
          progress?.(total, { bytesPerSec: Math.round((total - startBytes) / elapsedSec) });
        }
      }
      await flushPending();
      await file.sync();
      await file.close();
      file = undefined;

      const digest = hash ? hash.digest("hex") : (await hashExistingFile(partPath, asset.size)).sha256;
      if (total < asset.size) {
        // Premature EOF on a drop/proxy reset: keep retrying cleanly up to MAX_RETRIES.
        await unlink(partPath).catch(() => {});
        if (attempt + 1 < MAX_RETRIES) {
          failedTransient = true;
          etag = undefined;
          continue;
        }
        throw new Error(mt("extensions.downloadFailed"));
      }
      if (total !== asset.size || digest !== asset.sha256) {
        await unlink(partPath).catch(() => {});
        if (resumed && attempt + 1 < MAX_RETRIES) {
          failedTransient = true;
          etag = undefined;
          continue;
        }
        throw new Error(mt("extensions.integrityFailed"));
      }
      signal.throwIfAborted();
      await atomicRenameWithRetry(partPath, finalPath);
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      progress?.(total, { bytesPerSec: Math.round((total - startBytes) / elapsedSec) });
      return;
    } catch (error) {
      lastError = error;
      if (signal.aborted) throw error;
      const msg = error instanceof Error ? error.message : "";
      if (msg === mt("extensions.integrityFailed")) throw error;
      failedTransient = true;
    } finally {
      await reader.cancel().catch(() => {});
      await file?.close().catch(() => {});
    }

    if (failedTransient && attempt + 1 < MAX_RETRIES) {
      await sleep(RETRY_DELAYS_MS[attempt] ?? 3000, signal);
      continue;
    }
    throw lastError ?? new Error(mt("extensions.downloadFailed"));
  }
}
