import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { WhisperLiveSession } from "../src/whisper-live-session";

const require = createRequire(import.meta.url);
const { atomicRenameWithRetry } = require("../dist-main/atomic-write.cjs") as typeof import("../desktop/atomic-write.cts");

test("WhisperLiveSession separates tentative from committed words and uses LocalAgreement-2 (#99)", async () => {
  const committed: string[] = [];
  const tentativeLog: string[][] = [];
  let pass = 0;
  let clock = 10_000;

  const session = new WhisperLiveSession({
    language: "de",
    minStepSec: 0.5,
    glossary: "Synapse",
    nowMs: () => clock,
    infer: async (_wav, opts) => {
      pass += 1;
      expect(opts.language).toBe("de");
      if (pass === 1) {
        return {
          segments: [{
            start: 0, end: 1.5, text: "Hallo Welt wie", avg_logprob: -0.2,
            words: [
              { word: " Hal", start: 0.0, end: 0.2 },
              { word: "lo", start: 0.2, end: 0.4 },
              { word: " Welt", start: 0.4, end: 0.9 },
              { word: " wie", start: 0.9, end: 1.4 },
            ],
          }],
        };
      }
      return {
        segments: [
          {
            start: 0, end: 1.5, text: "Hallo Welt geht", avg_logprob: -0.2,
            words: [
              { word: " Hallo", start: 0.0, end: 0.4 },
              { word: " Welt", start: 0.4, end: 0.9 },
              { word: " geht", start: 0.9, end: 1.4 },
            ],
          },
          // Low-confidence hallucination segment must be filtered out
          { start: 1.5, end: 2.0, text: "Untertitel erstellt", avg_logprob: -2.0 },
        ],
      };
    },
    onCommitted: (words) => committed.push(...words.map((w) => w.word)),
    onTentative: (words) => tentativeLog.push(words.map((w) => w.word)),
  });

  // First chunk (1.0 s) -> all tentative, nothing committed yet
  session.pushAudio(new Float32Array(16_000));
  clock = 11_200;
  await session.step();
  expect(committed).toEqual([]);
  expect(session.tentativeWords.map((w) => w.word)).toEqual(["Hallo", "Welt", "wie"]);

  // Second chunk (1.0 s) -> "Hallo", "Welt" agreed & committed; hallucination dropped
  session.pushAudio(new Float32Array(16_000));
  clock = 12_500;
  await session.step();
  expect(committed).toEqual(["Hallo", "Welt"]);
  expect(session.tentativeWords.map((w) => w.word)).toEqual(["geht"]);
  expect(session.latencyStats.count).toBe(2);

  // Finalize commits remaining word and clears tentative preview
  await session.finalize();
  expect(committed).toEqual(["Hallo", "Welt", "geht"]);
  expect(session.tentativeWords).toEqual([]);
});

test("atomicRenameWithRetry retries transient Windows EPERM/EBUSY locks and rethrows non-retryable errors (#85)", async () => {
  let calls = 0;
  await atomicRenameWithRetry("a.tmp", "a.json", async () => {
    calls += 1;
    if (calls < 3) {
      const err = new Error("locked") as NodeJS.ErrnoException;
      err.code = calls === 1 ? "EPERM" : "EBUSY";
      throw err;
    }
  });
  expect(calls).toBe(3);

  await expect(atomicRenameWithRetry("a.tmp", "a.json", async () => {
    const err = new Error("missing") as NodeJS.ErrnoException;
    err.code = "ENOENT";
    throw err;
  })).rejects.toThrow(/missing/iu);
});
