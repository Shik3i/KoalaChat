import { expect, test } from "@playwright/test";
import { MutedSpeakingDetector } from "../src/muted-speaking";
import { CallAwayTracker, classifyAwayRule, parseAwayModelJson } from "../src/call-away";
import {
  buildScrolledPrompt, HannSincDownsampler, HypothesisBuffer, isLowConfidenceSegment,
  mergeBpeWords, selectSegmentTrimTime, summarizeLatencyMs,
} from "../src/whisper-stream";
import { RawMicCapture } from "../src/raw-mic-capture";

test("RawMicCapture ref-counts a single stream across Whisper and Muted-Speaking", async () => {
  let getUserMediaCalls = 0;
  let stoppedTracks = 0;
  const fakeStream = {
    getAudioTracks: () => [{ readyState: "live", addEventListener: () => {}, stop: () => { stoppedTracks++; } }],
    getTracks: () => [{ readyState: "live", addEventListener: () => {}, stop: () => { stoppedTracks++; } }],
  } as unknown as MediaStream;
  const capture = new RawMicCapture({
    getUserMedia: async (constraints) => {
      getUserMediaCalls++;
      expect(constraints.audio).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
      return fakeStream;
    },
  });
  const s1 = await capture.acquire("whisper");
  const s2 = await capture.acquire("muted-speaking");
  expect(s1).toBe(s2);
  expect(getUserMediaCalls).toBe(1);
  expect(capture.refCount).toBe(2);
  capture.release("whisper");
  expect(stoppedTracks).toBe(0);
  capture.release("muted-speaking");
  expect(stoppedTracks).toBe(1);
});

test("MutedSpeakingDetector respects hysteresis, grace, cooldown, PTT and snooze modes", () => {
  const det = new MutedSpeakingDetector();
  const muted = { inCall: true, muted: true, deafened: false, ptt: false, notifyEnabled: true, soundEnabled: true };
  // First transition sets mutedAt = 1000
  expect(det.pushRms(0.05, muted, 1000)).toBeUndefined();
  // Second hit at 1040 (within 300ms mute grace) -> triggers visual speak, NO tone!
  expect(det.pushRms(0.05, muted, 1040)).toEqual({ type: "speak", playTone: false, at: 1040 });
  // Release after 600ms silence
  expect(det.pushRms(0.001, muted, 1700)).toMatchObject({ type: "stop" });
  // Speak again after grace & cooldown -> tone plays!
  expect(det.pushRms(0.05, muted, 5200)).toBeUndefined();
  expect(det.pushRms(0.05, muted, 5240)).toEqual({ type: "speak", playTone: true, at: 5240 });
  // Immediately unmute -> stop
  expect(det.syncState({ ...muted, muted: false }, 5500)).toMatchObject({ type: "stop" });
  // PTT mode never triggers
  expect(det.pushRms(0.1, { ...muted, ptt: true }, 10000)).toBeUndefined();
  expect(det.pushRms(0.1, { ...muted, ptt: true }, 10040)).toBeUndefined();
  // Snooze until-unmute suppresses until unmuted, then resets
  det.setSnooze("until-unmute", 11000);
  expect(det.pushRms(0.1, muted, 12000)).toBeUndefined();
  expect(det.pushRms(0.1, muted, 12040)).toBeUndefined();
  det.syncState({ ...muted, muted: false }, 12500);
  expect(det.currentSnooze).toBe("none");
  // Snooze call resets when call ends
  det.setSnooze("call", 13000);
  det.syncState({ ...muted, inCall: false }, 14000);
  expect(det.currentSnooze).toBe("none");
});

