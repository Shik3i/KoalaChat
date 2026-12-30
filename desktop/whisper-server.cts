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
  modelPath: string;
  language: string;
  threads?: number;
  useGpu?: boolean;
  greedy?: boolean;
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

  get lastErrorOutput(): string {
    return this.lastStderr;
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
    const useGpu = opts.useGpu === true;
    const greedy = opts.greedy === true;
    this.idleUnloadMs = opts.idleUnloadMs ?? 5 * 60_000;
    if (this.isRunning && this.modelLoaded === opts.modelPath && this.langLoaded === lang &&
        this.gpuLoaded === useGpu && this.greedyLoaded === greedy) {
      this.touchIdle();
      return;
    }
    await this.stopInner();

    const gen = ++this.startGeneration;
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
      ...(useGpu ? ["--flash-attn"] : ["-ng"]),
    ];

    this.lastStderr = "";
    const child = spawn(opts.binaryPath, args, {
      cwd: join(opts.binaryPath, ".."),
      env: allowedEnv,
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    // Drain stderr continuously into a bounded tail buffer so Windows pipe fills never deadlock the server.
    child.stderr?.on("data", (chunk: Buffer) => {
      const next = this.lastStderr + chunk.toString("utf8");
      this.lastStderr = next.length > 2048 ? next.slice(-2048) : next;
    });
    child.stderr?.on("error", () => {});
    this.child = child;
    this.port = port;
    this.modelLoaded = opts.modelPath;
    this.langLoaded = lang;
    this.gpuLoaded = useGpu;
    this.greedyLoaded = greedy;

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
      if (spawnError) { await this.stopInner(); throw spawnError; }
      if (exited) { await this.stopInner(); throw new Error("whisper-server exited during startup"); }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(800) });
        if (res.ok || res.status === 405) {
          this.loadCount += 1;
          this.touchIdle();
          return;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    await this.stopInner();
    throw new Error("whisper-server startup timed out");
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
