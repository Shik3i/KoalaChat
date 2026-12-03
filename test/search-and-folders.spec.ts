import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SearchIndex } from "../src/search-index";

test("SearchIndex filters by term, sender, room, mediaOnly, and prunes redacted live events", () => {
  const idx = new SearchIndex({
    load: async () => null,
    save: async () => {},
  } as never, "index-test");

  idx.ingest([{
    id: "!r1:test",
    name: "Projekt A",
    accountId: "@one:test",
    invited: false,
    favorite: false,
    memberCount: 2,
    updatedAt: 1000,
    unread: 0,
    canSend: true,
    canLoadOlder: false,
    messages: [
      { id: "$m1", sender: "@alice:test", senderName: "Alice", timestamp: 1000, body: "Bitte den Finanzbericht prüfen" },
      { id: "$m2", sender: "@bob:test", senderName: "Bob", timestamp: 2000, body: "Anhang folgt", attachment: { name: "rechnung.pdf", text: false } },
    ],
  }, {
    id: "!r2:test",
    name: "Kaffee",
    accountId: "@two:test",
    invited: false,
    favorite: false,
    memberCount: 2,
    updatedAt: 1500,
    unread: 0,
    canSend: true,
    canLoadOlder: false,
    messages: [
      { id: "$m3", sender: "@alice:test", senderName: "Alice", timestamp: 1500, body: "Finanzbericht fertig" },
    ],
  }], true);

  expect(idx.size).toBe(3);
  expect(idx.query("Finanzbericht").map((m) => m.eventId)).toEqual(["$m3", "$m1"]);
  expect(idx.query("Finanzbericht", { roomId: "!r1:test" }).map((m) => m.eventId)).toEqual(["$m1"]);
  expect(idx.query("Finanzbericht", { accountId: "@two:test" }).map((m) => m.eventId)).toEqual(["$m3"]);
  expect(idx.query("", { mediaOnly: true }).map((m) => m.eventId)).toEqual(["$m2"]);
  expect(idx.query("", { sender: "Bob" }).map((m) => m.eventId)).toEqual(["$m2"]);

  // Simulate redaction of $m1 in synced room !r1:test
  idx.ingest([{
    id: "!r1:test",
    name: "Projekt A",
    accountId: "@one:test",
    invited: false,
    favorite: false,
    memberCount: 2,
    updatedAt: 2000,
    unread: 0,
    canSend: true,
    canLoadOlder: false,
    messages: [
      { id: "$m2", sender: "@bob:test", senderName: "Bob", timestamp: 2000, body: "Anhang folgt", attachment: { name: "rechnung.pdf", text: false } },
    ],
  }], true);
  expect(idx.query("Finanzbericht").map((m) => m.eventId)).toEqual(["$m3"]);
  idx.removeAccount("@two:test");
  expect(idx.query("Finanzbericht")).toEqual([]);
  expect(idx.query("", { mediaOnly: true })).toHaveLength(1);
});

test("the index retains separate copies of the same Matrix event for two accounts", async () => {
  const stored = JSON.stringify({ version: 1, docs: ["@one:test", "@two:test"].map((accountId) => ({
    roomId: "!shared:test", eventId: "$shared", accountId, roomName: "Shared",
    sender: "@sender:test", senderName: "Sender", body: "same message", timestamp: 1000, hasAttachment: false,
  })) });
  const index = new SearchIndex({ load: async () => stored, save: async () => {} } as never, "index-test");
  await index.load();
  expect(index.query("same message", { accountId: "@one:test" })).toHaveLength(1);
  expect(index.query("same message", { accountId: "@two:test" })).toHaveLength(1);
  index.removeRoom("!shared:test", "@two:test");
  await index.flush();
  expect(index.query("same message", { accountId: "@one:test" })).toHaveLength(1);
  expect(index.query("same message", { accountId: "@two:test" })).toEqual([]);
});

test("removing a disconnected account is retried after an index write fails", async () => {
  let saved = JSON.stringify({ version: 1, docs: [
    { roomId: "!old:test", eventId: "$old", accountId: "@old:test", body: "old private text" },
    { roomId: "!active:test", eventId: "$active", accountId: "@active:test", body: "active private text" },
  ] });
  let fail = true;
  const index = new SearchIndex({
    load: async () => saved,
    save: async (_key: string, value: string) => {
      if (fail) throw new Error("Write failed");
      saved = value;
    },
  } as never, "index-test");
  await index.load();
  index.retainAccounts(new Set(["@active:test"]));
  await expect(index.flush()).rejects.toThrow("Write failed");
  fail = false;
  await index.flush();
  expect(JSON.parse(saved).docs.map(({ eventId }: { eventId: string }) => eventId)).toEqual(["$active"]);
});

