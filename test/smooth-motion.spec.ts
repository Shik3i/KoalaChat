import { _electron, expect, test, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const me = "@me:koalachat.test";
const peer = "@peer:koalachat.test";
const rooms = ["!one:koalachat.test", "!two:koalachat.test"];

type Sample = { gap: number; opacity: number };

/** Records on every frame how far the view is from the end and how visible the newest message is. */
const record = (page: Page, text: string) => page.evaluate((wanted) => new Promise<Sample[]>((done, fail) => {
  const timeline = document.querySelector<HTMLElement>("#timeline")!;
  const samples: Sample[] = [];
  const deadline = performance.now() + 15_000;
  let firstFrame: number | undefined;
  const step = (now: number) => {
    const article = [...timeline.querySelectorAll("article")].find((node) => node.textContent?.includes(wanted));
    if (article) {
      firstFrame ??= now;
      samples.push({ gap: timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight, opacity: Number(getComputedStyle(article).opacity) });
    }
    // On high-refresh displays, 61 frames can finish before the glide has settled.
    if (samples.length > 60 && firstFrame !== undefined && now - firstFrame >= 500) done(samples);
    else if (performance.now() > deadline) fail(new Error("message did not arrive"));
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}), text);

test("new messages glide in at the end only, and chats dissolve into each other", async () => {
  const now = Date.now();
  const message = (room: string, id: string, body: string, at: number) => ({
    event_id: id, type: "m.room.message", sender: peer, origin_server_ts: at, room_id: room, content: { msgtype: "m.text", body },
  });
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
  };
  let batch = 1;
  let queued: unknown[] = [];
  let flush: (() => void) | undefined;
  const deliver = (event: unknown) => { queued.push(event); flush?.(); };
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    request.resume();
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply(null, 204);
    if (url.pathname.endsWith("/login")) return reply({ user_id: me, device_id: "MOTION", access_token: "token" });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (url.pathname.endsWith("/sync")) {
      if (!url.searchParams.get("since")) {
        return reply({ next_batch: "b1", rooms: { join: Object.fromEntries(rooms.map((room, index) => [room, {
          state: { events: [
            { event_id: `$c${index}`, type: "m.room.create", state_key: "", sender: me, origin_server_ts: 1, content: { creator: me } },
            { event_id: `$m${index}`, type: "m.room.member", state_key: me, sender: me, origin_server_ts: 2, content: { membership: "join", displayname: "Me" } },
            { event_id: `$p${index}`, type: "m.room.member", state_key: peer, sender: peer, origin_server_ts: 2, content: { membership: "join", displayname: "Peer" } },
            { event_id: `$n${index}`, type: "m.room.name", state_key: "", sender: me, origin_server_ts: 3, content: { name: `Raum ${index + 1}` } },
          ] },
          timeline: { events: Array.from({ length: 40 }, (_, number) =>
            message(room, `$r${index}-${number}`, `Raum ${index + 1} Nachricht ${number}`, now - 3_600_000 + number * 60_000)) },
        }])) } });
      }
      const answer = () => {
        flush = undefined;
        clearTimeout(timer);
        const events = queued;
        queued = [];
        reply({ next_batch: `b${++batch}`, ...(events.length ? { rooms: { join: { [rooms[0]]: { timeline: { events } } } } } : {}) });
      };
      const timer = setTimeout(answer, queued.length ? 0 : 10_000);
      flush = answer;
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server failed");
  const profile = await mkdtemp(join(tmpdir(), "koalachat-motion-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel("Benutzername").fill("me");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await page.locator(`#rooms [data-room-id="${rooms[0]}"]`).click();
    await expect(page.locator("#timeline article", { hasText: "Raum 1 Nachricht 39" })).toBeVisible();
    const gap = () => page.locator("#timeline").evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight);
    await expect.poll(gap).toBeLessThan(2);

    // At the end: the view follows in several steps, never backwards, and the message fades in.
    let recording = record(page, "Neu unten");
    deliver(message(rooms[0], "$new-1", "Neu unten", now));
    let samples = await recording;
    const moving = samples.filter((sample) => sample.gap > 1);
    console.log("glide", samples.slice(0, 30).map((sample) => `${Math.round(sample.gap)}/${sample.opacity.toFixed(2)}`).join(" "));
    expect(moving.length).toBeGreaterThan(4);
    for (let index = 1; index < samples.length; index++) expect(samples[index].gap).toBeLessThanOrEqual(samples[index - 1].gap + 1);
    expect(samples[0].opacity).toBeLessThan(0.9);
    expect(samples.at(-1)!.gap).toBeLessThan(2);
    expect(samples.at(-1)!.opacity).toBe(1);

    // Scrolled up: nothing moves and nothing fades.
    await page.locator("#timeline").hover();
    await page.mouse.wheel(0, -600);
    await expect.poll(gap).toBeGreaterThan(300);
    await page.waitForTimeout(400);
    const before = await page.locator("#timeline").evaluate((node) => node.scrollTop);
    recording = record(page, "Neu ungesehen");
    deliver(message(rooms[0], "$new-2", "Neu ungesehen", now + 1000));
    samples = await recording;
    expect(samples[0].opacity).toBe(1);
    expect(await page.locator("#timeline").evaluate((node) => node.scrollTop)).toBe(before);

    // The button glides back, and the wheel takes over at any time.
    await page.locator("#jump-bottom").click();
    await expect.poll(gap).toBeLessThan(2);
    await expect(page.locator("#jump-bottom")).toBeHidden();

    // Switching: the new chat is in the page at once while the picture still dissolves.
    const switched = await page.evaluate(async (room) => {
      const start = performance.now();
      document.querySelector<HTMLElement>(`#rooms [data-room-id="${room}"]`)!.click();
      while (!document.querySelector("#timeline")!.textContent!.includes("Raum 2 Nachricht 39")) await new Promise(requestAnimationFrame);
      const shown = performance.now() - start;
      await new Promise(requestAnimationFrame);
      const fading = document.getAnimations().filter((animation) => (animation.effect as KeyframeEffect).pseudoElement?.includes("chat-timeline")).length;
      return { shown, fading };
    }, rooms[1]);
    console.log("switch", switched);
    expect(switched.fading).toBeGreaterThan(0);
    expect(switched.shown).toBeLessThan(250);
    await expect(page.locator("html")).not.toHaveAttribute("data-chat-switch");

    // Two quick switches end in the last chat.
    await page.evaluate((ids) => {
      for (const id of ids) document.querySelector<HTMLElement>(`#rooms [data-room-id="${id}"]`)!.click();
    }, [rooms[0], rooms[1], rooms[0]]);
    await expect(page.locator("#room-title")).toContainText("Raum 1");
    await expect(page.locator("#timeline article", { hasText: "Neu ungesehen" })).toBeVisible();

    // Reduced motion: at the end at once, fully visible.
    await page.emulateMedia({ reducedMotion: "reduce" });
    recording = record(page, "Neu ohne Bewegung");
    deliver(message(rooms[0], "$new-3", "Neu ohne Bewegung", now + 2000));
    samples = await recording;
    expect(samples[0].gap).toBeLessThan(2);
  } finally {
    await desktop.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
