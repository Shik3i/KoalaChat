import { createServer } from "node:http";
import { webcrypto } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron, expect, test } from "@playwright/test";
import { answerConfirm } from "./helpers/confirm";
import { MatrixRTCSessionEvent } from "matrix-js-sdk/lib/matrixrtc/index.js";
import type { Conversation, Message } from "../src/connector";
import { TimelineCache } from "../src/timeline-cache";
import { SemanticIndex, quantizeVector } from "../src/semantic-index";
import { SearchIndex } from "../src/search-index";
import { VoiceRecorder } from "../src/voice-recorder";
import { GroupCallManager } from "../src/group-calls";
import { RtcCallManager } from "../src/rtc-calls";
import type { Platform } from "../src/platform";

const require = createRequire(import.meta.url);
const { ProfileVault } = require("../dist-main/profile-vault.cjs") as typeof import("../desktop/profile-vault.cts");
const { discoverLocalLlmEndpoints } = require("../dist-main/llm-discover.cjs") as typeof import("../desktop/llm-discover.cts");
const { validTranscriptName } = require("../dist-main/call-transcripts.cjs") as typeof import("../desktop/call-transcripts.cts");
const { homeserver } = require("../dist-main/profile.cjs") as typeof import("../desktop/profile.cts");
const { MiniLlmExtension } = require("../dist-main/mini-llm-extension.cjs") as typeof import("../desktop/mini-llm-extension.cts");

test("B-02: TimelineCache persists message edits, reactions, and room metadata changes", async () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = { setTimeout, clearTimeout };
  try {
  const saves: string[] = [];
  const platform = {
    load: async () => null,
    save: async (_key: string, value: string) => { saves.push(value); },
  } as unknown as Platform;
  const cache = new TimelineCache(platform, "cache-test");
  const baseMessage: Message = {
    id: "$m1",
    sender: "@alice:example.org",
    timestamp: 1000,
    body: "original text",
    encrypted: true,
    missingKeys: false,
    canReply: true,
    canEdit: true,
    canRemove: true,
    edited: false,
  };
  const room: Conversation = {
    id: "!r1:example.org",
    name: "Alpha",
    topic: "First topic",
    invited: false,
    canSend: true,
    memberCount: 2,
    updatedAt: 1000,
    unread: 0,
    canLoadOlder: false,
    messages: [baseMessage],
  };

  cache.remember([room]);
  await cache.flush();
  expect(saves).toHaveLength(1);

  cache.remember([{ ...room, messages: [{ ...baseMessage, body: "edited text", edited: true }] }]);
  await cache.flush();
  expect(saves).toHaveLength(2);
  expect(JSON.parse(saves[1]).rooms[0].messages[0].body).toBe("edited text");

  cache.remember([{ ...room, name: "Beta", messages: [{ ...baseMessage, body: "edited text", edited: true }] }]);
  await cache.flush();
  expect(saves).toHaveLength(3);
  expect(JSON.parse(saves[2]).rooms[0].name).toBe("Beta");
  } finally {
    if (originalWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = originalWindow;
  }
});

test("P-01a: ProfileVault caches imported AES-GCM CryptoKey across attachment ops and clears on lock", async () => {
  const dir = await mkdtemp(join(tmpdir(), "koala-vault-keycache-"));
  const legacy = { encryptString: (v: string) => Buffer.from(v), decryptString: (b: Buffer) => b.toString() };
  const originalImportKey = webcrypto.subtle.importKey.bind(webcrypto.subtle);
  let importCount = 0;
  webcrypto.subtle.importKey = (async (...args: Parameters<typeof webcrypto.subtle.importKey>) => {
    importCount++;
    return originalImportKey(...args);
  }) as typeof webcrypto.subtle.importKey;
  try {
    const vault = new ProfileVault(dir, legacy);
    const recovery = "b".repeat(64);
    await vault.enable("secure-test-passphrase-123", recovery);
    const afterEnable = importCount;
    expect(afterEnable).toBe(1);

    const payload = Buffer.from("secret-attachment-bytes");
    for (let i = 0; i < 4; i++) {
      const target = join(vault.root, "attachments", `item-${i}`);
      await writeFile(target, await vault.encodeAttachment(target, payload));
      expect(Buffer.from(await vault.readAttachment(target))).toEqual(payload);
    }
    expect(importCount).toBe(afterEnable);

    vault.lock();
    expect(await vault.unlock(recovery, true)).toBe(true);
    expect(importCount).toBe(afterEnable + 1);
  } finally {
    webcrypto.subtle.importKey = originalImportKey;
    await rm(dir, { recursive: true, force: true });
  }
});

