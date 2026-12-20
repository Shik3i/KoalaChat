import { verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type ExtensionAsset = { name: string; size: number; sha256: string };
export type WhisperQuality = "base" | "small" | "turbo";
type ModelAsset = ExtensionAsset & { url: string };
type WhisperModels = { vad: ModelAsset; small: ModelAsset; turbo: ModelAsset };
export type WhisperManifest = {
  id: "whisper"; version: string; platform: "win32-x64" | "darwin-arm64";
  runtime: ExtensionAsset & { url: string }; modelUrl: string; files: ExtensionAsset[]; models?: WhisperModels;
};
export type OcrManifest = {
  id: "ocr"; version: string; repository: string; files: ExtensionAsset[];
};
export type ExtensionCatalog = {
  schemaVersion: 1;
  extensions: [WhisperManifest, OcrManifest];
  /** The Apple Silicon build of the same tool; the Windows entry above stays first for older apps. */
  macWhisper?: WhisperManifest;
  whisperModels?: WhisperModels;
};
export type SignedCatalog = {
  revision: number; expiresAt: number; catalog: ExtensionCatalog;
};

const directory = join(__dirname, "../extensions");
export const bundledCatalog = JSON.parse(readFileSync(join(directory, "catalog.json"), "utf8")) as ExtensionCatalog;
/** The Whisper build for this computer: the Mac one on Apple Silicon, otherwise the Windows one. */
export function whisperManifest(catalog: ExtensionCatalog): WhisperManifest {
  const platform = process.platform === "darwin" ? catalog.macWhisper ?? bundledCatalog.macWhisper ?? catalog.extensions[0] : catalog.extensions[0];
  return { ...platform, models: catalog.whisperModels ?? bundledCatalog.whisperModels };
}
export const catalogPublicKey = (() => {
  try { return readFileSync(join(directory, "catalog-public.pem"), "utf8"); }
  catch { return undefined; }
})();
const releaseUrl = "https://raw.githubusercontent.com/Shik3i/KoalaChat/main/extensions/extension-catalog.json";
const sizeLimit = 64 * 1024;
const semver = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/u;
const sha256 = /^[\da-f]{64}$/u;
const approvedFiles = (files: ExtensionAsset[], baseline: ExtensionAsset[], maxSize: number) =>
  Array.isArray(files) && files.length === baseline.length && baseline.every(({ name }) => {
    const item = files.find((file) => file?.name === name);
    return !!item && Number.isSafeInteger(item.size) && item.size > 0 && item.size <= maxSize && sha256.test(item.sha256);
  });

function validWhisperModels(models: WhisperModels | undefined) {
  if (models === undefined) return true;
  const baseline = bundledCatalog.whisperModels;
  if (!baseline || !models || Object.keys(models).length !== 3) return false;
  const allowed = /^https:\/\/huggingface\.co\/(?:ggerganov\/whisper\.cpp|ggml-org\/whisper-vad)\/resolve\/[\da-f]{40}\//u;
  return (["vad", "small", "turbo"] as const).every((key) => {
    const asset = models[key];
    return approvedFiles([asset], [baseline[key]], key === "vad" ? 2_000_000 : 650_000_000) &&
      typeof asset.url === "string" && allowed.test(asset.url) && asset.url.slice(asset.url.lastIndexOf("/") + 1) === asset.name;
  });
}

function validMacWhisper(mac: WhisperManifest | undefined): boolean {
  if (mac === undefined) return true;
  const baseline = bundledCatalog.macWhisper;
  return Boolean(baseline) && mac.id === "whisper" && mac.platform === "darwin-arm64" && semver.test(mac.version) &&
    /^https:\/\/github\.com\/Shik3i\/KoalaChat\/releases\/download\/[\w.-]+\/whisper-cli-darwin-arm64\.tar\.gz$/u.test(mac.runtime?.url) &&
    approvedFiles([mac.runtime], [baseline!.runtime], 30_000_000) &&
    /^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/[\da-f]{40}\/ggml-base-q5_1\.bin$/u.test(mac.modelUrl) &&
    approvedFiles(mac.files, baseline!.files, 200_000_000);
}

export function verifyCatalog(envelope: string, key: string, now = Date.now()): SignedCatalog {
  if (Buffer.byteLength(envelope) > sizeLimit) throw new Error("Extension catalog is too large");
  const { payload, signature } = JSON.parse(envelope) as { payload: string; signature: string };
  if (typeof payload !== "string" || typeof signature !== "string" ||
      !verify(null, Buffer.from(payload, "base64"), key, Buffer.from(signature, "base64"))) {
    throw new Error("Invalid extension catalog signature");
  }
  const signed = JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as SignedCatalog;
  const [whisper, ocr] = signed.catalog.extensions;
  const runtimeBuild = /^https:\/\/github\.com\/ggml-org\/whisper\.cpp\/releases\/download\/b(\d{4,8})\/whisper-bin-x64\.zip$/u
    .exec(whisper?.runtime?.url);
  if (!Number.isSafeInteger(signed.revision) || signed.revision < 1 ||
      !Number.isSafeInteger(signed.expiresAt) || signed.expiresAt <= now ||
      signed.catalog.schemaVersion !== 1 || signed.catalog.extensions.length !== 2 ||
      whisper?.id !== "whisper" || whisper.platform !== "win32-x64" || !semver.test(whisper.version) ||
      !runtimeBuild || Number(runtimeBuild[1]) < 5454 ||
      !approvedFiles([whisper.runtime], [bundledCatalog.extensions[0].runtime], 30_000_000) ||
      !/^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/[\da-f]{40}\/ggml-base-q5_1\.bin$/u.test(whisper.modelUrl) ||
      !approvedFiles(whisper.files, bundledCatalog.extensions[0].files, 200_000_000) ||
      ocr?.id !== "ocr" || !semver.test(ocr.version) ||
      !/^https:\/\/raw\.githubusercontent\.com\/tesseract-ocr\/tessdata_fast\/[\da-f]{40}\/$/u.test(ocr.repository) ||
      !approvedFiles(ocr.files, bundledCatalog.extensions[1].files, 20_000_000) ||
      !validMacWhisper(signed.catalog.macWhisper) || !validWhisperModels(signed.catalog.whisperModels)) {
    throw new Error("Invalid or expired extension catalog");
  }
  return signed;
}

export async function fetchSignedCatalog(signal: AbortSignal) {
  const response = await fetch(releaseUrl, { signal, redirect: "error", cache: "no-store" });
  if (!response.ok || !response.body) throw new Error("Official extension catalog unavailable");
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks).toString("utf8");
      size += value.byteLength;
      if (size > sizeLimit) throw new Error("Extension catalog is too large");
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
}
