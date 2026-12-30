import { expect, test } from "@playwright/test";
import { searchEmojis } from "../src/emojis";
import { clearEmojiSemanticCache, searchEmojisSemantic, wireEmojiSemanticSearch } from "../src/emoji-search-semantic";

test("searchEmojis matches natural German queries, typos like 'fröhglich', and categories", () => {
  const surprised = searchEmojis("überrascht").map((e) => e.char);
  expect(surprised).toContain("😮");
  expect(surprised).toContain("😯");

  const typoHappy = searchEmojis("fröhglich").map((e) => e.char);
  expect(typoHappy).toContain("😃");
  expect(typoHappy).toContain("😄");

  const natural = searchEmojis("ich bin total überrascht").map((e) => e.char);
  expect(natural).toContain("😮");

  const categoryFood = searchEmojis("hunger").map((e) => e.char);
  expect(categoryFood.length).toBeGreaterThan(0);
});

test("searchEmojisSemantic ranks matches by local embedding similarity and caches catalog vectors", async () => {
  clearEmojiSemanticCache();
  let embedCalls = 0;
  wireEmojiSemanticSearch(async (texts) => {
    embedCalls++;
    return texts.map((txt) => {
      if (txt.includes("baff") || txt.includes("😮") || txt.includes("überrascht")) return [1, 0];
      if (txt.includes("fröhlich") || txt.includes("😃")) return [0, 1];
      return [0.05, 0.05];
    });
  });

  try {
    const first = await searchEmojisSemantic("total baff und sprachlos");
    expect(first).toBeDefined();
    expect(first![0].char).toBe("😮");
    // 1 batch call for catalog + 1 call for query.
    expect(embedCalls).toBe(2);

    const second = await searchEmojisSemantic("fröhlich");
    expect(second).toBeDefined();
    expect(second![0].char).toBe("😃");
    // Catalog vectors must be cached; only query vector is embedded again.
    expect(embedCalls).toBe(3);
  } finally {
    wireEmojiSemanticSearch(undefined);
  }
});

test("searchEmojisSemantic cools down cleanly on embedding failure", async () => {
  clearEmojiSemanticCache();
  let calls = 0;
  wireEmojiSemanticSearch(async () => {
    calls++;
    throw new Error("embedding server stopped");
  });
  try {
    expect(await searchEmojisSemantic("überrascht")).toBeUndefined();
    expect(await searchEmojisSemantic("fröhlich")).toBeUndefined();
    expect(calls).toBe(1);
  } finally {
    wireEmojiSemanticSearch(undefined);
  }
});
