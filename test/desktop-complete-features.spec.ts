import { crc32, deflateSync } from "node:zlib";
import { _electron, expect, test } from "@playwright/test";
import { autoConfirm } from "./helpers/confirm";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dueOutboxItems, enqueueOutbox } from "../src/outbox";
import { aggregatePoll, buildPollEndContent, buildPollResponseContent, buildPollStartContent, pollEndType, pollResponseType } from "../src/polls";

test("Outbox and MSC3381 Poll aggregation handle scheduling, voting, and closing", () => {
  const op1 = { id: "tx-1", room: "!r1:test", text: "Später", markdown: false, asFile: false };
  const op2 = { id: "tx-2", room: "!r1:test", text: "Sofort", markdown: false, asFile: false };
  let list = enqueueOutbox([], op1, 5000, 1000);
  list = enqueueOutbox(list, op1, 5000, 1000);
  list = enqueueOutbox(list, op2, undefined, 1000);
  expect(list.length).toBe(2);
  expect(dueOutboxItems(list, 2000).map((i) => i.operation.id)).toEqual(["tx-2"]);
  expect(dueOutboxItems(list, 5000).map((i) => i.operation.id)).toEqual(["tx-1", "tx-2"]);

  const start = buildPollStartContent("Farbe?", ["Blau", "Grün"]);
  const relations = [
    { type: pollResponseType, sender: "@alice:test", timestamp: 100, content: buildPollResponseContent("$p1", "opt-1") },
    { type: pollResponseType, sender: "@alice:test", timestamp: 200, content: buildPollResponseContent("$p1", "opt-2") },
    { type: pollResponseType, sender: "@bob:test", timestamp: 250, content: buildPollResponseContent("$p1", "opt-1") },
    { type: pollEndType, sender: "@alice:test", timestamp: 300, content: buildPollEndContent("$p1") },
    { type: pollResponseType, sender: "@bob:test", timestamp: 400, content: buildPollResponseContent("$p1", "opt-2") },
  ];
  const poll = aggregatePoll(start, "@alice:test", relations, "@alice:test", false)!;
  expect(poll.question).toBe("Farbe?");
  expect(poll.totalVotes).toBe(2);
  expect(poll.options[0]).toEqual({ id: "opt-1", text: "Blau", votes: 1, votedByMe: false });
  expect(poll.options[1]).toEqual({ id: "opt-2", text: "Grün", votes: 1, votedByMe: true });
  expect(poll.closed).toBe(true);
});