test("S-02: llm-discover bounds chunked responses without Content-Length", async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json", "transfer-encoding": "chunked" });
    const chunk = "x".repeat(64 * 1024);
    for (let i = 0; i < 16; i++) res.write(chunk);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const found = await discoverLocalLlmEndpoints(1500, [{
      id: "local",
      name: "Chunked Huge",
      baseUrl: `http://127.0.0.1:${port}/v1`,
      kind: "model",
      alias: "",
      needsApiKey: false,
    }], false);
    expect(found).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("S-08 & B-11: transcript names reject Windows reserved device names and homeserver allows [::1]", () => {
  expect(validTranscriptName("CON.md")).toBe(false);
  expect(validTranscriptName("nul.md")).toBe(false);
  expect(validTranscriptName("COM1.md")).toBe(false);
  expect(validTranscriptName("call-2026-12-26.md")).toBe(true);
  expect(homeserver("http://[::1]:8008").hostname).toBe("[::1]");
  expect(() => homeserver("http://example.org")).toThrow();
});

test("B-01: MiniLlmExtension cancels startup cleanly when stop() is called during verification", async () => {
  const dir = await mkdtemp(join(tmpdir(), "koala-minillm-"));
  try {
    const ext = new MiniLlmExtension(dir, {
      id: "mini-llm",
      version: "1.0.0",
      platform: `${process.platform}-${process.arch}` as "win32-x64",
      runtime: { name: "r.zip", url: "https://example.com/r.zip", size: 1, sha256: "0".repeat(64) },
      modelUrl: "https://example.com/m.gguf",
      model: { name: "m.gguf", size: 1, sha256: "0".repeat(64) },
      files: [],
    });
    Object.defineProperty(ext, "canStart", { value: () => true });
    let resolveVerify!: (ok: boolean) => void;
    Object.defineProperty(ext, "verified", {
      value: () => new Promise<boolean>((resolve) => { resolveVerify = resolve; }),
    });
    const startPromise = ext.start();
    ext.stop();
    resolveVerify(true);
    await expect(startPromise).rejects.toThrow(/cancelled/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("B-05 & P-03: SemanticIndex handles save failures without unhandled rejection and prunes caches on budget", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const index = new SemanticIndex({
      load: async () => null,
      save: async () => { throw new Error("vault locked"); },
      llmEmbed: async ({ inputs }) => inputs.map((_, i) => Array.from({ length: 16 }, (__, d) => (d === (i % 16) ? 1 : 0))),
    } as unknown as Platform, "semantic-test");
    index.setEngine({ profileId: "local", model: "nomic-embed-text" });
    index.setEnabled("!r1:example.org", "@a:example.org", true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await index.flush();
    expect(unhandled).toHaveLength(0);

    // Verify internal caches stay bounded after enforceBudget
    const internal = index as unknown as {
      dimension: number;
      entries: Map<string, { roomId: string; accountId?: string; eventId: string; timestamp: number; scale: number; vector: Int8Array }>;
      senders: Map<string, string>;
      muteCache: Map<string, string | null>;
      enforceBudget(): void;
    };
    internal.dimension = 4096;
    const vec = quantizeVector([1, 0, 0, 0]);
    for (let i = 0; i < 1200; i++) {
      const key = `@a:example.org\u0000!r1:example.org\u0000$e${i}`;
      internal.entries.set(key, { roomId: "!r1:example.org", accountId: "@a:example.org", eventId: `$e${i}`, timestamp: i, ...vec });
      internal.senders.set(key, "@bob:example.org");
      internal.muteCache.set(key, null);
    }
    internal.enforceBudget();
    expect(internal.senders.size).toBe(internal.entries.size);
    expect(internal.muteCache.size).toBe(internal.entries.size);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("B-04: VoiceRecorder stops microphone tracks when cancelled during getUserMedia", async () => {
  const originalNav = globalThis.navigator;
  const originalMediaRecorder = globalThis.MediaRecorder;
  let stopped = false;
  let resolveMedia!: (stream: unknown) => void;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: () => new Promise((resolve) => { resolveMedia = resolve; }),
      },
    },
  });
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: class {} });
  try {
    const recorder = new VoiceRecorder();
    const startPromise = recorder.start();
    recorder.cancel();
    resolveMedia({ getTracks: () => [{ stop: () => { stopped = true; } }] });
    await startPromise;
    expect(stopped).toBe(true);
    expect(recorder.status).toBe("idle");
  } finally {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: originalNav });
    Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: originalMediaRecorder });
  }
});

