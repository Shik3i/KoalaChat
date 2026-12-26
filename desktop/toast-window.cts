import { BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent } from "electron";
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

type Item = {
  win: BrowserWindow;
  ready: boolean;
  payload?: ToastPayload;
  queued?: ToastPayload;
  timer?: ReturnType<typeof setTimeout>;
};

/**
 * Custom frameless desktop toasts, one window per message, stacked away from the chosen corner of
 * the chosen monitor. They work independently of OS notification settings (Focus Assist and the
 * Windows notification switch would otherwise swallow everything).
 */
export function setupToastWindow({ window, restoreWindow, origin, preload, config }: Options) {
  const page = origin + "/toast.html";
  let settings: ToastConfig = parseToastConfig(config);
  const items: Item[] = [];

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

  /** Places every visible toast again, so the stack follows the corner after a config change. */
  const layout = () => {
    if (!items.length) return;
    const { workArea } = displayFor();
    const size = { width: toastWidth, height: toastHeight };
    items.forEach((item, slot) => {
      if (item.win.isDestroyed()) return;
      const { x, y } = toastPosition(workArea, size, settings.corner, slot, gutter, toastGap);
      item.win.setBounds({ x, y, width: size.width, height: size.height });
    });
  };

  const remove = (item: Item) => {
    clearTimeout(item.timer);
    item.timer = undefined;
    const index = items.indexOf(item);
    if (index >= 0) items.splice(index, 1);
    if (!item.win.isDestroyed()) item.win.destroy();
    layout();
  };

  const close = () => {
    for (const item of [...items]) remove(item);
  };

  const arm = (item: Item) => {
    clearTimeout(item.timer);
    item.timer = setTimeout(() => remove(item), settings.durationMs);
  };

  const deliver = (item: Item, payload: ToastPayload) => {
    if (item.win.isDestroyed()) return;
    item.payload = payload;
    layout();
    item.win.webContents.send("toast:data", payload);
    if (!item.win.isVisible()) item.win.showInactive();
    arm(item);
  };

  const open = (payload: ToastPayload) => {
    // A full stack drops its oldest toast; keeping the newest is what people look at.
    while (items.length >= maxToasts) remove(items[0]!);
    const win = new BrowserWindow({
      width: toastWidth, height: toastHeight, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, frame: false,
      transparent: true, hasShadow: false, show: false, backgroundColor: "#00000000",
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.setMenu(null);
    // Above full-screen games and other always-on-top windows, otherwise a toast is worthless there.
    win.setAlwaysOnTop(true, "screen-saver");
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.on("will-attach-webview", (event) => event.preventDefault());
    const item: Item = { win, ready: false, queued: payload };
    items.push(item);
    win.once("ready-to-show", () => {
      if (win.isDestroyed()) return;
      item.ready = true;
      const queued = item.queued;
      item.queued = undefined;
      if (queued) deliver(item, queued);
    });
    win.on("closed", () => {
      const index = items.indexOf(item);
      if (index >= 0) items.splice(index, 1);
      layout();
    });
    void win.loadURL(page);
    return item;
  };

  const show = (payload: ToastPayload) => {
    const clean: ToastPayload = {
      title: String(payload.title ?? "").slice(0, 120),
      body: String(payload.body ?? "").slice(0, 280),
      roomId: typeof payload.roomId === "string" && payload.roomId.length > 0 && payload.roomId.length <= 256
        ? payload.roomId : undefined,
      kind: payload.kind === "update" ? "update" : "message",
      ...(typeof payload.avatar === "string" ? { avatar: payload.avatar } : {}),
      ...(typeof payload.initials === "string" ? { initials: payload.initials } : {}),
    };
    open(clean);
  };

  const itemFor = (event: IpcMainInvokeEvent) => items.find((item) => !item.win.isDestroyed() && event.sender === item.win.webContents);

  const validateToast = (event: IpcMainInvokeEvent) => {
    const item = itemFor(event);
    if (!item || event.senderFrame?.parent !== null || event.senderFrame?.url !== page) {
      throw new Error("Invalid platform request");
    }
    return item;
  };

  ipcMain.handle("toast:open", (event, roomId: unknown) => {
    const item = validateToast(event);
    const payload = item.payload;
    remove(item);
    restoreWindow();
    if (window.isDestroyed()) return;
    if (payload?.kind === "update") {
      window.webContents.send("notification:open-update");
      return;
    }
    if (typeof roomId === "string" && roomId.length > 0 && roomId.length <= 256) {
      window.webContents.send("notification:open-room", roomId);
    }
  });
  ipcMain.handle("toast:dismiss", (event) => {
    remove(validateToast(event));
  });

  // A toast keeps its own place: moving or resizing the main window only matters for "follow window".
  const relayoutOnMove = () => { if (settings.display === "window") layout(); };
  window.on("move", relayoutOnMove);
  window.on("resize", relayoutOnMove);
  window.on("closed", close);

  return {
    show,
    close,
    config: () => settings,
    setConfig(next: unknown) {
      settings = parseToastConfig(next);
      layout();
    },
    count: () => items.length,
  };
}
