import { _electron, expect, test } from "@playwright/test";
import { autoConfirm } from "./helpers/confirm";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchingMentions } from "../src/mentions";

test("matchingMentions matches members by display name or MXID and excludes self", () => {
  const members = [
    { userId: "@me:test", displayName: "Me", powerLevel: 100, role: "admin" as const },
    { userId: "@bob:test", displayName: "Bob Builder", powerLevel: 0, role: "member" as const },
    { userId: "@carol:test", displayName: "Carol", powerLevel: 50, role: "mod" as const },
  ];
  const empty = matchingMentions("Hallo Welt", 10, members, "@me:test");
  expect(empty).toBeUndefined();

  const all = matchingMentions("Hallo @", 7, members, "@me:test");
  expect(all?.items.map((m) => m.userId)).toEqual(["@bob:test", "@carol:test"]);

  const filtered = matchingMentions("Ping @bo bitte", 8, members, "@me:test");
  expect(filtered?.start).toBe(5);
  expect(filtered?.query).toBe("bo");
  expect(filtered?.items.map((m) => m.displayName)).toEqual(["Bob Builder"]);
});

test("Spaces filter, mentions autocomplete, member roles/kick, pins, forwarding, and threads work end-to-end", async () => {
  const user = "@admin:koalachat.test";
  const bob = "@bob:koalachat.test";
  const carol = "@carol:koalachat.test";
  const spaceId = "!space1:koalachat.test";
  const roomA = "!roomA:koalachat.test";
  const roomB = "!roomB:koalachat.test";

  let syncBatch = 0;
  let eventSeq = 10;
  const kickedUsers: string[] = [];
  const powerLevelUpdates: Array<{ users?: Record<string, number> }> = [];
  const forwardedPayloads: Array<{ room: string; body: string }> = [];
  const threadPayloads: Array<{ room: string; rootId?: string; body: string }> = [];
  const pendingRoomUpdates = new Map<string, { state: unknown[]; timeline: unknown[] }>();
  let holdSync: (() => void) | undefined;

  const queueUpdate = (roomId: string, kind: "state" | "timeline", ev: unknown) => {
    const entry = pendingRoomUpdates.get(roomId) ?? { state: [], timeline: [] };
    entry[kind].push(ev);
    pendingRoomUpdates.set(roomId, entry);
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
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const jsonBody = rawBody ? JSON.parse(rawBody) as Record<string, unknown> : {};
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "DEV1", access_token: "tok" });
      if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
      if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
      if (url.pathname.includes("/pushrules")) return reply({ global: {} });
      if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
      if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
      if (url.pathname.includes("/joined_members")) return reply({ joined: {} });

      const stateMatch = url.pathname.match(/\/rooms\/([^/]+)\/state\/([^/]+)/);
      if (request.method === "PUT" && stateMatch) {
        const targetRoom = decodeURIComponent(stateMatch[1]);
        const eventType = decodeURIComponent(stateMatch[2]);
        const eventId = `$state-${++eventSeq}`;
        if (eventType === "m.room.power_levels") {
          powerLevelUpdates.push(jsonBody as { users?: Record<string, number> });
        }
        queueUpdate(targetRoom, "state", {
          event_id: eventId,
          type: eventType,
          state_key: "",
          sender: user,
          origin_server_ts: Date.now(),
          content: jsonBody,
        });
        return reply({ event_id: eventId });
      }

      const sendMatch = url.pathname.match(/\/rooms\/([^/]+)\/send\/([^/]+)\//);
      if (request.method === "PUT" && sendMatch) {
        const targetRoom = decodeURIComponent(sendMatch[1]);
        const eventType = decodeURIComponent(sendMatch[2]);
        const eventId = `$ev-${++eventSeq}`;
        const relates = jsonBody["m.relates_to"] as { rel_type?: string; event_id?: string } | undefined;
        if (relates?.rel_type === "m.thread") {
          threadPayloads.push({ room: targetRoom, rootId: relates.event_id, body: String(jsonBody.body ?? "") });
        } else if (targetRoom === roomB) {
          forwardedPayloads.push({ room: targetRoom, body: String(jsonBody.body ?? "") });
        }
        queueUpdate(targetRoom, "timeline", {
          event_id: eventId,
          type: eventType,
          sender: user,
          origin_server_ts: Date.now(),
          content: jsonBody,
        });
        return reply({ event_id: eventId });
      }

      const kickMatch = url.pathname.match(/\/rooms\/([^/]+)\/kick$/);
      if (request.method === "POST" && kickMatch) {
        if (typeof jsonBody.user_id === "string") kickedUsers.push(jsonBody.user_id);
        return reply({});
      }

      if (url.pathname.endsWith("/sync")) {
        const since = url.searchParams.get("since");
        if (!since) {
          syncBatch = 1;
          return reply({
            next_batch: "b1",
            rooms: {
              join: {
                [spaceId]: {
                  state: {
                    events: [
                      { event_id: "$sc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user, type: "m.space" } },
                      { event_id: "$sm1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join" } },
                      { event_id: "$sn1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 3, content: { name: "Team Space" } },
                      { event_id: "$sch1", type: "m.space.child", state_key: roomA, sender: user, origin_server_ts: 4, content: { via: ["koalachat.test"] } },
                    ],
                  },
                  timeline: { events: [] },
                },
                [roomA]: {
                  state: {
                    events: [
                      { event_id: "$ac1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 10, content: { creator: user } },
                      { event_id: "$at1", type: "m.room.topic", state_key: "", sender: user, origin_server_ts: 11, content: { topic: "Release Koordination" } },
                      {
                        event_id: "$ap1",
                        type: "m.room.power_levels",
                        state_key: "",
                        sender: user,
                        origin_server_ts: 12,
                        content: {
                          users: { [user]: 100, [carol]: 50, [bob]: 0 },
                          users_default: 0,
                          kick: 50,
                          state_default: 50,
                        },
                      },
                      { event_id: "$am1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 13, content: { membership: "join", displayname: "Admin" } },
                      { event_id: "$am2", type: "m.room.member", state_key: carol, sender: carol, origin_server_ts: 14, content: { membership: "join", displayname: "Carol" } },
                      { event_id: "$am3", type: "m.room.member", state_key: bob, sender: bob, origin_server_ts: 15, content: { membership: "join", displayname: "Bob" } },
                      { event_id: "$an1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 16, content: { name: "Alpha" } },
                    ],
                  },
                  timeline: {
                    events: [
                      { event_id: "$msg1", type: "m.room.message", sender: bob, origin_server_ts: 20_000, content: { msgtype: "m.text", body: "Erster Thread-Start" } },
                      {
                        event_id: "$thread1",
                        type: "m.room.message",
                        sender: carol,
                        origin_server_ts: 21_000,
                        content: {
                          msgtype: "m.text",
                          body: "Erste Thread-Antwort",
                          "m.relates_to": {
                            rel_type: "m.thread",
                            event_id: "$msg1",
                            is_falling_back: true,
                            "m.in_reply_to": { event_id: "$msg1" },
                          },
                        },
                      },
                    ],
                  },
                },
                [roomB]: {
                  state: {
                    events: [
                      { event_id: "$bc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 30, content: { creator: user } },
                      { event_id: "$bm1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 31, content: { membership: "join", displayname: "Admin" } },
                      { event_id: "$bn1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 32, content: { name: "Beta" } },
                    ],
                  },
                  timeline: { events: [] },
                },
              },
            },
          });
        }

        const flush = () => {
          const join: Record<string, unknown> = {};
          for (const [rid, entry] of pendingRoomUpdates.entries()) {
            join[rid] = { state: { events: entry.state }, timeline: { events: entry.timeline } };
          }
          pendingRoomUpdates.clear();
          reply({ next_batch: "b" + (++syncBatch), ...(Object.keys(join).length ? { rooms: { join } } : {}) });
        };

        if (pendingRoomUpdates.size > 0) return flush();
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          holdSync = undefined;
          flush();
        }, 400);
        holdSync = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          holdSync = undefined;
          flush();
        };
        response.on("close", () => {
          done = true;
          clearTimeout(timer);
          holdSync = undefined;
        });
        return;
      }
      reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const homeserver = `http://127.0.0.1:${port}`;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-features-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });

  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Benutzername").fill("admin");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await autoConfirm(page);

    // 1. Space filter hides Space room itself from room list and filters to child Alpha
    await expect(page.locator("#space-filter")).toBeVisible();
    await expect(page.locator(`#rooms [data-room-id="${spaceId}"]`)).toHaveCount(0);
    await expect(page.locator(`#rooms [data-room-id="${roomA}"]`)).toBeVisible();
    await expect(page.locator(`#rooms [data-room-id="${roomB}"]`)).toBeVisible();
    await page.locator("#space-filter button", { hasText: "Team Space" }).click();
    await expect(page.locator(`#rooms [data-room-id="${roomA}"]`)).toBeVisible();
    await expect(page.locator(`#rooms [data-room-id="${roomB}"]`)).toHaveCount(0);
    await page.locator("#space-filter button", { hasText: "Alle Spaces" }).click();
    await expect(page.locator(`#rooms [data-room-id="${roomB}"]`)).toBeVisible();

    // Unlock plaintext in Beta (forward target) and Alpha so write actions are permitted
    await page.locator(`#rooms [data-room-id="${roomB}"]`).click();
    await page.locator("#unlock-plaintext").click();
    await page.locator(`#rooms [data-room-id="${roomA}"]`).click();
    await page.locator("#unlock-plaintext").click();
    await expect(page.locator("#timeline")).toContainText("Erster Thread-Start");

    // 2. Pin + unpin via context menu & pinned bar
    await page.locator("#timeline article", { hasText: "Erster Thread-Start" }).click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Anpinnen" }).click();
    await expect(page.locator("#pinned-bar")).toBeVisible();
    await expect(page.locator("#pinned-text")).toContainText("Erster Thread-Start");
    await page.locator("#pinned-unpin").click();
    await expect(page.locator("#pinned-bar")).toBeHidden();

    // 3. Forward message from Alpha to Beta
    await page.locator("#timeline article", { hasText: "Erster Thread-Start" }).click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Weiterleiten" }).click();
    await expect(page.locator("#forward-dialog")).toBeVisible();
    await page.locator("#forward-targets button", { hasText: "Beta" }).click();
    await expect.poll(() => forwardedPayloads.length).toBe(1);
    expect(forwardedPayloads[0]).toEqual({ room: roomB, body: "Erster Thread-Start" });

    // 4. @mention autocomplete in composer
    const draft = page.locator("#draft");
    await draft.fill("Hallo @Bo");
    await expect(page.locator("#mention-menu")).toBeVisible();
    await page.locator("#mention-menu button", { hasText: "Bob" }).click();
    await expect(draft).toHaveValue("Hallo @Bob ");
    await draft.fill("");

    // 5. Member panel topic, role badges, mod promote, and kick
    await page.locator("#toggle-members").click();
    await expect(page.locator("#member-panel")).toBeVisible();
    await expect(page.locator("#member-topic")).toHaveText("Release Koordination");
    await expect(page.locator("#member-list")).toContainText("Admin");
    await expect(page.locator("#member-list")).toContainText("Mod");
    await expect(page.locator("#member-list")).toContainText("Mitglied");
    const bobRow = page.locator("#member-list li", { hasText: "Bob" });
    // Person page from the member list, back with Escape.
    await bobRow.locator(".member-open").click();
    await expect(page.locator("#person-page")).toBeVisible();
    await expect(page.locator("#person-id")).toHaveText(bob);
    await expect(page.locator("#person-crumb-name")).toContainText("Bob");
    await expect(page.locator("#person-ignore")).toHaveText("Person ignorieren");
    // Marking a bot is local and shows up in the member list.
    await page.locator("#person-bot").check();
    await expect(page.locator("#person-bot-options")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#person-page")).toBeHidden();
    await expect(bobRow.locator(".bot-badge")).toHaveText("BOT");
    await bobRow.getByRole("button", { name: "Zum Mod" }).click();
    await expect.poll(() => powerLevelUpdates.at(-1)?.users?.[bob]).toBe(50);
    await bobRow.getByRole("button", { name: "Entfernen" }).click();
    await expect.poll(() => kickedUsers).toEqual([bob]);

    // 6. Thread panel & reply
    const threadChip = page.locator("#timeline article", { hasText: "Erster Thread-Start" }).locator(".thread-chip");
    await expect(threadChip).toContainText("Thread (1)");
    await threadChip.click();
    await expect(page.locator("#thread-panel")).toBeVisible();
    await expect(page.locator("#thread-messages")).toContainText("Erste Thread-Antwort");
    await page.locator("#thread-draft").fill("Zweite Thread-Antwort");
    await page.locator("#thread-form button").click();
    await expect.poll(() => threadPayloads.length).toBe(1);
    expect(threadPayloads[0]).toEqual({ room: roomA, rootId: "$msg1", body: "Zweite Thread-Antwort" });
    await expect(page.locator("#thread-messages")).toContainText("Zweite Thread-Antwort");
    // The thread is a view of its own: back returns to the room timeline.
    await expect(page.locator("#thread-title")).toContainText("Erster Thread-Start");
    await page.locator("#close-thread").click();
    await expect(page.locator("#thread-panel")).toBeHidden();
    await expect(page.locator("#timeline")).toBeVisible();

    // The thread overview lists the room's threads and jumps into one.
    await page.locator("#toggle-threads").click();
    await expect(page.locator("#threads-list")).toContainText("Erster Thread-Start");
    await page.locator("#threads-list .thread-summary").first().click();
    await expect(page.locator("#thread-panel")).toBeVisible();
    await expect(page.locator("#threads-panel")).toBeHidden();
    await page.locator("#close-thread").click();

    // 7. Search finds thread replies, and the hit opens the thread.
    await page.locator("#open-search").click();
    await page.locator("#filter").fill("Erste Thread-Antwort");
    await page.locator("#history-search-results .search-result", { hasText: "Erste Thread-Antwort" }).first().click();
    await expect(page.locator("#thread-panel")).toBeVisible();
    await expect(page.locator("#thread-messages")).toContainText("Erste Thread-Antwort");
    await page.keyboard.press("Escape");
    await expect(page.locator("#thread-panel")).toBeHidden();
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(profile, { force: true, recursive: true });
  }
});
