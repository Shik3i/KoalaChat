import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { atomicRenameWithRetry } from "./atomic-write.cjs";
import { dirname, join } from "node:path";
import { downloadAsset } from "./extension-download.cjs";
import { bundledCatalog, type OcrManifest } from "./extension-catalog.cjs";

export class OcrExtension {
  private readonly root: string;
  private installing = false;
  private readonly verifiedStamps = new Map<string, string>();

  constructor(userData: string, private readonly manifest: OcrManifest = bundledCatalog.extensions[1]) {
    this.root = join(userData, "extensions", "ocr-" + this.manifest.version);
  }

  async model(name: string) {
    const asset = this.manifest.files.find((entry) => entry.name === name);
    if (!asset) return undefined;
    try {
      const path = join(this.root, name);
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== asset.size) return undefined;
      const bytes = await readFile(path);
      if (createHash("sha256").update(bytes).digest("hex") === asset.sha256) return bytes;
    } catch { return undefined; }
  }

  private async verifyAsset(name: string): Promise<boolean> {
    const asset = this.manifest.files.find((entry) => entry.name === name);
    if (!asset) return false;
    try {
      const path = join(this.root, name);
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== asset.size) return false;
      const stamp = `${info.size}:${info.mtimeMs}`;
      if (this.verifiedStamps.get(path) === stamp) return true;
      const bytes = await readFile(path);
      const ok = createHash("sha256").update(bytes).digest("hex") === asset.sha256;
      if (ok) this.verifiedStamps.set(path, stamp);
      else this.verifiedStamps.delete(path);
      return ok;
    } catch { return false; }
  }

  async status() {
    const installed = (await Promise.all(this.manifest.files.map(({ name }) => this.verifyAsset(name)))).every(Boolean);
    return { installed, version: this.manifest.version, size: this.downloadSize };
  }

  get downloadSize() { return this.manifest.files.reduce((sum, { size }) => sum + size, 0); }

  async install(signal: AbortSignal, previous?: OcrExtension, progress?: (received: number, metrics?: { bytesPerSec: number }) => void) {
    if (this.installing) throw new Error("OCR installation already in progress");
    this.installing = true;
    let staging: string | undefined;
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      staging = await mkdtemp(join(dirname(this.root), ".ocr-dl-"));
      let completed = 0;
      for (const asset of this.manifest.files) {
        if (await this.model(asset.name)) {
          completed += asset.size;
          progress?.(completed);
          continue;
        }
        const existing = await previous?.model(asset.name);
        if (existing?.length === asset.size && createHash("sha256").update(existing).digest("hex") === asset.sha256) {
          await writeFile(join(staging, asset.name), existing, { flag: "wx", flush: true });
        } else {
          await downloadAsset(asset, this.manifest.repository + asset.name, "https://raw.githubusercontent.com", staging,
            signal, (received, metrics) => progress?.(completed + received, metrics));
        }
        signal.throwIfAborted();
        await atomicRenameWithRetry(join(staging, asset.name), join(this.root, asset.name));
        completed += asset.size;
        progress?.(completed);
      }
    } finally {
      this.installing = false;
      if (staging) await rm(staging, { recursive: true, force: true });
    }
  }

  async uninstall() {
    if (this.installing) throw new Error("OCR installation in progress");
    this.installing = true;
    try {
      this.verifiedStamps.clear();
      const parent = dirname(this.root);
      const entries = await readdir(parent, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return [];
      });
      for (const entry of entries) {
        if (!entry.isDirectory() || !/^ocr-\d+\.\d+\.\d+$/u.test(entry.name)) continue;
        const directory = join(parent, entry.name);
        if ((await lstat(directory)).isSymbolicLink() || !(await lstat(directory)).isDirectory()) {
          throw new Error("Invalid OCR directory");
        }
        await rm(directory, { recursive: true, force: true });
      }
    } finally {
      this.installing = false;
    }
  }
}
