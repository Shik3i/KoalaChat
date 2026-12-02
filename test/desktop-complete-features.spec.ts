import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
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

test("Desktop SSO loopback login completes token exchange and connects", async () => {
  const user = "@ssouser:koalachat.test";
  let syncCount = 0;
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
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (request.method === "GET" && url.pathname.endsWith("/login")) {
        return reply({ flows: [{ type: "m.login.password" }, { type: "m.login.sso" }] });
      }
      if (url.pathname.endsWith("/login/sso/redirect")) {
        const redirectUrl = url.searchParams.get("redirectUrl") || "";
        response.writeHead(302, { Location: `${redirectUrl}?loginToken=sso-tok-123` }).end();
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
  const desktop = await _electron.launch({
    args: ["."],
    env: { ...process.env, KOALA_LAB_PROFILE: profile, KOALA_TEST_SSO_AUTO: "1" },
  });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${port}`);
    await page.locator("#sso-login").click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await expect(page.locator("#account")).toHaveText(user);
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((r) => server.close(() => r()));
    await rm(profile, { force: true, recursive: true });
  }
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
                      { event_id: "$bob-1", type: "m.room.message", sender: bob, origin_server_ts: new Date("2026-12-01T10:00:00Z").getTime(), content: { msgtype: "m.text", body: "Siehe https://example.org/spec" } },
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
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });

  try {
    const page = await desktop.firstWindow();
    page.on("dialog", (dialog) => void dialog.accept());
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${port}`);
    await page.getByLabel("Benutzername").fill("admin");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    await page.locator(`#rooms [data-room-id="${roomId}"]`).click();
    await page.locator("#unlock-plaintext").click();

    // 1. Bookmark, multi-select, location card, and report message
    await expect(page.locator("#timeline .location-card")).toContainText("52.52, 13.40");
    await page.locator("#timeline article", { hasText: "https://example.org/spec" }).click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Lesezeichen setzen" }).click();
    await page.getByRole("button", { name: "Lesezeichen", exact: true }).click();
    await expect(page.locator("#history-search-results")).toContainText("example.org/spec");
    await page.getByRole("button", { name: "Alle", exact: true }).click();

    await page.locator("#timeline article", { hasText: "https://example.org/spec" }).click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Auswählen" }).click();
    await expect(page.locator("#multiselect-bar")).toBeVisible();
    await page.locator("#multiselect-cancel").click();
    await expect(page.locator("#multiselect-bar")).toBeHidden();

    await page.locator("#timeline article", { hasText: "https://example.org/spec" }).click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Nachricht melden" }).click();
    await expect.poll(() => reportedEvents.length).toBe(1);

    // 2. Media library panel (Links tab)
    await page.locator("#toggle-media").click();
    await expect(page.locator("#media-panel")).toBeVisible();
    await page.locator("#media-panel button", { hasText: "Links" }).click();
    await expect(page.locator("#media-list")).toContainText("https://example.org/spec");
    await page.locator("#close-media").click();

    // 3. Search date filters
    await page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Suche", exact: true }).click();
    await page.locator("#search-date-from").fill("2026-12-02");
    await expect(page.locator("#history-search-results")).toContainText("Standort: Berlin");
    await expect(page.locator("#history-search-results")).not.toContainText("example.org/spec");
    await page.locator("#search-date-from").fill("");
    await page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Zuletzt", exact: true }).click();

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
    await page.locator("#clear-media-cache").click();
    await expect(page.locator("#settings-status")).toContainText("Medien-Cache geleert.");
    await page.getByRole("button", { name: "Sicherheit", exact: true }).click();
    await page.locator("#copy-diagnostics").click();
    await expect(page.locator("#settings-status")).toContainText("Diagnosebericht kopiert.");
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((r) => server.close(() => r()));
    await rm(profile, { force: true, recursive: true });
  }
});
