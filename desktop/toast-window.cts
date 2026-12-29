import { BrowserWindow, ipcMain, powerMonitor, screen, type IpcMainInvokeEvent } from "electron";
import { parseToastConfig, toastGap, toastMargin, toastPosition, type ToastConfig } from "./toast-placement.cjs";

type Options = {
  window: BrowserWindow;
  restoreWindow(): void;
  origin: string;
  preload: string;
  /** Where the toasts go; the owner can change corner, monitor and lifetime while the app runs. */
  config?: unknown;
};

export type ToastPayload = {
  title: string;
  body: string;
  roomId?: string;
  /** "update" opens the update section instead of a chat. */
  kind?: "message" | "update";
  avatar?: string;
  initials?: string;
};

const toastWidth = 360;
const toastHeight = 92;
const gutter = toastMargin;
const maxToasts = 3;
/** Destroy the hidden renderer after a quiet minute so idle apps spend 0 MB on toasts. */
const idleDestroyMs = 60_000;

type Item = {
  id: number;
  payload: ToastPayload;
  timer?: ReturnType<typeof setTimeout>;
};

/**
 * Custom frameless desktop toasts rendered in a single reused BrowserWindow so bursts never spin
 * up multiple Chromium renderer processes. The window resizes to the exact visible stack height
 * (zero transparent dead zone) and destroys itself after an idle timeout.
 */
