import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { joinDictationText } from "../src/dictation-stream";
import { detectDictationCommand, parseConfirmationAnswer } from "../src/dictation-commands";
import { conditionSpeechPcm } from "../src/call-transcript-audio";

const require = createRequire(import.meta.url);
const { optimalWhisperThreads, WhisperExtension } = require("../dist-main/whisper-extension.cjs") as typeof import("../desktop/whisper-extension.cts");

test("optimalWhisperThreads uses ~75% of logical cores capped at 12", () => {
  expect(optimalWhisperThreads(16)).toBe(12);
  expect(optimalWhisperThreads(8)).toBe(6);
  expect(optimalWhisperThreads(4)).toBe(3);
  expect(optimalWhisperThreads(1)).toBe(1);
  expect(optimalWhisperThreads(64)).toBe(12);
});

test("WhisperExtension.resolveModel selects requested verified model and falls back cleanly", async () => {
  const root = await mkdtemp(join(tmpdir(), "koala-whisper-q-"));
  try {
    const dir = join(root, "extensions", "whisper-1.1.0");
    await mkdir(dir, { recursive: true });
    const baseBytes = Buffer.from("base-model");
    const smallBytes = Buffer.from("small-model-data");
    const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
    await writeFile(join(dir, "ggml-base-q5_1.bin"), baseBytes);
    await writeFile(join(dir, "ggml-small-q5_1.bin"), smallBytes);
    const ext = new WhisperExtension(root, {
      id: "whisper",
      version: "1.1.0",
      platform: `${process.platform}-${process.arch}` as "win32-x64",
      runtime: { name: "r.zip", url: "https://example.com/r.zip", size: 1, sha256: "0".repeat(64) },
      modelUrl: "https://example.com/base.bin",
      files: [{ name: "ggml-base-q5_1.bin", size: baseBytes.length, sha256: hash(baseBytes) }],
      models: {
        vad: { name: "ggml-silero-v6.2.0.bin", url: "https://example.com/vad.bin", size: 1, sha256: "1".repeat(64) },
        small: { name: "ggml-small-q5_1.bin", url: "https://example.com/small.bin", size: smallBytes.length, sha256: hash(smallBytes) },
        turbo: { name: "ggml-large-v3-turbo-q5_0.bin", url: "https://example.com/turbo.bin", size: 10, sha256: "2".repeat(64) },
      },
    });
    const small = await ext.resolveModel("small");
    expect(small.quality).toBe("small");
    expect(small.fallback).toBe(false);
    // turbo missing -> falls back to verified small, not base.
    const turboFallback = await ext.resolveModel("turbo");
    expect(turboFallback.quality).toBe("small");
    expect(turboFallback.fallback).toBe(true);
    // Explicit base stays base.
    const base = await ext.resolveModel("base");
    expect(base.quality).toBe("base");
    expect(base.fallback).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("joinDictationText joins committed and tentative text cleanly", () => {
  expect(joinDictationText("", "")).toBe("");
  expect(joinDictationText("Hallo", "")).toBe("Hallo");
  expect(joinDictationText("", "Welt")).toBe("Welt");
  expect(joinDictationText("Hallo", "Welt")).toBe("Hallo Welt");
});

test("detectDictationCommand and parseConfirmationAnswer handle DE/EN commands safely", () => {
  expect(detectDictationCommand("Treffen wir uns um 18 Uhr senden")).toEqual({
    kind: "send",
    cleanedText: "Treffen wir uns um 18 Uhr",
    trigger: "senden",
  });
  expect(detectDictationCommand("Alles klar, bis später, abschicken!")).toEqual({
    kind: "send",
    cleanedText: "Alles klar, bis später",
    trigger: "abschicken",
  });
  expect(detectDictationCommand("Diktat testen abbrechen")).toEqual({
    kind: "cancel",
    cleanedText: "Diktat testen",
    trigger: "abbrechen",
  });
  // Bare command without message content must never trigger empty send.
  expect(detectDictationCommand("senden")).toBeUndefined();
  expect(detectDictationCommand("Das ist eine normale Nachricht.")).toBeUndefined();

  expect(parseConfirmationAnswer("Ja")).toBe("yes");
  expect(parseConfirmationAnswer("Okay, senden")).toBe("yes");
  expect(parseConfirmationAnswer("Nein")).toBe("no");
  expect(parseConfirmationAnswer("Nein, nicht senden")).toBe("no");
  expect(parseConfirmationAnswer("abbrechen", "send")).toBe("no");
  expect(parseConfirmationAnswer("abbrechen", "cancel")).toBe("yes");
  expect(parseConfirmationAnswer("nein, behalten", "cancel")).toBe("no");
  expect(parseConfirmationAnswer("blabla")).toBe("unknown");
});

test("pre-release 0.17.6 regressions: embedding-only discovery, task prompts, and signed CUDA catalog", () => {
  const { pickRecommendedModels } = require("../dist-main/llm-discover.cjs") as typeof import("../desktop/llm-discover.cts");
  const { bundledCatalog, validWhisperCuda } = require("../dist-main/extension-catalog.cjs") as typeof import("../desktop/extension-catalog.cts");
  const { embeddingInput } = require("../src/semantic-index");
  expect(pickRecommendedModels(["nomic-embed-text"])).toEqual({ chat: "", embedding: "nomic-embed-text" });
  expect(pickRecommendedModels(["nomic-embed-text", "qwen3:4b"])).toEqual({ chat: "qwen3:4b", embedding: "nomic-embed-text" });
  expect(embeddingInput("Qwen3-Embedding-0.6B-Q8_0.gguf", "query", "überrascht", "emoji")).toContain("emoji");
  expect(embeddingInput("Qwen3-Embedding-0.6B-Q8_0.gguf", "query", "mikrofon", "settings")).toContain("app settings");
  expect(bundledCatalog.whisperCuda).toBeDefined();
  expect(validWhisperCuda(bundledCatalog.whisperCuda)).toBe(true);
});

test("conditionSpeechPcm boosts quiet speech without clipping peaks", () => {
  const n = 16_000;
  const quiet = new Float32Array(n);
  for (let i = 0; i < n; i++) quiet[i] = Math.sin(i * 0.09) * 0.03;
  const out = conditionSpeechPcm(quiet, 16_000);
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < out.length; i++) {
    peak = Math.max(peak, Math.abs(out[i]));
    sumSq += out[i] * out[i];
  }
  const rms = Math.sqrt(sumSq / out.length);
  expect(rms).toBeGreaterThan(0.06);
  expect(peak).toBeLessThanOrEqual(0.99);
});

test("main.cts never hardcodes ggml-base-q5_1.bin for whisper-server:start or drops quality/vad/prompt in extensions:transcribe", () => {
  const src = readFileSync("desktop/main.cts", "utf8");
  expect(src).not.toContain('join(baseDir, "ggml-base-q5_1.bin")');
  expect(src).toMatch(/whisper\.resolveModel\(requestedQuality\)/u);
  expect(src).toMatch(/ipcMain\.handle\("extensions:transcribe",[\s\S]*?rawOpts\?: unknown/u);
});