test("B-07: GroupCallManager.signal aborts cleanly if session ended while setRemoteDescription awaited", async () => {
  const manager = new GroupCallManager(
    { getRoom: () => undefined } as never,
    "@alice:example.org",
    () => {},
    async () => { throw new Error("unused"); },
    async () => { throw new Error("unused"); },
    async () => [],
  );
  let resolveRemote!: () => void;
  let answerCalled = false;
  const peer = {
    participant: { userId: "@bob:example.org", memberId: "m1", seenAt: Date.now() },
    connection: {
      setRemoteDescription: () => new Promise<void>((resolve) => { resolveRemote = resolve; }),
      createAnswer: async () => { answerCalled = true; return {}; },
    },
    stream: {},
  };
  const session = { peers: new Map([["m1", peer]]) };
  (manager as unknown as { session?: unknown }).session = session;
  const run = (manager as unknown as { signal(s: unknown, p: unknown, a: string, sdp: string): Promise<void> })
    .signal(session, peer, "offer", "v=0");
  (manager as unknown as { session?: unknown }).session = undefined;
  resolveRemote();
  await run;
  expect(answerCalled).toBe(false);
});

test("B-06: RtcCallManager catches setKey failures without unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const manager = new RtcCallManager(
      {} as never,
      "@alice:example.org",
      () => {},
      async () => { throw new Error("unused"); },
      async () => { throw new Error("unused"); },
      undefined,
    );
    (manager as unknown as { livekitSdk: unknown }).livekitSdk = {
      RoomEvent: {
        TrackSubscribed: "ts", TrackUnsubscribed: "tu", Connected: "c", ParticipantConnected: "pc",
        ParticipantDisconnected: "pd", TrackMuted: "tm", TrackUnmuted: "tum", EncryptionError: "ee",
        Disconnected: "d", ConnectionStateChanged: "csc",
      },
      Track: { Source: { ScreenShare: "ss" } },
      ConnectionState: { Reconnecting: "reconnecting", Connected: "connected" },
    };
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const session = {
      roomId: "!r:example.org",
      direction: "outgoing",
      kind: "audio",
      direct: true,
      rtc: {
        on: (event: string, fn: (...args: unknown[]) => void) => { handlers.set(event, fn); },
        off: () => {},
        memberships: [],
      },
      livekit: { on: () => {} },
      keys: { setKey: async () => { throw new Error("bad key"); } },
      cleanup: [] as Array<() => void>,
      error: undefined as string | undefined,
    };
    (manager as unknown as { session: unknown }).session = session;
    (manager as unknown as { wire(s: unknown): void }).wire(session);
    const keyHandler = handlers.get(MatrixRTCSessionEvent.EncryptionKeyChanged);
    expect(keyHandler).toBeDefined();
    keyHandler?.(new Uint8Array([1, 2, 3]), 0, {}, "@bob:example.org");
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(unhandled).toHaveLength(0);
    expect(session.error).toBeTruthy();
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("P-02: dist/index.html does not eagerly modulepreload livekit", async () => {
  const html = await readFile(join(process.cwd(), "dist", "index.html"), "utf8");
  expect(html).not.toMatch(/modulepreload[^>]*livekit/i);
});

