/**
 * Persistent local `whisper-server.exe` / `whisper-server` controller (#99).
 * Loads the model EXACTLY ONCE per call on a random 127.0.0.1 loopback port, enforces single-flight
 * inference (coalescing stale queued requests per speaker is handled by the streaming loop),
 * and terminates cleanly on call hangup, lock, or app quit.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

export type WhisperServerStartOptions = {
  binaryPath: string;
  /** Optional verified CPU-only binary path used for automatic fallback when GPU init fails. */
  cpuBinaryPath?: string;
  modelPath: string;
  language: string;
  threads?: number;
  useGpu?: boolean;
  greedy?: boolean;
  /** Optional verified Silero VAD model path for server-side voice activity detection. */
  vadModelPath?: string;
  /** Logical caller holding this server alive (`"call"` or `"dictation"`). */
  owner?: string;
  idleUnloadMs?: number;
  startupTimeoutMs?: number;
};

export type WhisperVerboseWord = { word: string; start: number; end: number };
export type WhisperVerboseSegment = { start: number; end: number; text: string; avg_logprob?: number; words?: WhisperVerboseWord[] };
export type WhisperVerboseResponse = { text?: string; segments?: WhisperVerboseSegment[] };

const allowedEnv = Object.fromEntries(
  ["SystemRoot", "SystemDrive", "windir", "TEMP", "TMP"].map((k) => [k, process.env[k]]).filter(([, v]) => v !== undefined),
);

function sanitizePrompt(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f\x7f]+/gu, " ").replace(/\s+/gu, " ").trim();
  return cleaned ? cleaned.slice(-200) : undefined;
}

async function pickLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Could not allocate loopback port"));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

export class PersistentWhisperServer {
  private child?: ChildProcess;
  private port?: number;
  private modelLoaded = "";
  private langLoaded = "";
  private gpuLoaded = false;
  private greedyLoaded = false;
  private vadLoaded = "";
  private binaryLoaded = "";
  private reportedBackend: "gpu" | "cpu" = "cpu";
  private readonly leases = new Set<string>();
  private idleTimer?: ReturnType<typeof setTimeout>;
  private idleUnloadMs = 5 * 60_000;
  private loadCount = 0;
  private startGeneration = 0;
  private inferChain: Promise<unknown> = Promise.resolve();
  private lifecycleChain: Promise<void> = Promise.resolve();
  private lastStderr = "";

