import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { createServer } from "node:net";
import { cpus, freemem, setPriority, totalmem } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { atomicRenameWithRetry } from "./atomic-write.cjs";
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
  actionItems: [
    'root ::= "{" ws "\\"items\\"" ws ":" ws "[" ws (item ("," ws item){0,7})? ws "]" ws "}"',
    'item ::= "{" ws "\\"task\\"" ws ":" ws string ("," ws "\\"due\\"" ws ":" ws string)? ws "}"',
    'string ::= "\\"" ([^"\\\\\\x00-\\x1F] | "\\\\" (["\\\\/bfnrt] | "u" [0-9a-fA-F]{4}))* "\\""',
    'ws ::= [ \\t\\n\\r]*',
  ].join("\n"),
  topicSummary: [
    'root ::= "{" ws "\\"points\\"" ws ":" ws "[" ws string ("," ws string ("," ws string)?)? ws "]" ws "}"',
    'string ::= "\\"" ([^"\\\\\\x00-\\x1F] | "\\\\" (["\\\\/bfnrt] | "u" [0-9a-fA-F]{4}))* "\\""',
    'ws ::= [ \\t\\n\\r]*',
  ].join("\n"),
  contactNote: [
    'root ::= "{" ws "\\"note\\"" ws ":" ws string ws "}"',
    'string ::= "\\"" ([^"\\\\\\x00-\\x1F] | "\\\\" (["\\\\/bfnrt] | "u" [0-9a-fA-F]{4}))* "\\""',
    'ws ::= [ \\t\\n\\r]*',
  ].join("\n"),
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
  embeddingRunning?: boolean;
  enabled?: boolean;
  lowMemory: boolean;
  crashLimited?: boolean;
  lastError?: string;
  modelName: string;
  backend?: "gpu" | "cpu";
  tier?: "eco" | "balanced" | "quality";
  hasEmbeddingModel?: boolean;
  embeddingInstalled?: boolean;
  embeddingSize?: number;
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
  gpuOffload?: boolean;
  flashAttention?: boolean;
  kvCacheQuant?: boolean;
}): string[] {
  const threads = Math.max(1, Math.min(8, Math.round(opts.threads ?? Math.max(1, Math.floor(cpus().length / 2)))));
  const ctx = Math.max(512, Math.min(8192, Math.round(opts.contextSize ?? defaultContextSize)));
  const args = [
    "-m", opts.modelPath,
    "--host", "127.0.0.1",
    "--port", String(opts.port),
    "-c", String(ctx),
    "-t", String(threads),
    "--parallel", "1",
    "--no-webui",
    ...(opts.embedding ? ["--embedding"] : ["--cache-reuse", "256", "--jinja"]),
    ...(opts.gpuOffload ? ["-ngl", "auto"] : []),
    ...(opts.flashAttention ? ["-fa", "on"] : []),
    ...(opts.kvCacheQuant && opts.flashAttention ? ["-ctk", "q8_0", "-ctv", "q8_0"] : []),
  ];
  return args;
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
function runtimeSupportsGpu(manifest: MiniLlmManifest): boolean {
  const withFlag = manifest as MiniLlmManifest & { supportsGpu?: boolean };
  if (typeof withFlag.supportsGpu === "boolean") return withFlag.supportsGpu;
  if (manifest.platform === "darwin-arm64") return true;
  return !/-cpu-/iu.test(manifest.runtime.name);
}

let cachedHasGpu: boolean | undefined;
async function detectLocalGpu(manifest: MiniLlmManifest): Promise<boolean> {
  if (!runtimeSupportsGpu(manifest)) return false;
  if (cachedHasGpu !== undefined) return cachedHasGpu;
  if (manifest.platform === "darwin-arm64") {
    cachedHasGpu = true;
    return true;
  }
  try {
    await extractArchive("nvidia-smi", ["--query-gpu=name", "--format=csv,noheader"], { timeout: 2_500, windowsHide: true });
    cachedHasGpu = true;
  } catch {
    cachedHasGpu = false;
  }
  return cachedHasGpu;
}

export class MiniLlmExtension {
  private readonly parent: string;
  private readonly path: string;
  private readonly verifiedStamps = new Map<string, string>();
  private verifiedOnce = false;
  private installing = false;
  private starting?: Promise<MiniLlmEndpoint>;
  private child?: ChildProcess;
  private currentEndpoint?: MiniLlmEndpoint;
  private embedStarting?: Promise<MiniLlmEndpoint>;
  private embedChild?: ChildProcess;
  private embedEndpoint?: MiniLlmEndpoint;
  private embedIdleTimer?: NodeJS.Timeout;
  private embedGeneration = 0;
  private activeBackend: "gpu" | "cpu" = "cpu";
  private idleTimer?: NodeJS.Timeout;
  private lastUsedAt = 0;
  private crashes = 0;
  private lastError = "";
  private lastStderr = "";
  private onUnload?: () => void;
  private onStatusChanged?: (status: MiniLlmStatus) => void;
  private active = false;
  private startGeneration = 0;

  setStatusListener(listener: ((status: MiniLlmStatus) => void) | undefined) {
    this.onStatusChanged = listener;
  }

  private emitStatus() {
    this.onStatusChanged?.(this.status());
  }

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
    const totalGb = totalmem() / (1024 ** 3);
    const canGpu = Boolean(manifest && runtimeSupportsGpu(manifest) && cachedHasGpu);
    const tier: "eco" | "balanced" | "quality" = canGpu && totalGb >= 15 ? "quality" : totalGb >= 7.5 ? "balanced" : "eco";
    const embeddingInstalled = Boolean(
      supported && manifest?.embeddingModel && existsSync(join(this.path, manifest.embeddingModel.name)),
    );
    return {
      id: "mini-llm",
      available: Boolean(manifest),
      supported,
      installed: supported && existsSync(this.path),
      version: manifest?.version ?? "",
      size: manifest ? manifest.runtime.size + manifest.model.size : 0,
      running: this.active,
      embeddingRunning: Boolean(this.embedEndpoint && this.embedChild && this.embedChild.exitCode === null && this.embedChild.signalCode === null),
      lowMemory: this.freeBytes < minFree,
      crashLimited: this.crashes > maxRestarts,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      modelName: manifest?.model.name ?? "",
      backend: this.activeBackend,
      tier,
      hasEmbeddingModel: Boolean(manifest?.embeddingModel),
      embeddingInstalled,
      embeddingSize: manifest?.embeddingModel?.size ?? 0,
    };
  }

  hasEmbeddingModelInstalled(): boolean {
    return Boolean(this.manifest?.embeddingModel && existsSync(join(this.path, this.manifest.embeddingModel.name)));
  }

  async installEmbeddingModel(signal: AbortSignal, progress?: DownloadProgressHandler): Promise<void> {
    const manifest = this.manifest;
    const emb = manifest?.embeddingModel;
    if (!manifest || !emb || !this.status().installed || this.installing) throw new Error("Embedding model unavailable");
    this.installing = true;
    const staging = join(this.parent, `.staging-mini-llm-emb-${manifest.version}`);
    let keepStaging = true;
    try {
      if (await verifyAsset(this.path, emb, this.verifiedStamps)) { keepStaging = false; return; }
      await mkdir(staging, { recursive: true, mode: 0o700 });
      await downloadAsset(emb, emb.url, HF_REDIRECT_ORIGINS, staging, signal, progress);
      signal.throwIfAborted();
      const stagedPath = join(staging, emb.name);
      if (!await verifyAsset(staging, emb)) {
        keepStaging = false;
        throw new Error("Embedding model integrity check failed");
      }
      await atomicRenameWithRetry(stagedPath, join(this.path, emb.name));
      this.verifiedStamps.delete(join(this.path, emb.name));
      keepStaging = false;
      this.emitStatus();
    } finally {
      this.installing = false;
      if (!keepStaging) await this.removeDir(staging).catch(() => {});
    }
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
    const staging = join(this.parent, `.staging-mini-llm-${manifest.version}`);
    let keepStaging = true;
    try {
      if (await this.verified()) { keepStaging = false; return; }
      await mkdir(this.parent, { recursive: true, mode: 0o700 });
      await mkdir(staging, { recursive: true, mode: 0o700 });
      const runtimeReady = (await Promise.all(manifest.files.map((file) => verifyAsset(staging, file)))).every(Boolean);
      if (!runtimeReady) {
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
        await unlink(archive).catch(() => {});
        const runtimeOk = (await Promise.all(manifest.files.map((file) => verifyAsset(staging, file)))).every(Boolean);
        if (!runtimeOk) {
          keepStaging = false;
          throw new Error("Mini-LLM runtime integrity check failed");
        }
      }
      await downloadAsset(manifest.model, manifest.modelUrl, HF_REDIRECT_ORIGINS, staging, signal,
        (received, metrics) => progress?.(manifest.runtime.size + received, metrics));
      signal.throwIfAborted();
      const backup = existsSync(this.path) ? `${this.path}.bak-${process.pid}` : undefined;
      if (backup) {
        await this.removeDir(backup).catch(() => {});
        await atomicRenameWithRetry(this.path, backup);
      }
      try {
        await atomicRenameWithRetry(staging, this.path);
        keepStaging = false;
        this.verifiedStamps.clear();
        this.verifiedOnce = false;
        this.crashes = 0;
        this.lastError = "";
      } catch (err) {
        if (backup && existsSync(backup) && !existsSync(this.path)) {
          await atomicRenameWithRetry(backup, this.path).catch(() => {});
        }
        throw err;
      } finally {
        if (backup && existsSync(backup)) await this.removeDir(backup).catch(() => {});
      }
    } finally {
      this.installing = false;
      if (!keepStaging) await this.removeDir(staging).catch(() => {});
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
        ...(this.manifest.models ?? []).map((opt) => opt.model),
        ...(this.manifest.embeddingModel ? [this.manifest.embeddingModel] : []),
      ];
      const benignOsFiles = new Set(["desktop.ini", "Thumbs.db", ".DS_Store"]);
      const allowed = new Set(assets.map((asset) => asset.name));
      if (entries.some((name) => !allowed.has(name) && !benignOsFiles.has(name))) return false;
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

  async start(explicitUserStart = false): Promise<MiniLlmEndpoint> {
    if (this.active && this.currentEndpoint) {
      this.touch();
      return this.currentEndpoint;
    }
    if (this.starting) return this.starting;
    if (explicitUserStart) {
      this.crashes = 0;
      this.lastError = "";
    }
    if (!this.canStart()) {
      if (!this.manifest || !this.status().installed) {
        throw new Error("Embedded mini-LLM is not installed");
      }
      if (this.status().lowMemory) {
        const freeMb = Math.round(this.freeBytes / (1024 * 1024));
        const needMb = Math.round((this.lifecycle.minFreeBytes ?? defaultMinFreeBytes) / (1024 * 1024));
        const msg = `Not enough free RAM to start Mini-LLM (${freeMb} MiB free, ${needMb} MiB required)`;
        this.lastError = msg;
        this.emitStatus();
        throw new Error(msg);
      }
      if (this.crashes > maxRestarts) {
        const msg = "Embedded mini-LLM paused after repeated startup errors; click Start to retry";
        this.lastError = msg;
        this.emitStatus();
        throw new Error(msg);
      }
      throw new Error("Embedded mini-LLM cannot start right now");
    }
    const generation = this.startGeneration;
    this.starting = (async () => {
      if (!await this.verified()) {
        this.lastError = "Mini-LLM integrity check failed";
        this.emitStatus();
        throw new Error(this.lastError);
      }
      if (this.startGeneration !== generation) throw new Error("Embedded mini-LLM startup cancelled");
      const totalGb = totalmem() / (1024 ** 3);
      const hasGpu = await detectLocalGpu(this.manifest!);
      const ctxSize = this.lifecycle.contextSize ?? (hasGpu && totalGb >= 15 ? 4096 : totalGb >= 7.5 ? 2048 : 1024);
      const modelPath = join(this.path, this.manifest!.model.name);
      const attemptStart = async (useGpu: boolean): Promise<MiniLlmEndpoint> => {
        const port = await freeLoopbackPort();
        if (this.startGeneration !== generation) throw new Error("Embedded mini-LLM startup cancelled");
        const apiKey = randomBytes(24).toString("base64url");
        const serverArgs = buildMiniLlmServerArgs({
          modelPath,
          port,
          apiKey,
          contextSize: ctxSize,
          gpuOffload: useGpu,
          flashAttention: useGpu,
          kvCacheQuant: useGpu,
        });
        const windowsEnv: Record<string, string> = { LLAMA_API_KEY: apiKey };
        for (const key of ["SystemRoot", "SystemDrive", "windir", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP", "PATH"]) {
          const value = process.env[key];
          if (value !== undefined) windowsEnv[key] = value;
        }
        this.lastStderr = "";
        const child = this.manifest!.platform === "darwin-arm64"
          ? spawn("/usr/bin/nice", ["-n", "10", "/usr/bin/sandbox-exec", "-p", miniLlmMacProfile(this.path, true),
            join(this.path, "llama-server"), ...serverArgs],
          { cwd: this.path, stdio: ["ignore", "ignore", "pipe"], env: { PATH: "/usr/bin:/bin", LLAMA_API_KEY: apiKey } })
          : spawn(join(this.path, "llama-server.exe"), serverArgs,
          { cwd: this.path, windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env: windowsEnv });
        child.stderr?.on("data", (chunk: Buffer) => {
          const next = this.lastStderr + chunk.toString("utf8");
          this.lastStderr = next.length > 4096 ? next.slice(-4096) : next;
        });
        child.stderr?.on("error", () => {});
        if (this.manifest!.platform !== "darwin-arm64" && child.pid) {
          try { setPriority(child.pid, 10); } catch { /* best-effort below-normal priority */ }
        }
        this.child = child;
        let spawnError: Error | undefined;
        let exitedEarly = false;
        child.once("error", (err) => {
          spawnError = err;
          if (this.child === child) {
            this.child = undefined;
            this.currentEndpoint = undefined;
            this.markStopped();
            this.emitStatus();
          }
        });
        child.once("exit", () => {
          exitedEarly = true;
          if (this.child === child) {
            this.child = undefined;
            this.currentEndpoint = undefined;
            this.markStopped();
            this.emitStatus();
          }
        });
        const baseUrl = `http://127.0.0.1:${port}/v1`;
        const deadline = Date.now() + 30_000;
        let healthy = false;
        while (Date.now() < deadline) {
          if (spawnError) throw new Error(`Embedded mini-LLM failed to start: ${spawnError.message}`);
          if (exitedEarly || this.child !== child || this.startGeneration !== generation) {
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
        this.activeBackend = useGpu ? "gpu" : "cpu";
        return { baseUrl, apiKey, model: this.manifest!.model.name };
      };
      let endpoint: MiniLlmEndpoint;
      try {
        endpoint = await attemptStart(hasGpu);
      } catch (err) {
        if (this.startGeneration !== generation) throw err;
        if (!hasGpu) {
          this.crashes++;
          this.lastError = (err instanceof Error ? err.message : String(err)) + (this.lastStderr ? ` (${this.lastStderr.slice(-240).trim()})` : "");
          this.emitStatus();
          throw new Error(this.lastError);
        }
        // CPU-only builds or drivers rejecting -ngl/-fa fall back cleanly to safe CPU mode.
        cachedHasGpu = false;
        try {
          endpoint = await attemptStart(false);
        } catch (cpuErr) {
          if (this.startGeneration !== generation) throw cpuErr;
          this.crashes++;
          this.lastError = (cpuErr instanceof Error ? cpuErr.message : String(cpuErr)) + (this.lastStderr ? ` (${this.lastStderr.slice(-240).trim()})` : "");
          this.emitStatus();
          throw new Error(this.lastError);
        }
      }
      this.currentEndpoint = endpoint;
      this.crashes = 0;
      this.lastError = "";
      this.touch(() => { this.stopChat(); });
      this.emitStatus();
      return endpoint;
    })().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  touchEmbedding() {
    if (!this.embedEndpoint || !this.embedChild) return;
    if (this.embedIdleTimer) clearTimeout(this.embedIdleTimer);
    const delay = Math.max(5_000, this.lifecycle.idleUnloadMs ?? defaultIdleUnloadMs);
    this.embedIdleTimer = setTimeout(() => {
      this.embedIdleTimer = undefined;
      this.stopEmbedding();
    }, delay);
    this.embedIdleTimer.unref?.();
  }

  stopEmbedding() {
    this.embedGeneration++;
    if (this.embedIdleTimer) { clearTimeout(this.embedIdleTimer); this.embedIdleTimer = undefined; }
    const embedChild = this.embedChild;
    this.embedChild = undefined;
    this.embedEndpoint = undefined;
    if (embedChild && embedChild.exitCode === null && embedChild.signalCode === null) {
      try { embedChild.kill(); } catch { /* already exited */ }
    }
    this.emitStatus();
  }

  async startEmbedding(): Promise<MiniLlmEndpoint> {
    if (this.embedEndpoint && this.embedChild && this.embedChild.exitCode === null && this.embedChild.signalCode === null) {
      this.touchEmbedding();
      return this.embedEndpoint;
    }
    if (this.embedStarting) return this.embedStarting;
    const emb = this.manifest?.embeddingModel;
    if (!this.manifest || !emb || !this.status().installed) throw new Error("Embedded embedding model unavailable");
    if (this.freeBytes < (this.lifecycle.minFreeBytes ?? defaultMinFreeBytes)) {
      throw new Error("Insufficient free RAM to start embedded embedding server");
    }
    const gen = this.embedGeneration;
    this.embedStarting = (async () => {
      if (!await verifyAsset(this.path, emb, this.verifiedStamps)) throw new Error("Embedding model integrity check failed");
      if (this.embedGeneration !== gen) throw new Error("Embedded embedding startup cancelled");
      const port = await freeLoopbackPort();
      if (this.embedGeneration !== gen) throw new Error("Embedded embedding startup cancelled");
      const apiKey = randomBytes(24).toString("base64url");
      const serverArgs = buildMiniLlmServerArgs({
        modelPath: join(this.path, emb.name),
        port,
        apiKey,
        contextSize: 1024,
        embedding: true,
        kvCacheQuant: false,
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
        try { setPriority(child.pid, 10); } catch { /* best-effort */ }
      }
      this.embedChild = child;
      let spawnError: Error | undefined;
      child.once("error", (err) => {
        spawnError = err;
        if (this.embedChild === child) {
          this.embedChild = undefined;
          this.embedEndpoint = undefined;
          this.emitStatus();
        }
      });
      child.once("exit", () => {
        if (this.embedChild === child) {
          this.embedChild = undefined;
          this.embedEndpoint = undefined;
          this.emitStatus();
        }
      });
      const deadline = Date.now() + 30_000;
      let healthy = false;
      while (Date.now() < deadline) {
        if (spawnError) throw new Error(`Embedded embedding server failed to start: ${spawnError.message}`);
        if (this.embedChild !== child || this.embedGeneration !== gen) {
          if (this.embedChild === child) this.stopEmbedding();
          throw new Error("Embedded embedding server exited");
        }
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1_000) });
          if (res.ok) { healthy = true; break; }
        } catch { /* warming up */ }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!healthy || this.embedChild !== child || this.embedGeneration !== gen) {
        if (this.embedChild === child) this.stopEmbedding();
        throw new Error("Embedded embedding server timed out");
      }
      const ep: MiniLlmEndpoint = { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey, model: emb.name };
      this.embedEndpoint = ep;
      this.touchEmbedding();
      this.emitStatus();
      return ep;
    })().finally(() => {
      this.embedStarting = undefined;
    });
    return this.embedStarting;
  }

  /** Stops only the chat model server, keeping an active embedding server alive. */
  stopChat() {
    this.startGeneration++;
    const child = this.child;
    this.child = undefined;
    this.currentEndpoint = undefined;
    this.markStopped();
    if (child && child.exitCode === null && child.signalCode === null) {
      try { child.kill(); } catch { /* already exited */ }
    }
    this.emitStatus();
  }

  stop() {
    this.stopChat();
    this.stopEmbedding();
    this.emitStatus();
  }

  /** Stops both servers and waits briefly for child processes to exit (for safe upgrades). */
  async stopAndWait(timeoutMs = 3_000): Promise<void> {
    const runningChild = this.child;
    const runningEmbed = this.embedChild;
    this.stop();
    const waitExit = (proc?: ChildProcess) => {
      if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        proc.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    };
    await Promise.all([waitExit(runningChild), waitExit(runningEmbed)]);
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
    const runningEmbed = this.embedChild;
    this.stop();
    const waitExit = (proc?: ChildProcess) => {
      if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3_000);
        proc.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    };
    await Promise.all([waitExit(runningChild), waitExit(runningEmbed)]);
    this.verifiedStamps.clear();
    this.verifiedOnce = false;
    this.crashes = 0;
    if (!existsSync(this.parent)) return;
    for (const entry of await readdir(this.parent, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!/^(mini-llm-\d+\.\d+\.\d+|\.staging-mini-llm(-emb)?-\d+\.\d+\.\d+)$/u.test(entry.name)) continue;
      await this.removeDir(join(this.parent, entry.name));
    }
  }
}
