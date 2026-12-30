import { expect, test } from "@playwright/test";
import { Downsampler, encodeWav, liveTranscriptAudioOptions, SpeechSegmenter, speechRate, type SpeechSection } from "../src/call-transcript-audio";
import { isWhisperNoise, parseSrt, trimRepeatedContext } from "../src/call-transcript-text";
import {
  defaultHeadSections, headMarker, isOwnTranscript, parseFrontMatter, parseTranscript, renderTranscript, retentionPlan,
  transcriptId, transcriptMarker, updateFrontMatter, type TranscriptMeta,
} from "../src/call-transcript-doc";
import {
  CallTranscriptStore, headProfile, ownTranscriptHead, spoolEntries, transcriptProfileTag, validTranscriptName,
} from "../desktop/call-transcripts.cts";
import { isTranscriptionNoticeContent, noteTranscriptionNotice, recordingField, transcribersOf, transcriptionField, type TranscriptionNotice } from "../src/call-transcription-notice";
import { transcriptAudioWindows } from "../desktop/transcript-audio-pass.cts";
import { mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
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
    for (let i = 0; i < out.length; i++) {
      // Allow the 15-tap Hann-sinc FIR filter delay line to fill on the first few samples.
      if (total + i >= 8) expect(Math.abs(out[i])).toBeLessThan(0.02);
    }
    total += out.length;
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

test("Quiet speech passes the floor while low background audio and a short click stay out", () => {
  const sections: SpeechSection[] = [];
  const segmenter = new SpeechSegmenter((section) => sections.push(section));
  segmenter.push(tone(1500, 0.0003));
  segmenter.push(tone(80));
  segmenter.push(quiet(1000));
  expect(sections).toHaveLength(0);
  segmenter.push(tone(800, 0.003));
  segmenter.push(quiet(1000));
  expect(sections).toHaveLength(1);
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

test("Transcript file: a speaker name never writes raw HTML into the transcript", () => {
  const at = new Date(2026, 11, 18, 17, 0, 15).getTime();
  const speaker = "<img src=x onerror=alert(1)>";
  const text = renderTranscript({ meta: meta({ participants: [speaker] }), entries: [{ at, speaker, text: "Hallo" }] });
  const body = text.slice(text.indexOf(transcriptMarker));
  expect(body).not.toContain("**<img");
  expect(body).toContain("**\\<img src=x onerror=alert(1)\\>:** Hallo");
  expect(parseTranscript(text)!.entries).toEqual([{ at, speaker, text: "Hallo" }]);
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
  const entries = spoolEntries([`p1-${session}.json`, `p1-${session}-2.wav`, `p1-${session}-2.info`, `p1-${session}-10.wav`,
    `p1-${session}-10.info`, `p1-${session}-11.info`, `p1-${session}-3.wav`, `p2-${session}-1.wav`, `p1-${session}-1.wav.tmp`, "p1-x.json"], "p1");
  // A section counts only with audio and info; the rest waits until its session is dropped.
  expect([...entries]).toEqual([[session, { meta: true, seqs: [2, 10], orphans: [3, 11] }]]);
});

const tagA = transcriptProfileTag("state-a");
const tagB = transcriptProfileTag("state-b");

test("Transcript store writes only own files, collision-free, and trashes into .papierkorb", async () => {
  const root = await mkdtemp(join(tmpdir(), "koala-transcripts-"));
  const folder = join(root, "Anrufe");
  const store = new CallTranscriptStore(() => folder, () => tagA);
  try {
    expect(await store.list()).toEqual({ files: [], trash: [], unassigned: [] });
    const text = renderTranscript({ meta: meta({ profile: tagA }), entries: [] });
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
    // A transcript without this profile's tag is refused as well.
    await expect(store.write("x.md", renderTranscript({ meta: meta(), entries: [] }), true)).rejects.toThrow();
    await expect(store.read("../Anrufe/" + first)).rejects.toThrow();
    const linked = await symlink(join(folder, first), join(folder, "link.md")).then(() => true, () => false);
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
    expect((await readdir(folder)).sort()).toEqual([".papierkorb", first, "Notiz.md", ...linked ? ["link.md"] : []].sort());
    expect(await readFile(join(folder, "Notiz.md"), "utf8")).toContain("Privat");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Two profiles share one folder and each sees, keeps, trashes and deletes only its own files", async () => {
  const root = await mkdtemp(join(tmpdir(), "koala-transcripts-"));
  const folder = join(root, "Anrufe");
  const a = new CallTranscriptStore(() => folder, () => tagA);
  const b = new CallTranscriptStore(() => folder, () => tagB);
  const day = 86_400_000;
  const now = Date.now();
  try {
    expect(tagA).toMatch(/^[0-9a-f]{16}$/u);
    expect(tagA).not.toBe(tagB);
    // Same room, same minute: the same file name for both profiles; the second gets `-2`.
    const old = now - 40 * day;
    const fileA = await a.write("2026-12-18-1700-justus.md", renderTranscript({ meta: meta({ start: old, profile: tagA }), entries: [] }), true);
    const fileB = await b.write("2026-12-18-1700-justus.md", renderTranscript({ meta: meta({ start: old, profile: tagB }), entries: [] }), true);
    expect([fileA, fileB]).toEqual(["2026-12-18-1700-justus.md", "2026-12-18-1700-justus-2.md"]);
    expect(headProfile(await a.read(fileA))).toBe(tagA);
    // No access across profiles: read, write, trash, open.
    await expect(a.read(fileB)).rejects.toThrow();
    await expect(b.write(fileA, renderTranscript({ meta: meta({ profile: tagB }), entries: [] }), false)).rejects.toThrow();
    await expect(b.trash(fileA)).rejects.toThrow();
    await expect(b.pathFor(fileA)).rejects.toThrow();
    // A file written before tags belongs to nobody: listed as unassigned, never in a profile's own files.
    const legacy = renderTranscript({ meta: meta({ id: "2026-11-01-0900-alt", start: now - 60 * day }), entries: [] });
    await writeFile(join(folder, "2026-11-01-0900-alt.md"), legacy);
    let listA = await a.list();
    let listB = await b.list();
    expect(listA.files.map((file) => file.name)).toEqual([fileA]);
    expect(listB.files.map((file) => file.name)).toEqual([fileB]);
    expect(listA.unassigned.map((file) => file.name)).toEqual(["2026-11-01-0900-alt.md"]);
    await expect(a.trash("2026-11-01-0900-alt.md")).rejects.toThrow();
    // Different retention per profile: A keeps 30 days, B keeps everything. Each plan sees only its own files.
    const plan = (listing: typeof listA, days: number) => retentionPlan(listing.files.map((file) => ({
      name: file.name, start: Date.parse(String(parseFrontMatter(file.head)!.start)), keep: false, recording: false,
    })), listing.trash, days, now);
    expect(plan(listA, 30).toTrash).toEqual([fileA]);
    expect(plan(listB, 0).toTrash).toEqual([]);
    await a.trash(fileA);
    // Both trash the same name: the trash keeps them apart and each sees only its entry.
    await b.trash(fileB);
    await a.write("2026-12-18-1700-justus.md", renderTranscript({ meta: meta({ profile: tagA }), entries: [] }), true);
    await a.trash("2026-12-18-1700-justus.md");
    listA = await a.list();
    listB = await b.list();
    expect(listA.trash.map((file) => file.name).sort()).toEqual(["2026-12-18-1700-justus-3.md", "2026-12-18-1700-justus.md"]);
    expect(listB.trash.map((file) => file.name)).toEqual(["2026-12-18-1700-justus-2.md"]);
    // An old trash entry of B: A's purge leaves it alone, B's own grace period decides.
    const trashB = join(folder, ".papierkorb", "2026-12-18-1700-justus-2.md");
    await utimes(trashB, new Date(now - 9 * day), new Date(now - 9 * day));
    await expect(a.purge("2026-12-18-1700-justus-2.md")).rejects.toThrow();
    expect((await stat(trashB)).isFile()).toBe(true);
    expect(retentionPlan([], (await b.list()).trash, 0, now).toPurge).toEqual(["2026-12-18-1700-justus-2.md"]);
    await expect(a.restore("2026-12-18-1700-justus-2.md")).rejects.toThrow();
    await b.purge("2026-12-18-1700-justus-2.md");
    expect((await b.list()).trash).toEqual([]);
    expect(await a.restore("2026-12-18-1700-justus.md")).toBe("2026-12-18-1700-justus.md");
    // Claiming on request gives the old file to one profile; the other cannot claim it any more.
    await a.claim("2026-11-01-0900-alt.md", false);
    await expect(b.claim("2026-11-01-0900-alt.md", false)).rejects.toThrow();
    listA = await a.list();
    expect(listA.files.map((file) => file.name).sort()).toEqual(["2026-11-01-0900-alt.md", "2026-12-18-1700-justus.md"]);
    expect(listA.unassigned).toEqual([]);
    expect((await b.list()).unassigned).toEqual([]);
    expect(parseTranscript(await a.read("2026-11-01-0900-alt.md"))!.meta.profile).toBe(tagA);
    // A broken or doubled tag is nobody's, and nobody may claim it.
    expect(headProfile("---\ncall: x\nprofile: \"zz\"\ngenerator: koalachat\n---\n")).toBe("");
    expect(headProfile(`---\ncall: x\nprofile: "${tagA}"\nprofile: "${tagB}"\ngenerator: koalachat\n---\n`)).toBe("");
    expect(headProfile(`---\ncall: x\nprofile: ${tagA}\ngenerator: koalachat\n---\n`)).toBe(tagA);
    expect(headProfile("---\ntitle: x\n---\n")).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Spooled sections are recorded in the file so a resume never writes them twice", () => {
  const session = "0b7e3f2a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
  const other = "1b7e3f2a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
  const text = renderTranscript({ meta: meta({ profile: tagA }), entries: [{ at: meta().start + 1_000, speaker: "Ich", text: "Hallo" }],
    applied: { [session]: [0, 1, 2, 5, 7, 8], [other]: [0] } });
  expect(text).toContain(`<!-- koalachat:segments ${session}:0-2,5,7-8;${other}:0 -->`);
  const parsed = parseTranscript(text)!;
  expect(parsed.applied).toEqual({ [session]: [0, 1, 2, 5, 7, 8], [other]: [0] });
  expect(parsed.entries).toHaveLength(1);
  expect(renderTranscript({ ...parsed })).toBe(text);
  expect(parseTranscript(renderTranscript({ meta: meta(), entries: [] }))!.applied).toEqual({});
  expect(renderTranscript({ meta: meta({ recording: false, incomplete: true }), entries: [] })).toContain("status: incomplete");
});

test("A transcription notice lights the badge only in the call it names", () => {
  const room = new Map<string, TranscriptionNotice>();
  const now = Date.now();
  const call = { callId: "c-2", participants: ["@me:x"], rtc: false };
  // An old start of the previous call does not count for the next one.
  expect(noteTranscriptionNotice(room, "@j:x", { active: true, ts: now - 60_000, callId: "c-1" })).toBe(true);
  expect(transcribersOf(call, room)).toEqual([]);
  expect(noteTranscriptionNotice(room, "@j:x", { active: true, ts: now, callId: "c-2" })).toBe(true);
  expect(transcribersOf(call, room)).toEqual(["@j:x"]);
  // Doubled delivery changes nothing; a late, older stop does not switch it off.
  expect(noteTranscriptionNotice(room, "@j:x", { active: true, ts: now, callId: "c-2" })).toBe(false);
  expect(noteTranscriptionNotice(room, "@j:x", { active: false, ts: now - 1, callId: "c-2" })).toBe(false);
  expect(transcribersOf(call, room)).toEqual(["@j:x"]);
  expect(noteTranscriptionNotice(room, "@j:x", { active: false, ts: now + 1, callId: "c-2" })).toBe(true);
  expect(transcribersOf(call, room)).toEqual([]);
  // MatrixRTC keeps one call id per room: a start from before the sender joined this call is from an earlier one.
  const rtc = { callId: "rtc:!r", rtc: true, participants: ["@me:x", "@j:x"], joinedAt: { "@j:x": now } };
  const rtcRoom = new Map<string, TranscriptionNotice>([["@j:x", { active: true, ts: now - 3_600_000, callId: "rtc:!r" }]]);
  expect(transcribersOf(rtc, rtcRoom)).toEqual([]);
  rtcRoom.set("@j:x", { active: true, ts: now + 5_000, callId: "rtc:!r" });
  expect(transcribersOf(rtc, rtcRoom)).toEqual(["@j:x"]);
  // Someone who already transcribed when this device joined still shows: the notice is newer than their own join.
  expect(transcribersOf({ ...rtc, joinedAt: { "@j:x": now - 600_000 } }, rtcRoom)).toEqual(["@j:x"]);
  // Not in the call (left): no badge.
  expect(transcribersOf({ ...rtc, participants: ["@me:x"] }, rtcRoom)).toEqual([]);
  // Standard call transcription notices stay hidden in KoalaChat's chat display without dropping other messages.
  expect(isTranscriptionNoticeContent({ msgtype: "m.notice", body: "hi", [transcriptionField]: { version: 1, call_id: "c-2", active: true } })).toBe(true);
  expect(isTranscriptionNoticeContent({ msgtype: "m.notice", body: "hi", [transcriptionField]: { version: 1, call_id: "c-2", active: false } })).toBe(true);
  expect(isTranscriptionNoticeContent({ msgtype: "m.text", body: "hi", [transcriptionField]: { version: 1, call_id: "c-2", active: true } })).toBe(false);
  expect(isTranscriptionNoticeContent({ msgtype: "m.notice", body: "hi" })).toBe(false);
  expect(isTranscriptionNoticeContent({ msgtype: "m.notice", body: "hi", [transcriptionField]: { version: 1, call_id: "" } })).toBe(false);
  // Local call audio recording notices follow the exact same hidden in-call contract.
  expect(isTranscriptionNoticeContent({ msgtype: "m.notice", body: "rec on", [recordingField]: { version: 1, call_id: "c-2", active: true } })).toBe(true);
  expect(isTranscriptionNoticeContent({ msgtype: "m.notice", body: "rec off", [recordingField]: { version: 1, call_id: "c-2", active: false } })).toBe(true);
  expect(isTranscriptionNoticeContent({ msgtype: "m.text", body: "rec on", [recordingField]: { version: 1, call_id: "c-2", active: true } })).toBe(false);
  expect(isTranscriptionNoticeContent({ msgtype: "m.notice", body: "rec", [recordingField]: { version: 1, call_id: "" } })).toBe(false);
});
test("the live segmenter retains a short answer and bounded context after a forced cut", () => {
  const sections: SpeechSection[] = [];
  const tone = (ms: number) => Float32Array.from({ length: 16 * ms }, (_, i) =>
    0.0014 * Math.sin(2 * Math.PI * 325 * i / speechRate));
  const short = new SpeechSegmenter((section) => sections.push(section), liveTranscriptAudioOptions);
  short.push(new Float32Array(16 * 400));
  short.push(tone(220));
  short.push(new Float32Array(16 * 950));
  // Short mid-sentence pauses (950 ms) must not split a live call section.
  expect(sections).toHaveLength(0);
  short.push(new Float32Array(16 * 950));
  expect(sections).toHaveLength(1);
  expect(sections[0].startMs).toBeGreaterThanOrEqual(40);
  expect(sections[0].startMs).toBeLessThanOrEqual(100);
  expect(sections[0].samples.length / 16).toBeLessThan(940);

  sections.length = 0;
  const long = new SpeechSegmenter((section) => sections.push(section), { ...liveTranscriptAudioOptions, maxMs: 1000 });
  long.push(tone(1590));
  long.flush();
  expect(sections[1].overlapMs).toBe(600);
  expect(sections[1].startMs).toBe(sections[0].startMs + 400);
  expect(trimRepeatedContext("im Anruf, ist klar", "Sprache im Anruf")).toBe("ist klar");
  expect(trimRepeatedContext("ja, was?", "noch mal ja")).toBe("ja, was?");
});

test("refinement joins overlapping audio only from the same microphone", async () => {
  const sections = [
    { path: "a1", at: 1000, speaker: "Alex", source: "microphone-a" },
    { path: "b1", at: 1500, speaker: "Alex", source: "microphone-b" },
    { path: "a2", at: 1750, speaker: "Alex", source: "microphone-a" },
    { path: "a3", at: 4500, speaker: "Alex", source: "microphone-a" },
  ];
  const result = [];
  for await (const window of transcriptAudioWindows(sections, async () => encodeWav(tone(1000)))) {
    result.push([window.at, window.wav.readUInt32LE(40), window.wav.length - 44]);
  }
  expect(result).toEqual([[1000, 56000, 56000], [4500, 32000, 32000], [1500, 32000, 32000]]);
});
