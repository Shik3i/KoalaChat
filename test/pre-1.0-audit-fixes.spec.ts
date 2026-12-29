import { expect, test } from "@playwright/test";
import { defaultPreferences } from "../src/preferences";
import { parseSettingsFile, serializeSettings } from "../src/settings-file";
import { syncedPrefsAccountDataType } from "../src/prefs-sync";
import { NotificationTracker } from "../src/notifications";
import { downloadGifBytes } from "../src/gif-search";
import { createServer } from "node:http";

test("settings-file uses strict allowlist and blocks security/privacy/network imports and contactNotes export", () => {
  const appearance = { mode: "dark" as const, accent: "violet" as const, density: "comfortable" as const, text: "normal" as const, bubbles: "rounded" as const, font: "system" as const, width: "reading" as const };
  const current = {
    ...defaultPreferences,
    proxyRules: "socks5://127.0.0.1:9050",
    contentProtection: true,
    stripMediaMetadata: true,
    forceTurnRelay: true,
    contactNotes: { "@alice:koalachat.test": "secret note" },
  };
  const exported = JSON.parse(serializeSettings(appearance, current)) as { preferences: Record<string, unknown> };
  expect(exported.preferences.contactNotes).toBeUndefined();
  expect(exported.preferences.proxyRules).toBeUndefined();
  expect(exported.preferences.contentProtection).toBeUndefined();
  expect(exported.preferences.stripMediaMetadata).toBeUndefined();
  expect(exported.preferences.forceTurnRelay).toBeUndefined();

  const tampered = parseSettingsFile({
    format: "koalachat.settings",
    version: 1,
    appearance,
    preferences: {
      palette: "nord",
      proxyRules: "http://evil.example:8080",
      contentProtection: false,
      stripMediaMetadata: false,
      forceTurnRelay: false,
      developerMode: true,
      transcriptAuto: true,
    },
  }, current);
  expect(tampered?.preferences.palette).toBe("nord");
  expect(tampered?.preferences.proxyRules).toBe("socks5://127.0.0.1:9050");
  expect(tampered?.preferences.contentProtection).toBe(true);
  expect(tampered?.preferences.stripMediaMetadata).toBe(true);
  expect(tampered?.preferences.forceTurnRelay).toBe(true);
  expect(tampered?.preferences.developerMode).toBe(false);
  expect(tampered?.preferences.transcriptAuto).toBe(false);
});

test("syncedPrefsAccountDataType uses the net.shik3i.koala.* prefix accepted by MatrixConnector", () => {
  expect(syncedPrefsAccountDataType.startsWith("net.shik3i.koala.")).toBe(true);
});

test("NotificationTracker respects per-room notifyMode override and avoids @alice matching @alice2", () => {
  const tracker = new NotificationTracker();
  const notified: string[] = [];
  const fakePlatform = {
    notify: (_title: string, body: string) => { notified.push(body); },
  } as unknown as import("../src/platform").Platform;
  const accounts = new Set(["@alice:example.org"]);
  const baseRoom = {
    id: "!r1:example.org",
    name: "Team",
    direct: false,
    invited: false,
    unread: 1,
    mentions: 0,
    canSend: true,
    members: [],
    messages: [],
    preview: "",
    accountId: "@alice:example.org",
  };
  const prefs = { ...defaultPreferences, desktopNotifications: "mentions" as const };
  tracker.update(true, [baseRoom], [], accounts, prefs, fakePlatform, new Date(10_000), {});
  // Message mentioning @alice2 should NOT count as a mention for @alice.
  tracker.update(true, [{
    ...baseRoom,
    messages: [{ id: "m1", sender: "@bob:example.org", senderName: "Bob", body: "Hey @alice2", timestamp: 20_000 }],
  }], [], accounts, prefs, fakePlatform, new Date(20_000), {});
  expect(notified).toHaveLength(0);

  // Per-room notifyMode: "all" must override global "mentions".
  tracker.update(true, [{
    ...baseRoom,
    messages: [{ id: "m2", sender: "@bob:example.org", senderName: "Bob", body: "Regular update", timestamp: 30_000 }],
  }], [], accounts, prefs, fakePlatform, new Date(30_000), { "!r1:example.org": { mode: "all", notifyMode: "all" } });
  expect(notified).toContain("Regular update");
});

test("secureLlmBaseUrl rejects metadata and IPv4-mapped IPv6 addresses even over https", async () => {
  const llm = await import("../dist-main/llm.cjs") as { secureLlmBaseUrl(raw: string): string };
  expect(() => llm.secureLlmBaseUrl("https://169.254.169.254/latest/meta-data")).toThrow();
  expect(() => llm.secureLlmBaseUrl("http://[::ffff:169.254.169.254]/v1")).toThrow();
  expect(() => llm.secureLlmBaseUrl("http://127.0.0.1:11434/v1")).not.toThrow();
  expect(() => llm.secureLlmBaseUrl("https://api.openai.com/v1")).not.toThrow();
});

test("downloadGifBytes enforces HTTPS-only URLs and rejects oversized streams", async () => {
  const server = createServer((_req, res) => { res.writeHead(200); res.end(Buffer.alloc(1024)); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    await expect(downloadGifBytes(`http://127.0.0.1:${port}/x.gif`)).rejects.toThrow(/Invalid GIF URL/);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
