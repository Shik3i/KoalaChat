/**
 * F-46: plain Markdown files of transcribed calls in a folder the owner chose (default Documents/KoalaChat/Anrufe).
 * The renderer writes the content; this side only touches direct `.md` children of that folder and of its
 * `.papierkorb` trash, never follows links and never overwrites or trashes a file that KoalaChat did not write.
 * Several profiles may share one folder: every file carries the `profile` tag of the profile that wrote it, and a
 * profile only lists, writes, trashes, restores and deletes its own files. Files without a tag (written before the
 * tag existed) belong to nobody until a profile claims them on an explicit request or with proof from its spool.
 */
import { lstat, mkdir, open, readdir, unlink, utimes, writeFile } from "node:fs/promises";
import { atomicRenameWithRetry } from "./atomic-write.cjs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";

export const trashFolderName = ".papierkorb";
const maxTranscriptBytes = 8 * 1024 * 1024;
const headBytes = 4096;
const namePattern = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,150}\.md$/u;

export type TranscriptListing = {
  files: { name: string; size: number; modified: number; head: string }[];
  trash: { name: string; trashedAt: number; head: string }[];
  /** KoalaChat files without a profile tag; automatic retention leaves them alone. */
  unassigned: { name: string; trashed: boolean; modified: number; head: string }[];
};

/** Tag of one profile in the front matter. Derived from the profile key, so the file does not name the account. */
export function transcriptProfileTag(stateKey: string): string {
  return createHash("sha256").update("koalachat-transcripts\0" + stateKey).digest("hex").slice(0, 16);
}

const reservedWindowsName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;

export function validTranscriptName(name: unknown): name is string {
  return typeof name === "string" && namePattern.test(name) && !name.includes("..") && !reservedWindowsName.test(name);
}

/** True when the start of a file carries the front matter KoalaChat writes. */
export function ownTranscriptHead(head: string): boolean {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(head);
  return Boolean(front && /^generator:\s*koalachat\s*$/mu.test(front[1]) && /^call:\s*\S/mu.test(front[1]));
}

