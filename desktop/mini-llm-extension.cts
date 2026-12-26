import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { lstat, readdir, rmdir, unlink } from "node:fs/promises";
import { cpus, freemem } from "node:os";
import { join } from "node:path";
import type { ExtensionAsset, MiniLlmManifest } from "./extension-catalog.cjs";

/**
 * GBNF grammars for constrained JSON output when the embedded llama.cpp server runs locally.
 * Guarantees valid structured answers for smart replies and yes/no classifiers without retries.
 */
export const gbnfGrammars = {
  yesNo: 'root ::= "JA" | "NEIN"',
  smartReplies: [
    'root ::= "{" ws "\\"replies\\"" ws ":" ws "[" ws string ("," ws string ("," ws string)?)? "]" ("," ws "\\"emoji\\"" ws ":" ws emoji)? ws "}"',
    'emoji ::= "\\"\\"" | string',
    'string ::= "\\"" ([^"\\\\\\x00-\\x1F] | "\\\\" (["\\\\/bfnrt] | "u" [0-9a-fA-F]{4}))* "\\""',
    'ws ::= [ \\t\\n\\r]*',
  ].join("\n"),
} as const;

export type MiniLlmStatus = {
  id: "mini-llm";
  available: boolean;
  supported: boolean;
  installed: boolean;
  version: string;
  size: number;
  running: boolean;
  lowMemory: boolean;
};

export type MiniLlmLifecycleConfig = {
  /** Unload the model after this many idle milliseconds (default 10 minutes). */
  idleUnloadMs?: number;
  /** Minimum free system RAM required before starting the embedded engine (default 1.5 GiB). */
  minFreeBytes?: number;
  /** Context window size for the embedded model (small models need only 1024-2048 tokens). */
  contextSize?: number;
};

const defaultIdleUnloadMs = 10 * 60_000;
const defaultMinFreeBytes = 1.5 * 1024 * 1024 * 1024;
const defaultContextSize = 2048;

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function verifyAsset(directory: string, asset: ExtensionAsset, stampCache?: Map<string, string>): Promise<boolean> {
  const path = join(directory, asset.name);
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size !== asset.size) {
      stampCache?.delete(path);
      return false;
    }
    const stamp = `${info.size}:${info.mtimeMs}`;
    if (stampCache?.get(path) === stamp) return true;
    const ok = await hashFile(path) === asset.sha256;
    if (ok) stampCache?.set(path, stamp);
    else stampCache?.delete(path);
    return ok;
  } catch {
    stampCache?.delete(path);
    return false;
  }
}

/**
 * macOS sandbox-exec profile for the embedded mini-LLM: reads only its own package directory,
 * writes nowhere, and denies all external network access (loopback control only when explicitly enabled).
 */
