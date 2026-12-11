import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseConfirmRequest, pendingConfirmations } from "../src/confirm-requests";
import type { Conversation, Message } from "../src/connector";
import { answerConfirm } from "./helpers/confirm";

const me = "@me:koalachat.test";
const agent = "@agent:koalachat.test";

test("confirmation markers are parsed strictly and answered requests drop out (F-37)", () => {
  expect(parseConfirmRequest({ body: "x" })).toBeUndefined();
  expect(parseConfirmRequest({ "net.shik3i.koala.confirm": { token: "" } })).toBeUndefined();
  expect(parseConfirmRequest({ "net.shik3i.koala.confirm": { token: "t", confirm: "👍", cancel: "👍" } })).toBeUndefined();
  expect(parseConfirmRequest({ "net.shik3i.koala.confirm": { token: "t1", prompt: "  Deploy?  " } }))
    .toEqual({ token: "t1", prompt: "Deploy?", confirmKey: "✅", cancelKey: "❌" });
  expect(parseConfirmRequest({ "net.shik3i.koala.confirm": { token: "t2", confirm: "👍", cancel: "👎" } }))
    .toEqual({ token: "t2", confirmKey: "👍", cancelKey: "👎" });

  const request = { token: "t", confirmKey: "✅", cancelKey: "❌" };
  const message = (id: string, timestamp: number, extra: Partial<Message> = {}): Message =>
    ({ id, sender: agent, body: id, timestamp, confirm: request, ...extra });
  const now = 10 * 86_400_000;
  const room = (id: string, messages: Message[]): Conversation =>
    ({ id, name: id, invited: false, favorite: false, memberCount: 2, unread: 0, messages } as unknown as Conversation);
  const rooms = [
    room("!a", [
      message("$open-later", now - 1000),
      message("$open-first", now - 5000),
      message("$own", now, { sender: me }),
      message("$old", now - 8 * 86_400_000),
      message("$other-device", now, { reactions: [{ key: "❌", count: 1, senders: [me] }] }),
      message("$someone-else", now, { reactions: [{ key: "✅", count: 1, senders: ["@x:koalachat.test"] }] }),
    ]),
    room("!inline", [message("$inline", now)]),
    room("!muted", [message("$muted", now)]),
  ];
  const pending = pendingConfirmations(rooms, new Set([me]), { "!inline": { confirm: "inline" }, "!muted": { mutedUntil: now + 1 } }, now);
  expect(pending.map((item) => item.message.id)).toEqual(["$open-first", "$open-later", "$someone-else"]);
});

