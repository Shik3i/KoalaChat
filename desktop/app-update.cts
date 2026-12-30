import { createHash } from "node:crypto";
import { httpFetch } from "./http-client.cjs";
import { mkdir, open, readdir, rm } from "node:fs/promises";
import { atomicRenameWithRetry } from "./atomic-write.cjs";
import { join } from "node:path";
import { compareSemver, verifySignedUpdateManifest, type TrustedUpdateKeys } from "./updater.cjs";

/**
 * Finds the newest published release on GitHub and fetches its archive. Nothing from the release is
 * trusted before the Ed25519 signature of its manifest and the SHA-512 of the archive check out.
 */

export const releaseFeed = "https://api.github.com/repos/Shik3i/KoalaChat/releases?per_page=30";
export const releaseDownloads = "https://github.com/Shik3i/KoalaChat/releases/download/";
export const releasePage = (version: string) => `https://github.com/Shik3i/KoalaChat/releases/tag/v${version}`;

export type UpdateState = {
  phase: "unsupported" | "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error";
  current: string;
  version?: string;
  percent?: number;
  /** False where the app cannot replace itself; the release page is offered instead. */
  canInstall: boolean;
  failed?: "check" | "download";
};

type Options = {
  current: string;
  keys: TrustedUpdateKeys;
  directory: string;
  canInstall: boolean;
  manifestName?: string;
  fetch?: typeof fetch;
  onState?(state: UpdateState): void;
};

const defaultManifestName = "latest-manifest.json";
export function manifestAssetName(platform = process.platform, arch = process.arch): string {
  return platform === "win32" && arch === "x64" ? defaultManifestName : `latest-manifest-${platform}-${arch}.json`;
}
const headers = { "user-agent": "KoalaChat-Updater" };
const archiveLimit = 1024 * 1024 * 1024;
const requestTimeout = 20_000;
const stallTimeout = 60_000;
const allowedUpdateOrigins = new Set([
  "https://api.github.com",
  "https://github.com",
  "https://objects.githubusercontent.com",
  "https://release-assets.githubusercontent.com",
]);

