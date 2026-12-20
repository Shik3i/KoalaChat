import { expect, test } from "@playwright/test";
import { TranscriptSession, transcribeTries } from "../src/call-transcription";
import { encodeWav } from "../src/call-transcript-audio";
import { parseTranscript, renderTranscript, type TranscriptMeta } from "../src/call-transcript-doc";
import type { TranscriptSpoolEntry } from "../src/platform";

type Crash = "afterInfo" | "afterWrite" | "afterAudioDrop" | "afterFinalWrite" | undefined;

/** The desktop side as the renderer sees it: files, an info + audio spool, Whisper; with crashes at each boundary. */
function fakePlatform() {
  const files = new Map<string, string>();
  const audio = new Map<string, Uint8Array>();
  const infos = new Map<string, string>();
  const metas = new Map<string, string>();
  const gates: Array<() => void> = [];
  let blockWhisper = false;
  let failNext = 0;
  let dead = false;
  const platform = {
    files, audio, infos, metas,
    crash: undefined as Crash,
    writes: 0,
    transcribed: [] as string[],
    block(value: boolean) { blockWhisper = value; if (!value) for (const open of gates.splice(0)) open(); },
    failTimes(count: number) { failNext = count; },
    revive() { dead = false; this.crash = undefined; },
    die(): never { dead = true; throw new Error("crash"); },
    alive() { if (dead) throw new Error("crash"); },
    async writeTranscript(name: string, text: string, create: boolean) {
      platform.alive();
      let target = name;
      if (create) for (let i = 2; files.has(target); i++) target = name.replace(/\.md$/u, `-${i}.md`);
      else if (!files.has(target)) throw new Error("missing");
      files.set(target, text);
      platform.writes++;
      if (platform.crash === "afterWrite" && /- \d\d:\d\d:\d\d \*\*/u.test(text)) platform.die();
      if (platform.crash === "afterFinalWrite" && text.includes("status: complete")) platform.die();
      return target;
    },
    async readTranscript(name: string) {
      platform.alive();
      const text = files.get(name);
      if (text === undefined) throw new Error("missing");
      return text;
    },
    async spoolTranscriptAudio(session: string, seq: number, wav: Uint8Array, info: string) {
      platform.alive();
      infos.set(`${session}/${seq}`, info);
      if (platform.crash === "afterInfo") platform.die();
      audio.set(`${session}/${seq}`, wav);
    },
    async spoolTranscriptMeta(session: string, meta: string) { platform.alive(); metas.set(session, meta); },
    async transcribeSpooled(session: string, seq: number, language: string) {
      platform.alive();
      expect(language).toBe("de");
      if (blockWhisper) await new Promise<void>((resolve) => gates.push(resolve));
      platform.alive();
      if (failNext > 0) { failNext--; throw new Error("whisper failed"); }
      const wav = audio.get(`${session}/${seq}`);
      if (!wav) throw new Error("no audio");
      platform.transcribed.push(`${seq}`);
      return `1\n00:00:00,500 --> 00:00:02,000\nSatz ${seq}\n\n2\n00:00:03,000 --> 00:00:04,000\n[Musik]\n`;
    },
    async dropTranscriptSpool(session: string, seq?: number) {
      platform.alive();
      if (seq === undefined) {
        metas.delete(session);
        for (const key of [...audio.keys(), ...infos.keys()]) if (key.startsWith(session + "/")) { audio.delete(key); infos.delete(key); }
        return;
      }
      audio.delete(`${session}/${seq}`);
      if (platform.crash === "afterAudioDrop") platform.die();
      infos.delete(`${session}/${seq}`);
    },
    async listTranscriptSpool(): Promise<TranscriptSpoolEntry[]> {
      const sessions = new Set([...metas.keys(), ...[...audio.keys(), ...infos.keys()].map((key) => key.split("/")[0])]);
      return [...sessions].map((session) => {
        const seqs = (map: Map<string, unknown>) => [...map.keys()].filter((key) => key.startsWith(session + "/"))
          .map((key) => Number(key.split("/")[1])).sort((a, b) => a - b);
        const wavs = seqs(audio);
        return {
          session, meta: metas.get(session) ?? null, audio: wavs,
          chunks: seqs(infos).filter((seq) => wavs.includes(seq)).map((seq) => ({ seq, info: infos.get(`${session}/${seq}`)! })),
        };
      });
    },
  };
  return platform;
}

