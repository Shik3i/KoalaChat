import { expect, test } from "@playwright/test";
import { Downsampler, encodeWav, SpeechSegmenter, speechRate, type SpeechSection } from "../src/call-transcript-audio";
import { isWhisperNoise, parseSrt } from "../src/call-transcript-text";
import {
  defaultHeadSections, headMarker, isOwnTranscript, parseFrontMatter, parseTranscript, renderTranscript, retentionPlan,
  transcriptId, transcriptMarker, updateFrontMatter, type TranscriptMeta,
} from "../src/call-transcript-doc";
import { CallTranscriptStore, ownTranscriptHead, spoolEntries, validTranscriptName } from "../desktop/call-transcripts.cts";
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tone = (ms: number, level = 0.3) => Float32Array.from({ length: ms * 16 }, (_, i) => Math.sin(i / 3) * level);
const quiet = (ms: number) => new Float32Array(ms * 16);

test("Downsampler turns 48 kHz into 16 kHz across uneven blocks without losing samples", () => {
  const down = new Downsampler(48_000);
  const input = Float32Array.from({ length: 48_000 }, (_, i) => (i % 3) - 1);
  let total = 0;
  for (let start = 0; start < input.length; start += 1_777) {
    const out = down.push(input.subarray(start, start + 1_777));
    total += out.length;
    for (const value of out) expect(Math.abs(value)).toBeLessThan(1e-6);
  }
  expect(total).toBe(16_000);
  // 44.1 kHz is not a whole multiple and still lands on the right length.
  const odd = new Downsampler(44_100);
  expect(odd.push(new Float32Array(44_100)).length).toBeGreaterThanOrEqual(15_999);
  expect(() => new Downsampler(8_000)).toThrow();
});

test("WAV encoder writes a 16 kHz mono PCM header Whisper accepts", () => {
  const wav = encodeWav(Float32Array.of(0, 1, -1, 2));
  const view = new DataView(wav.buffer);
  expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(wav.subarray(8, 16))).toBe("WAVEfmt ");
  expect(view.getUint32(24, true)).toBe(speechRate);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(40, true)).toBe(8);
  expect(wav.byteLength).toBe(52);
  expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true), view.getInt16(50, true)])
    .toEqual([0, 32767, -32768, 32767]);
});

test("Segmenter sends speech with lead-in, drops silence and short clicks, and cuts long speech", () => {
  const sections: SpeechSection[] = [];
  const segmenter = new SpeechSegmenter((section) => sections.push(section));
  segmenter.push(quiet(2_000));
  expect(sections).toHaveLength(0);
  segmenter.push(tone(300));       // a click: too little speech
  segmenter.push(quiet(1_500));
  expect(sections).toHaveLength(0);
  segmenter.push(tone(3_000));
  segmenter.push(quiet(1_200));
  expect(sections).toHaveLength(1);
  // Starts 240 ms before the speech at 3.8 s and keeps a short tail only.
  expect(sections[0].startMs).toBe(3_800 - 240);
  expect(sections[0].samples.length / 16).toBeGreaterThanOrEqual(3_240);
  expect(sections[0].samples.length / 16).toBeLessThan(3_240 + 400);
  // Endless speech is cut at the hard limit; nothing gets lost.
  segmenter.push(tone(60_000));
  segmenter.flush();
  const long = sections.slice(1);
  expect(long.length).toBeGreaterThanOrEqual(3);
  for (const section of long) expect(section.samples.length / 16).toBeLessThanOrEqual(28_000);
  expect(long.reduce((sum, section) => sum + section.samples.length, 0) / 16).toBeGreaterThanOrEqual(60_000);
  // Pause/hang-up: a running section is flushed, not dropped.
  segmenter.push(tone(1_000));
  segmenter.flush();
  expect(sections.at(-1)!.samples.length / 16).toBeGreaterThanOrEqual(1_000);
});

test("Segmenter prefers a short pause once a section is long", () => {
  const sections: SpeechSection[] = [];
  const segmenter = new SpeechSegmenter((section) => sections.push(section));
  segmenter.push(tone(21_000));
  segmenter.push(quiet(400));
  expect(sections).toHaveLength(1);
  expect(sections[0].samples.length / 16).toBeLessThan(22_000);
});

test("SRT cues and Whisper noise filter", () => {
  const cues = parseSrt("1\n00:00:01,250 --> 00:00:03,000\nHallo Justus\n\n2\n00:01:02,000 --> 00:01:04,500\n zweite\nZeile \n");
  expect(cues).toEqual([
    { startMs: 1_250, endMs: 3_000, text: "Hallo Justus" },
    { startMs: 62_000, endMs: 64_500, text: "zweite Zeile" },
  ]);
  expect(parseSrt("")).toEqual([]);
  for (const noise of ["[Lachen]", "(Musik)", "♪ ♪", "*Applaus*", "Untertitel im Auftrag des ZDF, 2021", "Untertitel der Amara.org-Community",
    "Vielen Dank fürs Zuschauen!", "Thanks for watching!", "...", ""]) {
    expect(isWhisperNoise(noise), noise).toBe(true);
  }
  for (const speech of ["Hast du Poe schon geladen?", "Danke dir, bis morgen.", "Musik hören wir später."]) {
    expect(isWhisperNoise(speech), speech).toBe(false);
  }
});

