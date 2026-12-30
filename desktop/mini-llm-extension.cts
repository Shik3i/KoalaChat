import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, rename, rmdir, unlink } from "node:fs/promises";
import { createServer } from "node:net";
import { cpus, freemem, setPriority } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HF_REDIRECT_ORIGINS, type ExtensionAsset, type MiniLlmManifest } from "./extension-catalog.cjs";
import { downloadAsset, type DownloadProgressHandler } from "./extension-download.cjs";

const extractArchive = promisify(execFile);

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
  wordSuggestions: 'root ::= [^\\r\\n]+',
  awayState: 'root ::= "{\\"state\\":\\"" ("away" | "back" | "none") "\\",\\"reason\\":\\"" ("toilette" | "essen" | "kaffee" | "telefon" | "tuer" | "rauchen" | "kurz" | "sonstiges") "\\"}"',
} as const;

export type GbnfGrammarId = keyof typeof gbnfGrammars;

export type MiniLlmStatus = {
  id: "mini-llm";
  available: boolean;
  supported: boolean;
  installed: boolean;
  version: string;
  size: number;
  running: boolean;
  lowMemory: boolean;
  modelName: string;
};

export type MiniLlmEndpoint = {
  baseUrl: string;
  apiKey: string;
  model: string;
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
const maxRestarts = 2;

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

async function freeLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = address && typeof address === "object" ? address.port : 0;
      probe.close(() => (port > 0 ? resolve(port) : reject(new Error("Could not allocate loopback port"))));
    });
  });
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
    "-c", String(ctx),
    "-t", String(threads),
    "--parallel", "1",
    "--no-webui",
    "--cache-reuse", "256",
    ...(opts.embedding ? ["--embedding"] : []),
  ];
}

/**
 * Manages the optional, signed embedded mini-LLM package (`llama.cpp` + small GGUF model).
 * Verifies full SHA-256 on first start/install and uses stat-stamp caching afterwards so repeated
 * quick requests do not re-hash >1 GiB of model weights.
 *
 * Security boundary:
 * - Binds strictly to 127.0.0.1 with an ephemeral random API key per process start.
 * - No Web UI (--no-webui), bounded threads, RAM guard, idle-unload timer, and clean termination on app exit.
 * - On macOS, additionally confined via `sandbox-exec` (no external network, no user-folder reads, no writes).
 */
