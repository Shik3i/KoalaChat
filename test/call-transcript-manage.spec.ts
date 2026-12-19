import { expect, test } from "@playwright/test";
import { parseTranscript, renderTranscript, type TranscriptEntry, type TranscriptMeta } from "../src/call-transcript-doc";
import { createTranscriptIndexer, headPlainText, transcriptFileOf, transcriptIndexDocs } from "../src/call-transcript-index";
import { renameSpeakers, shareText, speakersOf } from "../src/call-transcript-manage";
import { SearchIndex } from "../src/search-index";
import { SemanticIndex } from "../src/semantic-index";
import { TranscriptSession } from "../src/call-transcription";
import { encodeWav } from "../src/call-transcript-audio";
import { parsePreferences } from "../src/preferences";
import type { Conversation } from "../src/connector";
import type { Platform, TranscriptListing } from "../src/platform";

const start = new Date(2026, 11, 18, 17, 0, 0).getTime();
const meta = (overrides: Partial<TranscriptMeta> = {}): TranscriptMeta => ({
  id: "2026-12-18-1700-justus", room: "Justus", roomId: "!r:x", start, end: start + 180_000, participants: ["Ich", "SPEAKER_1"],
  language: "de", transcribedBy: "whisper base-q5_1", recording: false, keep: false, profile: "0123456789abcdef", ...overrides,
});
const entries: TranscriptEntry[] = [
  { at: start + 2_000, speaker: "Ich", text: "Hast du Poe schon installiert?" },
  { at: start + 9_000, speaker: "SPEAKER_1", text: "Nein, der Download hängt bei achtzig Prozent." },
  { at: start + 61_000, marker: true },
  { at: start + 62_000, speaker: "SPEAKER_1", text: "Lass uns morgen um zehn telefonieren." },
];
const head = [
  "> [!summary] Zusammenfassung", "> Poe-Installation hakt, Termin morgen.", "",
  "## Aufgaben", "| Aufgabe | Wer | Bis |", "| --- | --- | --- |", "| Download prüfen | SPEAKER_1 | morgen |", "",
  "## Kernzitate", '> „Der Download hängt" — SPEAKER_1, 17:00', "",
  "> [!quote]- Bereinigte Zeilen", "> 17:00:09 **SPEAKER_1:** Der Download hängt bei 80 %.",
].join("\n");
const applied = { "0b7e3f2a-1c2d-4e5f-8a9b-0c1d2e3f4a5b": [0, 1, 2] };
const summarized = (overrides: Partial<TranscriptMeta> = {}) =>
  renderTranscript({ meta: meta({ summaryBy: "qwen2.5-7b (lokal)", title: "Poe", ...overrides }), entries, headText: head, applied });

function memoryPlatform() {
  const store = new Map<string, string>();
  return { store, load: async (key: string) => store.get(key) ?? null, save: async (key: string, value: string) => { store.set(key, value); } };
}

test("A transcript becomes a head document and one document per minute; markers stay out", () => {
  const parsed = parseTranscript(summarized())!;
  const docs = transcriptIndexDocs("2026-12-18-1700-justus.md", parsed);
  expect(docs.map((doc) => doc.eventId)).toEqual([
    "transcript:2026-12-18-1700-justus.md#head",
    `transcript:2026-12-18-1700-justus.md#${Math.floor((start + 2_000) / 60_000)}`,
    `transcript:2026-12-18-1700-justus.md#${Math.floor((start + 62_000) / 60_000)}`,
  ]);
  expect(docs[0].body).toContain("Poe-Installation hakt");
  expect(docs[0].body).not.toContain("[!summary]");
  expect(docs[1].body).toBe("Ich: Hast du Poe schon installiert?\nSPEAKER_1: Nein, der Download hängt bei achtzig Prozent.");
  expect(docs[1].senderName).toBe("Ich, SPEAKER_1");
  expect(docs.every((doc) => doc.roomId === "!r:x" && doc.roomName === "Poe")).toBe(true);
  expect(transcriptFileOf(docs[2].eventId)).toBe("2026-12-18-1700-justus.md");
  expect(transcriptFileOf("$event:x")).toBeUndefined();
  // Without a summary there is no head document.
  expect(transcriptIndexDocs("a.md", parseTranscript(renderTranscript({ meta: meta(), entries }))!)[0].eventId).toBe("transcript:a.md#" +
    Math.floor((start + 2_000) / 60_000));
  expect(headPlainText("> [!info] Noch keine Zusammenfassung")).toBe("");
});

