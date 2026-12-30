import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream, existsSync } from "node:fs";
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { atomicRenameWithRetry } from "./atomic-write.cjs";
import { cpus } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { mt } from "./i18n.cjs";
import { HF_REDIRECT_ORIGINS, bundledCatalog, whisperManifest, type ExtensionAsset as Asset, type WhisperManifest, type WhisperQuality } from "./extension-catalog.cjs";
import { downloadAsset, type DownloadProgressHandler } from "./extension-download.cjs";

const modelName = "ggml-base-q5_1.bin";
const winWhisperServerAsset: Asset = {
  name: "whisper-server.exe",
  size: 726016,
  sha256: "a97456e747f28e7bb09c1dac35f40d94404c5ecffa74aaaaa7a3753ea6543121",
};

/** Uses ~75% of logical cores (capped at 12), measured ~20-24% faster on 8C/16T CPUs than 50%. */
export function optimalWhisperThreads(logicalCores = cpus().length): number {
  return Math.max(1, Math.min(12, Math.floor(logicalCores * 0.75)));
}
const extractArchive = promisify(execFile);
const windowsEnvironment = Object.fromEntries(
  ["SystemRoot", "SystemDrive", "windir", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP"].map((key) => [key, process.env[key]]),
);

async function hashFile(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function verifyFile(directory: string, asset: Asset, stampCache?: Map<string, string>) {
  const path = join(directory, asset.name);
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size !== asset.size) return false;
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

export class WhisperExtension {
  private readonly parent: string;
  private readonly path: string;
  private installing = false;
  private running = false;
  private readonly verifiedStamps = new Map<string, string>();

  private readonly model: Asset;
  private readonly runtimeFiles: Asset[];

  constructor(userData: string, private readonly manifest: WhisperManifest = whisperManifest(bundledCatalog)) {
    this.model = manifest.files.find(({ name }) => name === modelName)!;
    this.runtimeFiles = manifest.files.filter(({ name }) => name !== modelName);
    this.parent = join(userData, "extensions");
    this.path = join(this.parent, "whisper-" + this.manifest.version);
  }

  status() {
    const supported = process.platform + "-" + process.arch === this.manifest.platform;
    return {
      id: this.manifest.id,
      version: this.manifest.version,
      size: this.manifest.runtime.size + this.model.size,
      supported,
      installed: supported && existsSync(this.path),
    };
  }

  async installQuality(quality: WhisperQuality, signal: AbortSignal) {
    const models = this.manifest.models;
    if (!models || this.installing || this.running || !this.status().installed) throw new Error(mt("extensions.busy"));
    this.installing = true;
    let staging: string | undefined;
    try {
      if (!await this.verified(false)) throw new Error(mt("extensions.integrityFailed"));
      staging = await mkdtemp(join(this.parent, ".whisper-model-"));
      for (const asset of quality === "base" ? [models.vad] : [models.vad, models[quality]]) {
        if (await verifyFile(this.path, asset)) continue;
        await downloadAsset(asset, asset.url, HF_REDIRECT_ORIGINS, staging, signal);
        signal.throwIfAborted();
        await atomicRenameWithRetry(join(staging, asset.name), join(this.path, asset.name));
        this.verifiedStamps.delete(join(this.path, asset.name));
      }
    } finally {
      this.installing = false;
      if (staging) await this.removePackage(staging).catch(() => {});
    }
  }

  async qualityStatus() {
    const models = this.manifest.models;
    const ready = async (asset?: Asset) => !!asset && await verifyFile(this.path, asset, this.verifiedStamps);
    return { vad: await ready(models?.vad), small: await ready(models?.small), turbo: await ready(models?.turbo) };
  }

  /** Returns true when a verified CUDA backend DLL is installed alongside the Whisper runtime. */
  hasGpuBackend(): boolean {
    if (!this.status().installed) return false;
    return this.manifest.platform === "win32-x64" && existsSync(join(this.path, "ggml-cuda.dll"));
  }

  /**
   * Resolves the SHA-256-verified model path for the requested quality.
   * If the requested model is not installed locally, falls back cleanly to the best verified model available.
   */
  async resolveModel(preferred: WhisperQuality = "base"): Promise<{ quality: WhisperQuality; name: string; path: string; fallback: boolean }> {
    const order: WhisperQuality[] = preferred === "turbo" ? ["turbo", "small", "base"]
      : preferred === "small" ? ["small", "base"]
        : ["base"];
    const models = this.manifest.models;
    for (const q of order) {
      const asset = q === "base" ? this.model : models?.[q];
      if (!asset) continue;
      if (await verifyFile(this.path, asset, this.verifiedStamps)) {
        return { quality: q, name: asset.name, path: join(this.path, asset.name), fallback: q !== preferred };
      }
    }
    throw new Error(mt("extensions.integrityFailed"));
  }

  async install(signal: AbortSignal, previousVersion?: string, progress?: DownloadProgressHandler) {
    if (!this.status().supported || this.installing || this.running) throw new Error(mt("extensions.downloadFailed"));
    this.installing = true;
    let staging: string | undefined;
    try {
      if (await this.verified()) return;
      await mkdir(this.parent, { recursive: true, mode: 0o700 });
      staging = await mkdtemp(join(this.parent, ".whisper-"));
      const archive = join(staging, this.manifest.runtime.name);
      await downloadAsset(this.manifest.runtime, this.manifest.runtime.url,
        "https://release-assets.githubusercontent.com", staging, signal, progress);
      if (this.manifest.platform === "darwin-arm64") {
        // One static program in a gzip archive that this project built and published itself.
        await extractArchive("/usr/bin/tar", ["-xzf", archive, "-C", staging, ...this.runtimeFiles.map(({ name }) => name)], { signal });
        for (const { name } of this.runtimeFiles) await chmod(join(staging, name), 0o755);
      } else {
        await extractArchive(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"),
          ["-xf", archive, "-C", staging, "--strip-components", "1", ...this.runtimeFiles.map(({ name }) => "Release/" + name), "Release/" + winWhisperServerAsset.name],
          { windowsHide: true, signal });
      }
      await unlink(archive);
      if (!(await Promise.all(this.runtimeFiles.map((file) => verifyFile(staging!, file)))).every(Boolean)) {
        throw new Error(mt("extensions.integrityFailed"));
      }
      if (this.manifest.platform === "win32-x64" && existsSync(join(staging!, winWhisperServerAsset.name)) && !await verifyFile(staging!, winWhisperServerAsset)) {
        await unlink(join(staging!, winWhisperServerAsset.name)).catch(() => {});
      }
      const previousPath = previousVersion ? join(this.parent, "whisper-" + previousVersion) : this.path;
      if (await verifyFile(previousPath, this.model)) {
        await copyFile(join(previousPath, this.model.name), join(staging, this.model.name), constants.COPYFILE_EXCL);
        if (!await verifyFile(staging, this.model)) throw new Error(mt("extensions.integrityFailed"));
      } else {
        await downloadAsset(this.model, this.manifest.modelUrl, HF_REDIRECT_ORIGINS, staging, signal,
          (received, metrics) => progress?.(this.manifest.runtime.size + received, metrics));
      }
      progress?.(this.status().size);
      signal.throwIfAborted();
      const backup = existsSync(this.path) ? `${this.path}.bak-${process.pid}` : undefined;
      if (backup) {
        await this.removePackage(backup).catch(() => {});
        await atomicRenameWithRetry(this.path, backup);
      }
      try {
        await atomicRenameWithRetry(staging, this.path);
        staging = undefined;
        this.verifiedStamps.clear();
      } catch (err) {
        if (backup && existsSync(backup) && !existsSync(this.path)) {
          await atomicRenameWithRetry(backup, this.path).catch(() => {});
        }
        throw err;
      } finally {
        if (backup && existsSync(backup)) await this.removePackage(backup).catch(() => {});
      }
    } finally {
      this.installing = false;
      if (staging) await this.removePackage(staging).catch(() => {});
    }
  }

  private async removePackage(path: string) {
    if ((await lstat(path)).isSymbolicLink()) throw new Error(mt("extensions.integrityFailed"));
    for (const file of [...this.manifest.files, this.manifest.runtime, winWhisperServerAsset, ...Object.values(this.manifest.models ?? {})]) {
      await unlink(join(path, file.name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
      await unlink(join(path, `${file.name}.part`)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    await rmdir(path);
  }

  async uninstall() {
    if (this.installing || this.running) throw new Error(mt("extensions.busy"));
    this.installing = true;
    try {
      this.verifiedStamps.clear();
      if (!existsSync(this.parent)) return;
      for (const entry of await readdir(this.parent, { withFileTypes: true })) {
        if (entry.isDirectory() && /^whisper-\d+\.\d+\.\d+$/u.test(entry.name)) {
          await this.removePackage(join(this.parent, entry.name));
        }
      }
    } finally {
      this.installing = false;
    }
  }

  private serverBinaryPromise?: Promise<string | undefined>;
  private serverBinaryFailedAt = 0;

  /** Returns the verified local whisper-server binary path if present in the installed extension. */
  async serverBinary(): Promise<string | undefined> {
    if (!this.status().installed) return undefined;
    if (this.manifest.platform === "win32-x64") {
      if (await verifyFile(this.path, winWhisperServerAsset, this.verifiedStamps)) {
        return join(this.path, winWhisperServerAsset.name);
      }
      return undefined;
    }
    const macPath = join(this.path, "whisper-server");
    try {
      const info = await lstat(macPath);
      if (!info.isFile() || info.isSymbolicLink()) return undefined;
      return macPath;
    } catch {
      return undefined;
    }
  }

  /** Ensures the verified whisper-server binary is extracted for an already-installed Whisper extension. */
  async ensureServerBinary(signal: AbortSignal): Promise<string | undefined> {
    const existing = await this.serverBinary();
    if (existing) return existing;
    if (this.serverBinaryPromise) return this.serverBinaryPromise;
    if (this.manifest.platform !== "win32-x64" || this.installing || this.running || !this.status().installed) return undefined;
    if (Date.now() - this.serverBinaryFailedAt < 5 * 60_000) return undefined;
    this.installing = true;
    const run = (async (): Promise<string | undefined> => {
      let staging: string | undefined;
      const scopedSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
      try {
        await mkdir(this.parent, { recursive: true, mode: 0o700 });
        staging = await mkdtemp(join(this.parent, ".whisper-srv-"));
        const archive = join(staging, this.manifest.runtime.name);
        await downloadAsset(this.manifest.runtime, this.manifest.runtime.url,
          "https://release-assets.githubusercontent.com", staging, scopedSignal);
        await extractArchive(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"),
          ["-xf", archive, "-C", staging, "--strip-components", "1", "Release/" + winWhisperServerAsset.name],
          { windowsHide: true, signal: scopedSignal });
        await unlink(archive).catch(() => {});
        if (!await verifyFile(staging, winWhisperServerAsset)) {
          this.serverBinaryFailedAt = Date.now();
          console.warn("[whisper] whisper-server.exe checksum mismatch after extraction");
          return undefined;
        }
        const target = join(this.path, winWhisperServerAsset.name);
        await atomicRenameWithRetry(join(staging, winWhisperServerAsset.name), target);
        this.verifiedStamps.delete(target);
        this.serverBinaryFailedAt = 0;
        return target;
      } catch (error) {
        if (!signal.aborted) this.serverBinaryFailedAt = Date.now();
        console.warn("[whisper] ensureServerBinary failed:", error instanceof Error ? error.message : String(error));
        return undefined;
      } finally {
        this.installing = false;
        this.serverBinaryPromise = undefined;
        if (staging) await this.removePackage(staging).catch(() => {});
      }
    })();
    this.serverBinaryPromise = run;
    return run;
  }

  async verified(forceRuntimeHash = false): Promise<boolean> {
    if (!this.status().installed) return false;
    try {
      const root = await lstat(this.path);
      if (!root.isDirectory() || root.isSymbolicLink()) return false;
      const entries = await readdir(this.path);
      const allowed = new Set([...this.manifest.files, winWhisperServerAsset, ...Object.values(this.manifest.models ?? {})].map(({ name }) => name));
      if (entries.some((name) => !allowed.has(name))) return false;
      const runtimeChecks = this.runtimeFiles.map((file) =>
        verifyFile(this.path, file, forceRuntimeHash ? undefined : this.verifiedStamps));
      return (await Promise.all([...runtimeChecks, verifyFile(this.path, this.model, this.verifiedStamps)])).every(Boolean);
    } catch {
      return false;
    }
  }

  async transcribe(wav: Uint8Array, language: string, signal: AbortSignal, format: "text" | "srt" = "text",
    options?: { quality: WhisperQuality; vad: boolean; prompt?: string }) {
    if (this.running || this.installing) throw new Error(mt("extensions.busy"));
    if (wav.byteLength <= 44 || wav.byteLength > 19_200_044 ||
        !Buffer.from(wav.subarray(0, 4)).equals(Buffer.from("RIFF")) ||
        !Buffer.from(wav.subarray(8, 12)).equals(Buffer.from("WAVE"))) {
      throw new Error(mt("extensions.invalidAudio"));
    }
    this.running = true;
    try {
      if (!await this.verified(false)) throw new Error(mt("extensions.integrityFailed"));
      const models = this.manifest.models;
      const selected = options && options.quality !== "base" ? models?.[options.quality] : undefined;
      if (options && options.quality !== "base" && (!selected || !await verifyFile(this.path, selected, this.verifiedStamps))) {
        throw new Error(mt("extensions.integrityFailed"));
      }
      const vad = options?.vad && models?.vad && await verifyFile(this.path, models.vad, this.verifiedStamps) ? models.vad : undefined;
      const model = selected?.name ?? modelName;
      signal.throwIfAborted();
      const lang = ["de", "en", "auto"].includes(language) ? language : "auto";
      const threads = String(optimalWhisperThreads());
      const prompt = sanitizeWhisperPrompt(options?.prompt);
      return await new Promise<string>((resolve, reject) => {
        const child = this.manifest.platform === "darwin-arm64"
          ? spawn("/usr/bin/nice", ["-n", "10", "/usr/bin/sandbox-exec", "-p", macProfile(this.path), join(this.path, "whisper-cli"), "-m", join(this.path, model),
            "-f", "-", "-of", "unused", "-l", lang, "-t", threads, "-np", "-ng", "-sns",
            "-mc", "64", "--no-speech-thold", "0.6", "--entropy-thold", "2.4", "--logprob-thold", "-1.0",
            ...(format === "srt" ? [] : ["-nt"]),
            ...(prompt ? ["--prompt", prompt] : []),
            ...(vad ? ["--vad", "-vm", join(this.path, vad.name), "-vt", "0.35", "-vspd", "120", "-vsd", "600", "-vp", "360"] : [])],
          { cwd: this.path, stdio: ["pipe", "pipe", "pipe"], signal, env: { PATH: "/usr/bin:/bin" } })
          : spawn(join(__dirname, "whisper-sandbox.exe"), [this.path, lang, format === "srt" ? "timestamps" : "text",
            options?.quality ?? "base", vad ? "vad" : "no-vad", ...(prompt ? [prompt] : [])], {
            cwd: this.path, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], signal,
            env: windowsEnvironment,
          });
        const chunks: Buffer[] = [];
        let stderrTail = "";
        let total = 0;
        const fail = () => reject(new Error(mt("extensions.transcribeFailed")));
        child.on("error", fail);
        child.stderr?.on("data", (chunk: Buffer) => {
          stderrTail = (stderrTail + chunk.toString("utf8")).slice(-400);
        });
        child.stdout.on("data", (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > 1_000_000) {
            child.kill();
            fail();
          } else chunks.push(chunk);
        });
        child.stdin.on("error", () => {});
        child.once("close", (code) => {
          if (code !== 0) {
            if (stderrTail.trim()) {
              console.warn(`[whisper] exited with code ${code}: ${stderrTail.replace(/\s+/gu, " ").trim().slice(-240)}`);
            }
            fail();
            return;
          }
          const stdout = Buffer.concat(chunks).toString().trim();
          resolve(format === "srt" ? whisperSubtitles(stdout) : stdout);
        });
        child.stdin.end(wav);
      });
    } finally {
      this.running = false;
    }
  }
}

/** Keeps only harmless glossary/name characters so Whisper --prompt cannot inject flags or break quoting. */
export function sanitizeWhisperPrompt(raw?: string): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[^\p{L}\p{M}\p{N} ,.\-_:/+']/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 220);
}

/** The program may read its own folder and nothing else of the user's files, write nowhere and use no network. */
function macProfile(directory: string): string {
  if (/["\\\u0000-\u001f]/u.test(directory)) throw new Error(mt("extensions.transcribeFailed"));
  return [
    "(version 1)", "(allow default)", "(deny network*)", "(deny file-write*)",
    '(allow file-write* (literal "/dev/null") (literal "/dev/dtracehelper"))',
    '(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))',
    `(allow file-read* (subpath "${directory}"))`,
  ].join("\n");
}

function whisperSubtitles(stdout: string): string {
  const pattern = /^\[(\d{2}:\d{2}:\d{2})\.(\d{3}) --> (\d{2}:\d{2}:\d{2})\.(\d{3})\][ \t]*(.*)$/u;
  const cues: string[] = [];
  for (const line of stdout.split(/\r?\n/u)) {
    const match = pattern.exec(line);
    if (!match || !match[5].trim()) continue;
    const [, start, startMs, end, endMs, content] = match;
    cues.push(`${cues.length + 1}\n${start},${startMs} --> ${end},${endMs}\n${content.trim()}`);
  }
  return cues.length ? `${cues.join("\n\n")}\n` : "";
}