const meta = (overrides: Partial<TranscriptMeta> = {}): TranscriptMeta => ({
  id: "2026-12-18-1700-justus",
  room: "Justus",
  roomId: "!abc:example.org",
  start: new Date(2026, 11, 18, 17, 0, 12).getTime(),
  end: new Date(2026, 11, 18, 17, 42, 3).getTime(),
  participants: ["Ich", "Justus"],
  language: "de",
  transcribedBy: "whisper base-q5_1",
  recording: false,
  keep: false,
  ...overrides,
});

test("Transcript file: front matter, raw section and a lossless round trip", () => {
  const at = (h: number, m: number, s: number) => new Date(2026, 11, 18, h, m, s).getTime();
  const entries = [
    { at: at(17, 0, 20), speaker: "Justus", text: "Hast du Poe <script> schon geladen?" },
    { at: at(17, 0, 15), speaker: "Ich", text: "Hallo!" },
    { at: at(17, 3, 0), marker: true as const },
    { at: at(17, 3, 5), speaker: "Ju**st:us", text: "Mehrzeilig\nText | mit Strich" },
  ];
  const text = renderTranscript({ meta: meta(), entries });
  expect(text.startsWith("---\ncall: \"2026-12-18-1700-justus\"\n")).toBe(true);
  expect(text).toContain("participants: [\"Ich\", \"Justus\"]");
  expect(text).toContain("duration: 42m");
  expect(text).toContain("generator: koalachat");
  expect(text).toContain("keep: false");
  expect(text).toContain(headMarker);
  expect(text).toContain(transcriptMarker);
  expect(text).toContain("### 17:00\n- 17:00:15 **Ich:** Hallo!\n- 17:00:20 **Justus:** Hast du Poe \\<script\\> schon geladen?");
  expect(text).toContain("### 17:03\n- 17:03:00 [!]");
  expect(text).not.toContain("<script>");
  // The same input always gives the same file.
  expect(renderTranscript({ meta: meta(), entries })).toBe(text);

  const parsed = parseTranscript(text)!;
  expect(parsed.meta).toEqual(meta());
  expect(parsed.entries).toEqual([
    entries[1], { ...entries[0], text: "Hast du Poe <script> schon geladen?" }, entries[2],
    { at: at(17, 3, 5), speaker: "Justus", text: "Mehrzeilig Text | mit Strich" },
  ]);
  expect(isOwnTranscript(parseFrontMatter(text))).toBe(true);
  expect(ownTranscriptHead(text)).toBe(true);
  expect(ownTranscriptHead("---\ntitle: Notiz\n---\n")).toBe(false);
  expect(parseTranscript("# Some note\n")).toBeUndefined();
});

test("Transcript file: calls over midnight, Obsidian block lists and front matter edits", () => {
  const start = new Date(2026, 11, 18, 23, 59, 0).getTime();
  const entries = [
    { at: start + 30_000, speaker: "Ich", text: "vor Mitternacht" },
    { at: start + 90_000, speaker: "Ich", text: "nach Mitternacht" },
  ];
  const text = renderTranscript({ meta: meta({ start, end: start + 120_000, recording: true }), entries });
  expect(text).toContain("status: recording");
  expect(parseTranscript(text)!.entries).toEqual(entries);
  const kept = updateFrontMatter(text, { keep: true, title: "Neuer Titel" });
  expect(parseTranscript(kept)!.meta.keep).toBe(true);
  expect(parseTranscript(kept)!.meta.title).toBe("Neuer Titel");
  expect(kept.slice(kept.indexOf(headMarker))).toBe(text.slice(text.indexOf(headMarker)));
  const obsidian = text.replace('participants: ["Ich", "Justus"]', "participants:\n  - Ich\n  - Justus");
  expect(parseTranscript(obsidian)!.meta.participants).toEqual(["Ich", "Justus"]);
});

