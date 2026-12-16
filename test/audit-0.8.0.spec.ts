import { expect, test } from "@playwright/test";
import { trustedUpdateKeys } from "../desktop/updater.cts";
import { BotRuns, defaultBot } from "../src/bots";
import type { Conversation } from "../src/connector";
import { linkifyText } from "../src/format";
import { NotificationTracker } from "../src/notifications";
import { defaultPreferences } from "../src/preferences";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The updater is main-process code; the compiled module is what the app ships, and its own
// "./updater.cjs" import only resolves there (the source file next to it is TypeScript).
const nodeRequire = createRequire(resolve("package.json"));
const { createAppUpdater } = nodeRequire("./dist-main/app-update.cjs") as {
  createAppUpdater(options: {
    current: string;
    keys: Record<string, string>;
    directory: string;
    canInstall: boolean;
    fetch?: () => Promise<Response>;
  }): { check(): Promise<{ phase: string; failed?: string }> };
};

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

test("linkifyText turns http/https URLs into safe anchors and preserves surrounding text", () => {
  const previousDoc = (globalThis as { document?: unknown }).document;
  type MockNode = { kind: "text"; textContent: string } | { kind: "el"; tag: string; href: string; rel: string; textContent: string };
  (globalThis as { document?: unknown }).document = {
    createDocumentFragment: () => {
      const children: MockNode[] = [];
      return { children, append: (...nodes: MockNode[]) => children.push(...nodes) };
    },
    createTextNode: (textContent: string): MockNode => ({ kind: "text", textContent }),
    createElement: (tag: string): MockNode => ({ kind: "el", tag, href: "", rel: "", textContent: "" }),
  };
  try {
    const frag = linkifyText(
      "Siehe (https://example.com/a), https://en.wikipedia.org/wiki/Foo_(bar)! Und javascript:alert(1).",
    ) as unknown as { children: MockNode[] };
    const links = frag.children.filter((n): n is Extract<MockNode, { kind: "el" }> => n.kind === "el");
    expect(links.map((a) => ({ href: a.href, text: a.textContent, rel: a.rel }))).toEqual([
      { href: "https://example.com/a", text: "https://example.com/a", rel: "noopener noreferrer" },
      { href: "https://en.wikipedia.org/wiki/Foo_(bar)", text: "https://en.wikipedia.org/wiki/Foo_(bar)", rel: "noopener noreferrer" },
    ]);
    const combined = frag.children.map((n) => n.textContent).join("");
    expect(combined).toBe("Siehe (https://example.com/a), https://en.wikipedia.org/wiki/Foo_(bar)! Und javascript:alert(1).");
  } finally {
    if (previousDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = previousDoc;
  }
});

test("NotificationTracker fires onInApp even with notify:false unless room.pushMuted is true", () => {
  const tracker = new NotificationTracker();
  const inApp: Array<{ title: string; body: string; roomId: string }> = [];
  const platform = { notify: async () => {}, setBadge: () => {} } as never;
  const accounts = new Set(["@alice:example.org"]);
  const prefs = { ...defaultPreferences, desktopNotifications: "all" as const, notificationSound: false };
  const roomA: Conversation = {
    id: "!a:example.org", name: "Room A", encrypted: true, invited: false, direct: undefined, unread: 0, canSend: true,
    messages: [{ id: "$1", sender: "@bob:example.org", body: "init", timestamp: 1000, encrypted: true }],
  };
  const roomMuted: Conversation = {
    id: "!m:example.org", name: "Muted", encrypted: true, invited: false, direct: undefined, unread: 0, canSend: true, pushMuted: true,
    messages: [{ id: "$2", sender: "@carol:example.org", body: "init", timestamp: 1000, encrypted: true }],
  };
  tracker.update(true, [roomA, roomMuted], [], accounts, prefs, platform);
  tracker.update(
    true,
    [
      { ...roomA, messages: [...roomA.messages, { id: "$3", sender: "@bob:example.org", body: "Ping!", timestamp: 2000, encrypted: true, notify: false }] },
      { ...roomMuted, messages: [...roomMuted.messages, { id: "$4", sender: "@carol:example.org", body: "Muted!", timestamp: 2000, encrypted: true }] },
    ],
    [], accounts, prefs, platform, new Date(), {}, false, undefined, undefined, undefined,
    (note) => inApp.push({ title: note.title, body: note.body, roomId: note.roomId }),
  );
  expect(inApp).toEqual([{ title: "Room A", body: "Ping!", roomId: "!a:example.org" }]);
});
