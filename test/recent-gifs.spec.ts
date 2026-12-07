import { expect, test } from "@playwright/test";
import { RecentGifStore } from "../src/recent-gifs";

function memoryPlatform() {
  const blobs = new Map<string, Uint8Array>();
  return {
    blobs,
    async storeAttachment(scope: string, id: string, bytes: Uint8Array) {
      blobs.set(`${scope}:${id}`, new Uint8Array(bytes));
    },
    async readAttachment(scope: string, id: string) {
      const value = blobs.get(`${scope}:${id}`);
      if (!value) throw new Error("not found");
      return new Uint8Array(value);
    },
    async discardAttachment(scope: string, id: string) {
      blobs.delete(`${scope}:${id}`);
    },
  };
}

test("RecentGifStore deduplicates by content, sorts by frequency, and persists", async () => {
  const platform = memoryPlatform();
  const store = new RecentGifStore(platform, "test-scope");
  const gifA = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1]);
  const gifB = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 2]);

  await store.record(gifA, "a.gif", 100);
  await store.record(gifB, "b.gif", 200);
  await store.record(gifB, "b.gif", 300);

  let entries = store.entries();
  expect(entries).toHaveLength(2);
  expect(entries[0].name).toBe("b.gif");
  expect(entries[0].count).toBe(2);
  expect(entries[1].name).toBe("a.gif");
  expect(entries[1].count).toBe(1);

  const reloaded = new RecentGifStore(platform, "test-scope");
  entries = await reloaded.load();
  expect(entries[0].name).toBe("b.gif");
  expect(entries[0].count).toBe(2);

  await reloaded.remove(entries[0].hash);
  expect(reloaded.entries().map((e) => e.name)).toEqual(["a.gif"]);
});

test("RecentGifStore evicts least-used entries beyond maxEntries or maxTotalBytes", async () => {
  const platform = memoryPlatform();
  const store = new RecentGifStore(platform, "test-scope", {
    maxEntries: 2,
    maxTotalBytes: 100,
    maxItemBytes: 60,
  });
  const gif1 = new Uint8Array(30).fill(1);
  const gif2 = new Uint8Array(30).fill(2);
  const gif3 = new Uint8Array(30).fill(3);

  await store.record(gif1, "one.gif", 10);
  await store.record(gif2, "two.gif", 20);
  await store.record(gif2, "two.gif", 25);
  await store.record(gif3, "three.gif", 30);

  const names = store.entries().map((e) => e.name);
  expect(names).toEqual(["two.gif", "three.gif"]);
});