test("The search index follows a transcript through change, trash, restore and delete", async () => {
  const files = new Map<string, string>([["a.md", summarized()]]);
  let listing: TranscriptListing = { files: [], trash: [], unassigned: [] };
  const list = () => {
    listing = { files: [...files].map(([name, text], index) => ({ name, size: text.length, modified: text.length + index, head: text.slice(0, 4096) })),
      trash: [], unassigned: [] };
    return listing;
  };
  const platform = { readTranscript: async (name: string) => files.get(name)!, listTranscripts: async () => list() } as unknown as Platform;
  const search = new SearchIndex(memoryPlatform() as unknown as Platform, "index-a");
  const indexer = createTranscriptIndexer({ platform, search: () => search });
  await indexer.sync();
  expect(search.query("achtzig").map((hit) => hit.eventId)).toEqual([`transcript:a.md#${Math.floor((start + 2_000) / 60_000)}`]);
  expect(search.transcriptFiles()).toEqual(["a.md"]);
  // A chat sync that prunes the room keeps the transcript: it is not a timeline event.
  search.ingest([{ id: "!r:x", name: "Justus", messages: [], canLoadOlder: false } as unknown as Conversation], true);
  expect(search.query("achtzig")).toHaveLength(1);
  // Changed (speakers renamed): the entry is replaced, not doubled.
  files.set("a.md", renameSpeakers(files.get("a.md")!, { SPEAKER_1: "Justus" })!);
  await indexer.sync();
  expect(search.query("achtzig").map((hit) => hit.senderName)).toEqual(["Ich, Justus"]);
  expect(search.query("SPEAKER_1")).toEqual([]);
  // Trash: gone from the listing, gone from the index. Restore: back.
  const trashed = files.get("a.md")!;
  files.delete("a.md");
  await indexer.sync();
  expect(search.query("achtzig")).toEqual([]);
  expect(search.transcriptFiles()).toEqual([]);
  files.set("a.md", trashed);
  await indexer.sync();
  expect(search.query("achtzig")).toHaveLength(1);
  // A rebuild of the chat index drops transcripts; the next sync puts them back.
  search.rebuild([]);
  await indexer.sync();
  expect(search.query("achtzig")).toHaveLength(1);
  files.delete("a.md");
  await indexer.sync();
  expect(search.size).toBe(0);
});

test("Each profile indexes only its own listing", async () => {
  const filesOf = { a: new Map([["a.md", summarized()]]), b: new Map([["b.md", summarized({ id: "b", roomId: "!b:x" })]]) };
  const indexes = { a: new SearchIndex(memoryPlatform() as unknown as Platform, "index-a"), b: new SearchIndex(memoryPlatform() as unknown as Platform, "index-b") };
  for (const profile of ["a", "b"] as const) {
    const files = filesOf[profile];
    const platform = {
      readTranscript: async (name: string) => { if (!files.has(name)) throw new Error("not this profile"); return files.get(name)!; },
      listTranscripts: async () => ({ files: [...files].map(([name, text]) => ({ name, size: 1, modified: 1, head: text })), trash: [], unassigned: [] }),
    } as unknown as Platform;
    await createTranscriptIndexer({ platform, search: () => indexes[profile] }).sync();
  }
  expect(indexes.a.transcriptFiles()).toEqual(["a.md"]);
  expect(indexes.b.transcriptFiles()).toEqual(["b.md"]);
  expect(indexes.a.query("download").every((hit) => hit.eventId.startsWith("transcript:a.md#"))).toBe(true);
});

test("Semantic vectors of a transcript exist only for chats the owner opted in, and leave with the file", async () => {
  const embedded: string[] = [];
  const platform = {
    ...memoryPlatform(),
    llmEmbed: async ({ inputs }: { inputs: string[] }) => { embedded.push(...inputs); return inputs.map((_, index) => [1, index + 1, 0.5]); },
  } as unknown as Platform;
  const semantic = new SemanticIndex(platform, "semantic-a");
  semantic.setEngine({ profileId: "local", model: "nomic-embed-text" });
  const items = transcriptIndexDocs("a.md", parseTranscript(summarized())!)
    .map((doc) => ({ roomId: doc.roomId, eventId: doc.eventId, timestamp: doc.timestamp, text: doc.body }));
  semantic.setTranscript("a.md", items);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(embedded).toEqual([]);
  semantic.setEnabled("!r:x", "@me:x", true);
  semantic.setTranscript("a.md", items);
  await expect.poll(() => semantic.search({ scale: 1, vector: Int8Array.from([127, 50, 60]) }, {}, 10, -1).length).toBe(3);
  expect(embedded.length).toBe(3);
  // Never used as "similar message" in the chat.
  expect(semantic.nearest({ scale: 1, vector: Int8Array.from([127, 50, 60]) }, { minPool: 1, zMin: -10 })).toEqual([]);
  semantic.removeTranscript("a.md");
  expect(semantic.search({ scale: 1, vector: Int8Array.from([127, 50, 60]) }, {}, 10, -1)).toEqual([]);
});

