import { _electron, expect, test } from "@playwright/test";
import { autoConfirm } from "./helpers/confirm";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("keyboard-only room switch, compose/send, command palette focus restore, and settings navigation work", async () => {
  const user = "@alice:koalachat.test";
  const roomA = "!roomA:koalachat.test";
  const roomB = "!roomB:koalachat.test";
  let sentBody = "";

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
      const raw = Buffer.concat(chunks).toString("utf8");
      const json = raw ? JSON.parse(raw) as Record<string, unknown> : {};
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
      if (request.method === "PUT" && url.pathname.includes("/send/")) {
        sentBody = String(json.body ?? "");
        return reply({ event_id: "$sent1" });
      }
      if (url.pathname.endsWith("/sync")) {
        if (!url.searchParams.get("since")) {
          return reply({
            next_batch: "b1",
            rooms: {
              join: {
                [roomA]: {
                  state: {
                    events: [
                      { event_id: "$ac", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user } },
                      { event_id: "$am", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join" } },
                      { event_id: "$an", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 3, content: { name: "Alpha" } },
                    ],
                  },
                  timeline: { events: [{ event_id: "$m1", type: "m.room.message", sender: user, origin_server_ts: 1000, content: { msgtype: "m.text", body: "Erster Raum" } }] },
                },
                [roomB]: {
                  state: {
                    events: [
                      { event_id: "$bc", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 10, content: { creator: user } },
                      { event_id: "$bm", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 11, content: { membership: "join" } },
                      { event_id: "$bn", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 12, content: { name: "Beta" } },
                    ],
                  },
                  timeline: { events: [{ event_id: "$m2", type: "m.room.message", sender: user, origin_server_ts: 2000, content: { msgtype: "m.text", body: "Zweiter Raum" } }] },
                },
              },
            },
          });
        }
        const timer = setTimeout(() => reply({ next_batch: "b2" }), 400);
        response.on("close", () => clearTimeout(timer));
        return;
      }
      reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const homeserver = `http://127.0.0.1:${port}`;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-a11y-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });

  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Benutzername").fill("alice");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await autoConfirm(page);

    // Accessible names on icon-only controls
    await expect(page.locator("#open-command-palette")).toHaveAttribute("aria-label", /.+/);
    await expect(page.locator("#open-settings")).toHaveAttribute("aria-label", /.+/);
    await expect(page.locator("#call-screen-zoom-reset")).toHaveAttribute("aria-label", /.+/);

    // Keyboard room navigation with ArrowDown / End / Home / Enter
    const firstRoom = page.locator("#rooms button.entry[data-room-id]").first();
    await firstRoom.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("#rooms button.entry[data-room-id]").nth(1)).toBeFocused();
    await page.keyboard.press("Home");
    await expect(firstRoom).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#room-title")).toHaveText("Beta");

    // Unlock plaintext and send via keyboard only
    await page.locator("#unlock-plaintext").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#unlock-plaintext")).toBeHidden();
    const draft = page.locator("#draft");
    await draft.focus();
    await page.keyboard.type("Hallo per Tastatur");
    await expect(page.locator("#send")).toBeEnabled();
    await page.keyboard.press("Enter");
    await expect.poll(() => sentBody).toBe("Hallo per Tastatur");

    // Command palette opens with Ctrl+P and restores focus on Escape
    await draft.focus();
    await page.keyboard.press("Control+p");
    await expect(page.locator("#command-palette")).toBeVisible();
    await expect(page.locator("#command-palette-input")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#command-palette")).toBeHidden();
    await expect(draft).toBeFocused();

    // Filter shortcut Ctrl+K focuses #filter without leaking into composer
    await page.keyboard.press("Control+k");
    await expect(page.locator("#filter")).toBeFocused();
    await page.keyboard.type("Alpha");
    await expect(page.locator("#filter")).toHaveValue("Alpha");
    await expect(draft).toHaveValue("");

    // Settings opens via Ctrl+, and closes with Escape
    await page.keyboard.press("Control+,");
    await expect(page.locator("#settings")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#settings")).toBeHidden();
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(profile, { force: true, recursive: true });
  }
});
