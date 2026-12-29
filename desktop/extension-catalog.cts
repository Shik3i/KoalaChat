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
export type MiniLlmModelOption = {
  id: string;
  label: string;
  recommended?: boolean;
  modelUrl: string;
  model: ExtensionAsset;
};
export type MiniLlmManifest = {
  id: "mini-llm";
  version: string;
  platform: "win32-x64" | "darwin-arm64";
  runtime: ExtensionAsset & { url: string };
  modelUrl: string;
  model: ExtensionAsset;
  files: ExtensionAsset[];
  /** Optional selectable GGUF models pinned by SHA-256 in signed catalogs. */
  models?: MiniLlmModelOption[];
  /** Optional embedding GGUF model served from the same embedded runtime. */
  embeddingModel?: ExtensionAsset & { url: string };
};
export type ExtensionCatalog = {
  schemaVersion: 1;
  extensions: [WhisperManifest, OcrManifest];
  /** The Apple Silicon build of the same tool; the Windows entry above stays first for older apps. */
  macWhisper?: WhisperManifest;
  whisperModels?: WhisperModels;
  /** Optional embedded local mini-LLM extension (llama.cpp); ignored by older clients. */
  miniLlm?: MiniLlmManifest;
  macMiniLlm?: MiniLlmManifest;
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

const safeAssetName = (name: unknown): name is string => typeof name === "string" && /^[a-z0-9][a-z0-9._-]{0,120}$/iu.test(name);
const allowedMiniLlmRuntime = /^https:\/\/github\.com\/(?:ggml-org\/llama\.cpp|Shik3i\/KoalaChat)\/releases\/download\/[\w.-]+\/[\w.-]+\.(?:zip|tar\.gz)$/u;
const allowedMiniLlmModel = /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[\da-f]{40}\/[\w.-]+\.gguf$/u;

export function validMiniLlm(manifest: MiniLlmManifest | undefined, platform: "win32-x64" | "darwin-arm64"): boolean {
  if (manifest === undefined) return true;
  if (!manifest || manifest.id !== "mini-llm" || manifest.platform !== platform || !semver.test(manifest.version)) return false;
  if (!manifest.runtime || !safeAssetName(manifest.runtime.name) || !allowedMiniLlmRuntime.test(manifest.runtime.url) ||
      !Number.isSafeInteger(manifest.runtime.size) || manifest.runtime.size <= 0 || manifest.runtime.size > 150_000_000 ||
      !sha256.test(manifest.runtime.sha256)) return false;
  if (!manifest.model || !safeAssetName(manifest.model.name) || !manifest.model.name.endsWith(".gguf") ||
      !allowedMiniLlmModel.test(manifest.modelUrl) ||
      !Number.isSafeInteger(manifest.model.size) || manifest.model.size <= 0 || manifest.model.size > 2_500_000_000 ||
      !sha256.test(manifest.model.sha256)) return false;
  if (!Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 64) return false;
  for (const file of manifest.files) {
    if (!file || !safeAssetName(file.name) || !Number.isSafeInteger(file.size) || file.size <= 0 ||
        file.size > 200_000_000 || !sha256.test(file.sha256)) return false;
  }
  if (manifest.models !== undefined) {
    if (!Array.isArray(manifest.models) || manifest.models.length > 8) return false;
    for (const opt of manifest.models) {
      if (!opt || typeof opt.id !== "string" || !/^[a-z0-9._-]{2,48}$/iu.test(opt.id) ||
          typeof opt.label !== "string" || !opt.label.trim() || opt.label.length > 80 ||
          !opt.model || !safeAssetName(opt.model.name) || !opt.model.name.endsWith(".gguf") ||
          !allowedMiniLlmModel.test(opt.modelUrl) ||
          !Number.isSafeInteger(opt.model.size) || opt.model.size <= 0 || opt.model.size > 4_000_000_000 ||
          !sha256.test(opt.model.sha256)) {
        return false;
      }
    }
  }
  if (manifest.embeddingModel !== undefined) {
    const emb = manifest.embeddingModel;
    if (!emb || !safeAssetName(emb.name) || !emb.name.endsWith(".gguf") || !allowedMiniLlmModel.test(emb.url) ||
        !Number.isSafeInteger(emb.size) || emb.size <= 0 || emb.size > 1_000_000_000 || !sha256.test(emb.sha256)) {
      return false;
    }
  }
  return true;
}

export function miniLlmManifest(catalog: ExtensionCatalog): MiniLlmManifest | undefined {
  return process.platform === "darwin" ? catalog.macMiniLlm ?? catalog.miniLlm : catalog.miniLlm;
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
      !validMacWhisper(signed.catalog.macWhisper) || !validWhisperModels(signed.catalog.whisperModels) ||
      !validMiniLlm(signed.catalog.miniLlm, "win32-x64") || !validMiniLlm(signed.catalog.macMiniLlm, "darwin-arm64")) {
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
