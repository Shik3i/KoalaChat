import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clampPetPosition, parsePetPosition, planPetTrip } from "../desktop/pet-placement.cts";
import type { DesktopPetSettings, PetOverlay } from "../desktop/pet-contract.cts";
import { KoalaActivityController } from "../src/koala/activity";
import { petActSeconds } from "../src/koala/pet-acts";
import { directPetAct } from "../src/koala/pet-choreography";
import { defaultPreferences, desktopPetSettings, parsePreferences } from "../src/preferences";

test("pet coordinates stay inside the work area across display sizes and origins", () => {
  const area = { x: -1600, y: 30, width: 1600, height: 900 };
  expect(clampPetPosition({ x: -20, y: 920 }, area, { width: 218, height: 218 })).toEqual({ x: -218, y: 712 });
  expect(clampPetPosition({ x: -2000, y: 0 }, area, { width: 132, height: 132 })).toEqual({ x: -1600, y: 30 });
  expect(clampPetPosition({ x: -20, y: 920 }, area, { width: 2000, height: 1200 })).toEqual({ x: -1600, y: 30 });
  expect(parsePetPosition({ x: 1.5, y: Infinity })).toBeUndefined();
  expect(parsePetPosition({ x: -1350, y: 120 })).toEqual({ x: -1350, y: 120 });
});

test("a skate ride and an exploration tour leave the starting point and return within the same monitor", () => {
  const area = { x: -1600, y: 30, width: 1600, height: 900 };
  const start = { x: -1400, y: 702, width: 218, height: 218 };
  for (const name of ["explore", "skate"] as const) {
    for (const variant of [0, 1, 2] as const) {
      const trip = planPetTrip(start, area, { name, variant });
      expect(trip.canTravel).toBe(true);
      expect(trip.facing).toBe(1);
      expect(trip.point(0)).toEqual({ x: start.x, y: start.y });
      expect(trip.point(.5).x).toBeGreaterThan(start.x + 100);
      expect(trip.point(1)).toEqual(trip.point(0));
      for (let frame = 0; frame <= 500; frame++) {
        const point = trip.point(frame / 500);
        expect(point).toEqual(clampPetPosition(point, area, start));
      }
    }
  }
  const narrow = { x: 0, y: 0, width: 220, height: 300 };
  const cramped = planPetTrip({ ...start, x: 1, y: 0 }, narrow, { name: "explore", variant: 0 });
  expect(cramped.canTravel).toBe(false);
  expect(cramped.point(.5)).toEqual({ x: 1, y: 0 });
});

test("the ollie and the exploration turn keep the body tilt continuous at sixty frames per second", () => {
  for (const name of ["skate", "explore"] as const) {
    for (const facing of [-1, 1] as const) {
      const act = { name, variant: 2 as const, facing, traveling: true };
      const midpoint = Math.round(petActSeconds(name) * 30);
      const pose = (frame: number) => directPetAct(act, frame / (petActSeconds(name) * 60));
      for (let frame = midpoint - 3; frame <= midpoint + 3; frame++) {
        expect(Math.abs((pose(frame).tilt ?? 0) - (pose(frame - 1).tilt ?? 0))).toBeLessThan(Math.PI / 90);
      }
    }
  }
});

test("older or malformed profiles use safe pet defaults", () => {
  expect(desktopPetSettings(parsePreferences({ desktopPet: 1, desktopPetSize: "huge", desktopPetAlwaysOnTop: null })))
    .toEqual(desktopPetSettings(defaultPreferences));
  expect(desktopPetSettings(parsePreferences({ desktopPet: true, desktopPetSize: "large", desktopPetAlwaysOnTop: false, reduceMotion: true })))
    .toEqual({ enabled: true, size: "large", alwaysOnTop: false, level: "floating", reduceMotion: true });
});

test("activity arbitration debounces typing and suppresses stale reactions around calls and locks", async () => {
  const played: string[] = [];
  const actor = new KoalaActivityController((activity) => played.push(activity));
  try {
    actor.nudge();
    actor.set({ thinking: true });
    actor.input();
    actor.input();
    await expect.poll(() => played.at(-1)).toBe("thinking");
    expect(played).toEqual(["idle", "thinking", "typing", "thinking"]);
    actor.react("happy");
    actor.set({ call: "ringing", recording: true });
    actor.react("alert");
    actor.set({ call: "listening", recording: false });
    actor.set({ locked: true });
    actor.input();
    actor.react("happy");
    actor.set({ call: undefined });
    actor.set({ locked: false, thinking: false });
    expect(played.slice(4)).toEqual(["happy", "ringing", "listening", "sleep", "idle"]);
  } finally { actor.dispose(); }
});

