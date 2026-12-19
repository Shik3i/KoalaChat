import { _electron, expect, test } from "@playwright/test";
import { answerConfirm } from "./helpers/confirm";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Timeline UX: emoji reactions, typing indicator, context menu, and profile displayname edit", async () => {
  const user = "@tester:koalachat.test";
  const peer = "@peer:koalachat.test";
  const roomId = "!ux:koalachat.test";
  const targetEventId = "$msg-ux-1";
  let syncCount = 0;
  let currentDisplayName = "Tester";
  let showTyping = false;
  let typingSentCount = 0;
  let pendingSyncEvents: Array<Record<string, unknown>> = [];
  let pendingRedacts: Array<Record<string, unknown>> = [];
  let flushSync: (() => void) | undefined;
  let reactionSeq = 0;

  const triggerSync = () => {
    flushSync?.();
    flushSync = undefined;
  };

  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "content-type": "application/json",
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString("utf8");
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply(null, 204);
    if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "UX_TEST", access_token: "token" });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (url.pathname.includes("/keys/changes")) return reply({ changed: [], left: [] });

    if (request.method === "GET" && url.pathname.endsWith(`/profile/${encodeURIComponent(user)}`)) {
      return reply({ displayname: currentDisplayName });
    }
    if (request.method === "PUT" && url.pathname.endsWith(`/profile/${encodeURIComponent(user)}/displayname`)) {
      currentDisplayName = JSON.parse(raw).displayname;
      return reply({});
    }
    if (request.method === "PUT" && url.pathname.includes("/typing/")) {
      typingSentCount++;
      return reply({});
    }
    if (request.method === "PUT" && url.pathname.includes("/send/m.reaction/")) {
      const parsed = JSON.parse(raw);
      const id = "$rx-" + (++reactionSeq);
      pendingSyncEvents.push({
        event_id: id,
        type: "m.reaction",
        sender: user,
        origin_server_ts: Date.now(),
        content: parsed,
      });
      triggerSync();
      return reply({ event_id: id });
    }
    if (request.method === "PUT" && url.pathname.includes("/redact/")) {
      const match = /\/redact\/([^/]+)\//.exec(url.pathname);
      const redactedId = match ? decodeURIComponent(match[1]) : "";
      if (redactedId) {
        pendingRedacts.push({
          event_id: "$red-" + (++reactionSeq),
          type: "m.room.redaction",
          sender: user,
          redacts: redactedId,
          origin_server_ts: Date.now(),
          content: {},
        });
      }
      triggerSync();
      return reply({ event_id: "$redact-" + reactionSeq });
    }
    if (url.pathname.endsWith("/sync")) {
      const since = url.searchParams.get("since");
      if (!since) {
        syncCount = 1;
        return reply({
          next_batch: "b1",
          rooms: {
            join: {
              [roomId]: {
                state: {
                  events: [
                    { event_id: "$c", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user } },
                    { event_id: "$m1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 3, content: { membership: "join", displayname: "Tester" } },
                    { event_id: "$m2", type: "m.room.member", state_key: peer, sender: peer, origin_server_ts: 4, content: { membership: "join", displayname: "Peer" } },
                    { event_id: "$n", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 5, content: { name: "UX Test" } },
                  ],
                },
                timeline: {
                  limited: false,
                  events: [
                    {
                      event_id: targetEventId,
                      type: "m.room.message",
                      sender: peer,
                      origin_server_ts: Date.now() - 5000,
                      content: { msgtype: "m.text", body: "Hallo UX Welt" },
                    },
                    {
                      event_id: "$msg-ux-2",
                      type: "m.room.message",
                      sender: peer,
                      origin_server_ts: Date.now() - 3000,
                      content: { msgtype: "m.text", body: "Zweite Nachricht von Peer" },
                    },
                    {
                      event_id: "$msg-ux-3",
                      type: "m.room.message",
                      sender: user,
                      origin_server_ts: Date.now() - 1000,
                      content: { msgtype: "m.text", body: "Antwort von Tester" },
                    },
                  ],
                },
              },
            },
          },
        });
      }
      const sendDelta = () => {
        const events = [...pendingSyncEvents, ...pendingRedacts];
        pendingSyncEvents = [];
        pendingRedacts = [];
        const typingEvents = showTyping ? [{ type: "m.typing", content: { user_ids: [peer] } }] : [];
        showTyping = false;
        reply({
          next_batch: "b" + (++syncCount),
          ...(events.length || typingEvents.length ? {
            rooms: {
              join: {
                [roomId]: {
                  ...(typingEvents.length ? { ephemeral: { events: typingEvents } } : {}),
                  ...(events.length ? { timeline: { events } } : {}),
                },
              },
            },
          } : {}),
        });
      };
      if (pendingSyncEvents.length || pendingRedacts.length || showTyping) {
        sendDelta();
        return;
      }
      const timer = setTimeout(() => { flushSync = undefined; sendDelta(); }, 600);
      flushSync = () => { clearTimeout(timer); sendDelta(); };
      response.on("close", () => { clearTimeout(timer); flushSync = undefined; });
      return;
    }
    return reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });

  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("server listen failed");
  const homeserver = `http://127.0.0.1:${addr.port}`;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-ux-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });

  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Benutzername").fill("tester");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    await page.locator(`#rooms [data-room-id="${roomId}"]`).click();
    const article = page.locator("#timeline article").filter({ hasText: "Hallo UX Welt" });
    await expect(article).toBeVisible();

    // Note: in mock unencrypted timeline above, allow plaintext or verify typing + contextmenu copy
    // Enable plaintext unlock cleanly to test interactive reaction + typing
    await page.locator("#unlock-plaintext").click();
    await answerConfirm(page, true);

    // 0. Timestamp visibility on last message per sender (F-39) and setting toggle
    await expect(article).not.toHaveClass(/\bgroup-end\b/);
    await expect(article).not.toHaveClass(/\blast-by-sender\b/);
    await expect(article.locator(".message-foot > time")).toHaveCSS("opacity", "0");
    const peerLast = page.locator('#timeline article[data-event-id="$msg-ux-2"]');
    await expect(peerLast).toHaveClass(/\bgroup-end\b/);
    await expect(peerLast).toHaveClass(/\blast-by-sender\b/);
    await expect(peerLast.locator(".message-foot > time")).toHaveCSS("opacity", "1");

    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="behavior"]').click();
    await page.locator("#pref-x-showAllTimestamps").check();
    await page.locator("#settings-close").click();
    await expect(article.locator(".message-foot > time")).toHaveCSS("opacity", "1");
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="behavior"]').click();
    await page.locator("#pref-x-showAllTimestamps").uncheck();
    await page.locator("#pref-x-messageSpacing").selectOption("compact");
    await page.locator("#pref-x-showReadAvatars").uncheck();
    await page.locator("#pref-x-showTypingIndicator").uncheck();
    await page.locator("#settings-close").click();
    await expect(article.locator(".message-foot > time")).toHaveCSS("opacity", "0");
    await expect(page.locator("html")).toHaveAttribute("data-msg-spacing", "compact");
    await expect(page.locator("html")).toHaveAttribute("data-read-avatars", "false");
    await expect(page.locator("html")).toHaveAttribute("data-typing-indicator", "false");
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="behavior"]').click();
    await page.locator("#pref-x-messageSpacing").selectOption("normal");
    await page.locator("#pref-x-showReadAvatars").check();
    await page.locator("#pref-x-showTypingIndicator").check();
    await page.locator("#settings-close").click();

    // 1. Reaction picker + chip + untoggle
    await article.getByRole("button", { name: "Reagieren", exact: true }).click();
    await expect(page.locator("#emoji-picker")).toBeVisible();
    await page.locator("#emoji-picker button", { hasText: "👍" }).click();
    const chip = article.locator(".reaction-chip", { hasText: "👍 1" });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await chip.click();
    await expect(chip).toHaveCount(0);

    // 1b. Composer emoji picker (F-47): > 8 emojis, search filter, anchored above trigger
    await page.locator("#insert-emoji").click();
    const picker = page.locator("#emoji-picker");
    await expect(picker).toBeVisible();
    expect(await picker.locator(".emoji-grid button").count()).toBeGreaterThan(100);
    const triggerBox = await page.locator("#insert-emoji").boundingBox();
    const pickerBox = await picker.boundingBox();
    expect(triggerBox && pickerBox && Math.abs((pickerBox.y + pickerBox.height) - triggerBox.y)).toBeLessThan(24);
    await picker.locator(".emoji-picker-search").fill("koala");
    await expect(picker.locator(".emoji-grid button")).toHaveCount(1);
    await picker.locator(".emoji-grid button", { hasText: "🐨" }).click();
    await expect(page.locator("#draft")).toHaveValue("🐨");

    // 1c. Composer KoalaParty entry (F-45): hidden without YouTube link, visible with one
    await page.locator("#composer-expand").click();
    await page.locator("#composer-options > summary").click();
    await expect(page.locator("#open-koala-party")).toBeHidden();
    await page.locator("#draft").fill("Schau mal https://youtu.be/dQw4w9WgXcQ");
    await expect(page.locator("#open-koala-party")).toBeVisible();
    await page.locator("#composer-options > summary").click();
    await page.locator("#composer-expand").click();
    await page.locator("#draft").fill("");

    // 2. Context menu Copy & Reply
    await article.click({ button: "right" });
    const menu = page.locator("#message-context-menu");
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: "Kopieren", exact: true }).click();
    await expect(page.locator("#send-status")).toHaveText("Nachricht kopiert.");

    // 3. Typing indicator inbound + outbound
    showTyping = true;
    await expect(page.locator("#typing-indicator")).toHaveText("Peer schreibt …", { timeout: 10_000 });
    await page.locator("#draft").fill("Tippe ...");
    await expect.poll(() => typingSentCount).toBeGreaterThan(0);

    // 4. Profile displayname update
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="account"]').click();
    await expect(page.locator("#profile-displayname")).toHaveValue("Tester");
    await page.locator("#profile-displayname").fill("Koala Tester Neu");
    await page.locator("#profile-save").click();
    await expect(page.locator("#settings-status")).toHaveText("Profil aktualisiert.");
    expect(currentDisplayName).toBe("Koala Tester Neu");
    await page.locator("#settings-close").click();

    // F-36: the window itself never scrolls, also when the wheel runs past the end of the history
    // and when a message is brought into view.
    const timeline = page.locator("#timeline");
    await timeline.hover();
    for (let turn = 0; turn < 6; turn++) await page.mouse.wheel(0, 4000);
    await page.evaluate(() => document.querySelector("#timeline article")?.scrollIntoView({ block: "end" }));
    expect(await page.evaluate(() => ({
      top: document.scrollingElement!.scrollTop,
      overflow: document.scrollingElement!.scrollHeight - document.scrollingElement!.clientHeight,
    }))).toEqual({ top: 0, overflow: 0 });
  } finally {
    await desktop.close();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(profile, { force: true, recursive: true });
  }
});