test("P-04: SearchIndex caches room and sender lowercase queries accurately", () => {
  const index = new SearchIndex({ load: async () => null, save: async () => {} } as unknown as Platform, "idx");
  index.ingest([{
    id: "!r:example.org",
    name: "Projekt Koala",
    invited: false,
    canSend: true,
    memberCount: 2,
    updatedAt: 1000,
    unread: 0,
    canLoadOlder: false,
    messages: [{
      id: "$1",
      sender: "@alice:example.org",
      senderName: "Alice Müller",
      timestamp: 1000,
      body: "Hallo Welt",
      encrypted: true,
      missingKeys: false,
      canReply: true,
      canEdit: false,
      canRemove: false,
      edited: false,
    }],
  }]);
  expect(index.query("projekt koala")).toHaveLength(1);
  expect(index.query("müller")).toHaveLength(1);
  expect(index.query("welt", { sender: "müller" })).toHaveLength(1);
  expect(index.query("welt", { sender: "bob" })).toHaveLength(0);
});

test("B-10: toast.js renders avatar via Blob URL under strict img-src 'self' blob: CSP", async ({ page }) => {
  const violations: string[] = [];
  page.on("pageerror", (err) => violations.push(err.message));
  await page.route("https://toast.test/**", async (route) => {
    const url = new URL(route.request().url());
    const fileMap: Record<string, [string, string]> = {
      "/toast.html": ["public/toast.html", "text/html; charset=utf-8"],
      "/toast.js": ["public/toast.js", "text/javascript; charset=utf-8"],
      "/toast.css": ["public/toast.css", "text/css; charset=utf-8"],
      "/brand/icon.png": ["public/brand/icon.png", "image/png"],
    };
    const entry = fileMap[url.pathname];
    if (!entry) return route.fulfill({ status: 404 });
    return route.fulfill({
      status: 200,
      headers: {
        "content-type": entry[1],
        "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:",
      },
      body: await readFile(join(process.cwd(), entry[0])),
    });
  });
  await page.addInitScript(() => {
    let cb: ((payload: unknown) => void) | undefined;
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      (window as unknown as { __csp: string[] }).__csp.push(event.violatedDirective);
    });
    (window as unknown as Record<string, unknown>).koalaToast = {
      onData: (fn: (payload: unknown) => void) => { cb = fn; },
      open: async () => {},
      dismiss: async () => {},
    };
    (window as unknown as { __pushToast: (p: unknown) => void }).__pushToast = (p) => cb?.(p);
  });
  await page.goto("https://toast.test/toast.html");
  // 1x1 transparent PNG
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  await page.evaluate((avatar) => (window as unknown as { __pushToast: (p: unknown) => void }).__pushToast({
    corner: "bottom-right",
    items: [{
      id: 1,
      title: "Alice",
      body: "Hi",
      roomId: "!r:example.org",
      avatar,
      initials: "AL",
    }],
  }), png);
  await expect.poll(async () => page.evaluate(() => {
    const img = document.querySelector(".toast-icon") as HTMLImageElement | null;
    return Boolean(img && img.src.startsWith("blob:") && img.complete && img.naturalWidth === 1);
  })).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
  expect(violations).toEqual([]);
});

