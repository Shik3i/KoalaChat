import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { aggregatePoll, pollEndType, pollResponseType } from "../src/polls";
import { defaultPreferences } from "../src/preferences";
import { SearchIndex } from "../src/search-index";
import { defaultAppearance } from "../src/settings";
import { parseThemePack, serializeThemePack } from "../src/theme-engine";
import { pendingConfirmations } from "../src/confirm-requests";
import { NotificationTracker } from "../src/notifications";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { secureLlmBaseUrl } = require("../dist-main/llm.cjs") as typeof import("../desktop/llm.cts");
import type { Conversation } from "../src/connector";

test("theme-engine export/import isolates visual preferences from security and device settings", () => {
  const dirty = {
    ...defaultPreferences,
    palette: "forest" as const,
    lockPinHash: "pbkdf2:v1:210000:salt:secret",
    rtcServiceUrl: "https://evil-sfu.example",
    accountNotifications: { "@alice:example.org": "all" as const },
    keywordHighlights: "secret-project",
    autoLockMinutes: 0,
    autoUpdateCheck: false,
    linkPreviewsEncrypted: true,
    allowUnverifiedDevices: true,
  };
  const exported = JSON.parse(serializeThemePack(defaultAppearance, dirty));
  expect(exported.preferences.palette).toBe("forest");
  expect(exported.preferences.lockPinHash).toBe("");
  expect(exported.preferences.rtcServiceUrl).toBe("");
  expect(exported.preferences.accountNotifications).toEqual({});
  expect(exported.preferences.keywordHighlights).toBe("");
  expect(exported.preferences.autoLockMinutes).toBe(defaultPreferences.autoLockMinutes);
  expect(exported.preferences.autoUpdateCheck).toBe(true);
  expect(exported.preferences.linkPreviewsEncrypted).toBe(defaultPreferences.linkPreviewsEncrypted);
  expect(exported.preferences.allowUnverifiedDevices).toBe(false);

  const fallback = {
    ...defaultPreferences,
    language: "de",
    lockPinHash: "my-pin-hash",
    rtcServiceUrl: "https://my-sfu.example",
    autoLockMinutes: 5,
    linkPreviewsEncrypted: false,
    allowUnverifiedDevices: false,
  };
  const parsed = parseThemePack(
    {
      format: "koalachat.theme",
      version: 1,
      appearance: defaultAppearance,
      preferences: {
        palette: "ocean",
        rtcServiceUrl: "https://attacker.example",
        autoLockMinutes: 0,
        autoUpdateCheck: false,
        linkPreviewsEncrypted: true,
        allowUnverifiedDevices: true,
        lockPinHash: "tampered",
      },
    },
    fallback,
  );
  expect(parsed).toBeDefined();
  expect(parsed!.preferences.palette).toBe("ocean");
  expect(parsed!.preferences.rtcServiceUrl).toBe("https://my-sfu.example");
  expect(parsed!.preferences.autoLockMinutes).toBe(5);
  expect(parsed!.preferences.autoUpdateCheck).toBe(true);
  expect(parsed!.preferences.linkPreviewsEncrypted).toBe(false);
  expect(parsed!.preferences.allowUnverifiedDevices).toBe(false);
  expect(parsed!.preferences.lockPinHash).toBe("my-pin-hash");
});

test("polls only allow the creator or a moderator sender to close a poll", () => {
  const start = {
    "org.matrix.msc3381.poll.start": {
      question: { "m.text": "Lunch?" },
      answers: [{ id: "a", "m.text": "Pizza" }, { id: "b", "m.text": "Sushi" }],
    },
  };
  const canMod = (userId: string) => userId === "@mod:example.org";
  const withUserClose = aggregatePoll(
    start,
    "@creator:example.org",
    [
      { type: pollResponseType, sender: "@user:example.org", timestamp: 100, content: { [pollResponseType]: { answers: ["a"] } } },
      { type: pollEndType, sender: "@user:example.org", timestamp: 200, content: {} },
    ],
    "@mod:example.org",
    canMod,
  );
  expect(withUserClose?.closed).toBe(false);
  expect(withUserClose?.canClose).toBe(true);

  const withModClose = aggregatePoll(
    start,
    "@creator:example.org",
    [{ type: pollEndType, sender: "@mod:example.org", timestamp: 300, content: {} }],
    "@user:example.org",
    canMod,
  );
  expect(withModClose?.closed).toBe(true);
  expect(withModClose?.canClose).toBe(false);
});

