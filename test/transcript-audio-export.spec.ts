import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  TRANSCRIPT_AUDIO_HEADER_BYTES,
  buildWavHeader,
  isValidArchivedWav,
  mixTranscriptAudioToFile,
  parseArchivedAudioName,
} = require("../dist-main/transcript-audio-export.cjs") as typeof import("../desktop/transcript-audio-export.cts");

function makeToneWav(sampleValue: number, ms: number): Buffer {
  const samples = Math.round(ms * 16);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) pcm.writeInt16LE(sampleValue, i * 2);
  return Buffer.concat([buildWavHeader(pcm.byteLength), pcm]);
}

test("parseArchivedAudioName accepts only valid profile-prefixed WAV section names", () => {
  const prefix = "a".repeat(64) + "-" + "b".repeat(16) + "-";
  const session = "12345678-1234-4234-8234-123456789abc";
  expect(parseArchivedAudioName(`${prefix}${session}-42.wav`, prefix)).toEqual({ session, seq: 42 });
  expect(parseArchivedAudioName(`${prefix}${session}-42.wav.info`, prefix)).toBeUndefined();
  expect(parseArchivedAudioName(`${prefix}../${session}-42.wav`, prefix)).toBeUndefined();
  expect(parseArchivedAudioName(`other-${session}-42.wav`, prefix)).toBeUndefined();
});

test("mixTranscriptAudioToFile skips same-source overlap, mixes distinct speakers, and caps silence gaps", async () => {
  const dir = mkdtempSync(join(tmpdir(), "koala-audio-export-"));
  try {
    const outPath = join(dir, "merged.wav");
    const files = new Map<string, Buffer>([
      ["s1-a", makeToneWav(1000, 100)], // 0..100ms, source micA
      ["s1-b", makeToneWav(1000, 100)], // 50..150ms, source micA (50ms overlap must NOT double!)
      ["s2-a", makeToneWav(2000, 100)], // 50..150ms, source micB (simultaneous speaker SHOULD mix to 3000!)
      ["s1-c", makeToneWav(500, 50)],   // 10_000..10_050ms (long gap capped to 1500ms)
    ]);
    const result = await mixTranscriptAudioToFile(
      [
        { path: "s1-a", at: 1_000, speaker: "Me", source: "micA" },
        { path: "s1-b", at: 1_050, speaker: "Me", source: "micA" },
        { path: "s2-a", at: 1_050, speaker: "Peer", source: "micB" },
        { path: "s1-c", at: 11_000, speaker: "Me", source: "micA" },
      ],
      async (p) => files.get(p)!,
      outPath,
    );
    expect(result.sections).toBe(4);
    // 150ms spoken cluster + 1500ms capped gap + 50ms tail = 1700ms
    expect(result.durationMs).toBe(1700);
    const wav = readFileSync(outPath);
    expect(isValidArchivedWav(wav)).toBe(true);
    expect(wav.readUInt32LE(40)).toBe(1700 * 32);
    // t = 10ms -> only micA (1000)
    expect(wav.readInt16LE(TRANSCRIPT_AUDIO_HEADER_BYTES + 10 * 32)).toBe(1000);
    // t = 75ms -> micA (NOT doubled: 1000) + micB (2000) = 3000
    expect(wav.readInt16LE(TRANSCRIPT_AUDIO_HEADER_BYTES + 75 * 32)).toBe(3000);
    // t = 500ms -> inside capped silence gap (0)
    expect(wav.readInt16LE(TRANSCRIPT_AUDIO_HEADER_BYTES + 500 * 32)).toBe(0);
    // t = 1660ms -> inside tail segment (500)
    expect(wav.readInt16LE(TRANSCRIPT_AUDIO_HEADER_BYTES + 1660 * 32)).toBe(500);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