test("S-01: bot rich colors render via CSSOM under strict style-src 'self' CSP", async ({ page }) => {
  await page.route("https://csp.test/**", async (route) => route.fulfill({
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self'",
    },
    body: "<!doctype html><html><body><div id='body'></div></body></html>",
  }));
  await page.goto("https://csp.test/");
  const result = await page.evaluate(() => {
    const violations: string[] = [];
    document.addEventListener("securitypolicyviolation", (event) => violations.push(event.violatedDirective));
    const body = document.getElementById("body")!;
    body.innerHTML = '<span data-mx-color="#ff0000">red</span><span data-mx-bg-color="#00ff00">bg</span>';
    for (const node of body.querySelectorAll<HTMLElement>("[data-mx-color], font[color]")) {
      const value = node.getAttribute("data-mx-color") ?? node.getAttribute("color") ?? "";
      if (/^#[0-9a-f]{6}$/iu.test(value)) node.style.color = value;
    }
    for (const node of body.querySelectorAll<HTMLElement>("[data-mx-bg-color]")) {
      const value = node.getAttribute("data-mx-bg-color") ?? "";
      if (/^#[0-9a-f]{6}$/iu.test(value)) node.style.backgroundColor = value;
    }
    const [fg, bg] = body.querySelectorAll("span");
    return {
      color: getComputedStyle(fg).color,
      backgroundColor: getComputedStyle(bg).backgroundColor,
      violations,
    };
  });
  expect(result.color).toBe("rgb(255, 0, 0)");
  expect(result.backgroundColor).toBe("rgb(0, 255, 0)");
  expect(result.violations).toEqual([]);
});

test("SendFlightController: reserves slot, flies from draft, hands off seamlessly, cancels on error, respects reduced motion", async () => {
  const me = "@me:koalachat.test";
  const peer = "@peer:koalachat.test";
  const room = "!flight:koalachat.test";
  const now = Date.now();
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
  };
  let batch = 1;
  let nextEvent = 1;
  let queued: unknown[] = [];
  let flush: (() => void) | undefined;
  let failSend = false;
  let holdSend: (() => void) | undefined;
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk as Buffer));
    request.on("end", () => {
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (url.pathname.endsWith("/login")) return reply({ user_id: me, device_id: "FLIGHT", access_token: "token" });
      if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
      if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
      if (url.pathname.includes("/pushrules")) return reply({ global: {} });
      if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
      if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
      if (url.pathname.includes("/send/m.room.message/")) {
        if (failSend) return reply({ errcode: "M_FORBIDDEN", error: "forced failure" }, 403);
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { body?: string };
        const eventId = `$sent-${nextEvent++}`;
        const respond = () => {
          queued.push({
            event_id: eventId,
            type: "m.room.message",
            sender: me,
            origin_server_ts: Date.now(),
            room_id: room,
            content: { msgtype: "m.text", body: parsed.body ?? "" },
          });
          flush?.();
          reply({ event_id: eventId });
        };
        holdSend = respond;
        setTimeout(() => { if (holdSend === respond) { holdSend = undefined; respond(); } }, 900);
        return;
      }
      if (url.pathname.endsWith("/sync")) {
        if (!url.searchParams.get("since")) {
          return reply({ next_batch: "b1", rooms: { join: { [room]: {
            state: { events: [
              { event_id: "$c1", type: "m.room.create", state_key: "", sender: me, origin_server_ts: 1, content: { creator: me } },
              { event_id: "$m1", type: "m.room.member", state_key: me, sender: me, origin_server_ts: 2, content: { membership: "join", displayname: "Me" } },
              { event_id: "$p1", type: "m.room.member", state_key: peer, sender: peer, origin_server_ts: 2, content: { membership: "join", displayname: "Peer" } },
              { event_id: "$n1", type: "m.room.name", state_key: "", sender: me, origin_server_ts: 3, content: { name: "Flight" } },
            ] },
            timeline: { events: Array.from({ length: 30 }, (_, i) => ({
              event_id: `$h${i}`, type: "m.room.message", sender: peer, origin_server_ts: now - 300_000 + i * 5_000,
              room_id: room, content: { msgtype: "m.text", body: `History ${i}` },
            })) },
          } } } });
        }
        const answer = () => {
          flush = undefined;
          clearTimeout(timer);
          const events = queued;
          queued = [];
          reply({ next_batch: `b${++batch}`, ...(events.length ? { rooms: { join: { [room]: { timeline: { events } } } } } : {}) });
        };
        const timer = setTimeout(answer, queued.length ? 0 : 10_000);
        flush = answer;
        response.on("close", () => clearTimeout(timer));
        return;
      }
      reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server failed");
  const profile = await mkdtemp(join(tmpdir(), "koala-send-flight-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel("Benutzername").fill("me");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await page.locator(`#rooms [data-room-id="${room}"]`).click();
    await expect(page.locator("#timeline article", { hasText: "History 29" })).toBeVisible();
    await page.locator("#unlock-plaintext").click();
    await answerConfirm(page, true);
    await expect(page.locator("#encryption")).toHaveText("Unverschlüsselt · Klartext freigegeben");

    const beforeHeight = await page.locator("#timeline").evaluate((el) => el.scrollHeight);
    const composerBefore = await page.locator("#composer").boundingBox();

    // 1. Send with delayed server: slot + flying bubble appear immediately before server replies.
    const draft = page.locator("#draft");
    await draft.fill("Smooth flight test");
    await page.locator("#send").click();

    await expect(page.locator("#timeline .send-flight-slot")).toHaveCount(1);
    await expect(page.locator(".send-flight-bubble")).toHaveCount(1);
    await expect(page.locator("#pending-send")).toBeHidden();
    // Normal in-flight text sends must never reveal #retry or jump #composer height/position.
    await expect(page.locator("#retry")).toBeHidden();
    const composerDuring = await page.locator("#composer").boundingBox();
    expect(composerDuring?.height).toBe(composerBefore?.height);
    expect(composerDuring?.y).toBe(composerBefore?.y);
    const midState = await page.evaluate(() => {
      const bubble = document.querySelector<HTMLElement>(".send-flight-bubble");
      const slot = document.querySelector<HTMLElement>("#timeline .send-flight-slot");
      return {
        animations: bubble?.getAnimations().length ?? 0,
        slotAnims: slot?.getAnimations().length ?? 0,
        scrollHeight: document.getElementById("timeline")!.scrollHeight,
      };
    });
    expect(midState.animations + midState.slotAnims).toBeGreaterThan(0);

    // Wait for the slot to grow and scroll space to expand while server is still holding.
    await expect.poll(() => page.locator("#timeline").evaluate((el) => el.scrollHeight)).toBeGreaterThan(beforeHeight);

    // Release server response -> real message lands and flight slot disappears seamlessly.
    const release = holdSend;
    holdSend = undefined;
    release?.();
    await expect(page.locator("#timeline article:not(.send-flight-bubble)", { hasText: "Smooth flight test" })).toBeVisible();
    await expect(page.locator("#timeline .send-flight-slot")).toHaveCount(0);
    await expect(page.locator(".send-flight-bubble")).toHaveCount(0);

    // 2. Failure path: flight cancels immediately and #pending-send shows failed state.
    failSend = true;
    await draft.fill("Failed flight");
    await page.locator("#send").click();
    await expect(page.locator("#pending-send[data-state='failed']")).toBeVisible();
    await expect(page.locator("#timeline .send-flight-slot")).toHaveCount(0);
    await expect(page.locator(".send-flight-bubble")).toHaveCount(0);

    // 3. Reduced motion: retry under reduced-motion skips flight slot completely and lands cleanly.
    failSend = false;
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#pending-send .foot-retry").click();
    await expect(page.locator("#timeline .send-flight-slot")).toHaveCount(0);
    await expect.poll(() => Boolean(holdSend)).toBe(true);
    const release2 = holdSend;
    holdSend = undefined;
    release2?.();
    await expect(page.locator("#timeline article:not(.send-flight-bubble)", { hasText: "Failed flight" })).toBeVisible();
  } finally {
    holdSend = undefined;
    await desktop.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