test("Renaming a speaker changes names only: times, wording, markers, title and the section record stay", () => {
  const before = summarized();
  const parsedBefore = parseTranscript(before)!;
  expect(speakersOf(parsedBefore)).toEqual(["SPEAKER_1", "Ich"]);
  const after = renameSpeakers(before, { SPEAKER_1: "Justus *Admin*", Ich: "Ich" })!;
  const parsed = parseTranscript(after)!;
  expect(parsed.entries.map((entry) => entry.at)).toEqual(parsedBefore.entries.map((entry) => entry.at));
  expect(parsed.entries.map((entry) => "text" in entry ? entry.text : "[!]")).toEqual(parsedBefore.entries.map((entry) => "text" in entry ? entry.text : "[!]"));
  expect(parsed.entries.map((entry) => "speaker" in entry ? entry.speaker : "[!]")).toEqual(["Ich", "Justus Admin", "[!]", "Justus Admin"]);
  expect(parsed.meta.participants).toEqual(["Ich", "Justus Admin"]);
  expect(parsed.meta).toMatchObject({ title: "Poe", summaryBy: "qwen2.5-7b (lokal)", profile: "0123456789abcdef", start, end: start + 180_000 });
  expect(parsed.applied).toEqual(applied);
  expect(parsed.headText).toContain("| Download prüfen | Justus Admin | morgen |");
  expect(parsed.headText).toContain("— Justus Admin, 17:00");
  expect(parsed.headText).toContain("17:00:09 **Justus Admin:**");
  expect(parsed.headText).not.toContain("SPEAKER_1");
  // Only the names differ from the file before.
  expect(after.replaceAll("Justus Admin", "SPEAKER_1")).toBe(before);
  expect(renameSpeakers(before, { SPEAKER_1: "  " })).toBeUndefined();
  expect(renameSpeakers("# keine Mitschrift", { a: "b" })).toBeUndefined();
});

test("Sharing posts the head only, never a raw or cleaned line, and only once there is a summary", () => {
  const text = shareText(parseTranscript(summarized())!)!;
  expect(text).toContain("📝 **Poe**");
  expect(text).toContain("**Zusammenfassung**");
  expect(text).toContain("Poe-Installation hakt, Termin morgen.");
  expect(text).toContain("| Download prüfen | SPEAKER_1 | morgen |");
  expect(text).toContain("qwen2.5-7b (lokal)");
  for (const raw of ["Hast du Poe schon installiert?", "bei achtzig Prozent", "Lass uns morgen um zehn", "Der Download hängt bei 80 %"]) {
    expect(text).not.toContain(raw);
  }
  expect(shareText(parseTranscript(renderTranscript({ meta: meta(), entries }))!)).toBeUndefined();
});

test("Audio is kept only when switched on, before its section leaves the spool", async () => {
  expect(parsePreferences({}).transcriptAudioDays).toBe(0);
  expect(parsePreferences({ transcriptAudioDays: 30 }).transcriptAudioDays).toBe(30);
  expect(parsePreferences({ transcriptAudioDays: 12 }).transcriptAudioDays).toBe(0);
  const files = new Map<string, string>();
  const order: string[] = [];
  const platform = {
    writeTranscript: async (name: string, text: string) => { files.set(name, text); return name; },
    readTranscript: async (name: string) => { if (!files.has(name)) throw new Error("missing"); return files.get(name)!; },
    spoolTranscriptAudio: async () => {},
    spoolTranscriptMeta: async () => {},
    transcribeSpooled: async () => "1\n00:00:00,000 --> 00:00:01,000\nHallo\n",
    dropTranscriptSpool: async (_session: string, seq?: number) => { order.push(seq === undefined ? "drop-session" : `drop-${seq}`); },
    keepTranscriptAudio: async (_session: string, seq: number, file: string) => { order.push(`keep-${seq}-${file}`); },
  };
  let keep = false;
  const session = await TranscriptSession.start(platform, { room: "Justus", roomId: "!r:x", language: "de", participants: [], start });
  session.keepAudio = () => keep;
  await session.addSection("Ich", start + 1_000, encodeWav(new Float32Array(16_000)));
  await expect.poll(() => order.length).toBe(1);
  keep = true;
  await session.addSection("Ich", start + 5_000, encodeWav(new Float32Array(16_000)));
  session.finish(start + 9_000);
  await session.done;
  expect(order).toEqual(["drop-0", "keep-1-2026-12-18-1700-justus.md", "drop-1", "drop-session"]);
});