export class MiniLlmExtension {
  private readonly parent: string;
  private readonly path: string;
  private readonly verifiedStamps = new Map<string, string>();
  private verifiedOnce = false;
  private installing = false;
  private starting?: Promise<MiniLlmEndpoint>;
  private child?: ChildProcess;
  private currentEndpoint?: MiniLlmEndpoint;
  private idleTimer?: NodeJS.Timeout;
  private lastUsedAt = 0;
  private crashes = 0;
  private onUnload?: () => void;
  private active = false;
  private startGeneration = 0;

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
      modelName: manifest?.model.name ?? "",
    };
  }

  endpoint(): MiniLlmEndpoint | undefined {
    return this.active ? this.currentEndpoint : undefined;
  }

  canStart(): boolean {
    const s = this.status();
    return s.installed && !s.lowMemory && this.crashes <= maxRestarts;
  }

  async install(signal: AbortSignal, progress?: DownloadProgressHandler): Promise<void> {
    const manifest = this.manifest;
    if (!manifest || !this.status().supported || this.installing) throw new Error("Mini-LLM package unavailable");
    this.installing = true;
    let staging: string | undefined;
    try {
      if (await this.verified()) return;
      await mkdir(this.parent, { recursive: true, mode: 0o700 });
      staging = await mkdtemp(join(this.parent, ".mini-llm-"));
      const archive = join(staging, manifest.runtime.name);
      await downloadAsset(manifest.runtime, manifest.runtime.url,
        "https://release-assets.githubusercontent.com", staging, signal, progress);
      if (manifest.platform === "darwin-arm64") {
        await extractArchive("/usr/bin/tar", ["-xzf", archive, "-C", staging, "--strip-components", "1",
          ...manifest.files.map(({ name }) => name)], { signal });
        await chmod(join(staging, "llama-server"), 0o755);
      } else {
        await extractArchive(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"),
          ["-xf", archive, "-C", staging, ...manifest.files.map(({ name }) => name)],
          { windowsHide: true, signal });
      }
      await unlink(archive);
      const runtimeOk = (await Promise.all(manifest.files.map((file) => verifyAsset(staging!, file)))).every(Boolean);
      if (!runtimeOk) throw new Error("Mini-LLM runtime integrity check failed");
      await downloadAsset(manifest.model, manifest.modelUrl, HF_REDIRECT_ORIGINS, staging, signal,
        (received, metrics) => progress?.(manifest.runtime.size + received, metrics));
      signal.throwIfAborted();
      if (existsSync(this.path)) await this.removeDir(this.path);
      await rename(staging, this.path);
      staging = undefined;
      this.verifiedStamps.clear();
      this.verifiedOnce = false;
      this.crashes = 0;
    } finally {
      this.installing = false;
      if (staging) await this.removeDir(staging).catch(() => {});
    }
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

  async start(): Promise<MiniLlmEndpoint> {
    if (this.active && this.currentEndpoint) {
      this.touch();
      return this.currentEndpoint;
    }
    if (this.starting) return this.starting;
    if (!this.manifest || !this.canStart()) throw new Error("Embedded mini-LLM cannot start");
    const generation = this.startGeneration;
    this.starting = (async () => {
      if (!await this.verified()) throw new Error("Mini-LLM integrity check failed");
      if (this.startGeneration !== generation) throw new Error("Embedded mini-LLM startup cancelled");
      const port = await freeLoopbackPort();
      if (this.startGeneration !== generation) throw new Error("Embedded mini-LLM startup cancelled");
      const apiKey = randomBytes(24).toString("base64url");
      const modelPath = join(this.path, this.manifest!.model.name);
      const serverArgs = buildMiniLlmServerArgs({
        modelPath,
        port,
        apiKey,
        contextSize: this.lifecycle.contextSize ?? defaultContextSize,
      });
      const windowsEnv: Record<string, string> = { LLAMA_API_KEY: apiKey };
      for (const key of ["SystemRoot", "SystemDrive", "windir", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP", "PATH"]) {
        const value = process.env[key];
        if (value !== undefined) windowsEnv[key] = value;
      }
      const child = this.manifest!.platform === "darwin-arm64"
        ? spawn("/usr/bin/nice", ["-n", "10", "/usr/bin/sandbox-exec", "-p", miniLlmMacProfile(this.path, true),
          join(this.path, "llama-server"), ...serverArgs],
        { cwd: this.path, stdio: "ignore", env: { PATH: "/usr/bin:/bin", LLAMA_API_KEY: apiKey } })
        : spawn(join(this.path, "llama-server.exe"), serverArgs,
        { cwd: this.path, windowsHide: true, stdio: "ignore", env: windowsEnv });
      if (this.manifest!.platform !== "darwin-arm64" && child.pid) {
        try { setPriority(child.pid, 10); } catch { /* best-effort below-normal priority */ }
      }
      this.child = child;
      let spawnError: Error | undefined;
      child.once("error", (err) => {
        spawnError = err;
        if (this.child === child) {
          this.child = undefined;
          this.crashes++;
          this.currentEndpoint = undefined;
          this.markStopped();
        }
      });
      child.once("exit", () => {
        if (this.child === child) {
          this.child = undefined;
          this.crashes++;
          this.currentEndpoint = undefined;
          this.markStopped();
        }
      });
      const baseUrl = `http://127.0.0.1:${port}/v1`;
      const deadline = Date.now() + 30_000;
      let healthy = false;
      while (Date.now() < deadline) {
        if (spawnError) throw new Error(`Embedded mini-LLM failed to start: ${spawnError.message}`);
        if (this.child !== child || this.startGeneration !== generation) {
          if (this.child === child) this.stop();
          throw new Error("Embedded mini-LLM exited during startup");
        }
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1_000) });
          if (res.ok) { healthy = true; break; }
        } catch { /* still warming up */ }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!healthy) {
        if (this.child === child) this.stop();
        throw new Error("Embedded mini-LLM startup timed out");
      }
      if (this.child !== child || this.startGeneration !== generation) {
        if (this.child === child) this.stop();
        throw new Error("Embedded mini-LLM exited during startup");
      }
      const endpoint: MiniLlmEndpoint = { baseUrl, apiKey, model: this.manifest!.model.name };
      this.currentEndpoint = endpoint;
      this.crashes = 0;
      this.touch(() => { this.stop(); });
      return endpoint;
    })().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  stop() {
    this.startGeneration++;
    const child = this.child;
    this.child = undefined;
    this.currentEndpoint = undefined;
    this.markStopped();
    if (child && !child.killed) {
      try { child.kill(); } catch { /* already exited */ }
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

  private async removeDir(dir: string) {
    if ((await lstat(dir)).isSymbolicLink()) throw new Error("Mini-LLM directory cannot be a symlink");
    for (const name of await readdir(dir)) {
      await unlink(join(dir, name)).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err;
      });
    }
    await rmdir(dir).catch(() => {});
  }

  async uninstall(): Promise<void> {
    const runningChild = this.child;
    this.stop();
    if (runningChild && runningChild.exitCode === null && runningChild.signalCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3_000);
        runningChild.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    }
    this.verifiedStamps.clear();
    this.verifiedOnce = false;
    this.crashes = 0;
    if (!existsSync(this.parent)) return;
    for (const entry of await readdir(this.parent, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^mini-llm-\d+\.\d+\.\d+$/u.test(entry.name)) continue;
      await this.removeDir(join(this.parent, entry.name));
    }
  }
}