type Fake = ReturnType<typeof fakePlatform>;
const wav = encodeWav(new Float32Array(16_000));
const start = new Date(2026, 11, 18, 17, 0, 0).getTime();
const input = { room: "Justus", roomId: "!r:x", language: "de" as const, participants: ["Ich"], start, profile: "0123456789abcdef" };
const lines = (platform: Fake, file: string) => parseTranscript(platform.files.get(file)!)!.entries
  .map((entry) => "marker" in entry ? "[!]" : `${entry.speaker}: ${entry.text}`);
const fast = (session: TranscriptSession) => { session.retryDelay = 5; return session; };
const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

async function resumeAll(platform: Fake) {
  const sessions: TranscriptSession[] = [];
  for (const entry of await platform.listTranscriptSpool()) {
    const session = await TranscriptSession.resume(platform, entry, input.profile);
    if (session) sessions.push(fast(session));
  }
  return sessions;
}

test("Session queues sections while Whisper lags, keeps order per time and empties the spool at the end", async () => {
  const platform = fakePlatform();
  const session = await TranscriptSession.start(platform, input);
  expect(session.file).toBe("2026-12-18-1700-justus.md");
  platform.block(true);
  await session.addSection("Justus", start + 10_000, wav);
  await session.addSection("Ich", start + 5_000, wav);
  await session.addSection("Justus", start + 20_000, wav);
  session.mark(start + 15_000);
  // Nothing is dropped while Whisper is busy: every section waits in the spool with its speaker and time.
  expect(session.pending).toBe(3);
  expect(platform.audio.size).toBe(3);
  expect(JSON.parse(platform.infos.get(`${session.session}/0`)!)).toEqual({ at: start + 10_000, speaker: "Justus" });
  session.finish(start + 60_000);
  await session.addSection("Ich", start + 61_000, wav);
  expect(session.pending).toBe(3);
  platform.block(false);
  expect(await session.done).toBe("2026-12-18-1700-justus.md");
  expect(platform.audio.size).toBe(0);
  expect(platform.infos.size).toBe(0);
  expect(platform.metas.size).toBe(0);
  const parsed = parseTranscript(platform.files.get(session.file)!)!;
  expect(parsed.meta.recording).toBe(false);
  expect(parsed.meta.profile).toBe(input.profile);
  expect(parsed.meta.end).toBe(start + 60_000);
  expect(parsed.meta.participants).toEqual(["Ich", "Justus"]);
  // Raw text keeps what Whisper said, noise included, sorted by time across speakers.
  expect(lines(platform, session.file)).toEqual(["Ich: Satz 1", "Ich: [Musik]", "Justus: Satz 0", "Justus: [Musik]", "[!]", "Justus: Satz 2", "Justus: [Musik]"]);
  expect(parsed.applied[session.session]).toEqual([0, 1, 2]);
});

test("Two calls in the same minute get their own files and a busy Whisper is retried", async () => {
  const platform = fakePlatform();
  const first = await TranscriptSession.start(platform, input);
  const second = fast(await TranscriptSession.start(platform, input));
  expect(second.file).toBe("2026-12-18-1700-justus-2.md");
  expect(parseTranscript(platform.files.get(second.file)!)!.meta.id).toBe("2026-12-18-1700-justus-2");
  platform.failTimes(1);
  await second.addSection("Ich", start + 1_000, wav);
  second.finish(start + 5_000);
  await second.done;
  expect(lines(platform, second.file)).toEqual(["Ich: Satz 0", "Ich: [Musik]"]);
  expect(lines(platform, first.file)).toEqual([]);
  first.close();
});