test("desktop pet validates IPC, renders its pose and restores a clamped drag position", async () => {
  const profile = await mkdtemp(join(tmpdir(), "koalachat-pet-"));
  const launch = () => _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  let app = await launch();
  try {
    let owner = await app.firstWindow();
    const config: DesktopPetSettings = { enabled: true, size: "large", alwaysOnTop: true, level: "floating", reduceMotion: true };
    const invalidActivity = owner.evaluate(() => window.koalaPlatform.setKoalaActivity!("other" as never, false));
    await expect(invalidActivity).rejects.toThrow("Invalid koala activity");
    await expect(owner.evaluate(() => window.koalaPlatform.setKoalaActivity!("typing", true))).rejects.toThrow("Invalid koala activity");
    await expect(owner.evaluate((settings) => window.koalaPlatform.configureDesktopPet!({ ...settings, size: "huge" as never }), config))
      .rejects.toThrow("Invalid desktop pet settings");
    const overlayOpened = app.waitForEvent("window", { predicate: async (page) => {
      await page.waitForLoadState("domcontentloaded");
      return page.url().endsWith("/pet.html");
    } });
    await owner.evaluate((settings) => window.koalaPlatform.configureDesktopPet!(settings), config);
    const overlayPage = await overlayOpened;
    await owner.evaluate(() => window.koalaPlatform.setKoalaActivity!("typing", false));
    await expect(overlayPage.locator("#pet")).toHaveAttribute("data-activity", "typing");
    await expect(overlayPage.locator("html")).toHaveAttribute("data-reduce-motion", "true");
    await expect(overlayPage.evaluate(() => typeof (window as Partial<Window>).koalaPlatform)).resolves.toBe("undefined");
    await owner.evaluate(() => window.koalaPlatform.setKoalaActivity!("sleep", true));
    await expect(overlayPage.locator("#pet")).toHaveAttribute("data-clip", "sleep");
    await owner.evaluate(() => window.koalaPlatform.setKoalaActivity!("idle", false));
    await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith("/pet.html"))?.isAlwaysOnTop())).toBe(true);

    const desktop = await app.evaluate(({ BrowserWindow, screen }) => {
      const popup = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith("/pet.html"))!;
      const area = screen.getDisplayMatching(popup.getBounds()).workArea;
      const start = popup.getBounds();
      screen.getCursorScreenPoint = () => ({ x: start.x + 55, y: start.y + 55 });
      return { area, start, alwaysOnTop: popup.isAlwaysOnTop(), resizable: popup.isResizable(),
        sandbox: popup.webContents.getLastWebPreferences()?.sandbox };
    });
    expect(desktop).toMatchObject({ alwaysOnTop: true, resizable: false, sandbox: true });
    expect(Math.abs(desktop.start.width - 218)).toBeLessThanOrEqual(1);
    expect(Math.abs(desktop.start.height - 218)).toBeLessThanOrEqual(1);
    await overlayPage.evaluate(async () => {
      const bridge = (window as Window & { koalaPetOverlay: PetOverlay }).koalaPetOverlay;
      await bridge.hover(true);
      await bridge.command("grab");
    });
    await app.evaluate(({ screen }, { area }) => {
      screen.getCursorScreenPoint = () => ({ x: area.x + 1, y: area.y + 1 });
    }, desktop);
    await overlayPage.evaluate(async () => {
      const bridge = (window as Window & { koalaPetOverlay: PetOverlay }).koalaPetOverlay;
      await bridge.command("move");
      await bridge.command("release");
    });
    const stored = JSON.parse(await readFile(join(profile, "desktop-pet-position.json"), "utf8"));
    expect(Math.abs(stored.x - desktop.area.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(stored.y - desktop.area.y)).toBeLessThanOrEqual(1);
    await app.close();
    app = await launch();
    owner = await app.firstWindow();
    const touringOpened = app.waitForEvent("window", { predicate: async (page) => {
      await page.waitForLoadState("domcontentloaded");
      return page.url().endsWith("/pet.html");
    } });
    await owner.evaluate((settings) => window.koalaPlatform.configureDesktopPet!(settings), config);
    const touring = await touringOpened;
    await expect.poll(async () => {
      const bounds = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith("/pet.html"))?.getBounds());
      return bounds ? Math.max(Math.abs(bounds.x - stored.x), Math.abs(bounds.y - stored.y)) : Infinity;
    }).toBeLessThanOrEqual(1);

    // Choose a native menu item without interacting with the user's physical pointer.
    await app.evaluate(({ Menu, powerMonitor }) => {
      powerMonitor.getSystemIdleTime = () => 0;
      powerMonitor.emit("unlock-screen");
      Menu.prototype.popup = function (this: Electron.Menu, options?: Electron.PopupOptions) {
        const action = this.items.find((item) => item.submenu)?.submenu?.items.find((item) => item.label === "Desktop erkunden");
        action?.click?.(action, options?.window, {} as Electron.KeyboardEvent);
        options?.callback?.();
      };
    });
    await owner.evaluate((settings) => window.koalaPlatform.configureDesktopPet!({ ...settings, reduceMotion: false }), config);
    await owner.evaluate(() => window.koalaPlatform.setKoalaActivity!("idle", false));
    await expect(touring.locator("#pet")).toHaveAttribute("data-activity", "idle");
    await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
      Boolean(BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith("/pet.html"))?.isVisible()))).toBe(true);
    const menu = () => touring.evaluate(() =>
      (window as Window & { koalaPetOverlay: PetOverlay }).koalaPetOverlay.command("menu"));
    await menu();
    await expect(touring.locator("#pet")).toHaveAttribute("data-act", "explore");
    const coordinates = () => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith("/pet.html"))?.getPosition());
    await expect.poll(async () => Math.abs((await coordinates())![0]! - stored.x)).toBeGreaterThan(20);
    await owner.evaluate(() => window.koalaPlatform.setKoalaActivity!("ringing", false));
    await expect(touring.locator("#pet")).not.toHaveAttribute("data-act", /.+/u);
    const interruptedAt = await coordinates();
    await expect.poll(coordinates).toEqual(interruptedAt);
    expect(JSON.parse(await readFile(join(profile, "desktop-pet-position.json"), "utf8"))).toEqual(stored);

    // The overlay also reports the operating system's motion preference independently of the app setting.
    await owner.evaluate(() => window.koalaPlatform.setKoalaActivity!("idle", false));
    await menu();
    await expect(touring.locator("#pet")).toHaveAttribute("data-act-variant", "2");
    await touring.emulateMedia({ reducedMotion: "reduce" });
    await expect(touring.locator("#pet")).not.toHaveAttribute("data-act", /.+/u);
  } finally {
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
});
