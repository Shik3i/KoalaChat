import { _electron, expect, test } from "@playwright/test";
import { answerConfirm } from "./helpers/confirm";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Single-sidebar UI, HTML sanitization, unencrypted warning opt-in, Enter send, and message splitting", async () => {
  const user = "@tester:koalachat.test";
  const roomId = "!plain:koalachat.test";
  const sentMessages: Array<{ msgtype: string; body: string; formatted_body?: string }> = [];
  let syncCount = 0;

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
    if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "UI_TEST", access_token: "token" });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.endsWith("/pushrules/") || url.pathname.endsWith("/pushrules")) return reply({ global: {} });
    if (url.pathname.endsWith("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.endsWith("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (request.method === "PUT" && url.pathname.includes("/send/m.room.message/")) {
      const content = JSON.parse(raw) as { msgtype: string; body: string };
      sentMessages.push(content);
      return reply({ event_id: `$sent-${sentMessages.length}` });
    }
    if (url.pathname.endsWith("/sync")) {
      const since = url.searchParams.get("since");
      if (!since && syncCount++ === 0) {
        return reply({
          next_batch: "b1",
          rooms: {
            join: {
              [roomId]: {
                state: {
                  events: [
                    { event_id: "$c", room_id: roomId, sender: user, origin_server_ts: 1000, type: "m.room.create", state_key: "", content: { creator: user, room_version: "10" } },
                    { event_id: "$m", room_id: roomId, sender: user, origin_server_ts: 1001, type: "m.room.member", state_key: user, content: { membership: "join", displayname: "Tester" } },
                    { event_id: "$n", room_id: roomId, sender: user, origin_server_ts: 1002, type: "m.room.name", state_key: "", content: { name: "Klartext-Testraum" } },
                  ],
                },
                timeline: {
                  limited: false,
                  events: [
                    {
                      event_id: "$html-test",
                      room_id: roomId,
                      sender: "@peer:koalachat.test",
                      origin_server_ts: 2000,
                      type: "m.room.message",
                      content: {
                        msgtype: "m.text",
                        body: "Tabelle und Spoiler",
                        format: "org.matrix.custom.html",
                        formatted_body: '<table><thead><tr><th>Spalte</th></tr></thead><tbody><tr><td>Wert</td></tr></tbody></table><p><span data-mx-spoiler="">Geheim</span> <span class="sr-only danger">Spoof</span></p><pre><code class="language-js">const x = 1;</code></pre>',
                      },
                    },
                  ],
                },
              },
            },
          },
        });
      }
      const timer = setTimeout(() => reply({ next_batch: "b2" }), 800);
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "Unavailable" }, 404);
  });

  const profile = await mkdtemp(join(tmpdir(), "koalachat-ui-"));
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  const baseUrl = typeof address === "object" && address ? `http://127.0.0.1:${address.port}` : "";
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(baseUrl);
    await page.getByLabel("Benutzername").fill("tester");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden");

    // 1. Pure 1-sidebar layout (no .rail)
    await expect(page.locator(".rail")).toHaveCount(0);
    await expect(page.locator(".sidebar")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Chatnavigation" })).toBeVisible();

    await page.locator(`#rooms [data-room-id="${roomId}"]`).click();

    // 2. Unencrypted room shows prominent warning and blocks sending by default
    const warning = page.locator("#unencrypted-room-warning");
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("WARNUNG: Unverschlüsselter Raum");
    await expect(page.locator("#encryption")).toHaveText("Unverschlüsselt · Lesemodus");

    // 3. HTML sanitization + tables + spoiler click-to-reveal
    await expect(page.locator(".message-body table td")).toHaveText("Wert");
    await expect(page.locator(".message-body span", { hasText: "Spoof" })).not.toHaveAttribute("class", /sr-only|danger/);
    await expect(page.locator(".message-body pre > code")).toHaveClass(/language-js/);
    const spoiler = page.locator(".message-body [data-mx-spoiler]");
    await expect(spoiler).toHaveText("Geheim");
    await spoiler.click();
    await expect(spoiler).toHaveAttribute("data-revealed", "true");

    // 4. Draft blocked while locked, Enter does not send
    const draft = page.locator("#draft");
    await draft.fill("Gesperrter Klartext");
    await expect(page.locator("#send")).toBeDisabled();

    // 5. Explicit opt-in unlock enables plaintext sending while keeping warning visible
    await page.locator("#unlock-plaintext").click();
    await answerConfirm(page, true);
    await expect(warning).toBeVisible();
    await expect(page.locator("#lock-plaintext")).toBeVisible();
    await expect(page.locator("#encryption")).toHaveText("Unverschlüsselt · Klartext freigegeben");
    await expect(page.locator("#send-label")).toHaveText("Klartext senden");

    // Shift+Enter inserts newline, Enter sends
    await draft.focus();
    await draft.press("Shift+Enter");
    await draft.type("Zweite Zeile ||Geheimnis||");
    await draft.press("Enter");
    await expect.poll(() => sentMessages.length).toBe(1);
    expect(sentMessages[0]).toMatchObject({ msgtype: "m.text", body: "Gesperrter Klartext\nZweite Zeile ||Geheimnis||" });
    expect(String(sentMessages[0].formatted_body ?? "")).toContain('<span data-mx-spoiler="">Geheimnis</span>');

    // 6. Long message split sends multiple chunks cleanly
    const oversized = Array.from({ length: 1200 }, (_, i) => `Zeile ${i} langer Testtext für Splitting.`).join("\n");
    await draft.fill(oversized);
    await draft.press("Enter");
    await expect(page.locator("#send-split")).toBeVisible();
    await page.locator("#send-split").click();
    await expect.poll(() => sentMessages.length).toBeGreaterThan(2);
    // Wait until the split-send finishes before re-locking so #draft is no longer readonly.
    await expect(draft).toBeEditable();

    // 7. Re-lock room restores strict block
    await page.locator("#lock-plaintext").click();
    await expect(page.locator("#unlock-plaintext")).toBeVisible();
    await draft.fill("Wieder gesperrt");
    await expect(page.locator("#send")).toBeDisabled();
  } finally {
    await desktop.close();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(profile, { force: true, recursive: true });
  }
});
