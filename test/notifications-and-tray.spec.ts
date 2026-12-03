import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isWithinQuietHours, roomNotificationMode } from "../src/notifications";

test("isWithinQuietHours handles overnight and daytime quiet schedules", () => {
  expect(isWithinQuietHours(22 * 60, "22:00", "07:00")).toBe(true);
  expect(isWithinQuietHours(23 * 60 + 59, "22:00", "07:00")).toBe(true);
  expect(isWithinQuietHours(0, "22:00", "07:00")).toBe(true);
  expect(isWithinQuietHours(6 * 60 + 59, "22:00", "07:00")).toBe(true);
  expect(isWithinQuietHours(7 * 60, "22:00", "07:00")).toBe(false);
  expect(isWithinQuietHours(15 * 60, "22:00", "07:00")).toBe(false);

  expect(isWithinQuietHours(9 * 60, "09:00", "17:00")).toBe(true);
  expect(isWithinQuietHours(16 * 60 + 59, "09:00", "17:00")).toBe(true);
  expect(isWithinQuietHours(17 * 60, "09:00", "17:00")).toBe(false);
  expect(isWithinQuietHours(8 * 60, "09:00", "17:00")).toBe(false);
  expect(isWithinQuietHours(12 * 60, "12:00", "12:00")).toBe(false);
});

test("Room rules override global notifications and temporary mute expires", () => {
  expect(roomNotificationMode("all", undefined, 50)).toBe("all");
  expect(roomNotificationMode("off", { mode: "mentions" }, 50)).toBe("mentions");
  expect(roomNotificationMode("all", { mode: "mentions", mutedUntil: 100 }, 99)).toBe("off");
  expect(roomNotificationMode("all", { mode: "mentions", mutedUntil: 100 }, 100)).toBe("mentions");
});

test("Close-to-tray hides window instead of terminating and notification open-room switches active chat", async () => {
  const user = "@tray:koalachat.test";
  const roomA = "!roomA:koalachat.test";
  const roomB = "!roomB:koalachat.test";
  let syncCount = 0;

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
    if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "TRAY", access_token: "token" });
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
              [roomA]: {
                state: { events: [
                  { event_id: "$ca", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user } },
                  { event_id: "$ma", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join" } },
                  { event_id: "$na", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 3, content: { name: "Raum Alpha" } },
                ] },
                timeline: { events: [] },
              },
              [roomB]: {
                state: { events: [
                  { event_id: "$cb", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 4, content: { creator: user } },
                  { event_id: "$mb", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 5, content: { membership: "join" } },
                  { event_id: "$nb", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 6, content: { name: "Raum Beta" } },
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

  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("server failed");
  const homeserver = `http://127.0.0.1:${addr.port}`;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-tray-"));
  const desktop = await _electron.launch({
    args: ["."],
    env: { ...process.env, KOALA_LAB_PROFILE: profile, KOALA_TEST_TRAY: "1" },
  });

  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Benutzername").fill("tray");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    await page.locator(`#rooms [data-room-id="${roomA}"]`).click();
    await expect(page.locator("#room-title")).toHaveText("Raum Alpha");

    // Emitting notification:open-room jumps directly to Raum Beta
    await desktop.evaluate(({ BrowserWindow }, targetRoom) => {
      BrowserWindow.getAllWindows()[0].webContents.send("notification:open-room", targetRoom);
    }, roomB);
    await expect(page.locator("#room-title")).toHaveText("Raum Beta");

    // Closing the window flushes drafts and hides to system tray instead of exiting
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect.poll(() => desktop.evaluate(({ BrowserWindow }) => ({
      count: BrowserWindow.getAllWindows().length,
      visible: BrowserWindow.getAllWindows()[0]?.isVisible(),
    }))).toEqual({ count: 1, visible: false });

    // Restoring window makes it visible again
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
    await expect.poll(() => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())).toBe(true);
  } finally {
    await desktop.evaluate(({ app }) => app.quit()).catch(() => {});
    await desktop.close().catch(() => {});
    await new Promise<void>((done) => server.close(() => done()));
    await rm(profile, { force: true, recursive: true });
  }
});
