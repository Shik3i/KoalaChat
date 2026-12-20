import { expect, test } from "@playwright/test";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const nodeRequire = createRequire(resolve("package.json"));
const { bundledCatalog, verifyCatalog, whisperManifest } = nodeRequire("./dist-main/extension-catalog.cjs") as {
  bundledCatalog: { extensions: unknown[]; macWhisper?: Record<string, any> };
  verifyCatalog(envelope: string, key: string, now?: number): { catalog: { macWhisper?: Record<string, any> } };
  whisperManifest(catalog: unknown): { platform: string };
};

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
const envelope = (catalog: unknown) => {
  const payload = Buffer.from(JSON.stringify({ revision: 1, expiresAt: Date.now() + 86_400_000, catalog })).toString("base64");
  return JSON.stringify({ payload, signature: sign(null, Buffer.from(payload, "base64"), privateKey).toString("base64") });
};
const clone = () => JSON.parse(JSON.stringify(bundledCatalog));

test("the bundled catalog pins an Apple Silicon Whisper build with a hash for every file", () => {
  const mac = bundledCatalog.macWhisper!;
  expect(mac.platform).toBe("darwin-arm64");
  expect(mac.runtime.url).toMatch(/^https:\/\/github\.com\/Shik3i\/KoalaChat\/releases\/download\/[\w.-]+\/whisper-cli-darwin-arm64\.tar\.gz$/u);
  expect(mac.runtime.sha256).toMatch(/^[\da-f]{64}$/u);
  expect(mac.files.map((file: { name: string }) => file.name)).toEqual(["whisper-cli", "ggml-base-q5_1.bin"]);
  for (const file of mac.files) expect(file.sha256).toMatch(/^[\da-f]{64}$/u);
});

test("the signed catalog accepts the Mac entry and refuses a swapped download address or hash format", () => {
  expect(verifyCatalog(envelope(clone()), pem).catalog.macWhisper?.platform).toBe("darwin-arm64");
  const elsewhere = clone();
  elsewhere.macWhisper.runtime.url = "https://example.org/whisper-cli-darwin-arm64.tar.gz";
  expect(() => verifyCatalog(envelope(elsewhere), pem)).toThrow();
  const badHash = clone();
  badHash.macWhisper.files[0].sha256 = "nope";
  expect(() => verifyCatalog(envelope(badHash), pem)).toThrow();
  const wrongPlatform = clone();
  wrongPlatform.macWhisper.platform = "win32-x64";
  expect(() => verifyCatalog(envelope(wrongPlatform), pem)).toThrow();
});

test("each system gets the Whisper build made for it", () => {
  const picked = whisperManifest(bundledCatalog).platform;
  expect(picked).toBe(process.platform === "darwin" ? "darwin-arm64" : "win32-x64");
});

test("the signed catalog restricts optional speech models to pinned official assets", () => {
  expect(() => verifyCatalog(envelope(clone()), pem)).not.toThrow();
  const otherHost = clone();
  otherHost.whisperModels.vad.url = otherHost.whisperModels.vad.url.replace("huggingface.co", "example.org");
  expect(() => verifyCatalog(envelope(otherHost), pem)).toThrow();
  const renamed = clone();
  renamed.whisperModels.turbo.name = "ggml-base-q5_1.bin";
  expect(() => verifyCatalog(envelope(renamed), pem)).toThrow();
});
