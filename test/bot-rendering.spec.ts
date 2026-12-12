import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerConfirm } from "./helpers/confirm";

const me = "@me:koalachat.test";
const agent = "@agent:koalachat.test";
const roomId = "!agent:koalachat.test";

// F-08 rest (#11): formulas, one block per bot run, and "Copy" next to "Copy source".
test("bot messages render formulas, read as one block and copy as text or as Markdown source", async () => {
  const now = Date.now();
  const message = (id: string, offset: number, body: string, html: string) => ({
    event_id: id, type: "m.room.message", sender: agent, origin_server_ts: now - 60_000 + offset, room_id: roomId,
    content: { msgtype: "m.text", body, format: "org.matrix.custom.html", formatted_body: html },
  });
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
  };
  let batch = 1;
  let typing = false;
  let marks: { bots: Record<string, { at: number; settings: { commands: string } | null }> } | undefined;
  const sent: string[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    let raw = "";
    request.setEncoding("utf8").on("data", (part: string) => { raw += part; });
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply(null, 204);
    if (url.pathname.endsWith("/login")) return reply({ user_id: me, device_id: "BOTS", access_token: "token" });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (request.method === "PUT") {
      request.on("end", () => {
        if (url.pathname.endsWith("/account_data/net.shik3i.koala.bots")) marks = JSON.parse(raw);
        else if (url.pathname.includes("/send/m.room.message/")) {
          sent.push(JSON.parse(raw).body);
          return reply({ event_id: `$sent-${sent.length}` });
        }
        reply({});
      });
      return;
    }
    if (url.pathname.endsWith("/sync")) {
      if (!url.searchParams.get("since")) {
        return reply({ next_batch: "b1", rooms: { join: { [roomId]: {
          state: { events: [
            { event_id: "$c", type: "m.room.create", state_key: "", sender: me, origin_server_ts: 1, content: { creator: me } },
            { event_id: "$m", type: "m.room.member", state_key: me, sender: me, origin_server_ts: 2, content: { membership: "join", displayname: "Me" } },
            { event_id: "$a", type: "m.room.member", state_key: agent, sender: agent, origin_server_ts: 2, content: { membership: "join", displayname: "Agent" } },
            { event_id: "$n", type: "m.room.name", state_key: "", sender: me, origin_server_ts: 3, content: { name: "Agent" } },
          ] },
          timeline: { events: [
            message("$run-1", 0, "Die Energie ist $E = mc^2$.", 'Die Energie ist <span data-mx-maths="E = mc^2"><code>E = mc^2</code></span>.'),
            message("$run-2", 1000, "Und $$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$",
              '<p>Und</p><div data-mx-maths="\\int_0^1 x^2\\,dx = \\frac{1}{3}"><code>\\int_0^1 x^2\\,dx = \\frac{1}{3}</code></div>'),
            message("$run-3", 2000, "**Fertig.** Kaputt: $\\href{https://evil.test}{x}$",
              '<p><strong>Fertig.</strong> Kaputt: <span data-mx-maths="\\href{https://evil.test}{x}"><code>fallback</code></span></p>'),
          ] },
        } } } });
      }
      const timer = setTimeout(() => reply({ next_batch: `b${++batch}`,
        account_data: { events: marks ? [{ type: "net.shik3i.koala.bots", content: marks }] : [] }, rooms: { join: { [roomId]: {
        ephemeral: { events: [{ type: "m.typing", content: { user_ids: typing ? [agent] : [] } }] } } } } }), 300);
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server failed");
  const profile = await mkdtemp(join(tmpdir(), "koalachat-bots-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    const errors: string[] = [];
    page.on("console", (entry) => { if (entry.type() === "error") errors.push(entry.text()); });
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel("Benutzername").fill("me");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await page.locator(`#rooms [data-room-id="${roomId}"]`).click();

    // Mark the agent as a bot (local setting).
    await page.locator("#toggle-members").click();
    await page.locator("#member-list li", { hasText: "Agent" }).locator(".member-open").click();
    await expect(page.locator('[data-chip="bots"]')).toBeHidden();
    await page.locator("#person-bot").check();
    await page.locator("#person-bot-commands").fill("/new, /model");
    await page.locator("#person-bot-commands").press("Tab");
    // The mark goes to the account, for the other devices.
    await expect.poll(() => marks?.bots[agent]?.settings?.commands).toBe("/new, /model");
    await page.keyboard.press("Escape");
    await page.locator("#toggle-members").click();

    const first = page.locator('#timeline article[data-event-id="$run-1"]');
    const second = page.locator('#timeline article[data-event-id="$run-2"]');
    const third = page.locator('#timeline article[data-event-id="$run-3"]');
    await expect(first).toHaveClass(/bot-message/u);

    // Formulas become MathML; a forbidden command keeps the sender's fallback.
    await expect(first.locator(".maths-inline math")).toHaveCount(1);
    await expect(second.locator(".maths-display math")).toHaveCount(1);
    await expect(second.locator(".maths-display math mfrac")).toHaveCount(1);
    await expect(third.locator("[data-mx-maths]")).toHaveText("fallback");
    await expect(third.locator("a")).toHaveCount(0);

    // One block: no gap between the run's messages, the same width, one header.
    const box = async (locator: typeof first) => (await locator.boundingBox())!;
    const [a, b, c] = [await box(first), await box(second), await box(third)];
    expect(Math.abs(b.y - (a.y + a.height))).toBeLessThan(1.5);
    expect(Math.abs(c.y - (b.y + b.height))).toBeLessThan(1.5);
    expect(Math.abs(a.width - c.width)).toBeLessThan(1);
    await expect(second.locator(".message-meta strong")).toBeHidden();
    await expect(first.locator(".message-meta .bot-badge")).toBeVisible();

    // "Copy" takes the text as shown, "Copy source" the Markdown the bot sent.
    const clipboard = () => desktop.evaluate(({ clipboard }) => clipboard.readText());
    await third.click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: /^Kopieren$/u }).click();
    await expect.poll(clipboard).toBe("Fertig. Kaputt: \\href{https://evil.test}{x}");
    await third.click({ button: "right" });
    await page.locator("#message-context-menu button", { hasText: "Quelltext kopieren" }).click();
    await expect.poll(clipboard).toBe("**Fertig.** Kaputt: $\\href{https://evil.test}{x}$");
    expect(errors.filter((text) => /Content Security Policy|temml|maths/iu.test(text))).toEqual([]);

    // The filter for AI chats, the commands of the bot and the stop button while it works.
    await page.locator('[data-chip="bots"]').click();
    await expect(page.locator(`#rooms [data-room-id="${roomId}"]`)).toBeVisible();
    await page.locator("#unlock-plaintext").click();
    await answerConfirm(page, true);
    await page.locator("#draft").fill("/mo");
    await expect(page.locator("#slash-menu button")).toHaveText(["/modelBefehl des Bots"]);
    await page.locator("#draft").fill("");
    await expect(page.locator("#bot-stop")).toBeHidden({ timeout: 30_000 });
    typing = true;
    await expect(page.locator("#bot-stop")).toBeVisible();
    await page.locator("#bot-stop").click();
    await expect.poll(() => sent).toEqual(["/stop"]);
  } finally {
    await desktop.evaluate(({ app }) => app.quit()).catch(() => {});
    await desktop.close().catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(profile, { force: true, recursive: true });
  }
});
