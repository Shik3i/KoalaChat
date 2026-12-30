import { BrowserWindow, ipcMain, Menu, powerMonitor, screen, type IpcMainInvokeEvent, type Point } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { mt } from "./i18n.cjs";
import catalog from "./pet-acts.json";
import {
  isKoalaActivity, parseDesktopPetSettings,
  type DesktopPetSettings, type KoalaActivity, type PetAct, type PetActName, type PetView,
} from "./pet-contract.cjs";
import { clampPetPosition, parsePetPosition, planPetTrip } from "./pet-placement.cjs";
import { testBackground } from "./test-background.cjs";

const sizes = { small: 132, medium: 174, large: 218 };
const idleSeconds = 300;
const commands = new Set(["grab", "move", "release", "cancel", "pet", "open", "menu"]);
const actNames = Object.keys(catalog) as PetActName[];
type Options = {
  owner: BrowserWindow;
  origin: string;
  preload: string;
  positionFile: string;
  restoreWindow(): void;
  updateTray(): void;
  validateSender(event: IpcMainInvokeEvent): void;
};

export function setupPetWindow({ owner, origin, preload, positionFile, restoreWindow, updateTray, validateSender }: Options) {
  const page = origin + "/pet.html";
  let win: BrowserWindow | undefined;
  let settings: DesktopPetSettings | undefined;
  let position: Point | undefined;
  let grab: { cursor: Point; start: Point; moved: boolean } | undefined;
  let menuOpen = false;
  let ready = false;
  let hovered = false;
  let forcedSleep = false;
  let screenLocked = false;
  let appLocked = false;
  let systemReducedMotion = false;
  let systemIdle = false;
  let awakeUntil = 0;
  let activity: KoalaActivity = "idle";
  let revision = 0;
  let previousView = "";
  let petUntil = 0;
  let petTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setInterval> | undefined;
  let actTimer: ReturnType<typeof setInterval> | undefined;
  let act: PetAct | undefined;
  let nextActAt = 0;
  let repertoire = Math.floor(Math.random() * actNames.length);
  const manualVariants = new Map<PetActName, number>();
  try { position = parsePetPosition(JSON.parse(readFileSync(positionFile, "utf8"))); } catch { /* first run */ }

  function view(): PetView {
    const now = Date.now();
    const ringing = activity === "ringing" || activity === "calling";
    const idle = activity === "sleep" || (systemIdle && activity === "idle");
    const sleeping = screenLocked || appLocked || (!ringing && (forcedSleep || (idle && now >= awakeUntil)));
    const petting = now < petUntil && !sleeping && !ringing && activity !== "speaking" && activity !== "listening";
    return {
      activity: sleeping ? "sleep" : petting ? "happy" : activity === "sleep" ? "idle" : activity,
      revision, held: Boolean(grab?.moved) && !screenLocked && !appLocked,
      reduceMotion: settings?.reduceMotion ?? false, label: mt("koala.petLabel"), act,
    };
  }

  function send() {
    if (!ready || !win || win.isDestroyed()) return;
    const next = view();
    if (act && (next.activity !== "idle" || grab || menuOpen || next.reduceMotion || systemReducedMotion)) {
      stopAct();
      next.act = undefined;
    }
    const key = JSON.stringify(next);
    if (key === previousView || !win || win.isDestroyed()) return;
    previousView = key;
    win.webContents.send("pet:view", next);
  }

  function stopIdleTimer() {
    clearInterval(idleTimer);
    idleTimer = undefined;
  }

  function startIdleTimer() {
    stopIdleTimer();
    if (!win || win.isDestroyed() || screenLocked || !win.isVisible()) return;
    idleTimer = setInterval(refreshIdle, 2000);
  }

  function refreshIdle() {
    systemIdle = screenLocked || powerMonitor.getSystemIdleTime() >= idleSeconds;
    send();
    const now = performance.now();
    if (!canAct()) nextActAt = now + 18_000 + Math.random() * 15_000;
    else if (!act && now >= nextActAt) {
      const index = repertoire++;
      startAct(actNames[index % actNames.length]!, (Math.floor(index / actNames.length) % 3) as PetAct["variant"]);
    }
  }

  function canAct() {
    const state = view();
    return ready && win?.isVisible() && !grab && !menuOpen && !state.reduceMotion && !systemReducedMotion && state.activity === "idle";
  }

  function stopAct() {
    clearInterval(actTimer);
    actTimer = undefined;
    act = undefined;
    nextActAt = performance.now() + 18_000 + Math.random() * 15_000;
  }

  function startAct(name: PetActName, variant: PetAct["variant"]) {
    if (!win || !canAct()) return;
    const popup = win;
    stopAct();
    const bounds = popup.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const trip = planPetTrip(bounds, area, { name, variant });
    const spec = catalog[name];
    act = { name, variant, facing: spec.travel ? trip.facing : 1, traveling: spec.travel && trip.canTravel };
    const started = performance.now();
    let previous = { x: bounds.x, y: bounds.y };
    send();
    actTimer = setInterval(() => {
      if (!act || popup.isDestroyed()) return stopAct();
      const ratio = Math.min(1, (performance.now() - started) / spec.duration);
      if (act.traveling) {
        const point = trip.point(ratio);
        if (previous.x !== point.x || previous.y !== point.y) {
          popup.setPosition(point.x, point.y);
          previous = point;
        }
      }
      if (ratio === 1) {
        stopAct();
        send();
      }
    }, act.traveling ? 16 : 80);
  }

  function layout(target?: Point, cursor?: Point) {
    if (!win || win.isDestroyed() || !settings) return;
    const edge = sizes[settings.size];
    const size = { width: edge, height: edge };
    const from = target ?? position;
    const display = cursor ? screen.getDisplayNearestPoint(cursor) : from
      ? screen.getDisplayMatching({ ...from, ...size }) : screen.getDisplayMatching(owner.getBounds());
    const area = display.workArea;
    const desired = from ?? { x: area.x + area.width - edge - 16, y: area.y + area.height - edge - 12 };
    win.setBounds({ ...clampPetPosition(desired, area, size), ...size });
  }

  function updateHit() {
    if (!win || win.isDestroyed()) return;
    if (testBackground || (!hovered && !grab && !menuOpen) || screenLocked) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  }

  function savePosition() {
    if (!win || win.isDestroyed()) return;
    const { x, y } = win.getBounds();
    position = { x, y };
    const tmp = `${positionFile}.${process.pid}.part`;
    try {
      writeFileSync(tmp, JSON.stringify(position), { mode: 0o600, flush: true });
      renameSync(tmp, positionFile);
    } catch { /* keep the in-memory position for this session */ }
  }

  function applyWindowLevel(popup: BrowserWindow, config: DesktopPetSettings) {
    popup.setAlwaysOnTop(config.alwaysOnTop, config.level);
    if (process.platform === "win32" && config.alwaysOnTop && config.level === "floating" && !popup.isAlwaysOnTop()) {
      // Placing a floating window behind a non-topmost taskbar can drop it out of the topmost band.
      // The pet is already clamped to the display's work area.
      popup.setAlwaysOnTop(true, "pop-up-menu");
    }
  }

  function open() {
    if (win) return;
    const popup = new BrowserWindow({
      show: false, transparent: true, backgroundColor: "#00000000", frame: false, skipTaskbar: true,
      hasShadow: false, focusable: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      alwaysOnTop: settings?.alwaysOnTop ?? false, acceptFirstMouse: true,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win = popup;
    popup.setMenu(null);
    popup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    popup.webContents.on("will-navigate", (event) => event.preventDefault());
    popup.webContents.on("will-attach-webview", (event) => event.preventDefault());
    popup.once("ready-to-show", () => {
      if (testBackground) popup.show();
      else popup.showInactive();
      if (settings) applyWindowLevel(popup, settings);
      updateHit();
      startIdleTimer();
    });
    popup.on("show", startIdleTimer);
    popup.on("hide", stopIdleTimer);
    popup.once("closed", () => {
      if (win !== popup) return;
      win = undefined;
      ready = hovered = menuOpen = false;
      grab = undefined;
      stopAct();
      stopIdleTimer();
      previousView = "";
      clearTimeout(petTimer);
      petUntil = 0;
    });
    layout();
    updateHit();
    refreshIdle();
    void popup.loadURL(page).catch(() => { if (!popup.isDestroyed()) popup.destroy(); });
  }

  function configure(next: DesktopPetSettings) {
    const previous = settings;
    settings = next;
    if (next.enabled) {
      open();
      if (win && previous?.size !== next.size) {
        stopAct();
        layout();
      }
      if (win) applyWindowLevel(win, next);
      send();
    } else {
      win?.destroy();
      forcedSleep = false;
    }
    if (previous?.enabled !== next.enabled) updateTray();
  }

  function toggle() {
    if (!settings || owner.isDestroyed() || appLocked) return;
    configure({ ...settings, enabled: !settings.enabled });
    owner.webContents.send("pet:enabled", settings.enabled);
  }

  function validateOverlay(event: IpcMainInvokeEvent) {
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        event.senderFrame?.parent !== null || event.senderFrame.url !== page) throw new Error("Invalid platform request");
    return win;
  }

  ipcMain.handle("platform:configure-desktop-pet", (event, raw: unknown) => {
    validateSender(event);
    const next = parseDesktopPetSettings(raw);
    if (!next) throw new Error("Invalid desktop pet settings");
    configure(next);
  });
  ipcMain.handle("platform:koala-activity", (event, next: unknown, locked: unknown) => {
    validateSender(event);
    if (!isKoalaActivity(next) || typeof locked !== "boolean" || (locked && next !== "sleep")) throw new Error("Invalid koala activity");
    if (activity === next && appLocked === locked) return;
    activity = next;
    if (next !== "idle") stopAct();
    const lockChanged = appLocked !== locked;
    appLocked = locked;
    if (lockChanged) updateTray();
    send();
  });
  ipcMain.handle("pet:ready", (event, reduced: unknown) => {
    validateOverlay(event);
    if (typeof reduced !== "boolean") throw new Error("Invalid pet motion setting");
    systemReducedMotion = reduced;
    stopAct();
    ready = true;
    return view();
  });
  ipcMain.handle("pet:motion", (event, reduced: unknown) => {
    validateOverlay(event);
    if (typeof reduced !== "boolean") throw new Error("Invalid pet motion setting");
    systemReducedMotion = reduced;
    stopAct();
    send();
  });
  ipcMain.handle("pet:hover", (event, hit: unknown) => {
    validateOverlay(event);
    if (typeof hit !== "boolean") throw new Error("Invalid pet hover");
    hovered = hit;
    updateHit();
  });
  ipcMain.handle("pet:command", (event, command: unknown) => {
    const popup = validateOverlay(event);
    if (typeof command !== "string" || !commands.has(command)) throw new Error("Invalid pet command");
    if (screenLocked) return;
    if (command === "grab") {
      if (!hovered || grab) return;
      stopAct();
      const { x, y } = popup.getBounds();
      grab = { cursor: screen.getCursorScreenPoint(), start: { x, y }, moved: false };
      send();
    } else if (command === "move" && grab) {
      const cursor = screen.getCursorScreenPoint();
      const dx = cursor.x - grab.cursor.x;
      const dy = cursor.y - grab.cursor.y;
      if (!grab.moved && Math.hypot(dx, dy) < 5) return;
      grab.moved = true;
      layout({ x: grab.start.x + dx, y: grab.start.y + dy }, cursor);
      send();
    } else if (command === "release" || command === "cancel") {
      if (grab?.moved) savePosition();
      grab = undefined;
      send();
    } else if (command === "pet" && !grab) {
      if (appLocked) return;
      forcedSleep = false;
      awakeUntil = Date.now() + idleSeconds * 1000;
      petUntil = Date.now() + 1750;
      revision++;
      send();
      clearTimeout(petTimer);
      petTimer = setTimeout(send, 1760);
    } else if (command === "open") restoreWindow();
    else if (command === "menu" && !menuOpen && !grab) {
      const canChooseAct = canAct();
      const sleeping = view().activity === "sleep";
      menuOpen = true;
      stopAct();
      send();
      Menu.buildFromTemplate([
        { label: mt(sleeping ? "desktop.petWake" : "desktop.petSleep"), enabled: !appLocked, click: () => {
          forcedSleep = !sleeping;
          if (sleeping) awakeUntil = Date.now() + idleSeconds * 1000;
          send();
        } },
        { label: mt("desktop.petActs"), enabled: canChooseAct, submenu: actNames.map((name) => ({
          label: mt(`desktop.petAct_${name}`),
          click: () => {
            menuOpen = false;
            const variant = ((manualVariants.get(name) ?? 2) + 1) % 3 as PetAct["variant"];
            manualVariants.set(name, variant);
            startAct(name, variant);
          },
        })) },
        { label: mt("desktop.trayOpen"), click: restoreWindow },
        { label: mt("desktop.petHide"), enabled: !appLocked, click: toggle },
      ]).popup({ window: popup, callback: () => { menuOpen = false; hovered = false; updateHit(); } });
    }
    updateHit();
  });

  const relayout = () => { if (!grab) { stopAct(); layout(); send(); } };
  const lock = () => { screenLocked = true; stopIdleTimer(); grab = undefined; hovered = false; updateHit(); send(); };
  const unlock = () => { screenLocked = false; refreshIdle(); startIdleTimer(); updateHit(); };
  const suspend = () => { activity = "sleep"; appLocked = true; petUntil = 0; send(); updateTray(); };
  screen.on("display-added", relayout);
  screen.on("display-removed", relayout);
  screen.on("display-metrics-changed", relayout);
  powerMonitor.on("lock-screen", lock);
  powerMonitor.on("unlock-screen", unlock);
  owner.webContents.on("render-process-gone", suspend);
  owner.once("closed", () => {
    win?.destroy();
    screen.off("display-added", relayout);
    screen.off("display-removed", relayout);
    screen.off("display-metrics-changed", relayout);
    powerMonitor.off("lock-screen", lock);
    powerMonitor.off("unlock-screen", unlock);
  });
  return {
    toggle,
    enabled: () => settings?.enabled ?? false,
    available: () => settings !== undefined && !appLocked,
    refresh: send,
    suspend,
    reset() {
      settings = undefined;
      activity = "idle";
      forcedSleep = appLocked = false;
      awakeUntil = 0;
      win?.destroy();
      updateTray();
    },
  };
}
