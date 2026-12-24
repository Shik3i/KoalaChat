import { expect, test } from "@playwright/test";
import { attachPersistentMediaCache, clearMediaCache, clearPersistentMediaCache, detachPersistentMediaCache, loadCachedAudioUrl } from "../src/media-cache";
import { mergeTimelineMessages, TimelineCache } from "../src/timeline-cache";
import type { Message } from "../src/connector";
import type { Platform } from "../src/platform";

function createMemoryPlatform() {
  const kv = new Map<string, string>();
  const media = new Map<string, { mime: string; bytes: Uint8Array }>();
  const platform = {
    load: async (key: string) => kv.get(key) ?? null,
    save: async (key: string, value: string) => { kv.set(key, value); },
    mediaCachePut: async (key: string, mime: string, bytes: Uint8Array) => {
      media.set(key, { mime, bytes: new Uint8Array(bytes) });
    },
    mediaCacheGet: async (key: string) => {
      const hit = media.get(key);
      return hit ? { mime: hit.mime, bytes: new Uint8Array(hit.bytes) } : null;
    },
    mediaCacheClear: async () => { media.clear(); },
  } as unknown as Platform;
  return { platform, kv, media };
}

test("persistent media cache serves offline restarts and isolates profiles", async () => {
  clearMediaCache();
  detachPersistentMediaCache();
  const { platform, media } = createMemoryPlatform();

  try {
    // Profile A loads media online -> written to encrypted persistent cache
    attachPersistentMediaCache(platform, "profile-A");
    let networkCalls = 0;
    const urlA = await loadCachedAudioUrl("audio:!room:$1", async () => {
      networkCalls++;
      return { bytes: Uint8Array.of(10, 20, 30), mime: "audio/wav" };
    });
    expect(urlA).toBeTruthy();
    expect(networkCalls).toBe(1);
    await expect.poll(() => media.size).toBe(1);

    // In-memory clear (e.g. app lock) must NOT wipe the persistent encrypted cache
    clearMediaCache();
    expect(media.size).toBe(1);

    // Simulate app restart offline: snapshot persisted store, detach, clear in-memory LRU, network loader throws
    const { platform: restartedPlatform, media: persisted } = createMemoryPlatform();
    for (const [k, v] of media) persisted.set(k, v);
    detachPersistentMediaCache();
    clearMediaCache();
    attachPersistentMediaCache(restartedPlatform, "profile-A");
    const offlineUrl = await loadCachedAudioUrl("audio:!room:$1", async () => {
      throw new Error("offline");
    });
    expect(offlineUrl).toBeTruthy();
    expect((await (await fetch(offlineUrl!)).bytes())).toEqual(Uint8Array.of(10, 20, 30));

    // Profile B must NOT access Profile A's cached media
    clearMediaCache();
    attachPersistentMediaCache(restartedPlatform, "profile-B");
    const crossProfile = await loadCachedAudioUrl("audio:!room:$1", async () => {
      throw new Error("offline");
    });
    expect(crossProfile).toBeUndefined();

    // Explicit persistent cache clear removes stored entries via platform hook
    await clearPersistentMediaCache();
    expect(persisted.size).toBe(0);
  } finally {
    detachPersistentMediaCache();
    clearMediaCache();
  }
});

test("mergeTimelineMessages deduplicates, orders chronologically, and drops malformed events", () => {
  const existing: Message[] = [
    { id: "$2", sender: "@alice:test", timestamp: 2000, body: "zwei" },
    { id: "$1", sender: "@bob:test", timestamp: 1000, body: "eins" },
  ];
  const incoming = [
    { id: "$2", sender: "@alice:test", timestamp: 2000, body: "zwei-aktualisiert" },
    { id: "$0", sender: "@alice:test", timestamp: 500, body: "null" },
    { id: "", sender: "@alice:test", timestamp: 100, body: "kaputt" },
    { id: "$bad", sender: "@alice:test", timestamp: Number.NaN, body: "nan" },
  ] as Message[];

  const merged = mergeTimelineMessages(existing, incoming);
  expect(merged.map((m) => m.id)).toEqual(["$0", "$1", "$2"]);
  expect(merged[2].body).toBe("zwei-aktualisiert");
});

test("TimelineCache ignores corrupted JSON and clears stored history cleanly", async () => {
  const { platform, kv } = createMemoryPlatform();
  kv.set("cache-p1", "{corrupted json");
  const cache = new TimelineCache(platform, "cache-p1");
  await cache.load();
  expect(cache.rooms).toEqual([]);

  kv.set("cache-p1", JSON.stringify({
    version: 1,
    rooms: [{
      id: "!r1:test",
      name: "Test",
      invited: false,
      favorite: false,
      memberCount: 2,
      updatedAt: 1000,
      unread: 0,
      canSend: true,
      canLoadOlder: true,
      messages: [
        { id: "$m1", sender: "@a:test", timestamp: 1000, body: "Hallo" },
        { id: "$m1", sender: "@a:test", timestamp: 1000, body: "Hallo" },
        { id: "$bad", sender: "@a:test", timestamp: "not-a-number", body: "Broken" },
      ],
    }],
  }));
  await cache.load();
  expect(cache.rooms).toHaveLength(1);
  expect(cache.rooms[0].canSend).toBe(false);
  expect(cache.rooms[0].canLoadOlder).toBe(false);
  expect(cache.rooms[0].messages).toHaveLength(1);

  await cache.clear();
  expect(cache.rooms).toEqual([]);
  const reloaded = JSON.parse(kv.get("cache-p1")!);
  expect(reloaded).toEqual({ version: 1, rooms: [] });
});