test("Desktop SSO sign-in keeps the selected language and settings preview can be cancelled", async ({}, testInfo) => {
  const user = "@ssouser:koalachat.test";
  let syncCount = 0;
  let callbackPage = "";
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "content-type": "application/json",
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    request.on("data", (c) => chunks.push(c));
    request.on("end", async () => {
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (request.method === "GET" && url.pathname.endsWith("/login")) {
        return reply({ flows: [{ type: "m.login.password" }, { type: "m.login.sso" }] });
      }
      if (url.pathname.endsWith("/login/sso/redirect")) {
        const redirectUrl = url.searchParams.get("redirectUrl") || "";
        try {
          const callback = await fetch(`${redirectUrl}?loginToken=sso-tok-123`);
          callbackPage = await callback.text();
          response.writeHead(callback.status).end(callbackPage);
        } catch {
          response.writeHead(502).end();
        }
        return;
      }
      if (request.method === "POST" && url.pathname.endsWith("/login")) {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { type?: string; token?: string };
        if (body.type === "m.login.token" && body.token === "sso-tok-123") {
          return reply({ user_id: user, device_id: "SSODEV", access_token: "sso-access" });
        }
        return reply({ errcode: "M_FORBIDDEN", error: "bad token" }, 403);
      }
      if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
      if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
      if (url.pathname.includes("/pushrules")) return reply({ global: {} });
      if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
      if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
      if (url.pathname.includes("/keys/changes")) return reply({ changed: [], left: [] });
      if (url.pathname.endsWith("/capabilities")) return reply({ capabilities: {} });
      if (url.pathname.endsWith("/voip/turnServer")) return reply({});
      if (url.pathname.endsWith("/media/v3/config")) return reply({ "m.upload.size": 20_000_000 });
      if (url.pathname.includes("/profile/")) return reply({ displayname: "SSO User" });
      if (url.pathname.endsWith("/sync")) {
        if (!url.searchParams.get("since")) {
          syncCount = 1;
          return reply({ next_batch: "b1", rooms: { join: {} } });
        }
        const timer = setTimeout(() => reply({ next_batch: "b" + (++syncCount) }), 400);
        response.on("close", () => clearTimeout(timer));
        return;
      }
      reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
    });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-sso-"));
  const launch = () => _electron.launch({
    args: ["."],
    env: { ...process.env, KOALA_LAB_PROFILE: profile, KOALA_TEST_SSO_AUTO: "1" },
  });
  let desktop = await launch();
  try {
    const page = await desktop.firstWindow();
    const homeserver = `http://127.0.0.1:${port}`;
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.locator("#login-language").selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.locator("#server")).toHaveValue(homeserver);
    await page.locator("#sso-login").click();
    await expect(page.locator("#sync")).toHaveText("Connected", { timeout: 30_000 });
    await expect(page.locator("#account")).toHaveText(user);
    await expect.poll(() => callbackPage).toContain('<html lang="en"><meta charset="utf-8"><h1>Sign-in successful</h1>');

    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="behavior"]').click();
    await expect(page.locator("#pref-language")).toHaveValue("en");
    await page.locator("#pref-language").selectOption("de");
    await expect(page.locator("#settings-title")).toHaveText("Einstellungen");
    await expect(page.locator("#sync")).toHaveText("Verbunden");
    // Settings apply immediately: closing keeps the chosen language.
    await page.keyboard.press("Escape");
    await expect(page.locator("#sync")).toHaveText("Verbunden");

    // Compact window with 125 % zoom: header, search and both footer actions stay reachable,
    // the settings search keeps the full row and extension status lines follow the language.
    const bounds = await desktop.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      const previous = window.getContentBounds();
      window.setContentSize(720, 540);
      window.webContents.setZoomFactor(1.25);
      return previous;
    });
    await page.locator("#open-settings").click();
    await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeLessThan(450);
    const geometry = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const dialog = rect("#settings");
      return {
        dialog: { top: dialog.top, bottom: dialog.bottom, width: dialog.width },
        close: rect("#settings-close"), footer: rect(".settings-footer"), head: rect("#settings > .dialog-head"), search: rect("#settings-search"),
        viewport: window.innerHeight,
        rangeAppearance: getComputedStyle(document.querySelector("#pref-call-volume")!).appearance,
      };
    });
    expect(geometry.dialog.bottom).toBeLessThanOrEqual(geometry.viewport + 0.5);
    for (const control of [geometry.close, geometry.footer]) {
      expect(control.top).toBeGreaterThanOrEqual(geometry.dialog.top);
      expect(control.bottom).toBeLessThanOrEqual(geometry.dialog.bottom + 0.5);
    }
    expect(geometry.head.top).toBeGreaterThanOrEqual(geometry.dialog.top - 0.5);
    expect(geometry.search.width).toBeGreaterThan(geometry.dialog.width * 0.8);
    expect(geometry.rangeAppearance).toBe("none");
    await page.locator('[data-settings-page="extensions"]').click();
    // German stays active (settings apply immediately), so no English status line may remain.
    await expect(page.locator("#ocr-status")).not.toContainText("not installed");
    await expect(page.locator("#whisper-status")).not.toContainText("not installed");
    await page.locator("#settings-search").focus();
    await page.keyboard.press("Tab");
    await expect(page.locator("#settings-search")).not.toBeFocused();
    await page.keyboard.press("Escape");
    await desktop.evaluate(({ BrowserWindow }, previous) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.webContents.setZoomFactor(1);
      window.setContentSize(previous.width, previous.height);
    }, bounds);

    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="behavior"]').click();
    await page.locator("#pref-language").selectOption("de");
    await page.locator("#settings-search").fill("Ausgabelautstärke");
    await expect(page.locator('[data-settings-page="calls"]')).toBeVisible();
    await expect(page.locator('[data-settings-page="security"]')).toBeHidden();
    await page.locator("#settings-search").press("Enter");
    if (process.env.KOALA_VISUAL_CHECK) {
      const browserWindow = await desktop.browserWindow(page);
      await browserWindow.evaluate((window) => window.setSize(760, 620));
      await expect(page.locator("#settings")).toHaveCSS("opacity", "1");
      await page.screenshot({ path: testInfo.outputPath("voice-video-settings.png"), animations: "disabled" });
    }
    await page.evaluate(() => {
      Object.defineProperty(navigator.mediaDevices, "enumerateDevices", { value: async () => [
        { kind: "audioinput", deviceId: "test-mic", label: "Test microphone" },
        { kind: "audiooutput", deviceId: "test-speaker", label: "Test speaker" },
      ] });
      navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
    });
    await page.locator("#pref-call-microphone").selectOption("test-mic");
    await page.locator("#pref-call-speaker").selectOption("test-speaker");
    await page.locator("#settings-search").fill("");
    await page.locator('[data-settings-page="behavior"]').click();
    await expect(page.locator("#shortcut-palette")).toBeHidden();
    await page.locator("#shortcut-options > summary").click();
    await page.locator("#shortcut-palette").press("Control+Shift+P");
    await page.locator("#settings-close").click();
    await expect(page.locator("#settings-title")).toBeHidden();
    await page.keyboard.press("Control+Shift+P");
    await expect(page.locator("#command-palette")).toBeVisible();
    await page.keyboard.press("Escape");
    await desktop.close();
    desktop = await launch();
    const reopened = await desktop.firstWindow();
    await expect(reopened.locator("#sync")).toHaveText("Verbunden");
    await expect(reopened.locator("html")).toHaveAttribute("lang", "de");
    await reopened.locator("#open-settings").click();
    await reopened.locator('[data-settings-page="calls"]').click();
    await expect(reopened.locator("#pref-call-microphone")).toHaveValue("test-mic");
    await expect(reopened.locator("#pref-call-speaker")).toHaveValue("test-speaker");
    await reopened.locator('[data-settings-page="extensions"]').click();
    await expect(reopened.locator("#whisper-workbench")).toBeHidden();
    await reopened.locator('[data-settings-page="security"]').click();
    await reopened.locator("#profile-protection-setup summary").click();
    await expect(reopened.locator("#profile-protection-recovery")).toHaveValue(/^[0-9a-f]{64}$/);
    const recoveryCode = await reopened.locator("#profile-protection-recovery").inputValue();
    await reopened.locator("#profile-protection-passphrase").fill("long laboratory passphrase");
    await reopened.locator("#profile-protection-repeat").fill("long laboratory passphrase");
    await reopened.locator("#profile-protection-backed-up").check();
    await reopened.locator("#profile-protection-form button").click();
    await expect(reopened.locator("#private-vault-unlock")).toBeVisible();
    expect(await reopened.evaluate(() => window.koalaPlatform.load("session").then(() => false, () => true))).toBe(true);
    await desktop.close();
    desktop = await launch();
    const locked = await desktop.firstWindow();
    await expect(locked.locator("#private-vault-unlock")).toBeVisible();
    await locked.locator("#private-vault-use-recovery").check();
    await locked.locator("#private-vault-credential").fill(recoveryCode);
    await locked.locator("#private-vault-unlock button").click();
    await expect(locked.locator("#sync")).toHaveText("Verbunden");
    await locked.keyboard.press("Control+l");
    await expect(locked.locator("#private-vault-unlock")).toBeVisible();
    await locked.locator("#private-vault-credential").fill("long laboratory passphrase");
    await locked.locator("#private-vault-unlock button").click();
    await expect(locked.locator("#sync")).toHaveText("Verbunden");
    await locked.locator("#open-settings").click();
    await locked.locator('[data-settings-page="calls"]').click();
    await expect(locked.locator("#pref-call-speaker")).toHaveValue("test-speaker");
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((r) => server.close(() => r()));
    await rm(profile, { force: true, recursive: true });
  }
});

