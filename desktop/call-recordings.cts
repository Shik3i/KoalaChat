/**
 * Streaming local call audio recordings (16 kHz, 16-bit mono PCM WAV) stored inside `<transcriptFolder>/Aufnahmen/`.
 * Writes chunks straight to disk so multi-hour calls never accumulate large buffers in RAM.
 */
import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { join } from "node:path";

export const recordingsFolderName = "Aufnahmen";
const sampleRate = 16_000;
const headerBytes = 44;
const maxChunkBytes = 2 * 1024 * 1024;
const maxFileBytes = 512 * 1024 * 1024;

type ActiveRecording = {
  id: string;
  file: string;
  path: string;
  folder: string;
  handle: FileHandle;
  dataBytes: number;
  chain: Promise<void>;
  closed: boolean;
};

function safeBaseName(room: string, start: number): string {
  const date = new Date(Number.isFinite(start) ? start : Date.now());
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}`;
  const slug = room
    .replace(/[^\p{L}\p{N} _-]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 60) || "Anruf";
  return `${slug} ${stamp}`;
}

function wavHeader(dataBytes: number): Buffer {
  const buf = Buffer.alloc(headerBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVEfmt ", 8, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

export class CallRecordingStore {
  private readonly openFiles = new Map<string, ActiveRecording>();

  constructor(
    private readonly transcriptFolder: () => string,
    private readonly profileFolder?: () => string | undefined,
  ) {}

  async folder(): Promise<string> {
    const base = this.transcriptFolder();
    const profile = this.profileFolder?.()?.replace(/[^a-z0-9._-]/giu, "").slice(0, 40);
    const dir = profile ? join(base, recordingsFolderName, profile) : join(base, recordingsFolderName);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Invalid recordings folder");
    return dir;
  }

  async start(room: string, start = Date.now()): Promise<{ id: string; file: string; folder: string }> {
    const dir = await this.folder();
    const base = safeBaseName(room, start);
    let file = `${base}.wav`;
    let path = join(dir, file);
    let handle: FileHandle | undefined;
    for (let attempt = 1; attempt <= 50; attempt++) {
      file = attempt === 1 ? `${base}.wav` : `${base}-${attempt}.wav`;
      path = join(dir, file);
      try {
        handle = await open(path, "wx", 0o600);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    if (!handle) throw new Error("Could not create recording file");
    try {
      await handle.write(wavHeader(0), 0, headerBytes, 0);
    } catch (error) {
      await handle.close().catch(() => {});
      await unlink(path).catch(() => {});
      throw error;
    }
    const id = randomUUID();
    this.openFiles.set(id, { id, file, path, folder: dir, handle, dataBytes: 0, chain: Promise.resolve(), closed: false });
    return { id, file, folder: dir };
  }

  append(id: string, pcm16: Uint8Array): Promise<void> {
    const rec = this.openFiles.get(id);
    if (!rec || rec.closed) return Promise.reject(new Error("Unknown recording"));
    if (pcm16.byteLength === 0) return Promise.resolve();
    if (pcm16.byteLength > maxChunkBytes || pcm16.byteLength % 2 !== 0) {
      return Promise.reject(new Error("Invalid audio chunk"));
    }
    const copy = Buffer.from(pcm16);
    const op = rec.chain.catch(() => {}).then(async () => {
      if (rec.closed) return;
      if (rec.dataBytes + copy.byteLength > maxFileBytes) throw new Error("Recording limit reached");
      await rec.handle.write(copy, 0, copy.byteLength, headerBytes + rec.dataBytes);
      rec.dataBytes += copy.byteLength;
    });
    rec.chain = op.catch(() => {});
    return op;
  }

  private readonly finishing = new Set<Promise<unknown>>();

  async finish(id: string): Promise<{ file: string; folder: string; bytes: number }> {
    const rec = this.openFiles.get(id);
    if (!rec) throw new Error("Unknown recording");
    this.openFiles.delete(id);
    const task = (async () => {
      try {
        await rec.chain.catch(() => {});
        rec.closed = true;
        await rec.handle.write(wavHeader(rec.dataBytes), 0, headerBytes, 0);
        await rec.handle.sync().catch(() => {});
        return { file: rec.file, folder: rec.folder, bytes: headerBytes + rec.dataBytes };
      } finally {
        await rec.handle.close().catch(() => {});
      }
    })();
    this.finishing.add(task);
    try {
      return await task;
    } finally {
      this.finishing.delete(task);
    }
  }

  async closeAll(): Promise<void> {
    const ids = [...this.openFiles.keys()];
    await Promise.all([
      ...ids.map((id) => this.finish(id).catch(() => {})),
      ...Array.from(this.finishing, (task) => task.catch(() => {})),
    ]);
  }
}