test("A section that keeps failing stays in the spool with its audio and is written on a later run", async () => {
  const platform = fakePlatform();
  const session = fast(await TranscriptSession.start(platform, input));
  let settled = 0;
  session.onSettled = () => { settled++; };
  // More failures than tries: the first section gives up for now, the second one is not held up by it.
  platform.failTimes(transcribeTries + 2);
  await session.addSection("Justus", start + 1_000, wav);
  await session.addSection("Ich", start + 6_000, wav);
  session.finish(start + 10_000);
  expect(await session.done).toBe(session.file);
  expect(settled).toBe(1);
  expect(session.failures).toBe(1);
  let parsed = parseTranscript(platform.files.get(session.file)!)!;
  expect(parsed.meta.incomplete).toBe(true);
  expect(platform.files.get(session.file)).toContain("status: incomplete");
  expect(lines(platform, session.file)).toEqual(["Ich: Satz 1", "Ich: [Musik]"]);
  expect(platform.audio.has(`${session.session}/0`)).toBe(true);
  expect(JSON.parse(platform.metas.get(session.session)!).failed).toEqual([{ seq: 0, tries: transcribeTries, error: "whisper failed" }]);
  // "Try again" in the same window: one more failure is left, then it works.
  session.retryFailed();
  await tick(200);
  expect(settled).toBe(2);
  expect(session.failures).toBe(0);
  parsed = parseTranscript(platform.files.get(session.file)!)!;
  expect(parsed.meta.incomplete).toBeUndefined();
  expect(lines(platform, session.file)).toEqual(["Justus: Satz 0", "Justus: [Musik]", "Ich: Satz 1", "Ich: [Musik]"]);
  expect(platform.audio.size + platform.infos.size + platform.metas.size).toBe(0);
});

test("A failed section left at a restart is tried again from the spool", async () => {
  const platform = fakePlatform();
  const session = fast(await TranscriptSession.start(platform, input));
  platform.failTimes(transcribeTries * 2);
  await session.addSection("Justus", start + 1_000, wav);
  session.finish(start + 3_000);
  await session.done;
  expect(session.failures).toBe(1);
  session.close();
  // App restart: the spool still has audio, speaker and time; Whisper fails once more and then works.
  platform.failTimes(transcribeTries - 2);
  const [resumed] = await resumeAll(platform);
  expect(await resumed.done).toBe(session.file);
  expect(lines(platform, session.file)).toEqual(["Justus: Satz 0", "Justus: [Musik]"]);
  expect(platform.audio.size + platform.infos.size + platform.metas.size).toBe(0);
});

test("A session left in the spool with a backlog is finished in order on the next start", async () => {
  const platform = fakePlatform();
  const session = await TranscriptSession.start(platform, input);
  platform.block(true);
  for (let index = 0; index < 5; index++) await session.addSection(index % 2 ? "Ich" : "Justus", start + index * 7_000, wav);
  // Lock or crash: the renderer goes away, the spool stays.
  session.close();
  platform.block(false);
  await tick();
  expect(platform.metas.size).toBe(1);
  const [resumed] = await resumeAll(platform);
  expect(await resumed.done).toBe(session.file);
  expect(platform.transcribed.filter((seq) => seq !== "0")).toEqual(["1", "2", "3", "4"]);
  const parsed = parseTranscript(platform.files.get(session.file)!)!;
  expect(parsed.meta.recording).toBe(false);
  expect(parsed.entries.filter((entry) => !("marker" in entry) && entry.text.startsWith("Satz")).map((entry) => "text" in entry && entry.text))
    .toEqual(["Satz 0", "Satz 1", "Satz 2", "Satz 3", "Satz 4"]);
  expect(platform.audio.size).toBe(0);
  expect(await TranscriptSession.resume(platform, { session: resumed.session, meta: "not json", chunks: [], audio: [] })).toBeUndefined();
});

