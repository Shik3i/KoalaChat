import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { recommendAiTier, runOneClickAiSetup } from "../src/ai-setup";
import { DownloadRateTracker, formatDownloadMeta } from "../src/download-rate";
import { findOpenFollowups } from "../src/followup-radar";
import { buildRoomWhisperGlossary } from "../src/whisper-glossary";

const require = createRequire(import.meta.url);
const { buildMiniLlmServerArgs, gbnfGrammars } = require("../dist-main/mini-llm-extension.cjs") as typeof import("../desktop/mini-llm-extension.cts");

test("1-click AI setup recommends hardware tier and orchestrates steps idempotently", async () => {
  expect(recommendAiTier({ totalRamGb: 32, hasGpu: true }).tier).toBe("quality");
  expect(recommendAiTier({ totalRamGb: 16, hasGpu: false }).tier).toBe("balanced");
  expect(recommendAiTier({ totalRamGb: 4, hasGpu: false }).tier).toBe("eco");

  const steps: string[] = [];
  let installed = false;
  let running = false;
  const ok = await runOneClickAiSetup({
    isInstalled: async () => installed,
    install: async () => { installed = true; },
    isRunning: async () => running,
    start: async () => { running = true; },
    probe: async () => true,
    onStep: (s) => steps.push(s),
  });
  expect(ok).toEqual({ ok: true, step: "ready" });
  expect(steps).toEqual(["checking", "installing", "starting", "probing", "ready"]);
  expect(installed && running).toBe(true);

  const fail = await runOneClickAiSetup({
    isInstalled: async () => true,
    install: async () => {},
    isRunning: async () => true,
    start: async () => {},
    probe: async () => false,
  });
  expect(fail.ok).toBe(false);
  if (!fail.ok) expect(fail.failedAt).toBe("probing");
});

test("buildMiniLlmServerArgs supports GPU offload, Flash Attention, KV quantization and new GBNFs", () => {
  const args = buildMiniLlmServerArgs({
    modelPath: "model.gguf",
    port: 12345,
    apiKey: "tok",
    contextSize: 2048,
    gpuOffload: true,
    flashAttention: true,
    kvCacheQuant: true,
  });
  expect(args).toContain("-ngl");
  expect(args).toContain("auto");
  expect(args).toContain("--jinja");
  expect(args).toContain("-fa");
  expect(args).toContain("on");
  expect(args).toContain("-ctk");
  expect(args).toContain("q8_0");
  expect(args).toContain("-ctv");
  expect(gbnfGrammars.actionItems).toContain("items");
  expect(gbnfGrammars.topicSummary).toContain("points");
  expect(gbnfGrammars.contactNote).toContain("note");
});

test("buildRoomWhisperGlossary extracts names and frequent domain terms within 200 chars", () => {
  const prompt = buildRoomWhisperGlossary(
    ["@Alice", "Bob Müller"],
    [
      "Wir deployen heute Synapse und LiveKit.",
      "Synapse läuft schon, LiveKit brauchen wir noch.",
      "Hallo danke bitte",
    ],
    200,
  );
  expect(prompt).toContain("Alice");
  expect(prompt).toContain("Bob");
  expect(prompt).toContain("Synapse");
  expect(prompt).toContain("LiveKit");
  expect(prompt.toLowerCase()).not.toContain("hallo");
  expect(prompt.length).toBeLessThanOrEqual(200);
});

test("findOpenFollowups detects unanswered incoming questions and unresolved own promises", () => {
  const now = 10_000_000;
  const items = findOpenFollowups([
    {
      roomId: "!r1:x",
      messages: [
        { roomId: "!r1:x", eventId: "$1", sender: "@alice:x", body: "Kannst du das bis Freitag prüfen?", timestamp: now - 3_600_000 },
        { roomId: "!r1:x", eventId: "$2", sender: "@me:x", body: "Ich schicke dir den Link später.", timestamp: now - 2_400_000 },
      ],
    },
    {
      roomId: "!r2:x",
      messages: [
        { roomId: "!r2:x", eventId: "$3", sender: "@bob:x", body: "Wie spät treffen wir uns?", timestamp: now - 3_600_000 },
        { roomId: "!r2:x", eventId: "$4", sender: "@me:x", body: "Um 18 Uhr!", timestamp: now - 1_000_000 },
      ],
    },
  ], "@me:x", { now });

  // In !r1, $2 is a later own message so $1 is considered answered while $2 stays an open promise.
  expect(items).toHaveLength(1);
  expect(items[0].kind).toBe("open-promise");
  expect(items[0].eventId).toBe("$2");

  const incomingOnly = findOpenFollowups([{
    roomId: "!r3:x",
    messages: [{ roomId: "!r3:x", eventId: "$5", sender: "@alice:x", body: "Hast du Zeit morgen?", timestamp: now - 3_600_000 }],
  }], "@me:x", { now });
  expect(incomingOnly[0].kind).toBe("unanswered-question");
});

test("DownloadRateTracker computes EWMA speed and readable ETA", () => {
  const tracker = new DownloadRateTracker(0.5);
  tracker.update(0, 10_000_000, 1000);
  const res = tracker.update(1_000_000, 10_000_000, 2000);
  expect(res.bytesPerSec).toBe(1_000_000);
  expect(res.etaSeconds).toBe(9);
  expect(formatDownloadMeta(2 * 1_048_576, 45)).toBe("2.0 MB/s · ~45 s");
  expect(formatDownloadMeta(512 * 1024, 90)).toBe("512 KB/s · ~1:30 min");
});
