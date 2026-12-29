import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { stripJpegMetadata } from "../src/media-cache";
import { SearchIndex } from "../src/search-index";
import { SemanticIndex } from "../src/semantic-index";
import { TimelineCache } from "../src/timeline-cache";
import type { Conversation } from "../src/connector";

const require = createRequire(import.meta.url);
const { secureLlmBaseUrl } = require("../dist-main/llm.cjs") as typeof import("../desktop/llm.cts");

test("SEC-15: secureLlmBaseUrl blocks IPv6 ::/128, AWS IPv6 IMDS and Google metadata host", () => {
  expect(() => secureLlmBaseUrl("http://metadata.google.internal/computeMetadata/v1")).toThrow();
  expect(() => secureLlmBaseUrl("https://metadata.google.internal/computeMetadata/v1")).toThrow();
  expect(() => secureLlmBaseUrl("http://metadata.goog/v1")).toThrow();
  expect(() => secureLlmBaseUrl("http://[fd00:ec2::254]/latest/meta-data")).toThrow();
  expect(() => secureLlmBaseUrl("https://[fd00:ec2::254]/latest/meta-data")).toThrow();
  expect(() => secureLlmBaseUrl("http://[::]/v1")).toThrow();
  expect(secureLlmBaseUrl("http://127.0.0.1:11434/v1")).toBe("http://127.0.0.1:11434/v1");
});

test("SEC-10: stripJpegMetadata removes APP2, trims trailing bytes after EOI and throws on corrupt marker layout", () => {
  const soi = [0xff, 0xd8];
  const app2 = [0xff, 0xe2, 0x00, 0x04, 0x41, 0x42]; // length 4 -> 2 payload bytes
  const sos = [0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9];
  const trailing = [0xde, 0xad, 0xbe, 0xef];
  const jpeg = new Uint8Array([...soi, ...app2, ...sos, ...trailing]);
  const cleaned = stripJpegMetadata(jpeg);
  expect(Array.from(cleaned)).toEqual([...soi, ...sos]);

  const corrupt = new Uint8Array([0xff, 0xd8, 0x00, 0x01, 0x02, 0x03]);
  expect(() => stripJpegMetadata(corrupt)).toThrow();
});

test("SEC-11: TimelineCache and SearchIndex drop expiring messages and SearchIndex hides ignored users", async () => {
  let saved = "";
  const cache = new TimelineCache({
    load: async () => saved || null,
    save: async (_k, v) => { saved = v; },
  } as never, "timeline-test");
  const room: Conversation = {
    id: "!r:example.org",
    name: "General",
    accountId: "@me:example.org",
    topic: "",
    direct: undefined,
    invited: false,
    unread: 0,
    canSend: true,
    canLoadOlder: false,
    updatedAt: 100,
    messages: [
      { id: "$keep", sender: "@alice:example.org", body: "hello world", timestamp: 100, own: false },
      { id: "$gone", sender: "@alice:example.org", body: "burn after reading", timestamp: 101, own: false, expiresAt: 999_999 },
      { id: "$mute", sender: "@bob:example.org", body: "hello ignored", timestamp: 102, own: false },
    ],
  } as Conversation;

  const prevWindow = globalThis.window;
  (globalThis as { window?: unknown }).window = { setTimeout, clearTimeout };
  try {
    cache.remember([room]);
    await cache.flush();
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
  expect(saved).toContain("hello world");
  expect(saved).not.toContain("burn after reading");

  const idx = new SearchIndex();
  idx.ingest([room]);
  expect(idx.query("burn after")).toEqual([]);
  const all = idx.query("hello");
  expect(all.map((m) => m.eventId).sort()).toEqual(["$keep", "$mute"]);
  const filtered = idx.query("hello", { ignoredUsers: new Set(["@bob:example.org"]) });
  expect(filtered.map((m) => m.eventId)).toEqual(["$keep"]);
});

test("SEC-12: SemanticIndex persists senders across reload and filters ignored users", async () => {
  const store = new Map<string, string>();
  const makePlatform = () => ({
    load: async (k: string) => store.get(k) ?? null,
    save: async (k: string, v: string) => { store.set(k, v); },
    llmEmbed: async ({ inputs }: { inputs: string[] }) => inputs.map((t) =>
      t.includes("cats") ? [1, 0, 0] : [0, 1, 0]),
  });

  const idx1 = new SemanticIndex(makePlatform() as never, "sem-test");
  idx1.setEngine({ profileId: "local", model: "test-embed" });
  idx1.setEnabled("!r:e", "@me:e", true);
  idx1.ingest([{
    id: "!r:e",
    name: "Chat",
    accountId: "@me:e",
    unread: 0,
    invited: false,
    updatedAt: 10,
    messages: [
      { id: "$1", sender: "@alice:e", body: "cats are great", timestamp: 10, own: false },
      { id: "$2", sender: "@bob:e", body: "cats are awesome", timestamp: 11, own: false },
    ],
  } as Conversation]);
  await new Promise((r) => setTimeout(r, 30));
  await idx1.flush();

  const idx2 = new SemanticIndex(makePlatform() as never, "sem-test");
  await idx2.load();
  idx2.setIgnoredUsersProvider(() => new Set(["@bob:e"]));
  const query = { scale: 1 / 127, vector: new Int8Array([127, 0, 0]) };
  const hitsBeforeRemove = idx2.search(query, {}, 10, 0.2);
  expect(hitsBeforeRemove.map((h) => h.eventId)).toEqual(["$1"]);

  idx2.removeSender("@bob:e", "@me:e");
  idx2.setIgnoredUsersProvider(() => new Set());
  const hitsAfterRemove = idx2.search(query, {}, 10, 0.2);
  expect(hitsAfterRemove.map((h) => h.eventId)).toEqual(["$1"]);
});
