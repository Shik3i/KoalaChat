import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { downloadAsset } from "./extension-download.cjs";
import { bundledCatalog, type OcrManifest } from "./extension-catalog.cjs";

export class OcrExtension {
  private readonly root: string;
  private installing = false;

  constructor(userData: string, private readonly manifest: OcrManifest = bundledCatalog.extensions[1]) {
    this.root = join(userData, "extensions", "ocr-" + this.manifest.version);
  }

  async model(name: string) {
    const asset = this.manifest.files.find((entry) => entry.name === name);
    if (!asset) return undefined;
    try {
      const path = join(this.root, name);
      const info = await lstat(path);
      if (!info.isFile() || info.size !== asset.size) return undefined;
      const bytes = await readFile(path);
      if (createHash("sha256").update(bytes).digest("hex") === asset.sha256) return bytes;
    } catch { return undefined; }
  }

  async status() {
    const installed = (await Promise.all(this.manifest.files.map(({ name }) => this.model(name)))).every(Boolean);
    return { installed, version: this.manifest.version, size: this.downloadSize };
  }

  get downloadSize() { return this.manifest.files.reduce((sum, { size }) => sum + size, 0); }

  async install(signal: AbortSignal, previous?: OcrExtension, progress?: (received: number) => void) {
    if (this.installing) return;
    this.installing = true;
    let staging: string | undefined;
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      staging = await mkdtemp(join(this.root, ".download-"));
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
            signal, (received) => progress?.(completed + received));
        }
        signal.throwIfAborted();
        await rename(join(staging, asset.name), join(this.root, asset.name));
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
    const parent = dirname(this.root);
    const entries = await readdir(parent, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^ocr-\d+\.\d+\.\d+$/u.test(entry.name)) continue;
      const directory = join(parent, entry.name);
      if (!(await lstat(directory)).isDirectory()) throw new Error("Invalid OCR directory");
      for (const { name } of this.manifest.files) {
        await unlink(join(directory, name)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
      await rmdir(directory);
    }
  }
}