export function setupToastWindow({ window, restoreWindow, origin, preload, config }: Options) {
  const page = origin + "/toast.html";
  let settings: ToastConfig = parseToastConfig(config);
  const items: Item[] = [];
  let nextId = 1;
  let host: BrowserWindow | undefined;
  let ready = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let screenLocked = false;

  const anchor = () => (window.isDestroyed() ? undefined : window);

  const displayFor = () => {
    if (settings.display === "cursor") return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    if (settings.display === "window") {
      const source = anchor();
      return source ? screen.getDisplayMatching(source.getBounds()) : screen.getPrimaryDisplay();
    }
    if (/^\d{1,20}$/u.test(settings.display)) {
      const chosen = screen.getAllDisplays().find((display) => String(display.id) === settings.display);
      if (chosen) return chosen;
    }
    return screen.getPrimaryDisplay();
  };

  const stackHeight = (count: number) => count * toastHeight + Math.max(0, count - 1) * toastGap;

  const cancelIdleDestroy = () => {
    if (!idleTimer) return;
    clearTimeout(idleTimer);
    idleTimer = undefined;
  };

  const destroyHost = () => {
    cancelIdleDestroy();
    ready = false;
    const old = host;
    host = undefined;
    if (old && !old.isDestroyed()) old.destroy();
  };

  const scheduleIdleDestroy = () => {
    cancelIdleDestroy();
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      if (!items.length) destroyHost();
    }, idleDestroyMs);
  };

  /** Sizes and anchors the single stack window strictly around the visible toasts. */
  const layout = () => {
    if (!host || host.isDestroyed() || !items.length) return;
    const { workArea } = displayFor();
    const size = { width: toastWidth, height: stackHeight(items.length) };
    const { x, y } = toastPosition(workArea, size, settings.corner, 0, gutter, toastGap);
    host.setBounds({ x, y, width: size.width, height: size.height });
  };

  const sync = () => {
    if (!host || host.isDestroyed() || !ready) return;
    if (!items.length || screenLocked) {
      host.webContents.send("toast:data", { corner: settings.corner, items: [] });
      if (host.isVisible()) host.hide();
      scheduleIdleDestroy();
      return;
    }
    cancelIdleDestroy();
    layout();
    host.webContents.send("toast:data", {
      corner: settings.corner,
      items: items.map((item) => ({ id: item.id, ...item.payload })),
    });
    if (!host.isVisible()) host.showInactive();
  };

  const clearItemTimer = (item: Item) => {
    if (!item.timer) return;
    clearTimeout(item.timer);
    item.timer = undefined;
  };

  const remove = (item: Item) => {
    clearItemTimer(item);
    const index = items.indexOf(item);
    if (index >= 0) items.splice(index, 1);
    sync();
  };

  const removeById = (id: number) => {
    const item = items.find((entry) => entry.id === id);
    if (item) remove(item);
    return item;
  };

  const close = () => {
    for (const item of items) clearItemTimer(item);
    items.length = 0;
    destroyHost();
  };

  const ensureHost = () => {
    if (host && !host.isDestroyed()) return host;
    ready = false;
    const win = new BrowserWindow({
      width: toastWidth, height: toastHeight, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, frame: false,
      transparent: true, hasShadow: false, show: false, backgroundColor: "#00000000",
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    host = win;
    win.setMenu(null);
    // Above full-screen games and other always-on-top windows, otherwise a toast is worthless there.
    win.setAlwaysOnTop(true, "screen-saver");
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.on("will-attach-webview", (event) => event.preventDefault());
    win.once("ready-to-show", () => {
      if (host !== win || win.isDestroyed()) return;
      ready = true;
      sync();
    });
    win.on("closed", () => {
      if (host !== win) return;
      host = undefined;
      ready = false;
      cancelIdleDestroy();
    });
    void win.loadURL(page).catch(() => { if (!win.isDestroyed()) win.destroy(); });
    return win;
  };

  const show = (payload: ToastPayload) => {
    if (screenLocked) return;
    const clean: ToastPayload = {
      title: String(payload.title ?? "").slice(0, 120),
      body: String(payload.body ?? "").slice(0, 280),
      roomId: typeof payload.roomId === "string" && payload.roomId.length > 0 && payload.roomId.length <= 256
        ? payload.roomId : undefined,
      kind: payload.kind === "update" ? "update" : "message",
      ...(typeof payload.avatar === "string" ? { avatar: payload.avatar } : {}),
      ...(typeof payload.initials === "string" ? { initials: payload.initials } : {}),
    };
    // A full stack drops its oldest toast; keeping the newest is what people look at.
    while (items.length >= maxToasts) {
      const oldest = items.shift();
      if (oldest) clearItemTimer(oldest);
    }
    const item: Item = { id: nextId++, payload: clean };
    item.timer = setTimeout(() => remove(item), settings.durationMs);
    items.push(item);
    cancelIdleDestroy();
    ensureHost();
    sync();
  };

  const validateToast = (event: IpcMainInvokeEvent) => {
    if (!host || host.isDestroyed() || event.sender !== host.webContents ||
        event.senderFrame?.parent !== null || event.senderFrame?.url !== page) {
      throw new Error("Invalid platform request");
    }
  };

  ipcMain.handle("toast:open", (event, rawId: unknown) => {
    validateToast(event);
    if (typeof rawId !== "number" || !Number.isInteger(rawId)) return;
    const item = removeById(rawId);
    if (!item) return;
    const payload = item.payload;
    restoreWindow();
    if (window.isDestroyed()) return;
    if (payload.kind === "update") {
      window.webContents.send("notification:open-update");
      return;
    }
    // Always use the server-stored roomId rather than trusting the renderer.
    if (payload.roomId) {
      window.webContents.send("notification:open-room", payload.roomId);
    }
  });
  ipcMain.handle("toast:dismiss", (event, rawId: unknown) => {
    validateToast(event);
    if (typeof rawId !== "number" || !Number.isInteger(rawId)) return;
    removeById(rawId);
  });

  // A toast keeps its own place: moving or resizing the main window only matters for "follow window".
  const relayoutOnMove = () => { if (settings.display === "window") layout(); };
  const onLockScreen = () => { screenLocked = true; close(); };
  const onUnlockScreen = () => { screenLocked = false; };
  window.on("move", relayoutOnMove);
  window.on("resize", relayoutOnMove);
  powerMonitor.on("lock-screen", onLockScreen);
  powerMonitor.on("unlock-screen", onUnlockScreen);
  window.once("closed", () => {
    window.off("move", relayoutOnMove);
    window.off("resize", relayoutOnMove);
    powerMonitor.off("lock-screen", onLockScreen);
    powerMonitor.off("unlock-screen", onUnlockScreen);
    close();
  });

  return {
    show,
    close,
    config: () => settings,
    setConfig(next: unknown) {
      settings = parseToastConfig(next);
      sync();
    },
    count: () => items.length,
  };
}
