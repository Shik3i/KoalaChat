import { expect, test } from "@playwright/test";
import { createAppUpdater } from "../desktop/app-update.cts";
import { trustedUpdateKeys } from "../desktop/updater.cts";
import { BotRuns, defaultBot } from "../src/bots";
import type { Conversation } from "../src/connector";
import { NotificationTracker } from "../src/notifications";
import { defaultPreferences } from "../src/preferences";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("NotificationTracker notifies for other rooms even when window is focused", () => {
  const previousDoc = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = { hasFocus: () => true };
  try {
    const tracker = new NotificationTracker();
    const notifications: Array<{ title: string; body: string; roomId?: string }> = [];
    const platform = {
      notify: async (title: string, body: string, roomId?: string) => { notifications.push({ title, body, roomId }); },
      setBadge: () => {},
    } as never;
    const base = {
      encrypted: true, invited: false, direct: undefined, unread: 1, canSend: true,
    };
    const roomA: Conversation = {
      ...base, id: "!a:example.org", name: "Room A",
      messages: [{ id: "$1", sender: "@bob:example.org", body: "Initial", timestamp: 1000, encrypted: true }],
    };
    const roomB: Conversation = {
      ...base, id: "!b:example.org", name: "Room B",
      messages: [{ id: "$2", sender: "@carol:example.org", body: "Initial B", timestamp: 1000, encrypted: true }],
    };
    const accounts = new Set(["@alice:example.org"]);
    const prefs = { ...defaultPreferences, desktopNotifications: "all" as const, notificationSound: false };
    tracker.update(true, [roomA, roomB], [], accounts, prefs, platform, new Date(), {}, false, undefined, undefined, "!a:example.org");
    expect(notifications).toEqual([]);

    const roomAUpdated: Conversation = {
      ...roomA,
      messages: [...roomA.messages, { id: "$3", sender: "@bob:example.org", body: "In focused room", timestamp: 2000, encrypted: true }],
    };
    const roomBUpdated: Conversation = {
      ...roomB,
      messages: [...roomB.messages, { id: "$4", sender: "@carol:example.org", body: "Ping from Room B", timestamp: 2000, encrypted: true }],
    };
    tracker.update(true, [roomAUpdated, roomBUpdated], [], accounts, prefs, platform, new Date(), {}, false, undefined, undefined, "!a:example.org");
    expect(notifications).toEqual([{ title: "Room B", body: "Ping from Room B", roomId: "!b:example.org" }]);
  } finally {
    if (previousDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = previousDoc;
  }
});

test("BotRuns tracks elapsedSeconds during active run and defaultBot enables notifyDone", () => {
  expect(defaultBot.notifyDone).toBe(true);
  const runs = new BotRuns();
  const bot = "@agent:example.org";
  const own = "@alice:example.org";
  const room: Conversation = {
    id: "!bot:example.org",
    name: "Bot",
    direct: bot,
    encrypted: true,
    invited: false,
    unread: 0,
    canSend: true,
    messages: [
      { id: "$1", sender: own, body: "Run task", timestamp: 10_000, encrypted: true },
      { id: "$2", sender: bot, body: "Working...", timestamp: 11_000, encrypted: true },
    ],
  };
  const bots = { [bot]: defaultBot };
  runs.update([room], () => own, bots, 16_000);
  expect(runs.running(room)).toBe(true);
  expect(runs.elapsedSeconds(room, 21_000)).toBe(10);
  runs.update([room], () => own, bots, 40_000);
  expect(runs.running(room)).toBe(false);
  expect(runs.elapsedSeconds(room, 40_000)).toBeUndefined();
});

test("createAppUpdater rejects redirects to untrusted origins", async () => {
  const dir = await mkdtemp(join(tmpdir(), "koala-upd-redirect-"));
  const { publicKey } = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  try {
    const updater = createAppUpdater({
      current: "0.7.3",
      keys: trustedUpdateKeys([publicKey]),
      directory: dir,
      canInstall: true,
      fetch: async () => new Response(null, { status: 302, headers: { location: "https://evil.example/payload.json" } }),
    });
    const state = await updater.check();
    expect(state.phase).toBe("error");
    expect(state.failed).toBe("check");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