test("pendingConfirmations skips server-muted rooms", () => {
  const now = Date.now();
  const baseRoom: Conversation = {
    id: "!r1:example.org",
    name: "Room 1",
    encrypted: true,
    invited: false,
    direct: undefined,
    unread: 0,
    canSend: true,
    pushMuted: true,
    messages: [{
      id: "$e1",
      sender: "@bot:example.org",
      body: "Confirm?",
      timestamp: now - 1000,
      encrypted: true,
      confirm: { token: "t1", confirmKey: "✅", cancelKey: "❌" },
    }],
  };
  expect(pendingConfirmations([baseRoom], new Set(["@alice:example.org"]), {}, now)).toHaveLength(0);
  expect(pendingConfirmations([{ ...baseRoom, pushMuted: false }], new Set(["@alice:example.org"]), {}, now)).toHaveLength(1);
});

test("SearchIndex.removeRoom decrements approxBytes", () => {
  const saved: string[] = [];
  const index = new SearchIndex(
    { load: async () => null, save: async (_k, v) => { saved.push(v); } } as never,
    "index-test",
  );
  const room: Conversation = {
    id: "!room:example.org",
    accountId: "@alice:example.org",
    name: "Test",
    encrypted: true,
    invited: false,
    direct: undefined,
    unread: 0,
    canSend: true,
    messages: [{
      id: "$m1",
      sender: "@bob:example.org",
      body: "Hello world searchable message content ".repeat(10),
      timestamp: 1000,
      encrypted: true,
    }],
  };
  index.ingest([room]);
  const bytesBefore = (index as unknown as { approxBytes: number }).approxBytes;
  expect(bytesBefore).toBeGreaterThan(200);
  index.removeRoom("!room:example.org", "@alice:example.org");
  const bytesAfter = (index as unknown as { approxBytes: number }).approxBytes;
  expect(bytesAfter).toBeLessThan(bytesBefore);
  expect(index.size).toBe(0);
});

test("locales/de.json and locales/en.json have exact key and placeholder parity", () => {
  const flatten = (obj: Record<string, unknown>, prefix = "", out = new Map<string, string>()) => {
    for (const [k, v] of Object.entries(obj)) {
      if (prefix === "" && k === "_meta") continue;
      const path = prefix ? `${prefix}.${k}` : k;
      if (typeof v === "string") out.set(path, v);
      else if (v && typeof v === "object" && !Array.isArray(v)) flatten(v as Record<string, unknown>, path, out);
    }
    return out;
  };
  const de = flatten(JSON.parse(readFileSync(resolve("locales/de.json"), "utf8")));
  const en = flatten(JSON.parse(readFileSync(resolve("locales/en.json"), "utf8")));
  expect([...de.keys()].sort()).toEqual([...en.keys()].sort());
  const placeholders = (text: string) => [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
  for (const [key, deVal] of de) {
    expect(placeholders(en.get(key)!), `placeholder mismatch at ${key}`).toEqual(placeholders(deVal));
  }
});

test("secureLlmBaseUrl blocks link-local/metadata HTTP hosts while allowing local and LAN endpoints", () => {
  expect(() => secureLlmBaseUrl("http://169.254.169.254/latest/meta-data")).toThrow();
  expect(() => secureLlmBaseUrl("http://0.0.0.0:11434")).toThrow();
  expect(() => secureLlmBaseUrl("http://[fe80::1]:11434")).toThrow();
  expect(secureLlmBaseUrl("http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434");
  expect(secureLlmBaseUrl("http://192.168.1.10:11434")).toBe("http://192.168.1.10:11434");
});

test("NotificationTracker.reset clears seen messages and primed state", () => {
  const tracker = new NotificationTracker();
  const notified: string[] = [];
  const platform = { notify: async (_title: string, body: string) => { notified.push(body); }, setBadge: () => {} } as never;
  const room: Conversation = {
    id: "!r:example.org",
    name: "Room",
    encrypted: true,
    invited: false,
    direct: undefined,
    unread: 1,
    canSend: true,
    messages: [{ id: "$m1", sender: "@bob:example.org", body: "Hi", timestamp: 1000, encrypted: true }],
  };
  tracker.update(true, [room], [], new Set(["@alice:example.org"]), defaultPreferences, platform);
  expect(notified).toEqual([]);
  tracker.reset();
  tracker.update(true, [room], [], new Set(["@alice:example.org"]), defaultPreferences, platform);
  expect(notified).toEqual([]);
});