for (const crash of ["afterInfo", "afterWrite", "afterAudioDrop", "afterFinalWrite"] as const) {
  test(`A crash ${crash} neither loses a confirmed section nor writes it twice`, async () => {
    const platform = fakePlatform();
    const session = fast(await TranscriptSession.start(platform, input));
    await session.addSection("Justus", start + 1_000, wav);
    await expect.poll(() => platform.audio.size).toBe(0);
    platform.crash = crash;
    const second = session.addSection("Ich", start + 6_000, wav);
    if (crash === "afterInfo") await expect(second).rejects.toThrow("crash");
    else await second;
    session.finish(start + 9_000);
    await tick(100);
    session.close();
    platform.revive();
    for (const resumed of await resumeAll(platform)) await resumed.done.catch(() => {});
    const expected = crash === "afterInfo"
      // The section never reached the spool whole, so it was never confirmed; the caller was told (rejected).
      ? ["Justus: Satz 0", "Justus: [Musik]"]
      : ["Justus: Satz 0", "Justus: [Musik]", "Ich: Satz 1", "Ich: [Musik]"];
    expect(lines(platform, session.file)).toEqual(expected);
    const parsed = parseTranscript(platform.files.get(session.file)!)!;
    expect(parsed.meta.recording).toBe(false);
    expect(platform.audio.size + platform.metas.size).toBe(0);
  });
}

test("A version 1 spool from before info files is still finished", async () => {
  const platform = fakePlatform();
  const id = "0b7e3f2a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
  const meta: TranscriptMeta = { id: "2026-12-18-1700-justus", room: "Justus", roomId: "!r:x", start, participants: ["Ich"],
    language: "de", transcribedBy: "whisper", recording: true, keep: false };
  platform.files.set("2026-12-18-1700-justus.md", renderTranscript({ meta, entries: [] }));
  platform.metas.set(id, JSON.stringify({ version: 1, file: "2026-12-18-1700-justus.md", meta, nextSeq: 2,
    chunks: [{ seq: 0, at: start + 1_000, speaker: "Justus" }, { seq: 1, at: start + 5_000, speaker: "Ich" }] }));
  platform.audio.set(`${id}/0`, wav);
  platform.audio.set(`${id}/1`, wav);
  let claimed = "";
  const [resumed] = await resumeAll(Object.assign(platform, { claimTranscript: async (name: string) => { claimed = name; } }));
  expect(await resumed.done).toBe("2026-12-18-1700-justus.md");
  expect(lines(platform, resumed.file)).toEqual(["Justus: Satz 0", "Justus: [Musik]", "Ich: Satz 1", "Ich: [Musik]"]);
  // The own spool names the file, which proves it belongs to this profile.
  expect(claimed).toBe("2026-12-18-1700-justus.md");
  expect(platform.audio.size + platform.metas.size).toBe(0);
});

test("A section flushed at hang-up is still written although finish comes first", async () => {
  const platform = fakePlatform();
  const session = await TranscriptSession.start(platform, input);
  const slowPut = platform.spoolTranscriptAudio;
  platform.spoolTranscriptAudio = async (...args) => { await tick(); return slowPut(...args); };
  const adding = session.addSection("Justus", start + 1_000, wav);
  session.finish(start + 2_000);
  await adding;
  await session.done;
  expect(lines(platform, session.file)).toEqual(["Justus: Satz 0", "Justus: [Musik]"]);
});

test("On, off, on in one call continues one file with its lines, markers, head, title and language", async () => {
  const platform = fakePlatform();
  const first = await TranscriptSession.start(platform, input);
  await first.addSection("Justus", start + 1_000, wav);
  first.mark(start + 2_000);
  first.finish(start + 3_000);
  await first.done;
  // Meanwhile the summary wrote a head and the owner set a title and "keep".
  const file = first.file;
  platform.files.set(file, platform.files.get(file)!
    .replace("<!-- koalachat:head -->\n", "<!-- koalachat:head -->\n\n> [!summary] Kopf\n> Es ging um Poe.\n")
    .replace("call: ", "title: \"Poe\"\ncall: ").replace("keep: false", "keep: true"));
  const again = await TranscriptSession.continueFile(platform, file, { ...input, language: "en" as never });
  expect(again.file).toBe(file);
  expect(again.language).toBe("de");
  expect(parseTranscript(platform.files.get(file)!)!.meta.recording).toBe(true);
  await again.addSection("Ich", start + 60_000, wav);
  again.finish(start + 70_000);
  await again.done;
  const text = platform.files.get(file)!;
  const parsed = parseTranscript(text)!;
  expect(lines(platform, file)).toEqual(["Justus: Satz 0", "[!]", "Justus: [Musik]", "Ich: Satz 0", "Ich: [Musik]"]);
  expect(parsed.meta.title).toBe("Poe");
  expect(parsed.meta.keep).toBe(true);
  expect(parsed.meta.start).toBe(start);
  expect(parsed.meta.end).toBe(start + 70_000);
  expect(parsed.headText).toContain("Es ging um Poe.");
  expect(Object.keys(parsed.applied).sort()).toEqual([first.session, again.session].sort());
  expect([...platform.files.keys()]).toEqual([file]);
});