/** A drawn picture instead of a single colour, so that screenshots of previews can be judged. */
function picture(width: number, height: number, colour: (x: number, y: number) => number): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rows.writeUIntBE(colour(x, y), y * (width * 3 + 1) + 1 + x * 3, 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(data.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** Streets, a park and a river: stands in for a map tile. */
const mapTile = picture(256, 256, (x, y) => {
  if (Math.abs(y - 150 - Math.round(18 * Math.sin(x / 40.74))) < 11) return 0xaad3df;
  if (x % 96 < 7 || y % 80 < 6) return 0xffffff;
  return x > 108 && x < 184 && y > 12 && y < 72 ? 0xc8facc : 0xe8e4de;
});
/** Hills under a sun: stands in for the picture of a linked page. */
const pageImage = picture(480, 252, (x, y) => {
  if ((x - 360) ** 2 + (y - 70) ** 2 < 36 ** 2) return 0xffd166;
  if (y > 170 + 38 * Math.sin(x / 70)) return 0x2f6b4f;
  return y > 140 + 30 * Math.cos(x / 55) ? 0x4f8f6a : 0x8fc9e8;
});

test("Desktop complete features: moderation, bans, room edit, bookmarks, multi-select, date search, polls, location, outbox, directory, self-chat, and media panel", async () => {
  const user = "@admin:koalachat.test";
  const bob = "@bob:koalachat.test";
  const roomId = "!main:koalachat.test";
  const publicRoomId = "!pub:koalachat.test";
  const selfRoomId = "!self:koalachat.test";
  const deviceId = "DESK1";
  let uploadedKeys: Record<string, unknown> = {};
  let syncBatch = 0;
  let seq = 10;
  const redactedIds: string[] = [];
  const bannedIds: string[] = [];
  const unbannedIds: string[] = [];
  const reportedEvents: Array<{ id: string; reason: string }> = [];
  const stateUpdates: Array<{ type: string; content: Record<string, unknown> }> = [];
  const pendingUpdates = new Map<string, { state: unknown[]; timeline: unknown[] }>();
  let joinedPublic = false;
  let createdSelf = false;
  let holdSync: (() => void) | undefined;

  const queue = (rid: string, kind: "state" | "timeline", ev: unknown) => {
    const bucket = pendingUpdates.get(rid) ?? { state: [], timeline: [] };
    bucket[kind].push(ev);
    pendingUpdates.set(rid, bucket);
    holdSync?.();
  };

  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "content-type": "application/json",
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    request.on("data", (c) => chunks.push(c));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const json = raw ? JSON.parse(raw) as Record<string, unknown> : {};
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: deviceId, access_token: "tok" });
      if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
      if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
      if (url.pathname.includes("/pushrules")) return reply({ global: {} });
      if (url.pathname.endsWith("/capabilities")) return reply({ capabilities: {} });
      if (url.pathname.endsWith("/voip/turnServer")) return reply({});
      if (url.pathname.endsWith("/media/v3/config")) return reply({ "m.upload.size": 25_000_000 });
      if (url.pathname.includes("/keys/upload")) {
        if (json.device_keys) uploadedKeys = json.device_keys as Record<string, unknown>;
        return reply({ one_time_key_counts: { signed_curve25519: 50 } });
      }
      if (url.pathname.includes("/keys/query")) {
        return reply({
          device_keys: Object.keys(uploadedKeys).length ? { [user]: { [deviceId]: uploadedKeys } } : {},
          failures: {},
        });
      }
      if (url.pathname.includes("/keys/claim")) return reply({ one_time_keys: {}, failures: {} });
      if (url.pathname.includes("/keys/changes")) return reply({ changed: [], left: [] });
      if (url.pathname.includes("/sendToDevice/")) return reply({});
      if (url.pathname.endsWith("/members")) {
        return reply({
          chunk: [
            { event_id: "$m1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join", displayname: "Admin" } },
          ],
        });
      }

      if (url.pathname.endsWith("/publicRooms")) {
        return reply({
          chunk: [
            { room_id: publicRoomId, name: "Kaffee Lounge", canonical_alias: "#kaffee:koalachat.test", num_joined_members: 12 },
          ],
        });
      }
      if (request.method === "POST" && url.pathname.includes("/join/")) {
        joinedPublic = true;
        queue(publicRoomId, "state", {
          event_id: "$jc", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user },
        });
        queue(publicRoomId, "state", {
          event_id: "$jm", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join" },
        });
        queue(publicRoomId, "state", {
          event_id: "$jn", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 3, content: { name: "Kaffee Lounge" },
        });
        return reply({ room_id: publicRoomId });
      }
      if (request.method === "POST" && url.pathname.endsWith("/createRoom")) {
        createdSelf = true;
        queue(selfRoomId, "state", {
          event_id: "$sc", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user },
        });
        queue(selfRoomId, "state", {
          event_id: "$se", type: "m.room.encryption", state_key: "", sender: user, origin_server_ts: 2, content: { algorithm: "m.megolm.v1.aes-sha2" },
        });
        queue(selfRoomId, "state", {
          event_id: "$sm", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 3, content: { membership: "join" },
        });
        queue(selfRoomId, "state", {
          event_id: "$sn", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 4, content: { name: "Notizen" },
        });
        return reply({ room_id: selfRoomId });
      }
      if (url.pathname.endsWith("/preview_url")) {
        return reply(url.searchParams.get("url") === "https://example.org/spec" ? {
          "og:title": "Die Spezifikation", "og:description": "So funktioniert es.", "og:site_name": "Beispielseite",
          "og:image": "mxc://koalachat.test/vorschaubild",
        } : {});
      }
      if (url.pathname.endsWith("/media/download/koalachat.test/vorschaubild")) {
        response.writeHead(200, { "content-type": "image/png", "access-control-allow-origin": "*" }).end(pageImage);
        return;
      }
      if (url.pathname.includes("/account_data/")) return reply({});

      const reportMatch = url.pathname.match(/\/rooms\/[^/]+\/report\/([^/]+)/);
      if (request.method === "POST" && reportMatch) {
        reportedEvents.push({ id: decodeURIComponent(reportMatch[1]), reason: String(json.reason ?? "") });
        return reply({});
      }
      if (request.method === "POST" && url.pathname.endsWith("/ban")) {
        const uid = String(json.user_id ?? "");
        bannedIds.push(uid);
        queue(roomId, "state", {
          event_id: "$ban-" + (++seq), type: "m.room.member", state_key: uid, sender: user, origin_server_ts: Date.now(),
          content: { membership: "ban", displayname: "Bob", reason: String(json.reason ?? "") },
        });
        return reply({});
      }
      if (request.method === "POST" && url.pathname.endsWith("/unban")) {
        const uid = String(json.user_id ?? "");
        unbannedIds.push(uid);
        queue(roomId, "state", {
          event_id: "$unban-" + (++seq), type: "m.room.member", state_key: uid, sender: user, origin_server_ts: Date.now(),
          content: { membership: "leave", displayname: "Bob" },
        });
        return reply({});
      }

      const contextMatch = url.pathname.match(/\/rooms\/[^/]+\/context\/([^/]+)/);
      if (request.method === "GET" && contextMatch && decodeURIComponent(contextMatch[1]) === "$ctx-old") {
        return reply({
          events_before: [],
          event: { event_id: "$ctx-old", type: "m.room.message", sender: bob, origin_server_ts: 500, content: { msgtype: "m.text", body: "Alter Kontext-Treffer" } },
          events_after: [],
        });
      }

      const redactMatch = url.pathname.match(/\/redact\/([^/]+)\//);
      if (request.method === "PUT" && redactMatch) {
        const targetId = decodeURIComponent(redactMatch[1]);
        redactedIds.push(targetId);
        queue(roomId, "timeline", {
          event_id: "$red-" + (++seq), type: "m.room.redaction", sender: user, redacts: targetId, origin_server_ts: Date.now(), content: {},
        });
        return reply({ event_id: "$red-" + seq });
      }

      const stateMatch = url.pathname.match(/\/rooms\/([^/]+)\/state\/([^/]+)/);
      if (request.method === "PUT" && stateMatch) {
        const targetRoom = decodeURIComponent(stateMatch[1]);
        const evType = decodeURIComponent(stateMatch[2]);
        const evId = "$st-" + (++seq);
        stateUpdates.push({ type: evType, content: json });
        queue(targetRoom, "state", { event_id: evId, type: evType, state_key: "", sender: user, origin_server_ts: Date.now(), content: json });
        return reply({ event_id: evId });
      }

      const sendMatch = url.pathname.match(/\/rooms\/([^/]+)\/send\/([^/]+)\//);
      if (request.method === "PUT" && sendMatch) {
        const targetRoom = decodeURIComponent(sendMatch[1]);
        const evType = decodeURIComponent(sendMatch[2]);
        const evId = "$ev-" + (++seq);
        queue(targetRoom, "timeline", { event_id: evId, type: evType, sender: user, origin_server_ts: Date.now(), content: json });
        return reply({ event_id: evId });
      }

      if (url.pathname.endsWith("/sync")) {
        if (!url.searchParams.get("since")) {
          syncBatch = 1;
          return reply({
            next_batch: "b1",
            rooms: {
              join: {
                [roomId]: {
                  state: {
                    events: [
                      { event_id: "$c", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user } },
                      { event_id: "$m1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join", displayname: "Admin" } },
                      { event_id: "$m2", type: "m.room.member", state_key: bob, sender: bob, origin_server_ts: 3, content: { membership: "join", displayname: "Bob" } },
                      {
                        event_id: "$pl", type: "m.room.power_levels", state_key: "", sender: user, origin_server_ts: 4,
                        content: { users: { [user]: 100, [bob]: 0 }, kick: 50, ban: 50, redact: 50, state_default: 50 },
                      },
                      { event_id: "$n", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 5, content: { name: "HQ" } },
                    ],
                  },
                  timeline: {
                    events: [
                      { event_id: "$bob-1", type: "m.room.message", sender: bob, origin_server_ts: new Date("2026-12-01T10:00:00Z").getTime(), content: { msgtype: "m.text", body: "Siehe https://example.org/spec", "m.mentions": { user_ids: [user] } } },
                      { event_id: "$loc-1", type: "m.room.message", sender: bob, origin_server_ts: new Date("2026-12-02T10:00:00Z").getTime(), content: { msgtype: "m.location", body: "Standort: Berlin", geo_uri: "geo:52.52,13.40" } },
                    ],
                  },
                },
              },
            },
          });
        }
        const flush = () => {
          const join: Record<string, unknown> = {};
          for (const [rid, data] of pendingUpdates.entries()) {
            join[rid] = { state: { events: data.state }, timeline: { events: data.timeline } };
          }
          pendingUpdates.clear();
          reply({ next_batch: "b" + (++syncBatch), ...(Object.keys(join).length ? { rooms: { join } } : {}) });
        };
        if (pendingUpdates.size > 0) return flush();
        let done = false;
        const timer = setTimeout(() => { if (!done) { done = true; holdSync = undefined; flush(); } }, 350);
        holdSync = () => { if (!done) { done = true; clearTimeout(timer); holdSync = undefined; flush(); } };
        response.on("close", () => { done = true; clearTimeout(timer); holdSync = undefined; });
        return;
      }
      reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
    });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-full-"));
  const desktop = await _electron.launch({ args: ["."],
    env: { ...process.env, KOALA_LAB_PROFILE: profile, KOALA_TEST_GLOBAL_SHORTCUTS: "1" } });

  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${port}`);
    await page.getByLabel("Benutzername").fill("admin");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await autoConfirm(page);
    // The lab never contacts the map service: tiles are answered by the test.
    await desktop.evaluate(({ ipcMain }, png) => {
      ipcMain.removeHandler("map:tile");
      ipcMain.handle("map:tile", (_event, z: number, x: number, y: number) => {
        ((globalThis as { tiles?: string[] }).tiles ??= []).push(`${z}/${x}/${y}`);
        return Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
      });
    }, mapTile.toString("base64"));

    // Opening a chat reads it by default (F-38); the inbox steps below need the mention to stay unread.
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="security"]').click();
    await page.locator("#pref-read-on-open").selectOption("manual");
    await page.locator("#settings-close").click();

    await page.locator(`#rooms [data-room-id="${roomId}"]`).click();
    await page.locator("#unlock-plaintext").click();

    await test.step("Links and shared locations show a preview", async () => {
      const link = page.locator('#timeline article[data-event-id="$bob-1"] .link-preview');
      await expect(link).toContainText("Die Spezifikation");
      await expect(link).toContainText("Beispielseite");
      await expect(link).toContainText("So funktioniert es.");
      await expect(link.locator("img")).toHaveJSProperty("naturalWidth", 480);
      const location = page.locator('#timeline article[data-event-id="$loc-1"] .location-card');
      await expect(location.locator(".map-preview")).toHaveAttribute("data-loaded", "true");
      await expect(location).toContainText("© OpenStreetMap");
      expect(await desktop.evaluate(() => (globalThis as { tiles?: string[] }).tiles)).toContain("15/17603/10746");
      await page.screenshot({ path: test.info().outputPath("previews.png") });
    });

    // 1. Bookmark, multi-select, location card, and report message
    await expect(page.locator("#timeline .location-card")).toContainText("52.52, 13.40");
    await page.locator('#timeline article[data-event-id="$bob-1"]').click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Lesezeichen setzen" }).click();
    await page.locator("#open-search").click();
    await page.locator('#chip-subviews [data-subview="bookmarks"]').click();
    await expect(page.locator("#history-search-results")).toContainText("example.org/spec");
    await page.getByRole("button", { name: "Alle", exact: true }).click();

    await page.locator('#timeline article[data-event-id="$bob-1"]').click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Auswählen" }).click();
    await expect(page.locator("#multiselect-bar")).toBeVisible();
    await page.locator("#multiselect-cancel").click();
    await expect(page.locator("#multiselect-bar")).toBeHidden();

    await page.locator('#timeline article[data-event-id="$bob-1"]').click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Nachricht melden" }).click();
    await expect.poll(() => reportedEvents.length).toBe(1);

    // 2. Media library panel (Links tab)
    await expect(page.locator("#toggle-media")).toBeHidden();
    await page.locator("#room-actions > summary").click();
    await page.locator("#toggle-media").click();
    await expect(page.locator("#media-panel")).toBeVisible();
    await page.locator("#media-panel button", { hasText: "Links" }).click();
    await expect(page.locator("#media-list")).toContainText("https://example.org/spec");
    await page.locator("#close-media").click();

    await page.locator('[data-chip="unread"]').click();
    await page.locator('#chip-subviews [data-subview="inbox"]').click();
    await expect(page.locator(".inbox-row")).toContainText("Erwähnung");
    await expect(page.locator(".inbox-row")).toContainText("Siehe https://example.org/spec");
    await page.locator(".inbox-row").getByRole("button", { name: /Als erledigt markieren/ }).click();
    await expect(page.locator(".inbox-row")).toHaveCount(0);


    await expect(page.locator("#sidebar-empty")).toContainText("Keine neuen Einträge");
    await page.locator('[data-chip="all"]').click();

    await test.step("The statistics page sums up the chat", async () => {
      await page.locator("#room-actions > summary").click();
      await page.locator("#open-stats").click();
      const stats = page.locator("#room-stats");
      await expect(stats.locator("#room-stats-title")).toHaveText("Statistik · HQ");
      await expect(stats.locator("#stats-coverage")).toContainText("Nachrichten seit");
      await expect(stats.locator(`tr[data-person="${bob}"] td[data-column="locations"]`)).toHaveText("1");
      await expect(stats.getByRole("heading", { name: "Wochentag und Uhrzeit" })).toBeVisible();
      await stats.getByRole("button", { name: "Links", exact: true }).click();
      await expect(stats.getByRole("button", { name: "Links", exact: true })).toHaveAttribute("aria-pressed", "true");
      await page.screenshot({ path: test.info().outputPath("stats-top.png") });
      await stats.locator(".stats-heat").scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath("stats-times.png") });
      await stats.getByRole("button", { name: "Schließen" }).click();
      await expect(stats).toBeHidden();
    });

    await test.step("The system-wide shortcut answers the last mention from a small window", async () => {
      await page.getByRole("button", { name: "Alle", exact: true }).click();
      await page.locator(`#rooms [data-room-id="${roomId}"]`).click();
      await expect(page.locator("#timeline")).toContainText("https://example.org/spec");
      // A mention that arrives while the window is out of sight stays unread.
      await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
      queue(roomId, "timeline", { event_id: "$bob-ping", type: "m.room.message", sender: bob, origin_server_ts: Date.now(),
        content: { msgtype: "m.text", body: "Admin, kurz Zeit?", "m.mentions": { user_ids: [user] } } });
      await expect(page.locator('#timeline article[data-event-id="$bob-ping"]')).toHaveCount(1);
      const opened = desktop.waitForEvent("window");
      await desktop.evaluate(({ app }) => { app.emit("koala:test-shortcut" as never, "reply-mention" as never); });
      const popup = await opened;
      await expect(popup.locator("#excerpt")).toContainText("kurz Zeit?");
      await popup.locator("#text").fill("Antwort aus dem kleinen Fenster");
      const closed = popup.waitForEvent("close");
      await popup.locator("#send").click();
      await closed;
      await expect(page.locator("#timeline")).toContainText("Antwort aus dem kleinen Fenster");
      await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore());
    });

    // 3. Search date filters
    await page.locator("#open-search").click();
    await expect(page.locator("#filter")).toBeFocused();
    await expect(page.locator("#search-date-from")).toBeHidden();
    await page.locator("#search-filters > summary").click();
    await page.locator("#search-date-from").fill("2026-12-02");
    await expect(page.locator("#search-filter-count")).toBeVisible();
    await page.locator("#search-filters > summary").click();
    await expect(page.locator("#search-filter-count")).toBeVisible();
    await page.locator("#search-filters > summary").click();
    await expect(page.locator("#history-search-results")).toContainText("Standort: Berlin");
    await expect(page.locator("#history-search-results")).not.toContainText("example.org/spec");
    await page.locator("#filter").fill("Berlin");
    await page.locator("#search-reset-filters").click();
    await expect(page.locator("#search-filter-count")).toBeHidden();
    await expect(page.locator("#filter")).toHaveValue("Berlin");
    await page.locator("#search-scope-current").click();
    await expect(page.locator("#search-scope-current")).toHaveAttribute("aria-pressed", "true");
    const roomChip = page.locator("#search-active-filters button");
    await expect(roomChip).toHaveCount(1);
    await roomChip.click();
    await expect(page.locator("#search-scope-all")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#filter")).toBeFocused();
    await page.locator("#filter").press("Enter");
    await expect(page.locator("#timeline article:focus")).toContainText("Berlin");
    await expect(page.locator("#filter")).toHaveValue("Berlin");
    await page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Alle", exact: true }).click();

    // 4. Moderator redaction of Bob's message
    await page.locator("#timeline article", { hasText: "Standort: Berlin" }).click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Entfernen" }).click();
    await expect.poll(() => redactedIds).toContain("$loc-1");

    // 5. Room edit form + Ban/Unban
    await page.locator("#toggle-members").click();
    await page.locator("#edit-room-name").fill("HQ Neu");
    await page.locator("#edit-room-topic").fill("Neues Thema");
    await page.locator("#room-edit-form button").click();
    await expect.poll(() => stateUpdates.some((s) => s.type === "m.room.name" && s.content.name === "HQ Neu")).toBe(true);
    await page.locator("#member-list li", { hasText: "Bob" }).getByRole("button", { name: "Sperren" }).click();
    await expect.poll(() => bannedIds).toEqual([bob]);
    await expect(page.locator("#banned-section")).toBeVisible();
    await page.locator("#banned-list button", { hasText: "Entsperren" }).click();
    await expect.poll(() => unbannedIds).toEqual([bob]);
    await page.locator("#close-members").click();

    // 6. Scheduled outbox send & immediate flush ("Jetzt senden")
    await expect(page.locator("#toggle-schedule")).toBeHidden();
    if (await page.locator("#composer-expand").getAttribute("aria-expanded") !== "true") await page.locator("#composer-expand").click();
    await page.locator("#composer-options > summary").click();
    await page.locator("#toggle-schedule").click();
    await page.locator("#schedule-at").fill("2099-01-01T12:00");
    await page.locator("#draft").fill("Geplante Nachricht");
    await page.locator("#send").click();
    await expect(page.locator("#outbox-bar")).toContainText("Geplant (1)");
    await page.locator("#outbox-bar button", { hasText: "Jetzt senden" }).click();
    await expect(page.locator("#timeline")).toContainText("Geplante Nachricht");

    // 7. Public room directory join & Self-Chat
    await page.locator("#compose-room").click();
    await page.locator('[data-compose="directory"]').click();
    await page.locator("#public-search-form button").click();
    await page.locator("#public-room-results button", { hasText: "Kaffee Lounge" }).click();
    await expect.poll(() => joinedPublic).toBe(true);
    await page.locator("#compose-room").click();
    await page.locator("#open-self-chat").click();
    await expect.poll(() => createdSelf).toBe(true);
    await expect(page.locator("#room-title")).toHaveText("Notizen");

    // 8. Settings diagnostics + media cache + keyboard shortcuts reference
    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await page.getByRole("button", { name: "Bedienung", exact: true }).click();
    await expect(page.locator("#settings-behavior")).toContainText("Tastenkürzel-Übersicht");
    await page.getByRole("button", { name: "Benachrichtigungen", exact: true }).click();
    await page.locator('[data-notification-profile="focus"]').click();
    await expect(page.locator("#pref-notifications")).toHaveValue("mentions");
    await expect(page.locator("#pref-notification-sound")).not.toBeChecked();
    await expect(page.locator("#pref-quiet-hours")).not.toBeChecked();
    await page.locator('[data-notification-profile="quiet"]').click();
    await expect(page.locator("#pref-notifications")).toHaveValue("all");
    await expect(page.locator("#pref-notification-sound")).toBeChecked();
    await expect(page.locator("#pref-quiet-hours")).toBeChecked();
    await page.getByRole("button", { name: "Bedienung", exact: true }).click();
    await page.locator("#behavior-advanced > summary").click();
    await page.locator("#clear-media-cache").click();
    await expect(page.locator("#settings-status")).toContainText("Medien-Cache geleert.");
    await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
    await page.locator("#diagnostics-disclosure summary").click();
    await page.locator("#copy-diagnostics").click();
    await expect(page.locator("#settings-status")).toContainText("Diagnosebericht kopiert.");
    // Useful for bug reports, but counts and flags only: no IDs, names or server address.
    const report = await desktop.evaluate(({ clipboard }) => clipboard.readText());
    const diagnostics = JSON.parse(report) as { account?: Record<string, unknown> };
    expect(diagnostics.account).toMatchObject({ sync: expect.any(String), login: "matrix", joinedRooms: expect.any(Number) });
    expect(report).not.toContain("koalachat.test");
    expect(report).not.toContain("admin");

    await test.step("An available update is offered quietly and installed on click", async () => {
      // Unpackaged builds do not update themselves; the main process answers are replaced here.
      await expect(page.locator("#update-settings")).toBeHidden();
      await expect(page.locator("#update-pill")).toBeHidden();
      await desktop.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].webContents.send("update:state",
          { phase: "current", current: "0.6.0", canInstall: false });
      });
      await expect(page.locator("#update-settings")).toBeVisible();
      await expect(page.locator("#update-manual-hint")).toBeVisible();
      await desktop.evaluate(({ BrowserWindow, ipcMain }) => {
        ipcMain.removeHandler("update:install");
        ipcMain.handle("update:install", () => { (globalThis as { updateClicks?: number }).updateClicks = 1; });
        BrowserWindow.getAllWindows()[0].webContents.send("update:state",
          { phase: "available", current: "0.4.0", version: "9.9.9", canInstall: true });
      });
      await expect(page.locator("#update-manual-hint")).toBeHidden();
      await expect(page.locator("#update-pill")).toHaveText("Auf 9.9.9 aktualisieren");
      await expect(page.locator("#update-state")).toHaveText("Version 9.9.9 ist verfügbar.");
      await page.locator("#install-update").click();
      await expect.poll(() => desktop.evaluate(() => (globalThis as { updateClicks?: number }).updateClicks)).toBe(1);
    });

    await test.step("A protected vault locks even when saving the workspace fails", async () => {
      const passphrase = "audit-only-passphrase";
      await page.locator("#profile-protection-setup summary").click();
      await page.locator("#profile-protection-passphrase").fill(passphrase);
      await page.locator("#profile-protection-repeat").fill(passphrase);
      await page.locator("#profile-protection-backed-up").check();
      await page.locator("#profile-protection-form button").click();
      await page.locator("#private-vault-credential").fill(passphrase);
      await page.locator("#private-vault-unlock button").click();
      await expect(page.locator("#sync")).toHaveText("Verbunden");
      const vault = join(profile, "vault");
      const workspaceState = (await readdir(vault)).find((name) => /^state-[a-f0-9]{64}$/u.test(name));
      expect(workspaceState).toBeDefined();
      // Wait for any in-flight coalesced vault write to rename its .tmp file away before creating a blocking directory.
      const tmpPath = join(vault, workspaceState! + ".tmp");
      await expect.poll(async () => {
        try {
          await mkdir(tmpPath);
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
          throw error;
        }
      }, { timeout: 10_000, intervals: [50, 100, 200] }).toBe(true);
      await page.locator("#open-settings").click();
      await page.locator('[data-settings-page="security"]').click();
      await page.locator("#profile-protection-lock").click();
      await expect(page.locator("#private-vault-credential")).toBeVisible();
      await expect(page.locator(".conversation")).toHaveCount(0);
    });
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((r) => server.close(() => r()));
    await rm(profile, { force: true, recursive: true });
  }
});
