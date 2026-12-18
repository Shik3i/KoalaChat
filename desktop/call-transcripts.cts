/**
 * F-46: plain Markdown files of transcribed calls in a folder the owner chose (default Documents/KoalaChat/Anrufe).
 * The renderer writes the content; this side only touches direct `.md` children of that folder and of its
 * `.papierkorb` trash, never follows links and never overwrites or trashes a file that KoalaChat did not write.
 */
import { lstat, mkdir, open, readdir, rename, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export const trashFolderName = ".papierkorb";
const maxTranscriptBytes = 8 * 1024 * 1024;
const headBytes = 4096;
const namePattern = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,150}\.md$/u;

export type TranscriptListing = {
  files: { name: string; size: number; modified: number; head: string }[];
  trash: { name: string; trashedAt: number; head: string }[];
};

export function validTranscriptName(name: unknown): name is string {
  return typeof name === "string" && namePattern.test(name) && !name.includes("..");
}

/** True when the start of a file carries the front matter KoalaChat writes. */
export function ownTranscriptHead(head: string): boolean {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(head);
  return Boolean(front && /^generator:\s*koalachat\s*$/mu.test(front[1]) && /^call:\s*\S/mu.test(front[1]));
}

async function readHead(path: string): Promise<string> {
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(headBytes);
    const { bytesRead } = await handle.read(buffer, 0, headBytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

async function regularFile(path: string) {
  try {
    const info = await lstat(path);
    return info.isFile() && !info.isSymbolicLink() ? info : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export class CallTranscriptStore {
  constructor(private readonly folder: () => string) {}

  private async root(create: boolean) {
    const root = this.folder();
    if (create) await mkdir(root, { recursive: true, mode: 0o700 });
    const info = await lstat(root).catch(() => undefined);
    if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error("Invalid transcript folder");
    return info ? root : undefined;
  }

  private async ownFile(path: string) {
    const info = await regularFile(path);
    if (!info) return undefined;
    if (info.size > maxTranscriptBytes || !ownTranscriptHead(await readHead(path))) throw new Error("Not a KoalaChat transcript");
    return info;
  }

  async list(): Promise<TranscriptListing> {
    const root = await this.root(false);
    if (!root) return { files: [], trash: [] };
    const scan = async (directory: string) => {
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
      const found: { name: string; size: number; modified: number; head: string }[] = [];
      for (const entry of entries) {
        if (!entry.isFile() || !validTranscriptName(entry.name)) continue;
        const path = join(directory, entry.name);
        const info = await regularFile(path);
        if (!info || info.size > maxTranscriptBytes) continue;
        const head = await readHead(path).catch(() => "");
        if (ownTranscriptHead(head)) found.push({ name: entry.name, size: info.size, modified: info.mtimeMs, head });
      }
      return found;
    };
    const files = await scan(root);
    const trashDir = join(root, trashFolderName);
    const trashInfo = await lstat(trashDir).catch(() => undefined);
    const trash = trashInfo?.isDirectory() && !trashInfo.isSymbolicLink()
      ? (await scan(trashDir)).map(({ name, modified, head }) => ({ name, trashedAt: modified, head }))
      : [];
    return { files, trash };
  }

  async read(name: unknown): Promise<string> {
    if (!validTranscriptName(name)) throw new Error("Invalid transcript name");
    const root = await this.root(false);
    if (!root || !await this.ownFile(join(root, name))) throw new Error("Transcript not found");
    const handle = await open(join(root, name), "r");
    try { return await handle.readFile("utf8"); }
    finally { await handle.close(); }
  }

  /**
   * Writes a transcript atomically. With `create` the name gets `-2`, `-3` … until it is free and the
   * final name is returned; without it only an existing KoalaChat transcript may be replaced.
   */
  async write(name: unknown, text: unknown, create: boolean): Promise<string> {
    if (!validTranscriptName(name) || typeof text !== "string" || Buffer.byteLength(text) > maxTranscriptBytes ||
        !ownTranscriptHead(text.slice(0, headBytes))) throw new Error("Invalid transcript");
    const root = (await this.root(true))!;
    let target = name;
    if (create) {
      const stem = name.slice(0, -3);
      for (let index = 2; await lstat(join(root, target)).then(() => true, () => false); index++) {
        if (index > 99) throw new Error("Invalid transcript name");
        target = `${stem}-${index}.md`;
      }
    } else if (!await this.ownFile(join(root, target))) throw new Error("Transcript not found");
    const temp = join(root, `.${target}.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, text, { mode: 0o600, flag: "wx", flush: true });
      if (create && await lstat(join(root, target)).then(() => true, () => false)) throw new Error("Transcript exists");
      await rename(temp, join(root, target));
    } finally {
      await unlink(temp).catch(() => {});
    }
    return target;
  }

  /** Moves a transcript into the trash; its modification time marks when, for the grace period. */
  async trash(name: unknown) {
    if (!validTranscriptName(name)) throw new Error("Invalid transcript name");
    const root = await this.root(false);
    if (!root || !await this.ownFile(join(root, name))) throw new Error("Transcript not found");
    const trashDir = join(root, trashFolderName);
    await mkdir(trashDir, { recursive: true, mode: 0o700 });
    const info = await lstat(trashDir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Invalid transcript folder");
    let target = name;
    for (let index = 2; await lstat(join(trashDir, target)).then(() => true, () => false); index++) target = `${name.slice(0, -3)}-${index}.md`;
    await rename(join(root, name), join(trashDir, target));
    const now = new Date();
    await utimes(join(trashDir, target), now, now);
  }

  async restore(name: unknown): Promise<string> {
    if (!validTranscriptName(name)) throw new Error("Invalid transcript name");
    const root = await this.root(false);
    const from = root && join(root, trashFolderName, name);
    if (!from || !await this.ownFile(from)) throw new Error("Transcript not found");
    let target = name;
    for (let index = 2; await lstat(join(root, target)).then(() => true, () => false); index++) target = `${name.slice(0, -3)}-${index}.md`;
    await rename(from, join(root, target));
    return target;
  }

  /** Deletes a file for good; only from the trash. */
  async purge(name: unknown) {
    if (!validTranscriptName(name)) throw new Error("Invalid transcript name");
    const root = await this.root(false);
    const path = root && join(root, trashFolderName, name);
    if (!path || !await this.ownFile(path)) return;
    await unlink(path);
  }

  /** Path of one transcript or of the folder, for the system's file opener. */
  async pathFor(name?: unknown): Promise<string> {
    if (name === undefined) return (await this.root(true))!;
    if (!validTranscriptName(name)) throw new Error("Invalid transcript name");
    const root = await this.root(false);
    if (!root || !await this.ownFile(join(root, name))) throw new Error("Transcript not found");
    return join(root, name);
  }
}

const sessionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

export function validSpoolSession(session: unknown): session is string {
  return typeof session === "string" && sessionPattern.test(session);
}

export function validSpoolSeq(seq: unknown): seq is number {
  return typeof seq === "number" && Number.isInteger(seq) && seq >= 0 && seq < 1_000_000;
}

/** Parses spool file names `<profile>-<session>-<seq>.wav` and `<profile>-<session>.json` of one profile. */
export function spoolEntries(names: string[], profile: string) {
  const sessions = new Map<string, { meta: boolean; seqs: number[] }>();
  const prefix = profile + "-";
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const match = /^([0-9a-f-]{36})(?:-(\d{1,6})\.wav|\.json)$/u.exec(name.slice(prefix.length));
    if (!match || !sessionPattern.test(match[1])) continue;
    const entry = sessions.get(match[1]) ?? { meta: false, seqs: [] };
    if (match[2] === undefined) entry.meta = true;
    else entry.seqs.push(Number(match[2]));
    sessions.set(match[1], entry);
  }
  for (const entry of sessions.values()) entry.seqs.sort((a, b) => a - b);
  return sessions;
}