test("CallAwayTracker handles DE/EN rules, rejects false positives, and tracks return", async () => {
  expect(classifyAwayRule("bin kurz pissen")).toMatchObject({ state: "away", reason: "toilette" });
  expect(classifyAwayRule("hol mir schnell einen Kaffee")).toMatchObject({ state: "away", reason: "kaffee" });
  expect(classifyAwayRule("I'm grabbing a coffee, brb")).toMatchObject({ state: "away", reason: "kaffee" });
  expect(classifyAwayRule("bin wieder da")).toMatchObject({ state: "back" });
  // False-positive guards
  expect(classifyAwayRule("der hat gesagt, er geht pissen")).toMatchObject({ state: "none" });
  expect(classifyAwayRule("ich war kurz auf dem Klo")).toMatchObject({ state: "none" });
  expect(classifyAwayRule("gehst du kurz aufs Klo?")).toMatchObject({ state: "none" });
  expect(parseAwayModelJson('<think>hmm</think>{"state":"away","reason":"tuer"}')).toEqual({
    state: "away", reason: "tuer", confidence: "model",
  });

  const tracker = new CallAwayTracker();
  await tracker.ingestLine({ speakerId: "@bob:x", speakerName: "Bob", text: "bin kurz pissen", own: false, at: 10_000 });
  await tracker.ingestLine({ speakerId: "@me:x", speakerName: "Me", text: "bin kurz weg", own: true, at: 10_500 });
  expect(tracker.list(12_000).map((e) => e.speakerId)).toEqual(["@bob:x"]);
  const ret = await tracker.ingestLine({ speakerId: "@bob:x", speakerName: "Bob", text: "so wieder da", own: false, at: 70_000 });
  expect(ret.returned?.durationMs).toBe(60_000);
  expect(tracker.list(70_000)).toHaveLength(0);
  // Timeout clears stale entries after 15 minutes
  await tracker.ingestLine({ speakerId: "@bob:x", speakerName: "Bob", text: "bin gleich wieder", own: false, at: 100_000 });
  expect(tracker.list(100_000 + 15 * 60 * 1000)).toHaveLength(0);
});

test("Whisper LocalAgreement-2 merges BPE tokens, prevents prompt skip and trims at segment boundary", () => {
  const merged = mergeBpeWords([
    { word: " Abs", start: 0.0, end: 0.2 },
    { word: "icht", start: 0.2, end: 0.5 },
    { word: " war", start: 0.5, end: 0.8 },
    { word: ".", start: 0.8, end: 0.9 },
  ]);
  expect(merged.map((w) => w.word)).toEqual(["Absicht", "war."]);

  const buf = new HypothesisBuffer();
  buf.insert([{ word: "Hallo", start: 0.0, end: 0.5 }, { word: "Welt", start: 0.5, end: 1.0 }, { word: "wie", start: 1.0, end: 1.3 }], 0);
  expect(buf.flush()).toEqual([]); // first pass is all tentative
  buf.insert([{ word: "Hallo", start: 0.0, end: 0.5 }, { word: "Welt", start: 0.5, end: 1.0 }, { word: "geht", start: 1.0, end: 1.4 }], 0);
  expect(buf.flush().map((w) => w.word)).toEqual(["Hallo", "Welt"]);
  expect(buf.tentative.map((w) => w.word)).toEqual(["geht"]);
  // Only text BEFORE bufferStartSec appears in scrolled prompt
  expect(buildScrolledPrompt(buf.committed, 0.8)).toBe("Hallo");
  expect(buildScrolledPrompt(buf.committed, 1.5)).toBe("Hallo Welt");
  // Trim only at penultimate committed segment end
  expect(selectSegmentTrimTime(
    [{ start: 0, end: 5, text: "a" }, { start: 5, end: 11, text: "b" }, { start: 11, end: 17, text: "c" }],
    0, 17, 12, 15,
  )).toBe(5);
  expect(isLowConfidenceSegment({ avg_logprob: -1.5 })).toBe(true);
  expect(isLowConfidenceSegment({ avg_logprob: -0.3 })).toBe(false);
  expect(summarizeLatencyMs([1000, 2000, 3000, 4000])).toMatchObject({ meanMs: 2500, p95Ms: 4000, count: 4 });

  const ds = new HannSincDownsampler(48_000, 16_000, 15);
  const out = ds.process(new Float32Array(4800));
  expect(out.length).toBeGreaterThan(1500);
  expect(out.length).toBeLessThan(1700);
});
