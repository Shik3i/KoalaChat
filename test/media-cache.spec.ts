import { expect, test } from "@playwright/test";
import { clearMediaCache, getCachedMediaUrl, loadCachedAudioUrl, mediaCacheStats } from "../src/media-cache";

test("clearing media drops older results and keeps the replacement request registered", async () => {
  clearMediaCache();
  const old = Promise.withResolvers<{ bytes: Uint8Array; mime: string }>();
  const next = Promise.withResolvers<{ bytes: Uint8Array; mime: string }>();
  const stale = loadCachedAudioUrl("fixture", () => old.promise);
  clearMediaCache();
  const fresh = loadCachedAudioUrl("fixture", () => next.promise);
  old.resolve({ bytes: Uint8Array.of(1), mime: "audio/wav" });
  try {
    await expect(stale).resolves.toBeUndefined();
    expect(mediaCacheStats()).toEqual({ count: 0, bytes: 0 });
    const shared = loadCachedAudioUrl("fixture", async () => {
      throw new Error("The new in-flight request was lost");
    });
    next.resolve({ bytes: Uint8Array.of(2, 3), mime: "audio/wav" });
    const url = await fresh;
    expect(url).toBeTruthy();
    expect(await shared).toBe(url);
    expect(getCachedMediaUrl("fixture")).toBe(url);
    expect(mediaCacheStats()).toEqual({ count: 1, bytes: 2 });
  } finally { clearMediaCache(); }
});

test("the largest supported audio file stays usable at the cache budget", async () => {
  clearMediaCache();
  const limit = 25 * 1024 * 1024;
  try {
    const url = await loadCachedAudioUrl("limit", async () => ({ bytes: new Uint8Array(limit), mime: "audio/wav" }));
    expect(url).toBeTruthy();
    expect((await (await fetch(url!)).blob()).size).toBe(limit);
    await expect(loadCachedAudioUrl("overflow", async () => ({
      bytes: new Uint8Array(limit + 1), mime: "audio/wav",
    }))).resolves.toBeUndefined();
    expect(getCachedMediaUrl("limit")).toBe(url);
  } finally { clearMediaCache(); }
});
