import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";

/**
 * Safe local storage for user customization assets (wallpapers, audio tones, opt-in custom CSS).
 * Served through `koala://app/custom-asset/...` so CSP remains strictly `self` with no weakening.
 */

export const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;
export const MAX_SOUND_BYTES = 4 * 1024 * 1024;
export const MAX_CSS_BYTES = 64 * 1024;
export const MAX_CUSTOM_SOUNDS = 20;

const safeNamePattern = /^[a-z0-9][a-z0-9._-]{0,80}$/iu;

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
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return ".png";
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ".jpg";
  // GIF: GIF87a / GIF89a
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return ".gif";
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return ".webp";
  return undefined;
}

export function sniffAudioExtension(bytes: Uint8Array): ".wav" | ".ogg" | ".mp3" | ".m4a" | undefined {
  if (bytes.length < 12) return undefined;
  // WAV: RIFF....WAVE
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  ) return ".wav";
  // OGG: OggS
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return ".ogg";
  // MP3: ID3 or frame sync FF Fx / FF Ex
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) return ".mp3";
  // M4A / MP4: ....ftyp
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return ".m4a";
  return undefined;
}

export type CustomAssetKind = "wallpaper" | "sound" | "css";

export class CustomAssetsStore {
  private readonly root: string;

  constructor(userDataDir: string) {
    this.root = resolve(userDataDir, "custom-assets");
  }

  private kindDir(kind: CustomAssetKind): string {
    return resolve(this.root, kind);
  }

  private ensureDir(kind: CustomAssetKind): string {
    const dir = this.kindDir(kind);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  saveWallpaper(bytes: Uint8Array, scope = "global"): { file: string; url: string } {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_WALLPAPER_BYTES) {
      throw new Error("Wallpaper file exceeds 8 MiB limit or is empty.");
    }
    const ext = sniffImageExtension(bytes);
    if (!ext) throw new Error("Unsupported wallpaper image format.");
    const dir = this.ensureDir("wallpaper");
    const prefix = scope === "global"
      ? "global-"
      : `room-${createHash("sha256").update(scope).digest("hex").slice(0, 16)}-`;
    // Replace previous file for the same scope so disk usage stays bounded.
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith(prefix)) rmSync(join(dir, entry), { force: true });
    }
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
    const file = `${prefix}${hash}${ext}`;
    this.writeAtomic(join(dir, file), bytes);
    return { file, url: `koala://app/custom-asset/wallpaper/${file}` };
  }

  removeWallpaper(file: string): void {
    if (!safeNamePattern.test(file)) return;
    rmSync(join(this.kindDir("wallpaper"), basename(file)), { force: true });
  }

  saveSound(name: string, bytes: Uint8Array): { id: string; name: string; file: string; url: string } {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_SOUND_BYTES) {
      throw new Error("Audio file exceeds 4 MiB limit or is empty.");
    }
    const ext = sniffAudioExtension(bytes);
    if (!ext) throw new Error("Unsupported audio format.");
    const dir = this.ensureDir("sound");
    const existing = readdirSync(dir).filter((f) => safeNamePattern.test(f));
    if (existing.length >= MAX_CUSTOM_SOUNDS) {
      throw new Error(`Maximum of ${MAX_CUSTOM_SOUNDS} custom sounds reached.`);
    }
    const id = randomBytes(6).toString("hex");
    const file = `${id}${ext}`;
    const cleanName = (name || "Custom Sound").replace(/[\r\n\t]/g, " ").trim().slice(0, 48) || "Custom Sound";
    this.writeAtomic(join(dir, file), bytes);
    return { id, name: cleanName, file, url: `koala://app/custom-asset/sound/${file}` };
  }

  removeSound(file: string): void {
    if (!safeNamePattern.test(file)) return;
    rmSync(join(this.kindDir("sound"), basename(file)), { force: true });
  }

  saveCss(css: string): string {
    const encoded = Buffer.from(css, "utf8");
    if (encoded.byteLength > MAX_CSS_BYTES) throw new Error("Custom CSS exceeds 64 KiB limit.");
    const dir = this.ensureDir("css");
    this.writeAtomic(join(dir, "user.css"), encoded);
    return "koala://app/custom-asset/css/user.css";
  }

  readAsset(kind: string, file: string): { bytes: Buffer; mime: string } | undefined {
    if (kind !== "wallpaper" && kind !== "sound" && kind !== "css") return undefined;
    if (!safeNamePattern.test(file)) return undefined;
    const ext = extname(file).toLowerCase();
    const mime = assetMimeTypes[ext];
    if (!mime) return undefined;
    const dir = this.kindDir(kind);
    const target = resolve(dir, basename(file));
    if (!target.startsWith(dir + sep) || !existsSync(target)) return undefined;
    return { bytes: readFileSync(target), mime };
  }

  private writeAtomic(target: string, data: Uint8Array | Buffer): void {
    const part = `${target}.part`;
    writeFileSync(part, data, { mode: 0o600 });
    renameSync(part, target);
  }
}
