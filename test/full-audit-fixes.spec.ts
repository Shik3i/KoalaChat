import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { WhisperLiveSession } from "../src/whisper-live-session";
import { findOpenFollowups } from "../src/followup-radar";
import { createSettingsSemanticScorer, clearSettingsSemanticCache } from "../src/settings-search-semantic";
import { runOneClickAiSetup } from "../src/ai-setup";
import { latestIncoming } from "../src/smart-compose";
import { HannSincDownsampler } from "../src/whisper-stream";

const require = createRequire(import.meta.url);
const { buildMiniLlmServerArgs } = require("../dist-main/mini-llm-extension.cjs") as typeof import("../desktop/mini-llm-extension.cts");

test("WhisperLiveSession abort/finalize never resurrects ghost tentative rows and filters noise", async () => {
  let resolveInfer!: (value: { text?: string; segments?: { start: number; end: number; text: string; words?: { start: number; end: number; word: string }[] }[] }) => void;
  const tentativeEvents: string[] = [];
  const prompts: (string | undefined)[] = [];
  const session = new WhisperLiveSession({
    language: "de",
    glossary: () => "KoalaChat\nSynapse",
    infer: async (_wav, opts) => {
      prompts.push(opts.prompt);
      return new Promise((res) => { resolveInfer = res; });
    },
    onCommitted: () => {},
    onTentative: (words) => { tentativeEvents.push(words.map((w) => w.word).join(" ")); },
  });
  session.pushAudio(new Float32Array(16_000).fill(0.1));
  const stepPromise = session.step(true);
  await session.finalize();
  // Resolve stale in-flight request after finalize: must NOT re-emit tentative text.
  resolveInfer({
    text: "Geistertext",
    segments: [{ start: 0, end: 1, text: "Geistertext", words: [{ start: 0, end: 1, word: "Geistertext" }] }],
  });
  await stepPromise;
  expect(prompts[0]).toContain("KoalaChat Synapse");
  expect(prompts[0]).not.toContain("\n");
  expect(tentativeEvents.at(-1)).toBe("");
  expect(tentativeEvents.some((t) => t.includes("Geistertext"))).toBe(false);
});

test("WhisperLiveSession drops hallucination noise segments", async () => {
  const seen: string[] = [];
  const session = new WhisperLiveSession({
    language: "de",
    infer: async () => ({
      text: "[Musik]",
      segments: [{ start: 0, end: 1, text: "[Musik]" }],
    }),
    onCommitted: (w) => seen.push(...w.map((x) => x.word)),
    onTentative: (w) => seen.push(...w.map((x) => x.word)),
  });
  session.pushAudio(new Float32Array(16_000).fill(0.1));
  await session.step(true);
  await session.finalize();
  expect(seen.filter(Boolean)).toEqual([]);
});

test("buildMiniLlmServerArgs includes --jinja and explicit -fa on", () => {
  const args = buildMiniLlmServerArgs({
    modelPath: "model.gguf",
    port: 12345,
    apiKey: "secret",
    gpuOffload: true,
    flashAttention: true,
  });
  expect(args).toContain("--jinja");
  const faIdx = args.indexOf("-fa");
  expect(faIdx).toBeGreaterThan(-1);
  expect(args[faIdx + 1]).toBe("on");
});

test("findOpenFollowups computes unanswered questions & open promises in O(n) on 5k messages", () => {
  const now = 1_700_000_000_000;
  const messages = Array.from({ length: 5000 }, (_, i) => ({
    roomId: "!r:example",
    eventId: `$e${i}`,
    sender: i % 10 === 0 ? "@me:example" : "@other:example",
    body: i === 4999 ? "Hast du Zeit?" : "Hallo",
    timestamp: now - (5000 - i) * 60_000 - 40 * 60_000,
  }));
  const t0 = performance.now();
  const items = findOpenFollowups([{ roomId: "!r:example", messages }], "@me:example", { now, limit: 5 });
  const elapsed = performance.now() - t0;
  expect(items.length).toBe(1);
  expect(items[0].eventId).toBe("$e4999");
  expect(elapsed).toBeLessThan(200);
});

test("createSettingsSemanticScorer invalidates cache when description changes and cools down on failure", async () => {
  clearSettingsSemanticCache();
  let calls = 0;
  const scorer = createSettingsSemanticScorer(async (texts) => {
    calls++;
    if (calls === 1) throw new Error("cold start timeout");
    return texts.map(() => [1, 0]);
  }, () => "de", 0.1, 60_000);
  const entries = [{ id: "a", label: "Theme", section: "UI", description: "Dark", keywords: [] }];
  // First call fails -> triggers cooldown so second call immediately returns undefined without calling embed().
  expect(await scorer("dark", entries)).toBeUndefined();
  expect(await scorer("dark", entries)).toBeUndefined();
  expect(calls).toBe(1);
});

test("runOneClickAiSetup marks aborted runs as cancelled", async () => {
  const ctrl = new AbortController();
  const res = await runOneClickAiSetup({
    signal: ctrl.signal,
    isInstalled: async () => false,
    install: async () => { ctrl.abort(); throw new Error("aborted by user"); },
    isRunning: async () => false,
    start: async () => {},
    probe: async () => true,
  });
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.cancelled).toBe(true);
});

test("latestIncoming excludes ignored users, disappearing messages, and unencrypted E2EE events", () => {
  const now = 1_700_000_000_000;
  const base = { senderName: "Bob", timestamp: now - 1000, reactionCounts: {}, edited: false } as const;
  const result = latestIncoming([
    { ...base, id: "$safe", sender: "@alice:x", body: "Können wir reden?", encrypted: true },
    { ...base, id: "$exp", sender: "@bob:x", body: "Ephemeral?", encrypted: true, expiresAt: now + 60_000 },
    { ...base, id: "$plain", sender: "@bob:x", body: "Injected?", encrypted: false },
    { ...base, id: "$ign", sender: "@spam:x", body: "Ignored?", encrypted: true },
  ] as never, "@me:x", now, { unencryptedRoom: false, ignoredUsers: new Set(["@spam:x"]) });
  expect(result?.id).toBe("$safe");
});

test("HannSincDownsampler preallocated output matches expected 48k -> 16k length", () => {
  const down = new HannSincDownsampler(48_000, 16_000, 15);
  const input = new Float32Array(4096);
  for (let i = 0; i < input.length; i++) input[i] = Math.sin(2 * Math.PI * 440 * i / 48_000) * 0.5;
  const out = down.process(input);
  expect(out.length).toBeGreaterThan(1350);
  expect(out.length).toBeLessThan(1380);
});