export function createAppUpdater(options: Options) {
  const request: typeof fetch = options.fetch ?? ((input, init) => httpFetch(input as string | URL, {
    method: init?.method,
    headers: init?.headers as Record<string, string> | undefined,
    body: typeof init?.body === "string" ? init.body : undefined,
    signal: init?.signal ?? undefined,
    redirect: init?.redirect === "manual" ? "manual" : "error",
  }));
  const base = { current: options.current, canInstall: options.canInstall };
  let state: UpdateState = { ...base, phase: "idle" };
  let found: { version: string; url: string; sha512: string } | undefined;
  let archive: string | undefined;
  let checking: Promise<UpdateState> | undefined;
  let downloading: Promise<string> | undefined;

  const publish = (next: Omit<UpdateState, "canInstall" | "current">) => {
    state = { ...base, ...next };
    options.onState?.(state);
    return state;
  };

  const get = async (url: string, signal: AbortSignal, accept: string) => {
    let target = new URL(url);
    for (let hop = 0; hop < 5; hop++) {
      if (target.protocol !== "https:" || target.username || target.password || !allowedUpdateOrigins.has(target.origin)) {
        throw new Error("Blocked update redirect");
      }
      const response = await request(target.href, { headers: { ...headers, accept }, signal, redirect: "manual" });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => {});
        const location = response.headers.get("location");
        if (!location || hop === 4) throw new Error(`Update request failed (${response.status})`);
        target = new URL(location, target);
        continue;
      }
      if (!response.ok || (response.url && !response.url.startsWith("https:"))) throw new Error(`Update request failed (${response.status})`);
      return response;
    }
    throw new Error("Update request failed (too many redirects)");
  };

  async function find() {
    const preferredManifest = options.manifestName ?? manifestAssetName();
    const releases = await (await get(releaseFeed, AbortSignal.timeout(requestTimeout), "application/vnd.github+json")).json() as unknown;
    if (!Array.isArray(releases)) throw new Error("Invalid release list");
    let newest: { version: string; manifest: string } | undefined;
    for (const release of releases as Array<Record<string, unknown>>) {
      const version = /^v(\d{1,6}\.\d{1,6}\.\d{1,6})$/u.exec(String(release?.tag_name))?.[1];
      if (!version || release.draft === true || !Array.isArray(release.assets)) continue;
      const assets = release.assets as Array<Record<string, unknown>>;
      const findAsset = (name: string) => assets.find((asset) => asset?.name === name)?.browser_download_url;
      // When self-install is unavailable, fall back to the default manifest so the user can still open the release page.
      const manifest = findAsset(preferredManifest) ?? (!options.canInstall && preferredManifest !== defaultManifestName ? findAsset(defaultManifestName) : undefined);
      if (typeof manifest !== "string" || !manifest.startsWith(releaseDownloads)) continue;
      if (!newest || compareSemver(version, newest.version) > 0) newest = { version, manifest };
    }
    if (!newest || compareSemver(newest.version, options.current) <= 0) return;
    const manifestResponse = await get(newest.manifest, AbortSignal.timeout(requestTimeout), "application/octet-stream");
    let json = "";
    if (manifestResponse.body) {
      const reader = manifestResponse.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          totalBytes += value.byteLength;
          if (totalBytes > 16_384) {
            await reader.cancel().catch(() => {});
            throw new Error("Manifest too large");
          }
          chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => {}); }
      json = Buffer.concat(chunks).toString("utf8");
    }
    const manifest = verifySignedUpdateManifest(json, options.keys, options.current, Date.now(), {
      platform: process.platform,
      arch: process.arch,
    });
    if (manifest.version !== newest.version || !manifest.url.startsWith(releaseDownloads)) {
      throw new Error("Update manifest does not belong to this release");
    }
    return { version: manifest.version, url: manifest.url, sha512: manifest.sha512 };
  }

  function check(): Promise<UpdateState> {
    if (downloading || state.phase === "ready") return Promise.resolve(state);
    return checking ??= (async () => {
      publish({ phase: "checking" });
      try {
        found = await find();
        return publish(found ? { phase: "available", version: found.version } : { phase: "current" });
      } catch (error) {
        console.warn("Update check failed", error instanceof Error ? error.message : error);
        return publish({ phase: "error", failed: "check" });
      } finally {
        checking = undefined;
      }
    })();
  }

  async function fetchArchive(target: NonNullable<typeof found>) {
    const file = join(options.directory, `KoalaChat-${target.version}.zip`);
    const partial = file + ".part";
    const abort = new AbortController();
    let lastActivity = Date.now();
    const stallTimer = setInterval(() => {
      if (Date.now() - lastActivity >= stallTimeout) abort.abort();
    }, 1_000);
    try {
      await mkdir(options.directory, { recursive: true });
      await clear();
      publish({ phase: "downloading", version: target.version, percent: 0 });
      const response = await get(target.url, abort.signal, "application/octet-stream");
      const total = Number(response.headers.get("content-length")) || 0;
      if (!response.body || total > archiveLimit) throw new Error("Invalid update archive");
      const hash = createHash("sha512");
      const handle = await open(partial, "wx", 0o600);
      try {
        let received = 0;
        let shown = 0;
        const pending: Uint8Array[] = [];
        let pendingBytes = 0;
        const flushPending = async () => {
          if (!pendingBytes) return;
          await handle.write(Buffer.concat(pending, pendingBytes));
          pending.length = 0;
          pendingBytes = 0;
        };
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          lastActivity = Date.now();
          received += chunk.byteLength;
          if (received > archiveLimit) throw new Error("Update archive too large");
          hash.update(chunk);
          pending.push(chunk);
          pendingBytes += chunk.byteLength;
          if (pendingBytes >= 256 * 1024) await flushPending();
          const percent = total ? Math.min(99, Math.floor(received * 100 / total)) : 0;
          if (percent !== shown) publish({ phase: "downloading", version: target.version, percent: shown = percent });
        }
        await flushPending();
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (hash.digest("hex") !== target.sha512) throw new Error("Update checksum mismatch");
      await atomicRenameWithRetry(partial, file);
      archive = file;
      publish({ phase: "ready", version: target.version });
      return file;
    } catch (error) {
      await rm(partial, { force: true }).catch(() => {});
      console.warn("Update download failed", error instanceof Error ? error.message : error);
      publish({ phase: "error", failed: "download", version: target.version });
      throw error;
    } finally {
      clearInterval(stallTimer);
    }
  }

  /** Removes archives of earlier updates; the helper copy may still be running and then stays. */
  async function clear() {
    for (const name of await readdir(options.directory).catch(() => [] as string[])) {
      if (/\.(?:zip|part|exe)$/u.test(name)) await rm(join(options.directory, name), { force: true }).catch(() => {});
    }
  }

  function download(): Promise<string> {
    if (archive && state.phase === "ready") return Promise.resolve(archive);
    const target = found;
    if (!target) return Promise.reject(new Error("No update available"));
    return downloading ??= fetchArchive(target).finally(() => { downloading = undefined; });
  }

  return { state: () => state, check, download, clear, pendingSha512: () => found?.sha512 };
}
