import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isWithinQuietHours, NotificationTracker, roomNotificationMode } from "../src/notifications";
import { defaultPreferences } from "../src/preferences";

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

test("Close-to-tray, toast placement, and Ctrl + wheel zoom on the desktop", async () => {
  const user = "@tray:koalachat.test";
  const roomA = "!roomA:koalachat.test";
  const roomB = "!roomB:koalachat.test";
  let syncCount = 0;
  let sendPetMessage = false;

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
      const timer = setTimeout(() => {
        const next_batch = "b" + (++syncCount);
        if (!sendPetMessage) return reply({ next_batch });
        sendPetMessage = false;
        reply({ next_batch, rooms: { join: { [roomA]: { timeline: { events: [{
          type: "m.room.message", event_id: "$pet-alert", sender: "@remote:koalachat.test", origin_server_ts: Date.now(),
          content: { msgtype: "m.text", body: "Hallo Koala" },
        }] } } } } });
      }, 600);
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

    // Toasts share one reused window in the chosen corner of the chosen monitor, also while unfocused.
    const toastState = () => desktop.evaluate(async ({ BrowserWindow, screen }) => {
      const { workArea } = screen.getPrimaryDisplay();
      const found: { x: number; y: number; width: number; height: number; title: string; body: string; kind: string }[] = [];
      let windowCount = 0;
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.webContents.getURL().endsWith("/toast.html")) continue;
        windowCount++;
        const { x, y, width, height } = win.getBounds();
        const rows = await win.webContents.executeJavaScript(
          "Array.from(document.querySelectorAll('.toast')).map((el) => ({" +
          " title: (el.querySelector('.toast-text strong') || {}).textContent || ''," +
          " body: (el.querySelector('.toast-text span') || {}).textContent || ''," +
          " kind: el.dataset.kind || '' }))",
        ) as { title: string; body: string; kind: string }[];
        for (const row of rows) found.push({ x, y, width, height, ...row });
      }
      return { workArea, windowCount, found };
    });
    await page.evaluate(() => window.koalaPlatform.configureDesktop?.({
      toast: { corner: "top-left", display: "primary", durationMs: 20_000 },
    }));
    await page.evaluate(() => window.koalaPlatform.notify?.("Raum Alpha", "Eine neue Nachricht"));
    await expect.poll(async () => (await toastState()).found.length).toBe(1);
    const first = await toastState();
    expect(first.windowCount).toBe(1);
    expect(first.found[0]).toMatchObject({
      x: first.workArea.x + 16,
      y: first.workArea.y + 16,
      width: 360,
      height: 92,
      title: "Raum Alpha",
      body: "Eine neue Nachricht",
      kind: "message",
    });

    // A new corner moves the whole stack inside the same single window, sized strictly around its items.
    await page.evaluate(() => window.koalaPlatform.configureDesktop?.({ toast: { corner: "bottom-right" } }));
    await page.evaluate(() => window.koalaPlatform.notify?.("Raum Beta", "Zweite Nachricht"));
    await expect.poll(async () => (await toastState()).found.length).toBe(2);
    const stacked = await toastState();
    const right = stacked.workArea.x + stacked.workArea.width - 376;
    const bottom = stacked.workArea.y + stacked.workArea.height - 16 - (2 * 92 + 8);
    expect(stacked.windowCount).toBe(1);
    expect(stacked.found[0]).toMatchObject({ x: right, y: bottom, width: 360, height: 192 });
    expect(stacked.found.map((toast) => toast.title)).toEqual(["Raum Alpha", "Raum Beta"]);

    // A found release is announced the same way, marked as an update instead of a chat message.
    await page.evaluate(() => window.koalaPlatform.announceUpdate?.("9.9.9", true));
    await expect.poll(async () => (await toastState()).found.filter((toast) => toast.kind === "update").length).toBe(1);

    // Clicking that toast lands in the update section of the settings.
    await desktop.evaluate(async ({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (win.isDestroyed() || !win.webContents.getURL().endsWith("/toast.html")) continue;
        await win.webContents.executeJavaScript(
          "const el = document.querySelector('.toast[data-kind=\"update\"]'); if (el) el.click();",
        ).catch(() => {});
        return;
      }
    });
    await expect(page.locator("#settings[open]")).toBeVisible();
    await page.locator("#settings-close").click();

    // Ctrl + wheel zooms the window in whole steps; Ctrl + 0 returns to 100 %.
    const zoomFactor = () => desktop.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((win) => !win.webContents.getURL().endsWith("/toast.html"));
      return main?.webContents.getZoomFactor() ?? 0;
    });
    expect(await zoomFactor()).toBeCloseTo(1, 2);
    await page.locator("#app").dispatchEvent("wheel", { deltaY: -100, ctrlKey: true });
    await expect.poll(zoomFactor).toBeCloseTo(1.05, 2);
    await page.keyboard.press("Control+0");
    await expect.poll(zoomFactor).toBeCloseTo(1, 2);

    // The placement controls in the settings reach the main process and its config file.
    const toastConfigFile = join(profile, "notification-toasts.json");
    // A concurrent write must not fail the poll; the main process replaces the file atomically.
    const storedToastConfig = async () => {
      try { return JSON.parse(await readFile(toastConfigFile, "utf8")) as Record<string, unknown>; }
      catch { return {} as Record<string, unknown>; }
    };
    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await page.getByRole("button", { name: "Benachrichtigungen", exact: true }).click();
    await expect.poll(() => page.locator("#pref-toast-display option").count()).toBeGreaterThanOrEqual(4);
    await page.selectOption("#pref-toast-corner", "top-right");
    await page.selectOption("#pref-toast-display", "cursor");
    await page.fill("#pref-toast-seconds", "12");
    await expect.poll(storedToastConfig).toMatchObject({ corner: "top-right", display: "cursor", durationMs: 12_000 });
    await page.locator("#settings-close").click();

    // The opt-in, size and stacking choice come from the persisted workspace preferences.
    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await page.locator("#koala-pet-disclosure summary").click();
    await page.locator("#pref-desktop-pet").check();
    await page.selectOption("#pref-desktop-pet-size", "small");
    await page.selectOption("#pref-desktop-pet-level", "screen-saver");
    await page.locator("#pref-desktop-pet-on-top").uncheck();
    await page.locator("#settings-close").click();
    const overlay = () => desktop.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().endsWith("/pet.html"));
      return win && { width: win.getBounds().width, top: win.isAlwaysOnTop() };
    });
    await expect.poll(async () => {
      const state = await overlay();
      return state?.top === false && Math.abs(state.width - 132) <= 1;
    }).toBe(true);
    await page.reload();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await expect(page.locator("#pref-desktop-pet")).toBeChecked();
    await expect(page.locator("#pref-desktop-pet-size")).toHaveValue("small");
    await expect(page.locator("#pref-desktop-pet-level")).toHaveValue("screen-saver");
    await expect(page.locator("#pref-desktop-pet-on-top")).not.toBeChecked();
    await page.locator("#settings-close").click();
    await page.locator(`#rooms [data-room-id="${roomA}"]`).click();
    const petPage = desktop.windows().find((candidate) => candidate.url().endsWith("/pet.html"))!;
    const petStage = petPage.locator("#pet");
    await page.locator("#draft").fill("Testentwurf");
    await expect(petStage).toHaveAttribute("data-activity", "typing");
    await expect(petStage).toHaveAttribute("data-activity", /^(?:idle|sleep)$/u);
    await page.locator("#draft").fill("");
    sendPetMessage = true;
    await expect(petStage).toHaveAttribute("data-activity", "alert");
    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    if (!(await page.locator("#koala-pet-disclosure").evaluate((el) => (el as HTMLDetailsElement).open))) {
      await page.locator("#koala-pet-disclosure summary").click();
    }
    await page.locator("#pref-desktop-pet").uncheck();
    await page.locator("#settings-close").click();
    await expect.poll(overlay).toBeUndefined();

    // The toast windows are theirs alone; the tray part below counts on exactly one window.
    await desktop.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (win.webContents.getURL().endsWith("/toast.html")) win.destroy();
      }
    });
    await expect.poll(() => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);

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

