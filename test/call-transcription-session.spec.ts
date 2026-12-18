import { expect, test } from "@playwright/test";
import { TranscriptSession } from "../src/call-transcription";
import { encodeWav } from "../src/call-transcript-audio";
import { parseTranscript } from "../src/call-transcript-doc";

function fakePlatform() {
  const files = new Map<string, string>();
  const audio = new Map<string, Uint8Array>();
  const metas = new Map<string, string>();
  const gates: Array<() => void> = [];
  let blockWhisper = false;
  let failNext = 0;
  const platform = {
    files, audio, metas,
    block(value: boolean) { blockWhisper = value; if (!value) for (const open of gates.splice(0)) open(); },
    failTimes(count: number) { failNext = count; },
    async writeTranscript(name: string, text: string, create: boolean) {
      let target = name;
      if (create) for (let i = 2; files.has(target); i++) target = name.replace(/\.md$/u, `-${i}.md`);
      else if (!files.has(target)) throw new Error("missing");
      files.set(target, text);
      return target;
    },
    async readTranscript(name: string) {
      const text = files.get(name);
      if (text === undefined) throw new Error("missing");
      return text;
    },
    async spoolTranscriptAudio(session: string, seq: number, wav: Uint8Array) { audio.set(`${session}/${seq}`, wav); },
    async spoolTranscriptMeta(session: string, meta: string) { metas.set(session, meta); },
    async transcribeSpooled(session: string, seq: number, language: string) {
      expect(language).toBe("de");
      if (blockWhisper) await new Promise<void>((resolve) => gates.push(resolve));
      if (failNext > 0) { failNext--; throw new Error("busy"); }
      const wav = audio.get(`${session}/${seq}`);
      if (!wav) throw new Error("no audio");
      return `1\n00:00:00,500 --> 00:00:02,000\nSatz ${seq}\n\n2\n00:00:03,000 --> 00:00:04,000\n[Musik]\n`;
    },
    async dropTranscriptSpool(session: string, seq?: number) {
      if (seq === undefined) {
        metas.delete(session);
        for (const key of [...audio.keys()]) if (key.startsWith(session + "/")) audio.delete(key);
      } else audio.delete(`${session}/${seq}`);
    },
  };
  return platform;
}

const wav = encodeWav(new Float32Array(16_000));
const start = new Date(2026, 11, 18, 17, 0, 0).getTime();

test("Session queues sections while Whisper lags, keeps order per time and empties the spool at the end", async () => {
  const platform = fakePlatform();
  const session = await TranscriptSession.start(platform, { room: "Justus", roomId: "!r:x", language: "de", participants: ["Ich"], start });
  expect(session.file).toBe("2026-12-18-1700-justus.md");
  platform.block(true);
  await session.addSection("Justus", start + 10_000, wav);
  await session.addSection("Ich", start + 5_000, wav);
  await session.addSection("Justus", start + 20_000, wav);
  session.mark(start + 15_000);
  // Nothing is dropped while Whisper is busy: every section waits in the spool.
  expect(session.pending).toBe(3);
  expect(platform.audio.size).toBe(3);
  session.finish(start + 60_000);
  await session.addSection("Ich", start + 61_000, wav);
  expect(session.pending).toBe(3);
  platform.block(false);
  expect(await session.done).toBe("2026-12-18-1700-justus.md");
  expect(platform.audio.size).toBe(0);
  expect(platform.metas.size).toBe(0);
  const parsed = parseTranscript(platform.files.get(session.file)!)!;
  expect(parsed.meta.recording).toBe(false);
  expect(parsed.meta.end).toBe(start + 60_000);
  expect(parsed.meta.participants).toEqual(["Ich", "Justus"]);
  const lines = parsed.entries.map((entry) => "marker" in entry ? "[!]" : `${entry.speaker}: ${entry.text}`);
  // Raw text keeps what Whisper said, noise included, sorted by time across speakers.
  expect(lines).toEqual(["Ich: Satz 1", "Ich: [Musik]", "Justus: Satz 0", "Justus: [Musik]", "[!]", "Justus: Satz 2", "Justus: [Musik]"]);
});

test("A second call in the same minute gets its own file and a busy Whisper is retried", async () => {
  const platform = fakePlatform();
  const first = await TranscriptSession.start(platform, { room: "Justus", roomId: "!r:x", language: "de", participants: [], start });
  const second = await TranscriptSession.start(platform, { room: "Justus", roomId: "!r:x", language: "de", participants: [], start });
  expect(second.file).toBe("2026-12-18-1700-justus-2.md");
  expect(parseTranscript(platform.files.get(second.file)!)!.meta.id).toBe("2026-12-18-1700-justus-2");
  platform.failTimes(1);
  await second.addSection("Ich", start + 1_000, wav);
  second.finish(start + 5_000);
  await second.done;
  expect(parseTranscript(platform.files.get(second.file)!)!.entries).toHaveLength(2);
  first.close();
});

test("A session left in the spool is finished on the next start", async () => {
  const platform = fakePlatform();
  const session = await TranscriptSession.start(platform, { room: "Justus", roomId: "!r:x", language: "de", participants: ["Ich"], start });
  platform.block(true);
  await session.addSection("Justus", start + 2_000, wav);
  await session.addSection("Justus", start + 8_000, wav);
  // Lock or crash: the renderer goes away, the spool stays.
  session.close();
  platform.block(false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(platform.metas.size).toBe(1);
  const [[id, raw]] = [...platform.metas];
  const resumed = (await TranscriptSession.resume(platform, id, raw))!;
  expect(await resumed.done).toBe(session.file);
  const parsed = parseTranscript(platform.files.get(session.file)!)!;
  expect(parsed.meta.recording).toBe(false);
  expect(parsed.entries.filter((entry) => !("marker" in entry) && entry.text.startsWith("Satz"))).toHaveLength(2);
  expect(platform.audio.size).toBe(0);
  expect(await TranscriptSession.resume(platform, id, "not json")).toBeUndefined();
});

test("A section flushed at hang-up is still written although finish comes first", async () => {
  const platform = fakePlatform();
  const session = await TranscriptSession.start(platform, { room: "Justus", roomId: "!r:x", language: "de", participants: [], start });
  const slowPut = platform.spoolTranscriptAudio;
  platform.spoolTranscriptAudio = async (...args) => { await new Promise((resolve) => setTimeout(resolve, 30)); return slowPut(...args); };
  const adding = session.addSection("Justus", start + 1_000, wav);
  session.finish(start + 2_000);
  await adding;
  await session.done;
  expect(parseTranscript(platform.files.get(session.file)!)!.entries.map((entry) => "speaker" in entry && entry.speaker)).toEqual(["Justus", "Justus"]);
});
