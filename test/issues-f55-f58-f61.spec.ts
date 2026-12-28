import { expect, test } from "@playwright/test";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { animTypingIds } from "../src/designs";
import { parsePreferences } from "../src/preferences";
import { evaluateKeywordRule, matchesBotFilter, previewKeywordMatches, effectiveBotSettings, defaultBot } from "../src/bots";
import { rankSettingsEntries, type SettingsSearchEntry } from "../src/settings-search";
import { buildGifSearchUrl, parseGifSearchResponse, validateGifEndpoint } from "../src/gif-search";
import { serializeSettings, parseSettingsFile } from "../src/settings-file";
import { defaultPreferences } from "../src/preferences";

const require = createRequire(import.meta.url);
const { canonicalManifest, collectRedactedDiagnostics, updateKeyId, verifySignedUpdateManifest } =
  require("../dist-main/updater.cjs") as typeof import("../desktop/updater.cts");

test("F-61: diversified typing animations and legacy wave/pulse migration", () => {
  expect(animTypingIds).toEqual(["dots", "bars", "bar", "cursor", "ring", "static"]);
  expect(parsePreferences({ animTyping: "wave" }).animTyping).toBe("bars");
  expect(parsePreferences({ animTyping: "pulse" }).animTyping).toBe("bar");
  expect(parsePreferences({ animTyping: "cursor" }).animTyping).toBe("cursor");
});

test("F-56 & F-58: bot rooms and keyword filter include/exclude/wholeWords precedence", () => {
  const botRooms = new Set(["!ops:example"]);
  const own = "@me:example";
  expect(effectiveBotSettings("!ops:example", "@uptime:example", own, {}, botRooms)).toEqual(defaultBot);
  expect(effectiveBotSettings("!ops:example", own, own, {}, botRooms)).toBeUndefined();
  expect(effectiveBotSettings("!normal:example", "@human:example", own, {}, botRooms)).toBeUndefined();

  expect(evaluateKeywordRule("koalachat is down", { include: "koalachat, seerr", exclude: "test", wholeWords: false })).toBe(true);
  expect(evaluateKeywordRule("koalachat test alert", { include: "koalachat", exclude: "test", wholeWords: false })).toBe(false);
  expect(matchesBotFilter("testing", "test", "", true)).toBe(false);
  expect(matchesBotFilter("test alert", "test", "", true)).toBe(true);

  const stats = previewKeywordMatches([
    { id: "1", sender: "@bot:e", body: "koalachat down" },
    { id: "2", sender: "@bot:e", body: "koalachat test" },
    { id: "3", sender: "@bot:e", body: "other service" },
    { id: "4", sender: own, body: "koalachat ack" },
  ], { include: "koalachat", exclude: "test", wholeWords: false }, own);
  expect(stats).toEqual({ checked: 3, matched: 1, excluded: 1, ids: ["1"] });
});

test("F-55: settings search finds entries via DE/EN synonyms and typo tolerance", () => {
  const dummy = {} as HTMLElement;
  const entries: SettingsSearchEntry[] = [
    { id: "1", label: "Schriftgröße in Nachrichten", section: "appearance", element: dummy },
    { id: "2", label: "Mikrofon für Anrufe", section: "calls", element: dummy },
    { id: "3", label: "App-Sperre (PIN)", section: "security", element: dummy },
    { id: "4", label: "Design-Pakete", section: "Darstellung", element: dummy },
    { id: "5", label: "Farbpaletten", section: "Darstellung", element: dummy },
  ];
  expect(rankSettingsEntries("font size", entries)[0]?.id).toBe("1");
  expect(rankSettingsEntries("mikrofn", entries)[0]?.id).toBe("2");
  expect(rankSettingsEntries("pin sperre", entries)[0]?.id).toBe("3");
  const lookIds = rankSettingsEntries("aussehen", entries).map((entry) => entry.id);
  expect(lookIds).toContain("4");
  expect(lookIds).toContain("5");
  expect(lookIds.slice(0, 2)).toEqual(expect.arrayContaining(["4", "5"]));
});

test("F-48: private GIF search validates HTTPS, never exports API key", () => {
  expect(validateGifEndpoint("http://insecure.example/search")).toBe("");
  expect(validateGifEndpoint("https://api.example.org/v2/search/")).toBe("https://api.example.org/v2/search");
  expect(buildGifSearchUrl({ enabled: false, endpoint: "https://api.example.org/v2/search", apiKey: "k" }, "cat")).toBeUndefined();
  expect(buildGifSearchUrl({ enabled: true, endpoint: "https://api.example.org/v2/search", apiKey: "k" }, "cat")).toContain("q=cat");

  const parsed = parseGifSearchResponse({
    results: [{ id: "g1", title: "Koala", media_formats: { tinygif: { url: "https://cdn.example/t.gif" }, gif: { url: "https://cdn.example/f.gif" } } }],
  });
  expect(parsed).toEqual([{ id: "g1", title: "Koala", previewUrl: "https://cdn.example/t.gif", fullUrl: "https://cdn.example/f.gif" }]);

  const prefs = { ...defaultPreferences, gifSearchEnabled: true, gifSearchEndpoint: "https://api.example.org/v2/search", gifSearchApiKey: "secret-key" };
  const appearance = { mode: "dark" as const, accent: "violet" as const, density: "comfortable" as const, text: "normal" as const, bubbles: "rounded" as const, font: "system" as const, width: "reading" as const };
  const exported = JSON.parse(serializeSettings(appearance, prefs));
  expect(exported.preferences.gifSearchApiKey).toBeUndefined();
  expect(exported.preferences.gifSearchEnabled).toBeUndefined();
  const imported = parseSettingsFile(exported, prefs);
  expect(imported?.preferences.gifSearchApiKey).toBe("secret-key");
});

test("F-59: update manifest supports signed commit SHA and diagnostics include build info", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const now = Date.parse("2026-12-28T10:00:00.000Z");
  const base = {
    version: "0.15.0",
    url: "https://github.com/Shik3i/KoalaChat/releases/download/v0.15.0/KoalaChat.zip",
    sha512: "a".repeat(128),
    releasedAt: "2026-12-28T09:00:00.000Z",
    expiresAt: "2027-02-01T09:00:00.000Z",
    keyId: updateKeyId(publicPem),
    commit: "8ad5c37abcdef0123456789",
  };
  const signature = sign(null, Buffer.from(canonicalManifest(base), "utf8"), privateKey).toString("base64");
  const verified = verifySignedUpdateManifest(JSON.stringify({ ...base, signature }), publicPem, "0.14.0", now);
  expect(verified.commit).toBe(base.commit);

  const diag = JSON.parse(collectRedactedDiagnostics({
    appVersion: "0.14.0", platform: "win32", arch: "x64", electron: "45.8.2", node: "26.15.1",
    activeAccounts: 1, vaultFileCount: 3, commit: base.commit, builtAt: "2026-12-28T09:00:00.000Z",
  }));
  expect(diag.commit).toBe(base.commit);
});
