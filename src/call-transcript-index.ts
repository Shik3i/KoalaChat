/**
 * F-46 M3: call transcripts in the search. Every own transcript of the open profile becomes a few search documents
 * (the head, then one per minute of raw text) in the profile's `SearchIndex`, and, where the owner made the call's
 * chat semantically searchable, in its `SemanticIndex`. Changes replace the entries, trash and delete remove them,
 * restore brings them back: the index follows the profile's listing, never another profile's files.
 */
import { clock, isMarker, parseFrontMatter, parseTranscript, type ParsedTranscript } from "./call-transcript-doc";
import type { IndexedDoc } from "./search-index";
import type { Platform } from "./platform";
import { t } from "./i18n";

export const transcriptEventPrefix = "transcript:";

/** Event id of one search document of a transcript; the file name is part of it, so all of a file go together. */
export function transcriptEventId(file: string, part: string): string {
  return `${transcriptEventPrefix}${file}#${part}`;
}

/** The transcript file a search document comes from, or undefined for a chat message. */
export function transcriptFileOf(eventId: string): string | undefined {
  if (!eventId.startsWith(transcriptEventPrefix)) return undefined;
  const hash = eventId.lastIndexOf("#");
  return hash > transcriptEventPrefix.length ? eventId.slice(transcriptEventPrefix.length, hash) : undefined;
}

/** Plain text of the head, without callout markers and table rules; empty while there is no summary. */
export function headPlainText(headText: string): string {
  if (!headText.trim() || /^> \[!info\]/mu.test(headText)) return "";
  return headText.split(/\r?\n/u)
    .map((line) => line.replace(/^>\s?/u, "").replace(/^\[!\w+\]-?\s*/u, "").replace(/^#+\s*/u, "").replace(/\*\*/gu, ""))
    .filter((line) => line.trim() && !/^\|?\s*-{3}/u.test(line))
    .join("\n").trim();
}

/** Search documents of one transcript: the head (if any) and one document per minute of raw text. */
export function transcriptIndexDocs(file: string, parsed: ParsedTranscript): IndexedDoc[] {
  const { meta } = parsed;
  const roomName = meta.title || t("transcripts.headingDefault", { room: meta.room });
  const docs: IndexedDoc[] = [];
  const head = headPlainText(parsed.headText);
  if (head) {
    docs.push({ roomId: meta.roomId, roomName, eventId: transcriptEventId(file, "head"), sender: "", senderName: t("transcripts.indexHead"),
      body: head.slice(0, 4_000), timestamp: meta.start, hasAttachment: false });
  }
  const minutes = new Map<string, { at: number; speakers: Set<string>; lines: string[] }>();
  for (const entry of [...parsed.entries].sort((a, b) => a.at - b.at)) {
    if (isMarker(entry)) continue;
    const key = clock(entry.at, false) + "@" + Math.floor(entry.at / 60_000);
    const minute = minutes.get(key) ?? { at: entry.at, speakers: new Set(), lines: [] };
    minute.speakers.add(entry.speaker);
    minute.lines.push(`${entry.speaker}: ${entry.text}`);
    minutes.set(key, minute);
  }
  for (const minute of minutes.values()) {
    docs.push({ roomId: meta.roomId, roomName, eventId: transcriptEventId(file, String(Math.floor(minute.at / 60_000))), sender: "",
      senderName: [...minute.speakers].join(", "), body: minute.lines.join("\n").slice(0, 4_000), timestamp: minute.at, hasAttachment: false });
  }
  return docs;
}

/** What the indexer needs of the search indexes of the open profile. */
export type TranscriptIndexTarget = {
  setTranscript(file: string, docs: IndexedDoc[]): void;
  removeTranscript(file: string): void;
  transcriptFiles(): string[];
};

export type TranscriptSemanticTarget = {
  setTranscript(file: string, items: { roomId: string; eventId: string; timestamp: number; text: string }[]): void;
  removeTranscript(file: string): void;
};

/**
 * Keeps both indexes in step with the transcripts of the open profile. `sync` compares the listing with what was
 * indexed (by modification time) and only reads files that changed; it never sees files of another profile.
 */
export function createTranscriptIndexer(deps: {
  platform: Platform;
  search(): TranscriptIndexTarget | undefined;
  semantic?(): TranscriptSemanticTarget | undefined;
}) {
  const seen = new Map<string, number>();
  let running: Promise<void> | undefined;
  let again = false;
  let generation = 0;

  async function index(file: string, runGen: number) {
    const search = deps.search();
    if (!search || !deps.platform.readTranscript || runGen !== generation) return;
    let parsed: ParsedTranscript | undefined;
    try { parsed = parseTranscript(await deps.platform.readTranscript(file)); }
    catch { parsed = undefined; }
    if (runGen !== generation) return;
    if (!parsed) { remove(file); return; }
    const docs = transcriptIndexDocs(file, parsed);
    search.setTranscript(file, docs);
    deps.semantic?.()?.setTranscript(file, docs.map((doc) => ({ roomId: doc.roomId, eventId: doc.eventId, timestamp: doc.timestamp, text: doc.body })));
  }

  function remove(file: string) {
    seen.delete(file);
    deps.search()?.removeTranscript(file);
    deps.semantic?.()?.removeTranscript(file);
  }

  async function run(runGen: number) {
    const search = deps.search();
    if (!search || !deps.platform.listTranscripts || runGen !== generation) return;
    const listing = await deps.platform.listTranscripts();
    if (runGen !== generation) return;
    const current = new Map(listing.files.filter((file) => parseFrontMatter(file.head)).map((file) => [file.name, file.modified]));
    // Trashed, deleted or moved away: out of both indexes. Restored files come back through the listing.
    for (const file of new Set([...seen.keys(), ...search.transcriptFiles()])) if (!current.has(file)) remove(file);
    for (const [file, modified] of current) {
      if (runGen !== generation) return;
      if (seen.get(file) === modified && search.transcriptFiles().includes(file)) continue;
      await index(file, runGen);
      if (runGen !== generation) return;
      seen.set(file, modified);
    }
  }

  return {
    /** Brings the indexes up to date with the listing; concurrent calls fold into one more run. */
    sync(): Promise<void> {
      if (running) { again = true; return running; }
      const runGen = generation;
      running = (async () => {
        do {
          again = false;
          if (runGen !== generation) break;
          await run(runGen).catch(() => {});
        } while (again && runGen === generation);
      })().finally(() => { running = undefined; });
      return running;
    },
    /** One file changed (head, speakers, title): read it again now. */
    async refresh(file: string) {
      seen.delete(file);
      await index(file, generation);
    },
    remove,
    /** Lock, logout or profile switch: the next profile starts from its own listing. */
    reset() { generation++; seen.clear(); },
  };
}
