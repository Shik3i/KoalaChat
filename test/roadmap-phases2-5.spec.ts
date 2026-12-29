import { expect, test } from "@playwright/test";
import { formatChatExport } from "../src/chat-export";
import { modelCatalog, modelsByCategory } from "../src/model-catalog";
import { defaultPreferences, parsePreferences } from "../src/preferences";
import { filterIncomingSyncedPreferences, pickSyncablePreferences } from "../src/prefs-sync";
import { RoomHistory } from "../src/room-history";

test("modelCatalog provides curated recommendations with HTTPS upstream URLs", () => {
  expect(modelsByCategory("embedded").length).toBeGreaterThanOrEqual(1);
  expect(modelsByCategory("whisper").length).toBe(3);
  expect(modelsByCategory("ollama").length).toBeGreaterThanOrEqual(3);
  expect(modelsByCategory("embedding").length).toBeGreaterThanOrEqual(2);
  for (const entry of modelCatalog) {
    expect(entry.sourceUrl.startsWith("https://")).toBe(true);
    expect(entry.sizeLabel.length).toBeGreaterThan(0);
    expect(entry.ramLabel.length).toBeGreaterThan(0);
  }
});

test("preference sync allowlist strictly excludes sensitive and device-local keys", () => {
  const picked = pickSyncablePreferences({
    ...defaultPreferences,
    lockPinHash: "secret-hash",
    customCss: "body { display: none; }",
    callAudioInput: "mic-123",
    callAudioOutput: "spk-456",
    disableGpu: true,
    contentProtection: true,
    proxyRules: "socks5://127.0.0.1:9050",
    roomWallpapers: { "!r:x": "wall.png" },
    uiSaturation: 75,
  });
  expect(picked.uiSaturation).toBe(75);
  for (const forbidden of ["lockPinHash", "customCss", "callAudioInput", "callAudioOutput", "disableGpu", "contentProtection", "proxyRules", "roomWallpapers"]) {
    expect(forbidden in picked).toBe(false);
  }
  const filtered = filterIncomingSyncedPreferences({ uiSaturation: 80, lockPinHash: "evil", customCss: "bad" });
  expect(filtered).toEqual({ uiSaturation: 80 });
});

test("formatChatExport creates valid JSON, XSS-safe HTML and plain TXT", () => {
  const msgs = [
    { id: "$1", sender: "@a:x", senderName: "Anna", timestamp: 2000, body: "<script>alert(1)</script>" },
    { id: "$2", sender: "@b:x", senderName: "Max", timestamp: 1000, body: "Hallo Welt" },
  ] as any[];
  const json = formatChatExport("Team Chat", "!r:x", msgs, "json");
  expect(json.fileName).toBe("team-chat.json");
  expect(JSON.parse(json.content).messages.map((m: any) => m.id)).toEqual(["$2", "$1"]);

  const html = formatChatExport("Team Chat", "!r:x", msgs, "html");
  expect(html.content).not.toContain("<script>");
  expect(html.content).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");

  const txt = formatChatExport("Team Chat", "!r:x", msgs, "txt");
  expect(txt.content).toContain("Max: Hallo Welt");
});

test("RoomHistory navigates back/forward and truncates stale branch", () => {
  const h = new RoomHistory();
  h.push({ roomId: "!1:x" });
  h.push({ roomId: "!1:x" });
  h.push({ roomId: "!2:x" });
  h.push({ roomId: "!3:x" });
  expect(h.back()).toEqual({ roomId: "!2:x" });
  expect(h.back()).toEqual({ roomId: "!1:x" });
  expect(h.back()).toBeUndefined();
  expect(h.forward()).toEqual({ roomId: "!2:x" });
  h.push({ roomId: "!4:x" });
  expect(h.canForward()).toBe(false);
  expect(h.back()).toEqual({ roomId: "!2:x" });
});

test("Phase 2-4 preferences validate proxyRules, clamp ranges and sanitize contactNotes", () => {
  const parsed = parsePreferences({
    uiSaturation: 150,
    mediaCacheLimitMb: 5000,
    proxyRules: "javascript:alert(1)",
    autoplayGifs: "hover",
    streamerMode: true,
    focusRingBoost: true,
    badgeMentionsOnly: true,
    contactNotes: { "@anna:x": "  Freundin aus Berlin  ", "bad-id": "ignored" },
  });
  expect(parsed.uiSaturation).toBe(100);
  expect(parsed.mediaCacheLimitMb).toBe(1024);
  expect(parsed.proxyRules).toBe("");
  expect(parsed.autoplayGifs).toBe("hover");
  expect(parsed.streamerMode).toBe(true);
  expect(parsed.focusRingBoost).toBe(true);
  expect(parsed.badgeMentionsOnly).toBe(true);
  expect(parsed.contactNotes).toEqual({ "@anna:x": "Freundin aus Berlin" });
  expect(parsePreferences({ proxyRules: "socks5://127.0.0.1:9050" }).proxyRules).toBe("socks5://127.0.0.1:9050");
});