test("Switching on again while the queue still runs reopens the same session", async () => {
  const platform = fakePlatform();
  const session = await TranscriptSession.start(platform, input);
  platform.block(true);
  await session.addSection("Justus", start + 1_000, wav);
  session.finish(start + 2_000);
  expect(session.reopen()).toBe(true);
  await session.addSection("Ich", start + 30_000, wav);
  platform.block(false);
  await tick();
  expect(parseTranscript(platform.files.get(session.file)!)!.meta.recording).toBe(true);
  session.finish(start + 40_000);
  await session.done;
  expect(session.reopen()).toBe(false);
  expect(lines(platform, session.file)).toEqual(["Justus: Satz 0", "Justus: [Musik]", "Ich: Satz 1", "Ich: [Musik]"]);
});

test("A file write that fails keeps the section in the spool and is tried again", async () => {
  const platform = fakePlatform();
  const session = fast(await TranscriptSession.start(platform, input));
  const write = platform.writeTranscript;
  let failing = 2;
  platform.writeTranscript = async (...args) => {
    if (failing > 0) { failing--; throw new Error("disk full"); }
    return write(...args);
  };
  await session.addSection("Justus", start + 1_000, wav);
  await expect.poll(() => session.error).toBe("disk full");
  expect(platform.audio.size).toBe(1);
  session.finish(start + 2_000);
  await session.done;
  expect(lines(platform, session.file)).toEqual(["Justus: Satz 0", "Justus: [Musik]"]);
  expect(platform.audio.size).toBe(0);
});

test("A transient read failure preserves confirmed lines and never creates another document", async () => {
  const platform = fakePlatform();
  const session = fast(await TranscriptSession.start(platform, input));
  await session.addSection("Justus", start + 1_000, wav);
  await expect.poll(() => lines(platform, session.file).length).toBe(2);
  const read = platform.readTranscript;
  let unavailable = true;
  platform.readTranscript = async (name) => {
    if (unavailable) throw new Error("offline volume");
    return read(name);
  };
  await session.addSection("Ich", start + 30_000, wav);
  await expect.poll(() => session.error).toBe("offline volume");
  expect([...platform.files.keys()]).toEqual([session.file]);
  expect(platform.audio.size).toBe(1);
  unavailable = false;
  session.finish(start + 40_000);
  await session.done;
  expect(lines(platform, session.file)).toEqual(["Justus: Satz 0", "Justus: [Musik]", "Ich: Satz 1", "Ich: [Musik]"]);
  expect(platform.audio.size).toBe(0);
});

test("Recovery keeps audio whose section metadata is missing", async () => {
  const platform = fakePlatform();
  const initial = await TranscriptSession.start(platform, input);
  const orphan = `${initial.session}/0`;
  platform.audio.set(orphan, wav);
  initial.close();
  const [session] = await resumeAll(platform);
  await session.done;
  expect(session.failures).toBe(1);
  expect(parseTranscript(platform.files.get(session.file)!)?.meta.incomplete).toBe(true);
  expect(platform.audio.has(orphan)).toBe(true);
});

test("A capture interruption marks the document incomplete without leaving an empty spool", async () => {
  const platform = fakePlatform();
  const session = await TranscriptSession.start(platform, input);
  session.markCaptureInterrupted();
  session.finish(start + 1_000);
  await session.done;
  expect(parseTranscript(platform.files.get(session.file)!)?.meta.incomplete).toBe(true);
  expect(platform.metas.size).toBe(0);
});
