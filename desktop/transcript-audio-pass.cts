import { Buffer } from "node:buffer";

type AudioSection = { path: string; at: number; speaker: string; source: string };
const bytesPerMs = 32; // signed 16-bit mono PCM, 16 kHz
const maxBytes = 28_000 * bytesPerMs;
const headerBytes = 44;

export async function* transcriptAudioWindows(sections: AudioSection[], read: (path: string) => Promise<Uint8Array>) {
  sections.sort((a, b) => a.source.localeCompare(b.source) || a.speaker.localeCompare(b.speaker) || a.at - b.at);
  let window: { speaker: string; source: string; at: number; wav: Buffer; length: number } | undefined;
  for (const section of sections) {
    const data = await read(section.path);
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    try {
      if (bytes.length <= headerBytes || bytes.length > maxBytes + headerBytes || bytes.length % 2 ||
          bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 36, 40) !== "data" ||
          bytes.readUInt16LE(22) !== 1 || bytes.readUInt32LE(24) !== 16000 || bytes.readUInt16LE(34) !== 16) {
        throw new Error("Invalid archived transcript audio");
      }
      const length = bytes.length - headerBytes;
      const offset = window ? (section.at - window.at) * bytesPerMs : 0;
      if (window && (window.source !== section.source || window.speaker !== section.speaker ||
          offset - window.length > 1_200 * bytesPerMs || offset + length > maxBytes)) {
        yield finishWindow(window);
        window = undefined;
      }
      if (!window) {
        window = { ...section, wav: Buffer.alloc(headerBytes + maxBytes), length };
        bytes.copy(window.wav);
      } else {
        // Audio in an overlap is the same microphone and time. Use it once.
        const skip = Math.min(length, Math.max(0, window.length - offset));
        bytes.copy(window.wav, headerBytes + offset + skip, headerBytes + skip);
        window.length = Math.max(window.length, offset + length);
      }
    } finally { bytes.fill(0); }
  }
  if (window) yield finishWindow(window);
}

function finishWindow(window: { wav: Buffer; length: number; at: number; speaker: string }) {
  const { wav, length, at, speaker } = window;
  let peak = 0;
  let energy = 0;
  const levels: number[] = [];
  for (let offset = headerBytes; offset < headerBytes + length; offset += 2) {
    const sample = wav.readInt16LE(offset);
    peak = Math.max(peak, Math.abs(sample));
    energy += sample * sample;
    if ((offset + 2 - headerBytes) % (20 * bytesPerMs) === 0) {
      levels.push(Math.sqrt(energy / 320));
      energy = 0;
    }
  }
  levels.sort((a, b) => a - b);
  const level = levels[Math.floor((levels.length - 1) * 0.9)] ?? 0;
  const gain = Math.min(4, level ? 1638 / level : 1, peak ? 29490 / peak : 1);
  for (let offset = headerBytes; offset < headerBytes + length; offset += 2) {
    wav.writeInt16LE(Math.round(gain * wav.readInt16LE(offset)), offset);
  }
  wav.writeUInt32LE(36 + length, 4);
  wav.writeUInt32LE(length, 40);
  return { wav: wav.subarray(0, headerBytes + length), at, speaker };
}
