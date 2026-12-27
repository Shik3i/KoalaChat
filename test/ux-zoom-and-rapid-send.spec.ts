import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerConfirm } from "./helpers/confirm";

test("rapid consecutive Enter sends keep every character and preserve order under server latency", async () => {
  const me = "@me:koalachat.test";
  const peer = "@peer:koalachat.test";
  const room = "!rapid:koalachat.test";
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
  };
  let batch = 1;
  let nextEvent = 1;
  let queued: unknown[] = [];
  let flush: (() => void) | undefined;
  const sentBodies: string[] = [];

  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk as Buffer));
    request.on("end", () => {
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (url.pathname.endsWith("/login")) return reply({ user_id: me, device_id: "RAPID", access_token: "token" });
      if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
      if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
      if (url.pathname.includes("/pushrules")) return reply({ global: {} });
      if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
      if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
      if (url.pathname.includes("/send/m.room.message/")) {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { body?: string };
        const body = parsed.body ?? "";
        sentBodies.push(body);
        const eventId = `$sent-${nextEvent++}`;
        setTimeout(() => {
          queued.push({
            event_id: eventId, type: "m.room.message", sender: me, origin_server_ts: Date.now(),
            room_id: room, content: { msgtype: "m.text", body },
          });
          flush?.();
          reply({ event_id: eventId });
        }, 450);
        return;
      }
      if (url.pathname.endsWith("/sync")) {
        if (!url.searchParams.get("since")) {
          return reply({ next_batch: "b1", rooms: { join: { [room]: {
            state: { events: [
              { event_id: "$c1", type: "m.room.create", state_key: "", sender: me, origin_server_ts: 1, content: { creator: me } },
              { event_id: "$m1", type: "m.room.member", state_key: me, sender: me, origin_server_ts: 2, content: { membership: "join", displayname: "Me" } },
              { event_id: "$p1", type: "m.room.member", state_key: peer, sender: peer, origin_server_ts: 2, content: { membership: "join", displayname: "Peer" } },
              { event_id: "$n1", type: "m.room.name", state_key: "", sender: me, origin_server_ts: 3, content: { name: "Rapid" } },
            ] },
            timeline: { events: [] },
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
  const profile = await mkdtemp(join(tmpdir(), "koala-rapid-send-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel("Benutzername").fill("me");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await page.locator(`#rooms [data-room-id="${room}"]`).click();
    await page.locator("#unlock-plaintext").click();
    await answerConfirm(page, true);
    await expect(page.locator("#encryption")).toHaveText("Unverschlüsselt · Klartext freigegeben");

    const draft = page.locator("#draft");
    await draft.focus();
    await page.keyboard.type("haha ja");
    await page.keyboard.press("Enter");
    // Immediately type and submit a second message while the first request is still delayed by 450 ms.
    await page.keyboard.type("xD");
    await page.keyboard.press("Enter");

    await expect.poll(() => sentBodies, { timeout: 10_000 }).toEqual(["haha ja", "xD"]);
    await expect(page.locator("#timeline article:not(.send-flight-bubble)", { hasText: "haha ja" })).toBeVisible();
    await expect(page.locator("#timeline article:not(.send-flight-bubble)", { hasText: "xD" })).toBeVisible();
  } finally {
    await desktop.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("image lightbox zooms to center by default and tracks cursor when configured", async () => {
  const homeserver = "http://127.0.0.1:8008";
  const ping = await fetch(`${homeserver}/_matrix/client/versions`).catch(() => undefined);
  test.skip(!ping?.ok, "Synapse lab not running");

  const profile = await mkdtemp(join(tmpdir(), "koala-zoom-anchor-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver", { exact: true }).fill(homeserver);
    await page.getByLabel("Benutzername").fill("alice");
    await page.getByLabel("Passwort").fill("alice-koalachat-lab");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    // Allow sending to lab's existing unverified Alice devices in this isolated test profile.
    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
    const allowUnverified = page.locator("#pref-allow-unverified");
    if (await allowUnverified.isVisible() && !(await allowUnverified.isChecked())) {
      await allowUnverified.check();
      await page.waitForTimeout(350);
    }
    await page.keyboard.press("Escape");

    // Open a self-encrypted notes chat and upload a 1600x1000 PNG.
    await page.locator("#compose-room").click();
    await page.locator("#open-self-chat").click();
    await expect(page.locator("#create-dialog")).toBeHidden({ timeout: 15_000 });
    await expect(page.locator("#room-title")).toBeVisible({ timeout: 15_000 });

    const dataUrl = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1600;
      canvas.height = 1000;
      const ctx = canvas.getContext("2d")!;
      const grad = ctx.createLinearGradient(0, 0, 1600, 1000);
      grad.addColorStop(0, "#1d4ed8");
      grad.addColorStop(1, "#ec4899");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1600, 1000);
      return canvas.toDataURL("image/png");
    });
    const validPng = Buffer.from(dataUrl.split(",")[1], "base64");
    await expect(page.locator("#encryption")).toContainText(/Verschlüsselt/i, { timeout: 15_000 });
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Anhänge auswählen" }).click();
    await (await chooser).setFiles({
      name: "zoom-test.png",
      mimeType: "image/png",
      buffer: validPng,
    });
    await expect(page.locator("#attachment-queue li").filter({ hasText: "zoom-test.png" })).toContainText("Bereit");
    await expect(page.locator("#send-attachments")).toBeHidden();
    await page.locator("#send").click();
    const openImage = page.getByRole("button", { name: "Bild öffnen: zoom-test.png", exact: true }).first();
    await expect(openImage).toBeVisible({ timeout: 20_000 });

    // 1. Default setting: center anchor (never stuck at top-left 0, 0).
    await openImage.click();
    const dialog = page.locator("#attachment");
    const image = page.locator("#attachment-image");
    await expect(dialog).toBeVisible();
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 15_000 }).toBe(1600);

    for (let i = 0; i < 4; i++) await page.locator("#attachment-zoom-in").click();
    const centerScroll = await page.locator("#attachment-stage").evaluate((el) => ({
      left: el.scrollLeft,
      top: el.scrollTop,
      maxLeft: el.scrollWidth - el.clientWidth,
      maxTop: el.scrollHeight - el.clientHeight,
    }));
    expect(centerScroll.maxLeft).toBeGreaterThan(50);
    expect(centerScroll.maxTop).toBeGreaterThan(50);
    expect(Math.abs(centerScroll.left - centerScroll.maxLeft / 2)).toBeLessThan(12);
    expect(Math.abs(centerScroll.top - centerScroll.maxTop / 2)).toBeLessThan(12);

    // 2. Switch preference to "cursor" and verify zooming near bottom-right tracks the pointer.
    await page.locator("#attachment-zoom-reset").click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await page.locator('[data-settings-page="behavior"]').click();
    await page.locator("#behavior-advanced summary").click();
    await page.locator("#pref-image-zoom-anchor").selectOption("cursor");
    await page.waitForTimeout(450);
    await page.keyboard.press("Escape");

    await openImage.click();
    await expect(dialog).toBeVisible();
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 15_000 }).toBe(1600);
    const box = (await image.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.85);
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120);
    await expect.poll(() => page.locator("#attachment-stage").evaluate((el) => el.scrollLeft)).toBeGreaterThan(centerScroll.left + 30);
    const cursorScroll = await page.locator("#attachment-stage").evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));
    expect(cursorScroll.top).toBeGreaterThan(centerScroll.top + 20);
  } finally {
    await desktop.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("jump-bottom scrolls past a tall multiline composer dock in a virtualized room", async () => {
  const me = "@me:koalachat.test";
  const peer = "@peer:koalachat.test";
  const room = "!jump:koalachat.test";
  const now = Date.now();
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
  };
  let batch = 1;
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    request.resume();
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply(null, 204);
    if (url.pathname.endsWith("/login")) return reply({ user_id: me, device_id: "JUMP", access_token: "token" });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (url.pathname.endsWith("/sync")) {
      if (!url.searchParams.get("since")) {
        return reply({ next_batch: "b1", rooms: { join: { [room]: {
          state: { events: [
            { event_id: "$c1", type: "m.room.create", state_key: "", sender: me, origin_server_ts: 1, content: { creator: me } },
            { event_id: "$m1", type: "m.room.member", state_key: me, sender: me, origin_server_ts: 2, content: { membership: "join", displayname: "Me" } },
            { event_id: "$p1", type: "m.room.member", state_key: peer, sender: peer, origin_server_ts: 2, content: { membership: "join", displayname: "Peer" } },
            { event_id: "$n1", type: "m.room.name", state_key: "", sender: me, origin_server_ts: 3, content: { name: "Jump Test" } },
          ] },
          timeline: { events: Array.from({ length: 120 }, (_, i) => ({
            event_id: `$j${i}`, type: "m.room.message", sender: peer, origin_server_ts: now - 600_000 + i * 2_000,
            room_id: room, content: { msgtype: "m.text", body: `Nachricht ${i}` },
          })) },
        } } } });
      }
      const timer = setTimeout(() => reply({ next_batch: `b${++batch}` }), 10_000);
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server failed");
  const profile = await mkdtemp(join(tmpdir(), "koala-jump-bottom-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel("Benutzername").fill("me");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await page.locator(`#rooms [data-room-id="${room}"]`).click();
    await expect(page.locator("#timeline article", { hasText: "Nachricht 119" })).toBeVisible();

    // Scroll far up and grow the composer dock with a tall multiline draft.
    await page.locator("#timeline").evaluate((el) => { el.scrollTop = 0; });
    await expect(page.locator("#jump-bottom")).toBeVisible();
    await page.locator("#draft").fill("Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7");
    await page.locator("#jump-bottom").click();

    await expect.poll(async () => {
      return page.evaluate(() => {
        const last = [...document.querySelectorAll<HTMLElement>("#timeline article")].find((el) => el.textContent?.includes("Nachricht 119"));
        const dock = document.getElementById("composer-dock");
        if (!last || !dock) return 9999;
        return last.getBoundingClientRect().bottom - dock.getBoundingClientRect().top;
      });
    }, { timeout: 5_000 }).toBeLessThanOrEqual(0);
  } finally {
    await desktop.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("expanded Aa composer keeps the newest message above the dock when an async link preview grows the row", async () => {
  const me = "@me:koalachat.test";
  const peer = "@peer:koalachat.test";
  const room = "!preview-clear:koalachat.test";
  const linkUrl = "https://sync.koalastuff.net/join.html#j2:r=FAST-BEETLE-48&p=D2G2PT&k=z2xT2DUmnqGUivh9aO_O-w";
  const now = Date.now();
  const png1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
  };
  let batch = 1;
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    request.resume();
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply(null, 204);
    if (url.pathname.endsWith("/login")) return reply({ user_id: me, device_id: "LPCLR", access_token: "token" });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (url.pathname.includes("/preview_url")) {
      setTimeout(() => reply({
        "og:title": "Join Room | KoalaSync - Very Long Title That Wraps To A Second Line Easily Here",
        "og:description": "You've been invited to watch videos together in perfect sync with your friends across the internet and share moments together!",
        "og:site_name": "sync.koalastuff.net",
        "og:image": "mxc://koalachat.test/lp-thumb",
      }), 350);
      return;
    }
    if (url.pathname.includes("/thumbnail/") || url.pathname.includes("/download/")) {
      response.writeHead(200, { ...cors, "content-type": "image/png" }).end(png1x1);
      return;
    }
    if (url.pathname.endsWith("/sync")) {
      if (!url.searchParams.get("since")) {
        return reply({ next_batch: "b1", rooms: { join: { [room]: {
          state: { events: [
            { event_id: "$c1", type: "m.room.create", state_key: "", sender: me, origin_server_ts: 1, content: { creator: me } },
            { event_id: "$m1", type: "m.room.member", state_key: me, sender: me, origin_server_ts: 2, content: { membership: "join", displayname: "Me" } },
            { event_id: "$p1", type: "m.room.member", state_key: peer, sender: peer, origin_server_ts: 2, content: { membership: "join", displayname: "Justus" } },
            { event_id: "$n1", type: "m.room.name", state_key: "", sender: me, origin_server_ts: 3, content: { name: "Preview Clearance" } },
          ] },
          timeline: { events: [
            ...Array.from({ length: 15 }, (_, i) => ({
              event_id: `$lp${i}`, type: "m.room.message", sender: i % 2 === 0 ? peer : me,
              origin_server_ts: now - 600_000 + i * 20_000, room_id: room,
              content: { msgtype: "m.text", body: `Nachricht ${i}` },
            })),
            { event_id: "$lplink", type: "m.room.message", sender: peer, origin_server_ts: now - 5_000, room_id: room,
              content: { msgtype: "m.text", body: linkUrl } },
          ] },
        } } } });
      }
      const timer = setTimeout(() => reply({ next_batch: `b${++batch}` }), 10_000);
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server failed");
  const profile = await mkdtemp(join(tmpdir(), "koala-lp-clearance-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.setViewportSize({ width: 1200, height: 680 });
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel("Benutzername").fill("me");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    await page.locator(`#rooms [data-room-id="${room}"]`).click();
    await page.locator("#composer-expand").click();
    await expect(page.locator("html")).toHaveAttribute("data-composer", "expanded");

    const preview = page.locator("#timeline article .link-preview").last();
    await expect(preview).toBeVisible({ timeout: 10_000 });

    await expect.poll(async () => page.evaluate(() => {
      const last = [...document.querySelectorAll<HTMLElement>("#timeline article")].at(-1);
      const dock = document.getElementById("composer-dock");
      if (!last || !dock) return 9999;
      return last.getBoundingClientRect().bottom - dock.getBoundingClientRect().top;
    }), { timeout: 5_000 }).toBeLessThanOrEqual(0);

    // Further >80px async growth while pinned to the end still stays cleanly above the dock.
    await page.evaluate(() => {
      const last = [...document.querySelectorAll<HTMLElement>("#timeline article")].at(-1)!;
      const grow = document.createElement("div");
      grow.style.height = "120px";
      grow.style.flex = "1 0 100%";
      last.append(grow);
    });
    await expect.poll(async () => page.evaluate(() => {
      const last = [...document.querySelectorAll<HTMLElement>("#timeline article")].at(-1);
      const dock = document.getElementById("composer-dock");
      if (!last || !dock) return 9999;
      return last.getBoundingClientRect().bottom - dock.getBoundingClientRect().top;
    }), { timeout: 5_000 }).toBeLessThanOrEqual(0);

    // Scrolling up disables end-pinning so later async growth does not yank the reader back down.
    await page.locator("#timeline").evaluate((el) => { el.scrollTop = 0; });
    await expect.poll(() => page.locator("#timeline").evaluate((el) => el.scrollTop)).toBe(0);
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const last = [...document.querySelectorAll<HTMLElement>("#timeline article")].at(-1)!;
      const grow = document.createElement("div");
      grow.style.height = "120px";
      grow.style.flex = "1 0 100%";
      last.append(grow);
    });
    await page.waitForTimeout(200);
    expect(await page.locator("#timeline").evaluate((el) => el.scrollTop)).toBe(0);
  } finally {
    await desktop.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