test("Encrypted search index persists offline beyond restart alongside folders, pinned chats, and archive", async () => {
  const user = "@searcher:koalachat.test";
  const peer = "@colleague:koalachat.test";
  const room1 = "!proj:koalachat.test";
  const room2 = "!coffee:koalachat.test";
  let syncCount = 0;
  let offline = false;

  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "content-type": "application/json",
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    request.resume();
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply(null, 204);
    if (offline) return reply({ errcode: "M_UNKNOWN", error: "offline" }, 503);
    if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "SRCH1", access_token: "tok" });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (url.pathname.endsWith("/sync")) {
      const since = url.searchParams.get("since");
      if (!since) {
        syncCount = 1;
        return reply({
          next_batch: "b1",
          rooms: {
            join: {
              [room1]: {
                state: { events: [
                  { event_id: "$c1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user } },
                  { event_id: "$m1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join" } },
                  { event_id: "$m2", type: "m.room.member", state_key: peer, sender: peer, origin_server_ts: 3, content: { membership: "join", displayname: "Lena" } },
                  { event_id: "$n1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 4, content: { name: "Entwicklung" } },
                ] },
                timeline: { events: [
                  { event_id: "$old-secret", type: "m.room.message", sender: peer, origin_server_ts: 5000, content: { msgtype: "m.text", body: "Uralter Architekturbeschluss" } },
                  ...Array.from({ length: 45 }, (_, idx) => ({
                    event_id: "$filler-" + idx,
                    type: "m.room.message",
                    sender: peer,
                    origin_server_ts: 10_000 + idx * 100,
                    content: { msgtype: "m.text", body: "Alltagstext " + idx },
                  })),
                ] },
              },
              [room2]: {
                state: { events: [
                  { event_id: "$c2", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 5, content: { creator: user } },
                  { event_id: "$m3", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 6, content: { membership: "join" } },
                  { event_id: "$n2", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 7, content: { name: "Pause" } },
                ] },
                timeline: { events: [] },
              },
            },
          },
        });
      }
      const timer = setTimeout(() => reply({ next_batch: "b" + (++syncCount) }), 600);
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  const homeserver = `http://127.0.0.1:${addr.port}`;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-search-"));
  let desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });

  try {
    let page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Benutzername").fill("searcher");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    // 1. Pin room1 & create custom folder containing room1, archive room2
    await page.locator(`#rooms [data-room-id="${room1}"]`).click();
    await page.getByLabel("Raumaktionen", { exact: true }).click();
    await page.locator("#pin-room").click();
    await expect(page.locator('#rooms section[aria-label="Angepinnt"]')).toContainText("Entwicklung");

    await page.getByLabel("Raumaktionen", { exact: true }).click();
    await page.locator("#folder-assign summary").click();
    await page.locator("#new-folder-name").fill("Wichtig");
    await page.locator("#folder-create-form button").click();
    await expect(page.locator("#folder-filter")).toBeVisible();

    await page.locator(`#rooms [data-room-id="${room2}"]`).click();
    await page.getByLabel("Raumaktionen", { exact: true }).click();
    await page.locator("#archive-room").click();
    await expect(page.locator(`#rooms [data-room-id="${room2}"]`)).toHaveCount(0);

    await page.locator("#activity-more > summary").click();
    await page.getByRole("button", { name: "Archiv", exact: true }).click();
    await expect(page.locator(`#rooms [data-room-id="${room2}"]`)).toBeVisible();
    await page.getByRole("button", { name: "Alle", exact: true }).click();

    // 2. Restart OFFLINE -> search message #1 beyond the 40-msg TimelineCache using encrypted SearchIndex
    offline = true;
    await desktop.close();
    const vaultFiles = await readdir(join(profile, "vault"));
    expect(vaultFiles.some((name) => name.startsWith("index-"))).toBe(true);

    desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
    page = await desktop.firstWindow();
    await expect(page.locator("#sync")).toHaveText("Offline · gespeicherter Verlauf", { timeout: 20_000 });
    await page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Suche", exact: true }).click();
    await expect(page.locator("#search-stats")).toContainText("46 Nachrichten");
    await page.getByRole("searchbox", { name: "Nachrichten durchsuchen" }).fill("Architekturbeschluss");
    await expect(page.locator("#history-search-results button").filter({ hasText: "Uralter Architekturbeschluss" })).toBeVisible();

  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((done) => server.close(() => done()));
    await rm(profile, { force: true, recursive: true });
  }
});
