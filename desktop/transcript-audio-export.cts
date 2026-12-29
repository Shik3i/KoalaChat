import { Buffer } from "node:buffer";
import { open, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";

export const TRANSCRIPT_AUDIO_SAMPLE_RATE = 16_000;
export const TRANSCRIPT_AUDIO_BYTES_PER_SAMPLE = 2;
export const TRANSCRIPT_AUDIO_BYTES_PER_MS = TRANSCRIPT_AUDIO_SAMPLE_RATE * TRANSCRIPT_AUDIO_BYTES_PER_SAMPLE / 1000; // 32
export const TRANSCRIPT_AUDIO_HEADER_BYTES = 44;
export const TRANSCRIPT_AUDIO_MAX_SECTION_BYTES = 28_000 * TRANSCRIPT_AUDIO_BYTES_PER_MS + TRANSCRIPT_AUDIO_HEADER_BYTES;
const MAX_GAP_MS = 1_500;
const FLUSH_WINDOW_MS = 30_000;
const SAMPLES_PER_MS = TRANSCRIPT_AUDIO_SAMPLE_RATE / 1000; // 16

export type TranscriptAudioSegmentInfo = {
  session: string;
  seq: number;
  at: number;
  speaker: string;
  source: string;
  bytes: number;
  durationMs: number;
};

export type ExportAudioSection = {
  path: string;
  at: number;
  speaker: string;
  source: string;
};

const nameTailPattern = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-(\d{1,6})\.wav$/u;

export function parseArchivedAudioName(name: string, prefix: string): { session: string; seq: number } | undefined {
  if (!name.startsWith(prefix)) return undefined;
  const match = nameTailPattern.exec(name.slice(prefix.length));
  if (!match) return undefined;
  const seq = Number(match[2]);
  if (!Number.isInteger(seq) || seq < 0 || seq >= 1_000_000) return undefined;
  return { session: match[1], seq };
}

export function isValidArchivedWav(bytes: Buffer): boolean {
  return bytes.length > TRANSCRIPT_AUDIO_HEADER_BYTES &&
    bytes.length <= TRANSCRIPT_AUDIO_MAX_SECTION_BYTES &&
    bytes.length % 2 === 0 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WAVE" &&
    bytes.toString("ascii", 36, 40) === "data" &&
    bytes.readUInt16LE(20) === 1 &&
    bytes.readUInt16LE(22) === 1 &&
    bytes.readUInt32LE(24) === TRANSCRIPT_AUDIO_SAMPLE_RATE &&
    bytes.readUInt16LE(34) === 16;
}

export function buildWavHeader(pcmBytes: number): Buffer {
  const safeBytes = Math.max(0, Math.min(0xffff_ffff - 36, Math.floor(pcmBytes)));
  const header = Buffer.alloc(TRANSCRIPT_AUDIO_HEADER_BYTES);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + safeBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(TRANSCRIPT_AUDIO_SAMPLE_RATE, 24);
  header.writeUInt32LE(TRANSCRIPT_AUDIO_SAMPLE_RATE * TRANSCRIPT_AUDIO_BYTES_PER_SAMPLE, 28);
  header.writeUInt16LE(TRANSCRIPT_AUDIO_BYTES_PER_SAMPLE, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(safeBytes, 40);
  return header;
}

function clampInt16(value: number): number {
  if (value > 32767) return 32767;
  if (value < -32768) return -32768;
  return value | 0;
}

/**
 * Streams archived transcript WAV sections into a single valid 16 kHz mono 16-bit PCM WAV file.
 * - Overlapping chunks from the same microphone/source are skipped so audio is never doubled.
 * - Simultaneous audio from different speakers/sources is summed in Int32 space and clamped.
 * - Silences longer than 1.5 s between spoken clusters are shortened to 1.5 s.
 * - Memory usage stays bounded even for multi-hour calls.
 */
export async function mixTranscriptAudioToFile(
  sections: ExportAudioSection[],
  read: (path: string) => Promise<Uint8Array>,
  outPath: string,
  signal?: AbortSignal,
): Promise<{ pcmBytes: number; durationMs: number; sections: number }> {
  const sorted = [...sections].sort((a, b) => a.at - b.at || a.source.localeCompare(b.source) || a.speaker.localeCompare(b.speaker));
  if (!sorted.length) throw new Error("No audio sections");

  const tempPath = `${outPath}.${randomUUID()}.tmp`;
  const handle = await open(tempPath, "w", 0o600);
  let totalPcmBytes = 0;
  let writtenSections = 0;

  let windowStartMs = 0;
  let hasWindow = false;
  let windowSamples = new Int32Array(0);
  let windowLen = 0;
  const lastEndSampleBySource = new Map<string, number>();

  const ensureCapacity = (needed: number) => {
    if (needed <= windowSamples.length) return;
    const nextCap = Math.max(needed, Math.max(windowSamples.length * 2, SAMPLES_PER_MS * 10_000));
    const grown = new Int32Array(nextCap);
    if (windowLen > 0) grown.set(windowSamples.subarray(0, windowLen), 0);
    windowSamples = grown;
  };

  const writeSamples = async (count: number) => {
    if (count <= 0) return;
    const out = Buffer.allocUnsafe(count * 2);
    for (let i = 0; i < count; i++) out.writeInt16LE(clampInt16(windowSamples[i]), i * 2);
    await handle.writeFile(out);
    totalPcmBytes += out.byteLength;
  };

  const writeSilenceMs = async (ms: number) => {
    let remaining = Math.round(ms * SAMPLES_PER_MS) * 2;
    if (remaining <= 0) return;
    const chunk = Buffer.alloc(Math.min(remaining, 64 * 1024));
    while (remaining > 0) {
      const size = Math.min(remaining, chunk.byteLength);
      await handle.writeFile(size === chunk.byteLength ? chunk : chunk.subarray(0, size));
      totalPcmBytes += size;
      remaining -= size;
    }
  };

  const flushPrefix = async (sampleCount: number) => {
    const count = Math.min(sampleCount, windowLen);
    if (count <= 0) return;
    await writeSamples(count);
    const tail = windowLen - count;
    if (tail > 0) windowSamples.copyWithin(0, count, windowLen);
    windowSamples.fill(0, tail, windowLen);
    windowLen = tail;
    windowStartMs += count / SAMPLES_PER_MS;
  };

  try {
    await handle.writeFile(buildWavHeader(0));
    for (const section of sorted) {
      signal?.throwIfAborted();
      const raw = await read(section.path);
      const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
      try {
        if (!isValidArchivedWav(bytes)) continue;
        const sampleCount = (bytes.length - TRANSCRIPT_AUDIO_HEADER_BYTES) / 2;
        if (sampleCount <= 0) continue;

        if (!hasWindow) {
          windowStartMs = section.at;
          hasWindow = true;
        } else {
          const windowEndMs = windowStartMs + windowLen / SAMPLES_PER_MS;
          if (section.at > windowEndMs) {
            await writeSamples(windowLen);
            windowSamples.fill(0, 0, windowLen);
            windowLen = 0;
            const gapMs = section.at - windowEndMs;
            if (gapMs > 0) await writeSilenceMs(Math.min(gapMs, MAX_GAP_MS));
            windowStartMs = section.at;
            lastEndSampleBySource.clear();
          } else if (section.at - windowStartMs >= FLUSH_WINDOW_MS) {
            const flushCount = Math.floor((section.at - windowStartMs) * SAMPLES_PER_MS);
            await flushPrefix(flushCount);
          }
        }

        const startSampleOffset = Math.max(0, Math.round((section.at - windowStartMs) * SAMPLES_PER_MS));
        const sourceKey = `${section.source}\0${section.speaker}`;
        const absoluteStartMs = section.at;
        const previousEndMs = lastEndSampleBySource.get(sourceKey) ?? -Infinity;
        const skipSamples = previousEndMs > absoluteStartMs
          ? Math.min(sampleCount, Math.round((previousEndMs - absoluteStartMs) * SAMPLES_PER_MS))
          : 0;
        const endOffset = startSampleOffset + sampleCount;
        if (skipSamples < sampleCount) {
          ensureCapacity(endOffset);
          for (let i = skipSamples; i < sampleCount; i++) {
            const pcmOffset = TRANSCRIPT_AUDIO_HEADER_BYTES + i * 2;
            const idx = startSampleOffset + i;
            windowSamples[idx] += bytes.readInt16LE(pcmOffset);
          }
          if (endOffset > windowLen) windowLen = endOffset;
          const sectionEndMs = absoluteStartMs + sampleCount / SAMPLES_PER_MS;
          if (sectionEndMs > previousEndMs) lastEndSampleBySource.set(sourceKey, sectionEndMs);
          writtenSections++;
        }
      } finally {
        bytes.fill(0);
      }
    }

    if (!writtenSections) throw new Error("No valid audio sections");
    if (windowLen > 0) {
      await writeSamples(windowLen);
      windowLen = 0;
    }

    // Backfill the exact RIFF and data chunk sizes at byte 0.
    const header = buildWavHeader(totalPcmBytes);
    await handle.write(header, 0, header.byteLength, 0);
    await handle.sync();
    await handle.close();
    await rename(tempPath, outPath);
    return {
      pcmBytes: totalPcmBytes,
      durationMs: Math.round(totalPcmBytes / TRANSCRIPT_AUDIO_BYTES_PER_MS),
      sections: writtenSections,
    };
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(tempPath).catch(() => {});
    throw error;
  }
}
