import { expect, test } from "@playwright/test";
import { filterIncomingSyncedPreferences } from "../src/prefs-sync";
import { RecentGifStore } from "../src/recent-gifs";
import { NotificationTracker } from "../src/notifications";
import { defaultPreferences } from "../src/preferences";
import { createTranscriptIndexer } from "../src/call-transcript-index";
import { validateAssetPack } from "../src/asset-pack";
import { TranscriptSession } from "../src/call-transcription";
import { renderTranscript, type TranscriptMeta } from "../src/call-transcript-doc";

test("SEC-06: prefs-sync strips stripMediaMetadata from incoming remote preferences", () => {
  const filtered = filterIncomingSyncedPreferences({ stripMediaMetadata: false, palette: "koala" });
  expect(filtered).toEqual({ palette: "koala" });
  expect("stripMediaMetadata" in filtered).toBe(false);
});

test("BUG-01: RecentGifStore uses strict UUID attachment IDs accepted by Desktop/Web stores", async () => {
  const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
  const storage = new Map<string, Uint8Array>();
  const store = new RecentGifStore({
    async storeAttachment(_scope, id, bytes) {
      expect(id).toMatch(uuidPattern);
      storage.set(id, new Uint8Array(bytes));
    },
    async readAttachment(_scope, id) {
      expect(id).toMatch(uuidPattern);
      const found = storage.get(id);
      if (!found) throw new Error("missing");
      return new Uint8Array(found);
    },
    async discardAttachment(_scope, id) {
      expect(id).toMatch(uuidPattern);
      storage.delete(id);
    },
  }, "scope-1");

  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3]);
  await store.record(gif, "wave.gif", 1000);
  const [entry] = store.entries();
  expect(entry.hash).toMatch(/^[0-9a-f]{64}$/u);
  expect(await store.readBytes(entry.hash)).toEqual(gif);
  expect(await store.readBytes("not-a-hash")).toBeUndefined();
  await store.remove(entry.hash);
  expect(store.entries()).toEqual([]);
});

test("BUG-02: mutedUntil and mutedRooms override rule.notifyMode", async () => {
  const notified: string[] = [];
  const center = new NotificationTracker();
  const baseTime = new Date("2026-12-29T12:00:00Z");
  const room = (id: string, msgId: string, ts: number) => ({
    id,
    name: id,
    accountId: "@me:example.org",
    unread: 1,
    invited: false,
    pushMuted: false,
    messages: [{ id: msgId, sender: "@peer:example.org", body: "hello", timestamp: ts, own: false }],
  });
  const prefs = { ...defaultPreferences, desktopNotifications: "all" as const };
  const rules = {
    "!r1:example.org": { notifyMode: "all" as const, mutedUntil: baseTime.getTime() + 3_600_000 },
    "!r2:example.org": { notifyMode: "all" as const },
  };
  const platform = {
    notify: async (title: string) => { notified.push(title); },
    setBadge: async () => {},
  };
  // Prime first
  center.update(
    true,
    [room("!r1:example.org", "$a0", baseTime.getTime() - 10_000), room("!r2:example.org", "$b0", baseTime.getTime() - 10_000)] as never,
    [],
    new Set(["@me:example.org"]),
    prefs,
    platform as never,
    baseTime,
    rules,
    false,
  );
  // Fresh incoming messages for both muted rooms
  center.update(
    true,
    [room("!r1:example.org", "$a1", baseTime.getTime() + 1_000), room("!r2:example.org", "$b1", baseTime.getTime() + 1_000)] as never,
    ["!r2:example.org"],
    new Set(["@me:example.org"]),
    prefs,
    platform as never,
    new Date(baseTime.getTime() + 1_000),
    rules,
    false,
  );
  expect(notified).toEqual([]);
});

test("SEC-13: call-transcript-index aborts in-flight writes after reset()", async () => {
  let resolveList!: (val: { files: Array<{ name: string; size: number; modified: number; head: string }>; trash: []; unassigned: [] }) => void;
  const indexed: string[] = [];
  const indexer = createTranscriptIndexer({
    platform: {
      listTranscripts: () => new Promise((res) => { resolveList = res; }),
      readTranscript: async () => renderTranscript({
        meta: {
          id: "call-1", room: "Room", roomId: "!r:e", start: 1000, participants: ["Me"],
          language: "de", transcribedBy: "whisper", recording: false, keep: false,
        },
        entries: [{ at: 2000, speaker: "Me", text: "secret from old profile" }],
      }),
    } as never,
    search: () => ({ setTranscript: (file) => { indexed.push(file); }, removeTranscript: () => {}, transcriptFiles: () => [] }),
  });

  const run = indexer.sync();
  indexer.reset();
  resolveList({
    files: [{ name: "call-1.md", size: 100, modified: 1, head: "---\ngenerator: koalachat\ncall: call-1\n---" }],
    trash: [],
    unassigned: [],
  });
  await run;
  expect(indexed).toEqual([]);
});

test("SEC-18: asset-pack rejects backslash escapes, image-set() and CSS comments", () => {
  const pack = (value: string) => validateAssetPack(JSON.stringify({
    schemaVersion: 1, id: "test-pack", name: "Test", version: "1.0.0", license: "MIT", kind: "theme",
    variables: { "--koala-bg": value },
  }));
  expect(pack("#112233").ok).toBe(true);
  expect(pack("\\75 rl(https://evil.example)").ok).toBe(false);
  expect(pack("image-set(url(x) 1x)").ok).toBe(false);
  expect(pack("#112233 /* bypass */").ok).toBe(false);
});

test("DATA-03: TranscriptSession.updateLine matches millisecond timestamps against HH:MM:SS parsed entries", async () => {
  const start = Date.parse("2026-12-29T12:00:00Z");
  const atMs = start + 12_345;
  const meta: TranscriptMeta = {
    id: "2026-12-29-1200-test", room: "Test", roomId: "!r:example.org", start,
    participants: ["Me"], language: "de", transcribedBy: "whisper", recording: true, keep: false,
  };
  let disk = renderTranscript({ meta, entries: [{ at: atMs, speaker: "Me", text: "old word" }] });
  const platform = {
    readTranscript: async () => disk,
    writeTranscript: async (_name: string, text: string) => { disk = text; return "2026-12-29-1200-test.md"; },
    spoolTranscriptAudio: async () => {},
    spoolTranscriptMeta: async () => {},
    transcribeSpooled: async () => "",
    dropTranscriptSpool: async () => {},
  };
  const session = await TranscriptSession.start(platform, {
    room: "Test", roomId: "!r:example.org", language: "de", participants: ["Me"],
  }, () => ({
    summary: true, topics: true, decisions: true, todos: true, questions: true, quotes: true, cleaned: false,
  }), () => {});
  const sessionAtMs = session.meta.start + 12_345;
  disk = renderTranscript({ meta: session.meta, entries: [{ at: sessionAtMs, speaker: "Me", text: "old word" }] });
  const updated = await session.updateLine(sessionAtMs, "Me", "old word", "new word");
  expect(updated).toBe(true);
  expect(disk).toContain("new word");
  session.close();
});