test("Transcript head renders sections from JSON with times from the transcript", () => {
  const at = (m: number) => new Date(2026, 11, 18, 17, m, 0).getTime();
  const text = renderTranscript({
    meta: meta({ title: "Poe-Installation", summaryBy: "qwen2.5 (lokal)" }),
    entries: [{ at: at(1), speaker: "Justus", text: "Hallo" }],
    head: {
      title: "Poe-Installation",
      summary: "Drei Sätze.",
      topics: [{ heading: "Poe laden", from: at(3), to: at(11), text: "Wie es geht" }],
      decisions: ["Wir nehmen Variante B"],
      todos: [{ text: "Link | schicken", who: "Justus", due: "" }],
      questions: [],
      quotes: [{ at: at(14), speaker: "Justus", text: "Das klappt" }],
      cleaned: [],
    },
  }, { ...defaultHeadSections, questions: false });
  expect(text).toContain("# Poe-Installation");
  expect(text).toContain("summary_by: \"qwen2.5 (lokal)\"");
  expect(text).toContain("> [!summary]");
  expect(text).toContain("1. **Poe laden** (17:03–17:11) — Wie es geht");
  expect(text).toContain("| Link \\| schicken | Justus | – |");
  expect(text).toContain("— Justus, 17:14");
  expect(text).not.toMatch(/^## (?:Offene Fragen|Open questions)/mu);
  // The head comes back as text, so a later raw update keeps it.
  const parsed = parseTranscript(text)!;
  expect(parsed.headText).toContain("1. **Poe laden**");
  const again = renderTranscript({ meta: parsed.meta, entries: parsed.entries, headText: parsed.headText });
  expect(again).toBe(text);
});

test("Retention trashes old files, spares kept ones and empties the trash after the grace period", () => {
  const day = 86_400_000;
  const now = Date.UTC(2026, 11, 18);
  const files = [
    { name: "old.md", start: now - 31 * day, keep: false, recording: false },
    { name: "kept.md", start: now - 400 * day, keep: true, recording: false },
    { name: "running.md", start: now - 40 * day, keep: false, recording: true },
    { name: "fresh.md", start: now - 2 * day, keep: false, recording: false },
    { name: "tomorrow.md", start: now - 29.5 * day, keep: false, recording: false },
  ];
  const trash = [{ name: "gone.md", trashedAt: now - 8 * day }, { name: "waiting.md", trashedAt: now - 3 * day }];
  expect(retentionPlan(files, trash, 30, now)).toEqual({ toTrash: ["old.md"], toPurge: ["gone.md"], expiringSoon: ["tomorrow.md"] });
  expect(retentionPlan(files, trash, 0, now).toTrash).toEqual([]);
  expect(retentionPlan(files, [], 7, now).toTrash).toEqual(["old.md", "tomorrow.md"]);
});

test("File names and spool entries stay inside their folders", () => {
  expect(transcriptId("Jüstus & Co!", new Date(2026, 11, 18, 17, 0).getTime())).toBe("2026-12-18-1700-justus-co");
  expect(transcriptId("???", new Date(2026, 0, 2, 3, 4).getTime())).toBe("2026-01-02-0304-anruf");
  for (const good of ["2026-12-18-1700-justus.md", "2026-12-18-1700-justus-2.md", "Anruf mit Jüstus.md"]) expect(validTranscriptName(good)).toBe(true);
  for (const bad of ["../x.md", "x.txt", ".hidden.md", "a/b.md", "a\\b.md", "..md", "", 5]) expect(validTranscriptName(bad)).toBe(false);
  const session = "0b7e3f2a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
  const entries = spoolEntries([`p1-${session}.json`, `p1-${session}-2.wav`, `p1-${session}-10.wav`, `p2-${session}-1.wav`,
    `p1-${session}-1.wav.tmp`, "p1-x.json"], "p1");
  expect([...entries]).toEqual([[session, { meta: true, seqs: [2, 10] }]]);
});

test("Transcript store writes only own files, collision-free, and trashes into .papierkorb", async () => {
  const root = await mkdtemp(join(tmpdir(), "koala-transcripts-"));
  const folder = join(root, "Anrufe");
  const store = new CallTranscriptStore(() => folder);
  try {
    expect(await store.list()).toEqual({ files: [], trash: [] });
    const text = renderTranscript({ meta: meta(), entries: [] });
    const first = await store.write("2026-12-18-1700-justus.md", text, true);
    const second = await store.write("2026-12-18-1700-justus.md", text, true);
    expect([first, second]).toEqual(["2026-12-18-1700-justus.md", "2026-12-18-1700-justus-2.md"]);
    await store.write(first, text.replace("keep: false", "keep: true"), false);
    expect(await store.read(first)).toContain("keep: true");
    // Someone else's note in the same vault is neither listed, read, overwritten nor trashed.
    await writeFile(join(folder, "Notiz.md"), "---\ntitle: Notiz\n---\nPrivat\n");
    await expect(store.write("Notiz.md", text, false)).rejects.toThrow();
    await expect(store.read("Notiz.md")).rejects.toThrow();
    await expect(store.trash("Notiz.md")).rejects.toThrow();
    await expect(store.write("x.md", "# no front matter", true)).rejects.toThrow();
    await expect(store.read("../Anrufe/" + first)).rejects.toThrow();
    await symlink(join(folder, first), join(folder, "link.md")).catch(() => {});
    expect((await store.list()).files.map((file) => file.name).sort()).toEqual([first, second].sort());
    await store.trash(second);
    let listing = await store.list();
    expect(listing.files.map((file) => file.name)).toEqual([first]);
    expect(listing.trash.map((file) => file.name)).toEqual([second]);
    expect(Math.abs(listing.trash[0].trashedAt - Date.now())).toBeLessThan(60_000);
    expect(await store.restore(second)).toBe(second);
    await store.trash(second);
    await store.purge(second);
    listing = await store.list();
    expect(listing.trash).toEqual([]);
    expect((await readdir(folder)).sort()).toEqual([".papierkorb", first, "Notiz.md", "link.md"].sort());
    expect(await readFile(join(folder, "Notiz.md"), "utf8")).toContain("Privat");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
