import { expect, test } from "@playwright/test";
import { Downsampler, SpeechSegmenter, captionRate, cleanCaption, encodeWav } from "../src/call-captions";

const tone = (ms: number, level = 0.2) =>
  Float32Array.from({ length: captionRate * ms / 1000 }, (_, i) => Math.sin(i / 5) * level);
const silence = (ms: number) => new Float32Array(captionRate * ms / 1000);

test("live captions cut speech at pauses and never hand silence to Whisper", () => {
  const segmenter = new SpeechSegmenter();
  expect(segmenter.push(silence(3_000))).toEqual([]);
  const segments = segmenter.push(Float32Array.of(...tone(1_500), ...silence(1_000)));
  expect(segments).toHaveLength(1);
  // The speech plus a short lead-in and the pause that ended it.
  expect(segments[0].length / captionRate).toBeGreaterThan(1.5);
  expect(segments[0].length / captionRate).toBeLessThan(2.6);
  // A click is too short to be speech.
  expect(segmenter.push(Float32Array.of(...tone(150), ...silence(1_000)))).toEqual([]);
});

test("live captions cap long speech so text keeps arriving while someone talks", () => {
  const segmenter = new SpeechSegmenter();
  const segments = segmenter.push(tone(30_000));
  expect(segments.length).toBe(2);
  for (const segment of segments) expect(segment.length / captionRate).toBeLessThanOrEqual(12);
  expect(segmenter.flush()?.length).toBeGreaterThan(0);
});

test("live captions downsample to 16 kHz and write a WAV the Whisper host accepts", () => {
  const downsampler = new Downsampler(48_000);
  let total = 0;
  for (let i = 0; i < 10; i++) total += downsampler.push(new Float32Array(4096).fill(0.5)).length;
  expect(Math.abs(total - 40_960 / 3)).toBeLessThanOrEqual(1);
  const wav = encodeWav(Float32Array.of(0, 1, -1));
  const view = new DataView(wav.buffer);
  expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(wav.subarray(8, 12))).toBe("WAVE");
  expect(view.getUint32(24, true)).toBe(16_000);
  expect(wav.byteLength).toBe(50);
  expect(view.getInt16(46, true)).toBe(32767);
});

test("live captions drop Whisper's noise markers and stock phrases", () => {
  expect(cleanCaption("[BLANK_AUDIO]")).toBe("");
  expect(cleanCaption(" (Musik) ")).toBe("");
  expect(cleanCaption("Untertitel im Auftrag des ZDF, 2021")).toBe("");
  expect(cleanCaption("Hallo [Lachen] zusammen")).toBe("Hallo zusammen");
});
