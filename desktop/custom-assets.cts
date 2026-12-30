import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { basename, extname, join, resolve, sep } from "node:path";

/**
 * Safe local storage for user customization assets (wallpapers, audio tones, opt-in custom CSS).
 * Scoped per profile and served through `koala://app/custom-asset/...` so CSP remains strictly
 * `self` with no weakening.
 */

export const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;
export const MAX_SOUND_BYTES = 4 * 1024 * 1024;
export const MAX_CSS_BYTES = 64 * 1024;
export const MAX_CUSTOM_SOUNDS = 20;

const safeNamePattern = /^[a-z0-9][a-z0-9._-]{0,80}$/iu;
const isPartFile = (name: string) => name.toLowerCase().endsWith(".part");

export const assetMimeTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".css": "text/css; charset=utf-8",
};

export function sniffImageExtension(bytes: Uint8Array): ".png" | ".jpg" | ".webp" | ".gif" | undefined {
  if (bytes.length < 12) return undefined;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return ".png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ".jpg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return ".gif";
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return ".webp";
  return undefined;
}

export function sniffAudioExtension(bytes: Uint8Array): ".wav" | ".ogg" | ".mp3" | ".m4a" | undefined {
  if (bytes.length < 12) return undefined;
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  ) return ".wav";
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return ".ogg";
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) return ".mp3";
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return ".m4a";
  return undefined;
}

export type CustomAssetKind = "wallpaper" | "sound" | "css";

export class CustomAssetsStore {
  private readonly root: string;

  constructor(userDataDir: string) {
    this.root = resolve(userDataDir, "custom-assets");
  }

  private profileDir(profileKey?: string): string {
    if (!profileKey) return this.root;
    const safe = createHash("sha256").update(profileKey).digest("hex").slice(0, 16);
    return resolve(this.root, `p-${safe}`);
  }

  private kindDir(kind: CustomAssetKind, profileKey?: string): string {
    return resolve(this.profileDir(profileKey), kind);
  }

  private ensureDir(kind: CustomAssetKind, profileKey?: string): string {
    const dir = this.kindDir(kind, profileKey);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  saveWallpaper(bytes: Uint8Array, scope = "global", profileKey?: string): { file: string; url: string } {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_WALLPAPER_BYTES) {
      throw new Error("Wallpaper file exceeds 8 MiB limit or is empty.");
    }
    const ext = sniffImageExtension(bytes);
    if (!ext) throw new Error("Unsupported wallpaper image format.");
    const dir = this.ensureDir("wallpaper", profileKey);
    const prefix = scope === "global"
      ? "global-"
      : `room-${createHash("sha256").update(scope).digest("hex").slice(0, 16)}-`;
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith(prefix)) rmSync(join(dir, entry), { force: true });
    }
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
    const file = `${prefix}${hash}${ext}`;
    this.writeAtomic(join(dir, file), bytes);
    return { file, url: `koala://app/custom-asset/wallpaper/${file}` };
  }

  removeWallpaper(file: string, profileKey?: string): void {
    if (!safeNamePattern.test(file)) return;
    rmSync(join(this.kindDir("wallpaper", profileKey), basename(file)), { force: true });
  }

  saveSound(name: string, bytes: Uint8Array, profileKey?: string): { id: string; name: string; file: string; url: string } {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_SOUND_BYTES) {
      throw new Error("Audio file exceeds 4 MiB limit or is empty.");
    }
    const ext = sniffAudioExtension(bytes);
    if (!ext) throw new Error("Unsupported audio format.");
    const dir = this.ensureDir("sound", profileKey);
    const existing = readdirSync(dir).filter((f) => safeNamePattern.test(f) && !isPartFile(f));
    if (existing.length >= MAX_CUSTOM_SOUNDS) {
      throw new Error(`Maximum of ${MAX_CUSTOM_SOUNDS} custom sounds reached.`);
    }
    const id = randomBytes(6).toString("hex");
    const file = `${id}${ext}`;
    const cleanName = (name || "Custom Sound").replace(/[\r\n\t]/g, " ").trim().slice(0, 48) || "Custom Sound";
    this.writeAtomic(join(dir, file), bytes);
    return { id, name: cleanName, file, url: `koala://app/custom-asset/sound/${file}` };
  }

  removeSound(file: string, profileKey?: string): void {
    if (!safeNamePattern.test(file)) return;
    rmSync(join(this.kindDir("sound", profileKey), basename(file)), { force: true });
  }

  saveCss(css: string, profileKey?: string): string {
    const encoded = Buffer.from(css, "utf8");
    if (encoded.byteLength > MAX_CSS_BYTES) throw new Error("Custom CSS exceeds 64 KiB limit.");
    const dir = this.ensureDir("css", profileKey);
    this.writeAtomic(join(dir, "user.css"), encoded);
    return "koala://app/custom-asset/css/user.css";
  }

  clearProfile(profileKey: string): void {
    const dir = this.profileDir(profileKey);
    if (dir !== this.root && dir.startsWith(this.root + sep)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async readAssetAsync(kind: string, file: string, profileKey?: string): Promise<{ bytes: Buffer; mime: string } | undefined> {
    if (kind !== "wallpaper" && kind !== "sound" && kind !== "css") return undefined;
    if (!safeNamePattern.test(file) || isPartFile(file)) return undefined;
    const ext = extname(file).toLowerCase();
    const mime = assetMimeTypes[ext];
    if (!mime) return undefined;
    const dir = this.kindDir(kind, profileKey);
    const target = resolve(dir, basename(file));
    if (!target.startsWith(dir + sep) || !existsSync(target)) return undefined;
    try {
      const info = await lstat(target);
      if (info.isSymbolicLink() || !info.isFile()) return undefined;
    } catch { return undefined; }
    return { bytes: await readFile(target), mime };
  }

  readAsset(kind: string, file: string, profileKey?: string): { bytes: Buffer; mime: string } | undefined {
    if (kind !== "wallpaper" && kind !== "sound" && kind !== "css") return undefined;
    if (!safeNamePattern.test(file) || isPartFile(file)) return undefined;
    const ext = extname(file).toLowerCase();
    const mime = assetMimeTypes[ext];
    if (!mime) return undefined;
    const dir = this.kindDir(kind, profileKey);
    const target = resolve(dir, basename(file));
    if (!target.startsWith(dir + sep) || !existsSync(target)) return undefined;
    try {
      const info = lstatSync(target);
      if (info.isSymbolicLink() || !info.isFile()) return undefined;
    } catch { return undefined; }
    return { bytes: require("node:fs").readFileSync(target), mime };
  }

  private writeAtomic(target: string, data: Uint8Array | Buffer): void {
    const part = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.part`;
    try {
      writeFileSync(part, data, { mode: 0o600, flush: true });
      renameSync(part, target);
    } catch (error) {
      rmSync(part, { force: true });
      throw error;
    }
  }
}