/** The profile tag of a KoalaChat file: a tag, `null` for a file without one, `undefined` for any other file. */
export function headProfile(head: string): string | null | undefined {
  if (!ownTranscriptHead(head)) return undefined;
  const front = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(head)![1];
  const lines = [...front.matchAll(/^profile:\s*(.*)$/gmu)];
  if (!lines.length) return null;
  const tag = /^["']?([0-9a-f]{16})["']?\s*$/u.exec(lines[0][1]);
  // A broken or doubled tag is nobody's: neither this profile nor automatic retention may touch the file.
  return lines.length === 1 && tag ? tag[1] : "";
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
  constructor(private readonly folder: () => string, private readonly profile: () => string) {}

  private async root(create: boolean) {
    const root = this.folder();
    if (create) await mkdir(root, { recursive: true, mode: 0o700 });
    const info = await lstat(root).catch(() => undefined);
    if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error("Invalid transcript folder");
    return info ? root : undefined;
  }

  /** A file of this profile, or `undefined` when there is none; any other file at that name is refused. */
  private async ownFile(path: string) {
    const info = await regularFile(path);
    if (!info) return undefined;
    if (info.size > maxTranscriptBytes || headProfile(await readHead(path)) !== this.profile()) {
      throw new Error("Not a transcript of this profile");
    }
    return info;
  }

  private async trashDir(root: string) {
    const trashDir = join(root, trashFolderName);
    const info = await lstat(trashDir).catch(() => undefined);
    return info?.isDirectory() && !info.isSymbolicLink() ? trashDir : undefined;
  }

  async list(): Promise<TranscriptListing> {
    const root = await this.root(false);
    const listing: TranscriptListing = { files: [], trash: [], unassigned: [] };
    if (!root) return listing;
    const profile = this.profile();
    const scan = async (directory: string, trashed: boolean) => {
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !validTranscriptName(entry.name)) continue;
        const path = join(directory, entry.name);
        const info = await regularFile(path);
        if (!info || info.size > maxTranscriptBytes) continue;
        const head = await readHead(path).catch(() => "");
        const owner = headProfile(head);
        if (owner === null) listing.unassigned.push({ name: entry.name, trashed, modified: info.mtimeMs, head });
        else if (owner !== profile) continue;
        else if (trashed) listing.trash.push({ name: entry.name, trashedAt: info.mtimeMs, head });
        else listing.files.push({ name: entry.name, size: info.size, modified: info.mtimeMs, head });
      }
    };
    await scan(root, false);
    const trashDir = await this.trashDir(root);
    if (trashDir) await scan(trashDir, true);
    return listing;
  }

  /**
   * Gives a file without profile tag to this profile. Only on an explicit request of the owner or with proof
   * (this profile's own spool names the file); never by automatic retention.
   */
  async claim(name: unknown, trashed: unknown): Promise<void> {
    if (!validTranscriptName(name)) throw new Error("Invalid transcript name");
    const root = await this.root(false);
    const directory = root && (trashed === true ? await this.trashDir(root) : root);
    const path = directory && join(directory, name);
    const info = path && await regularFile(path);
    if (!path || !info || info.size > maxTranscriptBytes) throw new Error("Transcript not found");
    const handle = await open(path, "r");
    let text: string;
    try { text = await handle.readFile("utf8"); }
    finally { await handle.close(); }
    if (headProfile(text.slice(0, headBytes)) !== null) throw new Error("Not an unassigned transcript");
    const claimed = text.replace(/^(---\r?\n[\s\S]*?)(\r?\n)(generator:)/u, `$1$2profile: "${this.profile()}"$2$3`);
    if (headProfile(claimed.slice(0, headBytes)) !== this.profile()) throw new Error("Not an unassigned transcript");
    const temp = join(directory, `.${name}.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, claimed, { mode: 0o600, flag: "wx", flush: true });
      await atomicRenameWithRetry(temp, path);
      // In the trash the time stamp counts the grace period; claiming must not restart it.
      await utimes(path, info.atime, info.mtime);
    } finally {
      await unlink(temp).catch(() => {});
    }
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
        headProfile(text.slice(0, headBytes)) !== this.profile()) throw new Error("Invalid transcript");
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
      await atomicRenameWithRetry(temp, join(root, target));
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
    await atomicRenameWithRetry(join(root, name), join(trashDir, target));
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
    await atomicRenameWithRetry(from, join(root, target));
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

/**
 * Parses spool file names of one profile: `<profile>-<session>.json` (the call), `<profile>-<session>-<seq>.info`
 * (speaker and time of one section, written first) and `<profile>-<session>-<seq>.wav` (its audio, written last).
 * A section counts only once both are there; an `.info` without audio is a write that never finished.
 */
export function spoolEntries(names: string[], profile: string) {
  const sessions = new Map<string, { meta: boolean; seqs: number[]; orphans: number[] }>();
  const prefix = profile + "-";
  const found = new Map<string, { wav: Set<number>; info: Set<number>; meta: boolean }>();
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const match = /^([0-9a-f-]{36})(?:-(\d{1,6})\.(wav|info)|\.json)$/u.exec(name.slice(prefix.length));
    if (!match || !sessionPattern.test(match[1])) continue;
    const entry = found.get(match[1]) ?? { wav: new Set(), info: new Set(), meta: false };
    if (match[2] === undefined) entry.meta = true;
    else (match[3] === "wav" ? entry.wav : entry.info).add(Number(match[2]));
    found.set(match[1], entry);
  }
  for (const [session, entry] of found) {
    sessions.set(session, {
      meta: entry.meta,
      seqs: [...entry.wav].filter((seq) => entry.info.has(seq)).sort((a, b) => a - b),
      // Audio without info (from before the info file existed) or info without audio; kept until the session is dropped.
      orphans: [...new Set([...entry.wav, ...entry.info])].filter((seq) => !entry.wav.has(seq) || !entry.info.has(seq)).sort((a, b) => a - b),
    });
  }
  return sessions;
}