export function miniLlmMacProfile(directory: string, allowLoopback = false): string {
  if (/["\\\u0000-\u001f]/u.test(directory)) throw new Error("Invalid mini-llm directory");
  return [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    ...(allowLoopback ? ['(allow network-bind (local ip "127.0.0.1:*"))', '(allow network-inbound (local ip "127.0.0.1:*"))'] : []),
    "(deny file-write*)",
    '(allow file-write* (literal "/dev/null") (literal "/dev/dtracehelper"))',
    '(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))',
    `(allow file-read* (subpath "${directory}"))`,
  ].join("\n");
}

/**
 * Command-line arguments for an embedded llama.cpp server bound strictly to 127.0.0.1 with an
 * ephemeral auth token, small context window, and bounded CPU threads.
 */
export function buildMiniLlmServerArgs(opts: {
  modelPath: string;
  port: number;
  apiKey: string;
  contextSize?: number;
  threads?: number;
  embedding?: boolean;
}): string[] {
  const threads = Math.max(1, Math.min(8, Math.round(opts.threads ?? Math.max(1, Math.floor(cpus().length / 2)))));
  const ctx = Math.max(512, Math.min(8192, Math.round(opts.contextSize ?? defaultContextSize)));
  return [
    "-m", opts.modelPath,
    "--host", "127.0.0.1",
    "--port", String(opts.port),
    "--api-key", opts.apiKey,
    "-c", String(ctx),
    "-t", String(threads),
    "--no-webui",
    "--cache-reuse", "256",
    ...(opts.embedding ? ["--embedding"] : []),
  ];
}

/**
 * Manages the optional, signed embedded mini-LLM package (`llama.cpp` + small GGUF model).
 * Remains inert when no verified manifest is bundled in the extension catalog.
 * Verifies full SHA-256 on first start/install and uses stat-stamp caching afterwards so repeated
 * quick requests do not re-hash hundreds of megabytes.
 */
export class MiniLlmExtension {
  private readonly parent: string;
  private readonly path: string;
  private readonly verifiedStamps = new Map<string, string>();
  private verifiedOnce = false;
  private idleTimer?: NodeJS.Timeout;
  private lastUsedAt = 0;
  private onUnload?: () => void;
  private active = false;

  constructor(
    userData: string,
    private readonly manifest?: MiniLlmManifest,
    private readonly lifecycle: MiniLlmLifecycleConfig = {},
  ) {
    this.parent = join(userData, "extensions");
    this.path = manifest ? join(this.parent, `mini-llm-${manifest.version}`) : "";
  }

  private get freeBytes(): number {
    return freemem();
  }

  status(): MiniLlmStatus {
    const manifest = this.manifest;
    const supported = Boolean(manifest) && `${process.platform}-${process.arch}` === manifest!.platform;
    const minFree = this.lifecycle.minFreeBytes ?? defaultMinFreeBytes;
    return {
      id: "mini-llm",
      available: Boolean(manifest),
      supported,
      installed: supported && existsSync(this.path),
      version: manifest?.version ?? "",
      size: manifest ? manifest.runtime.size + manifest.model.size + (manifest.embeddingModel?.size ?? 0) : 0,
      running: this.active,
      lowMemory: this.freeBytes < minFree,
    };
  }

  canStart(): boolean {
    const s = this.status();
    return s.installed && !s.lowMemory;
  }

  async verified(forceFullHash = false): Promise<boolean> {
    if (!this.manifest || !this.status().installed) return false;
    try {
      const root = await lstat(this.path);
      if (!root.isDirectory() || root.isSymbolicLink()) return false;
      const entries = await readdir(this.path);
      const assets: ExtensionAsset[] = [
        ...this.manifest.files,
        this.manifest.model,
        ...(this.manifest.embeddingModel ? [this.manifest.embeddingModel] : []),
      ];
      const allowed = new Set(assets.map((asset) => asset.name));
      if (entries.some((name) => !allowed.has(name))) return false;
      const cache = forceFullHash || !this.verifiedOnce ? undefined : this.verifiedStamps;
      const required = [...this.manifest.files, this.manifest.model];
      const results = await Promise.all(required.map((asset) => verifyAsset(this.path, asset, cache)));
      const ok = results.every(Boolean);
      if (ok) this.verifiedOnce = true;
      return ok;
    } catch {
      return false;
    }
  }

  /** Marks the resident engine as used and arms/resets the idle-unload timer. */
  touch(onUnload?: () => void) {
    if (onUnload) this.onUnload = onUnload;
    this.active = true;
    this.lastUsedAt = Date.now();
    this.armIdleTimer();
  }

  markStopped() {
    this.active = false;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  idleMs(now = Date.now()): number {
    return this.active ? Math.max(0, now - this.lastUsedAt) : 0;
  }

  private armIdleTimer() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const delay = Math.max(5_000, this.lifecycle.idleUnloadMs ?? defaultIdleUnloadMs);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (!this.active) return;
      this.active = false;
      this.onUnload?.();
    }, delay);
    this.idleTimer.unref?.();
  }

  async uninstall(): Promise<void> {
    this.markStopped();
    this.verifiedStamps.clear();
    this.verifiedOnce = false;
    if (!existsSync(this.parent)) return;
    for (const entry of await readdir(this.parent, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^mini-llm-\d+\.\d+\.\d+$/u.test(entry.name)) continue;
      const dir = join(this.parent, entry.name);
      if ((await lstat(dir)).isSymbolicLink()) continue;
      for (const name of await readdir(dir)) {
        await unlink(join(dir, name)).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "ENOENT") throw err;
        });
      }
      await rmdir(dir).catch(() => {});
    }
  }
}