  private touchIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.idleUnloadMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      void this.stop();
    }, this.idleUnloadMs);
    this.idleTimer.unref?.();
  }

  get isRunning(): boolean {
    return Boolean(this.child && this.port && this.child.exitCode === null && this.child.signalCode === null);
  }

  get modelLoadCount(): number {
    return this.loadCount;
  }

  get activeModel(): string {
    return this.modelLoaded;
  }

  get activeBackend(): "gpu" | "cpu" {
    return this.reportedBackend;
  }

  get lastErrorOutput(): string {
    return this.lastStderr;
  }

  /** Releases a logical owner lease; returns true if the server stopped because no leases remain. */
  async releaseLease(owner?: string): Promise<boolean> {
    if (owner) this.leases.delete(owner);
    else this.leases.clear();
    if (this.leases.size > 0) return false;
    await this.stop();
    return true;
  }

  private async spawnAttempt(
    binaryPath: string,
    opts: WhisperServerStartOptions,
    lang: string,
    useGpu: boolean,
    flashAttn: boolean,
    vadModelPath: string,
    greedy: boolean,
    gen: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const port = await pickLoopbackPort();
    const threads = Math.max(1, Math.min(16, Math.trunc(opts.threads ?? 4)));
    const args = [
      "-m", opts.modelPath,
      "-t", String(threads),
      "-l", lang,
      "--host", "127.0.0.1",
      "--port", String(port),
      "--no-speech-thold", "0.6",
      "--entropy-thold", "2.4",
      "--logprob-thold", "-1.0",
      "-sns",
      ...(greedy ? ["-bo", "1", "-bs", "1"] : []),
      ...(vadModelPath ? ["--vad", "-vm", vadModelPath, "-vt", "0.35", "-vspd", "120", "-vsd", "600", "-vp", "360"] : []),
      ...(useGpu ? (flashAttn ? ["--flash-attn"] : ["--no-flash-attn"]) : ["-ng"]),
    ];

    this.lastStderr = "";
    const child = spawn(binaryPath, args, {
      cwd: join(binaryPath, ".."),
      env: allowedEnv,
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    // Drain stderr continuously into a bounded tail buffer so Windows pipe fills never deadlock the server.
    child.stderr?.on("data", (chunk: Buffer) => {
      const next = this.lastStderr + chunk.toString("utf8");
      this.lastStderr = next.length > 4096 ? next.slice(-4096) : next;
    });
    child.stderr?.on("error", () => {});
    this.child = child;
    this.port = port;
    this.binaryLoaded = binaryPath;
    this.modelLoaded = opts.modelPath;
    this.langLoaded = lang;
    this.gpuLoaded = useGpu;
    this.greedyLoaded = greedy;
    this.vadLoaded = vadModelPath;

    let spawnError: Error | undefined;
    let exited = false;
    child.once("error", (err) => { spawnError = err; });
    child.once("exit", () => {
      exited = true;
      if (this.child === child) {
        this.child = undefined;
        this.port = undefined;
      }
    });

    const deadline = Date.now() + (opts.startupTimeoutMs ?? 30_000);
    while (Date.now() < deadline) {
      if (gen !== this.startGeneration || signal?.aborted) {
        await this.stopInner();
        throw new Error("whisper-server startup aborted");
      }
      if (spawnError) { await this.stopInner(); return false; }
      if (exited) { await this.stopInner(); return false; }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(800) });
        if (res.ok || res.status === 405) {
          // Verify actual GPU usage from whisper-server's stderr banner instead of blindly trusting requested flag.
          const sawGpu = /using\s+(?:cuda|metal|vulkan|gpu)|CUDA\d*\s*:|offload(?:ed|ing)\s+\d+\/\d+/iu.test(this.lastStderr);
          this.reportedBackend = useGpu && (sawGpu || !/cpu\s+backend\s+only|falling\s+back\s+to\s+cpu/iu.test(this.lastStderr)) ? "gpu" : "cpu";
          this.loadCount += 1;
          this.touchIdle();
          return true;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    await this.stopInner();
    return false;
  }

  async start(opts: WhisperServerStartOptions, signal?: AbortSignal): Promise<void> {
    const next = this.lifecycleChain.then(() => this.startInner(opts, signal));
    this.lifecycleChain = next.catch(() => {});
    return next;
  }

  private async startInner(opts: WhisperServerStartOptions, signal?: AbortSignal): Promise<void> {
    if (!existsSync(opts.binaryPath)) throw new Error("whisper-server binary not found");
    if (!existsSync(opts.modelPath)) throw new Error("Whisper model file not found");
    const lang = ["de", "en", "auto"].includes((opts.language || "").toLowerCase()) ? opts.language.toLowerCase() : "de";
    const wantGpu = opts.useGpu === true;
    const greedy = opts.greedy === true;
    const vadPath = opts.vadModelPath && existsSync(opts.vadModelPath) ? opts.vadModelPath : "";
    this.idleUnloadMs = opts.idleUnloadMs ?? 5 * 60_000;
    if (opts.owner) this.leases.add(opts.owner);
    // Keep a live call server warm without restarting just for a greedy mismatch during short dictation.
    const sameCore = this.isRunning && this.binaryLoaded === opts.binaryPath &&
      this.modelLoaded === opts.modelPath && this.langLoaded === lang && this.gpuLoaded === wantGpu;
    if (sameCore && (this.greedyLoaded === greedy && this.vadLoaded === vadPath || (this.leases.has("call") && opts.owner === "dictation"))) {
      this.touchIdle();
      return;
    }
    await this.stopInner();
    if (opts.owner) this.leases.add(opts.owner);

    const gen = ++this.startGeneration;
    const attempts: Array<{ binary: string; gpu: boolean; fa: boolean; vad: string }> = [];
    const cpuBin = opts.cpuBinaryPath && existsSync(opts.cpuBinaryPath) ? opts.cpuBinaryPath : opts.binaryPath;
    if (wantGpu) {
      attempts.push({ binary: opts.binaryPath, gpu: true, fa: true, vad: vadPath });
      attempts.push({ binary: opts.binaryPath, gpu: true, fa: false, vad: vadPath });
      if (vadPath) attempts.push({ binary: opts.binaryPath, gpu: true, fa: false, vad: "" });
    }
    attempts.push({ binary: cpuBin, gpu: false, fa: false, vad: vadPath });
    if (vadPath) attempts.push({ binary: cpuBin, gpu: false, fa: false, vad: "" });

    for (const attempt of attempts) {
      const ok = await this.spawnAttempt(attempt.binary, opts, lang, attempt.gpu, attempt.fa, attempt.vad, greedy, gen, signal);
      if (ok) return;
      if (gen !== this.startGeneration || signal?.aborted) throw new Error("whisper-server startup aborted");
    }
    throw new Error("whisper-server exited during startup");
  }

  async infer(wavBytes: Uint8Array, options: { language: string; prompt?: string; signal?: AbortSignal }): Promise<WhisperVerboseResponse> {
    if (!this.isRunning || !this.port) throw new Error("whisper-server is not running");
    const run = async (): Promise<WhisperVerboseResponse> => {
      if (options.signal?.aborted) throw new Error("whisper-server inference aborted");
      if (!this.isRunning || !this.port) throw new Error("whisper-server is not running");
      this.touchIdle();
      const form = new FormData();
      form.append("file", new Blob([wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength) as ArrayBuffer], { type: "audio/wav" }), "chunk.wav");
      form.append("response_format", "verbose_json");
      const lang = ["de", "en", "auto"].includes((options.language || "").toLowerCase()) ? options.language.toLowerCase() : "de";
      form.append("language", lang);
      form.append("temperature", "0.0");
      const cleanPrompt = sanitizePrompt(options.prompt);
      if (cleanPrompt) form.append("prompt", cleanPrompt);

      const signal = options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(30_000)])
        : AbortSignal.timeout(30_000);
      const response = await fetch(`http://127.0.0.1:${this.port}/inference`, {
        method: "POST",
        body: form,
        signal,
      });
      if (!response.ok) throw new Error(`whisper-server inference failed (${response.status})`);
      const data: unknown = await response.json();
      if (!data || typeof data !== "object") throw new Error("whisper-server returned invalid JSON");
      const rec = data as { text?: unknown; segments?: unknown };
      return {
        text: typeof rec.text === "string" ? rec.text : undefined,
        segments: Array.isArray(rec.segments) ? (rec.segments as WhisperVerboseSegment[]) : undefined,
      };
    };
    // Enforce strict single-flight inference so parallel speaker tracks never saturate CPU/GPU simultaneously.
    const next = this.inferChain.then(run, run);
    this.inferChain = next.catch(() => {});
    return next;
  }

  async stop(): Promise<void> {
    const next = this.lifecycleChain.then(() => this.stopInner());
    this.lifecycleChain = next.catch(() => {});
    return next;
  }

  private async stopInner(): Promise<void> {
    this.startGeneration += 1;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    const child = this.child;
    this.child = undefined;
    this.port = undefined;
    this.modelLoaded = "";
    this.langLoaded = "";
    this.gpuLoaded = false;
    this.greedyLoaded = false;
    this.vadLoaded = "";
    this.binaryLoaded = "";
    this.reportedBackend = "cpu";
    if (!child || (child.exitCode !== null || child.signalCode !== null)) return;
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
        resolve();
      }, 2500);
      child.once("exit", () => {
        clearTimeout(killTimer);
        resolve();
      });
      try { child.kill("SIGTERM"); } catch { clearTimeout(killTimer); resolve(); }
    });
  }
}