test("NotificationTracker suppresses late-synced rooms, older history, and pre-start backlog after restart", () => {
  const tracker = new NotificationTracker();
  const notified: string[] = [];
  const platform = {
    notify: async (_title: string, body: string) => { notified.push(body); },
    setBadge: () => {},
  } as never;
  const prefs = { ...defaultPreferences, desktopNotifications: "all" as const, notificationSound: false };
  const accounts = new Set(["@me:example.org"]);
  const nowMs = Date.now();
  const now = new Date(nowMs);

  const roomA = {
    id: "!a:example.org", accountId: "@me:example.org", name: "Room A", encrypted: true, invited: false, unread: 0, canSend: true,
    messages: [{ id: "$a1", sender: "@bob:example.org", body: "old read", timestamp: nowMs - 600_000, encrypted: true }],
  };
  // Initial prime sees only Room A.
  tracker.update(true, [roomA], [], accounts, prefs, platform, now);
  expect(notified).toEqual([]);

  // Late-synced Room B (e.g. second account) appears for the first time with already-read messages -> silent.
  const roomB = {
    id: "!b:example.org", accountId: "@second:example.org", name: "Room B", encrypted: true, invited: false, unread: 0, canSend: true,
    messages: [{ id: "$b1", sender: "@carol:example.org", body: "backlog from restart", timestamp: nowMs - 120_000, encrypted: true }],
  };
  // Room A also receives a belatedly decrypted older message before its watermark AND a pre-start backlog message.
  tracker.update(true, [
    {
      ...roomA,
      messages: [
        { id: "$a-older", sender: "@bob:example.org", body: "decrypted late", timestamp: nowMs - 900_000, encrypted: true },
        ...roomA.messages,
        { id: "$a-backlog", sender: "@bob:example.org", body: "pre-start backlog", timestamp: nowMs - 300_000, encrypted: true },
      ],
    },
    roomB,
  ], [], accounts, prefs, platform, new Date(nowMs + 5_000));
  expect(notified).toEqual([]);

  // Genuine live message arriving after startup notifies cleanly.
  tracker.update(true, [
    {
      ...roomA,
      unread: 1,
      messages: [
        ...roomA.messages,
        { id: "$a-live", sender: "@bob:example.org", body: "live ping", timestamp: nowMs + 6_000, encrypted: true },
      ],
    },
    roomB,
  ], [], accounts, prefs, platform, new Date(nowMs + 6_000));
  expect(notified).toEqual(["live ping"]);
});
