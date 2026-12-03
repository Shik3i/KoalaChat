import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const nodeRequire = createRequire(resolve("package.json"));
type Asset = { name: string; size: number; sha256: string };
const { WhisperExtension } = nodeRequire("./dist-main/whisper-extension.cjs") as {
  WhisperExtension: new (userData: string, manifest: Record<string, unknown>) => {
    verified(): Promise<boolean>;
    transcribe(wav: Uint8Array, language: string, signal: AbortSignal): Promise<string>;
  };
};

function wav(): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set(Buffer.from("RIFF"), 0);
  bytes.set(Buffer.from("WAVE"), 8);
  return bytes;
}

test("a damaged or swapped Whisper model is rejected before the native runtime starts", async () => {
  test.skip(process.platform !== "win32" || process.arch !== "x64", "Whisper runtime is win32-x64 only");
  const userData = await mkdtemp(join(tmpdir(), "koala-whisper-integrity-"));
  const model = Buffer.from("pinned model bytes");
  const runtime = Buffer.from("pinned runtime bytes");
  const asset = (name: string, bytes: Buffer): Asset =>
    ({ name, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  const manifest = {
    id: "whisper", version: "9.9.9", platform: "win32-x64",
    runtime: { ...asset("whisper-bin-x64.zip", runtime), url: "https://example.invalid/whisper.zip" },
    modelUrl: "https://example.invalid/model.bin",
    files: [asset("whisper-cli.exe", runtime), asset("ggml-base-q5_1.bin", model)],
  };
  const directory = join(userData, "extensions", "whisper-9.9.9");
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "whisper-cli.exe"), runtime);
    await writeFile(join(directory, "ggml-base-q5_1.bin"), model);
    const extension = new WhisperExtension(userData, manifest);
    expect(await extension.verified()).toBe(true);

    // Same size, different bytes: a harmlessly corrupted model must not reach the parser.
    const damaged = Buffer.from(model);
    damaged[0] ^= 0xff;
    await writeFile(join(directory, "ggml-base-q5_1.bin"), damaged);
    expect(await extension.verified()).toBe(false);
    await expect(extension.transcribe(wav(), "de", AbortSignal.timeout(5_000))).rejects.toThrow();

    // Truncated model and an unexpected extra file are rejected as well.
    await writeFile(join(directory, "ggml-base-q5_1.bin"), model.subarray(0, 4));
    expect(await extension.verified()).toBe(false);
    await writeFile(join(directory, "ggml-base-q5_1.bin"), model);
    await writeFile(join(directory, "extra.bin"), "x");
    expect(await extension.verified()).toBe(false);
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test("OCR runs exactly one pinned 5.5.5 engine with one language model per job", async () => {
  const worker = await readFile("src/ocr-worker.ts", "utf8");
  const tools = await readFile("src/ocr-tools.ts", "utf8");
  const source = await readFile("extensions/ocr-runtime/ocr.c", "utf8");
  // Engine version gate before any model is loaded.
  expect(worker).toMatch(/_TessVersion\(\)\) !== "5\.5\.5"/u);
  // A single model buffer and a single language flag per recognition call.
  expect(worker.match(/_koala_ocr\(/gu)).toHaveLength(1);
  expect(worker).toMatch(/modelPath: string; german: boolean/u);
  expect(tools).not.toMatch(/deu\+eng|eng\+deu/u);
  expect(source).not.toMatch(/deu\+eng|eng\+deu/u);
  // LSTM-only: the legacy engine path stays disabled in the native entry point.
  expect(source).toMatch(/OEM_LSTM_ONLY/u);
  const sums = await readFile("extensions/ocr-runtime/SHA256SUMS", "utf8");
  for (const file of ["ocr.wasm", "ocr.mjs"]) {
    const digest = createHash("sha256").update(await readFile(join("extensions/ocr-runtime", file))).digest("hex");
    expect(sums).toContain(digest);
  }
});