test("a confirmation request opens above any chat, answers as a reaction and closes when another device answered (F-37)", async () => {
  const roomA = "!agent:koalachat.test";
  const roomB = "!other:koalachat.test";
  const reactions: Array<{ room: string; content: Record<string, unknown> }> = [];
  const queued: unknown[][] = [];
  let waiting: ServerResponse | undefined;
  let batch = 1;
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
  };
  const state = (room: string, name: string) => ({ events: [
    { event_id: `$c${name}`, type: "m.room.create", state_key: "", sender: me, origin_server_ts: 1, content: { creator: me } },
    { event_id: `$m${name}`, type: "m.room.member", state_key: me, sender: me, origin_server_ts: 2, content: { membership: "join" } },
    { event_id: `$a${name}`, type: "m.room.member", state_key: agent, sender: agent, origin_server_ts: 2, content: { membership: "join", displayname: "Agent" } },
    { event_id: `$n${name}`, type: "m.room.name", state_key: "", sender: me, origin_server_ts: 3, content: { name } },
    { event_id: `$p${name}`, type: "m.room.power_levels", state_key: "", sender: me, origin_server_ts: 3, content: { users: { [me]: 100 }, users_default: 0, events_default: 0 } },
  ] });
  const ask = (id: string, prompt: string) => ({
    event_id: id, type: "m.room.message", sender: agent, origin_server_ts: Date.now(), room_id: roomA,
    content: { msgtype: "m.text", body: `${prompt} (✅ bestätigen, ❌ abbrechen)`, "net.shik3i.koala.confirm": { token: id, prompt } },
  });
  const flush = () => {
    if (!waiting || !queued.length) return;
    const events = queued.shift()!;
    const reply = waiting;
    waiting = undefined;
    reply.writeHead(200, cors).end(JSON.stringify({
      next_batch: `b${++batch}`, rooms: { join: { [roomA]: { timeline: { events } } } },
    }));
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (url.pathname.endsWith("/login")) return reply({ user_id: me, device_id: "CONFIRM", access_token: "token" });
      if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
      if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
      if (url.pathname.includes("/pushrules")) return reply({ global: {} });
      if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
      if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
      const send = /\/rooms\/([^/]+)\/send\/m\.reaction\/([^/]+)$/u.exec(url.pathname);
      if (send && request.method === "PUT") {
        const room = decodeURIComponent(send[1]);
        const content = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        reactions.push({ room, content });
        const eventId = `$reaction${reactions.length}`;
        queued.push([{ event_id: eventId, type: "m.reaction", sender: me, origin_server_ts: Date.now(), content,
          unsigned: { transaction_id: decodeURIComponent(send[2]) } }]);
        setTimeout(flush, 50);
        return reply({ event_id: eventId });
      }
      if (url.pathname.endsWith("/sync")) {
        if (!url.searchParams.get("since")) {
          return reply({ next_batch: "b1", rooms: { join: {
            [roomA]: { state: state(roomA, "Agent"), timeline: { events: [ask("$ask1", "Deploy auf Produktion starten?")] } },
            [roomB]: { state: state(roomB, "Andere Unterhaltung"), timeline: { events: [] } },
          } } });
        }
        waiting = response;
        const timer = setTimeout(() => { if (waiting === response) { waiting = undefined; reply({ next_batch: `b${batch}` }); } }, 800);
        response.on("close", () => clearTimeout(timer));
        flush();
        return;
      }
      reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server failed");
  const profile = await mkdtemp(join(tmpdir(), "koalachat-confirm-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel("Benutzername").fill("me");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    // The request shows above whatever chat is open.
    const overlay = page.locator("#confirm-request");
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText("Deploy auf Produktion starten?");
    await expect(overlay).toContainText("Agent in Agent");
    // "Later" puts it aside; the other chat stays usable.
    await overlay.getByRole("button", { name: "Später" }).click();
    await expect(overlay).toBeHidden();
    // The agent room is unencrypted, so sending needs the explicit plaintext opt-in first.
    await page.locator(`#rooms [data-room-id="${roomA}"]`).click();
    await page.locator("#unlock-plaintext").click();
    await answerConfirm(page, true);
    await expect(page.locator("#lock-plaintext")).toBeVisible();
    await page.locator(`#rooms [data-room-id="${roomB}"]`).click();
    await expect(page.locator("#room-title")).toHaveText("Andere Unterhaltung");

    // A second request comes in; answering it sends ✅ as a reaction and closes the overlay.
    queued.push([ask("$ask2", "Datenbank-Migration ausführen?")]);
    flush();
    await expect(overlay).toContainText("Datenbank-Migration ausführen?");
    await overlay.getByRole("button", { name: /Bestätigen/u }).click();
    await expect.poll(() => reactions.length).toBe(1);
    expect(reactions[0]).toEqual({ room: roomA, content: { "m.relates_to": { rel_type: "m.annotation", event_id: "$ask2", key: "✅" } } });
    await expect(overlay).toBeHidden();
    await expect(page.locator("#room-title")).toHaveText("Andere Unterhaltung");

    // A third one is answered on another own device: the overlay closes by itself.
    queued.push([ask("$ask3", "Backup löschen?")]);
    flush();
    await expect(overlay).toContainText("Backup löschen?");
    queued.push([{ event_id: "$elsewhere", type: "m.reaction", sender: me, origin_server_ts: Date.now(),
      content: { "m.relates_to": { rel_type: "m.annotation", event_id: "$ask3", key: "❌" } } }]);
    flush();
    await expect(overlay).toBeHidden();
    expect(reactions).toHaveLength(1);
  } finally {
    await desktop.evaluate(({ app }) => app.quit()).catch(() => {});
    await desktop.close().catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(profile, { force: true, recursive: true });
  }
});
