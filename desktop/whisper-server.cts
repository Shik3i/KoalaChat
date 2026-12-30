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
  startupTimeoutMs?: number;
};

export type WhisperVerboseWord = { word: string; start: number; end: number };
export type WhisperVerboseSegment = { start: number; end: number; text: string; avg_logprob?: number; words?: WhisperVerboseWord[] };
export type WhisperVerboseResponse = { text?: string; segments?: WhisperVerboseSegment[] };

const allowedEnv = Object.fromEntries(
  ["SystemRoot", "SystemDrive", "windir", "TEMP", "TMP", "PATH"].map((k) => [k, process.env[k]]).filter(([, v]) => v !== undefined),
);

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
  private loadCount = 0;
  private startGeneration = 0;

  get isRunning(): boolean {
    return Boolean(this.child && this.port && !this.child.killed);
  }

  get modelLoadCount(): number {
    return this.loadCount;
  }

  get activeModel(): string {
    return this.modelLoaded;
  }

  async start(opts: WhisperServerStartOptions, signal?: AbortSignal): Promise<void> {
    if (!existsSync(opts.binaryPath)) throw new Error("whisper-server binary not found");
    if (!existsSync(opts.modelPath)) throw new Error("Whisper model file not found");
    if (this.isRunning && this.modelLoaded === opts.modelPath) return;
    await this.stop();

    const gen = ++this.startGeneration;
    const port = await pickLoopbackPort();
    const threads = Math.max(1, Math.min(16, Math.trunc(opts.threads ?? 4)));
    const args = [
      "-m", opts.modelPath,
      "-t", String(threads),
      "-l", opts.language || "de",
      "--host", "127.0.0.1",
      "--port", String(port),
      "--no-speech-thold", "0.6",
      "--entropy-thold", "2.4",
      "--logprob-thold", "-1.0",
      ...(opts.useGpu ? [] : ["-ng"]),
    ];

    const child = spawn(opts.binaryPath, args, {
      cwd: join(opts.binaryPath, ".."),
      env: allowedEnv,
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    this.port = port;
    this.modelLoaded = opts.modelPath;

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
        await this.stop();
        throw new Error("whisper-server startup aborted");
      }
      if (spawnError) { await this.stop(); throw spawnError; }
      if (exited) { await this.stop(); throw new Error("whisper-server exited during startup"); }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(800) });
        if (res.status < 500) {
          this.loadCount += 1;
          return;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    await this.stop();
    throw new Error("whisper-server startup timed out");
  }

  async infer(wavBytes: Uint8Array, options: { language: string; prompt?: string; signal?: AbortSignal }): Promise<WhisperVerboseResponse> {
    if (!this.port || !this.child) throw new Error("whisper-server is not running");
    const form = new FormData();
    form.append("file", new Blob([wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength) as ArrayBuffer], { type: "audio/wav" }), "chunk.wav");
    form.append("response_format", "verbose_json");
    form.append("language", options.language || "de");
    form.append("temperature", "0.0");
    if (options.prompt) form.append("prompt", options.prompt.slice(-200));

    const signal = options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(30_000)])
      : AbortSignal.timeout(30_000);
    const response = await fetch(`http://127.0.0.1:${this.port}/inference`, {
      method: "POST",
      body: form,
      signal,
    });
    if (!response.ok) throw new Error(`whisper-server inference failed (${response.status})`);
    return (await response.json()) as WhisperVerboseResponse;
  }

  async stop(): Promise<void> {
    this.startGeneration += 1;
    const child = this.child;
    this.child = undefined;
    this.port = undefined;
    this.modelLoaded = "";
    if (!child || child.exitCode !== null) return;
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
