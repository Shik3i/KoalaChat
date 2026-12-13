import { BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent } from "electron";

type Options = {
  window: BrowserWindow;
  restoreWindow(): void;
  origin: string;
  preload: string;
};

const toastWidth = 360;
const toastHeight = 92;
const toastMargin = 16;
const toastLifetimeMs = 6_000;

/**
 * Custom frameless desktop notification toast. Works independently of OS notification settings
 * (e.g. when Windows notifications or Focus Assist suppress native toasts).
 */
export function setupToastWindow({ window, restoreWindow, origin, preload }: Options) {
  const page = origin + "/toast.html";
  let popup: BrowserWindow | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let ready = false;
  let queued: { title: string; body: string; roomId?: string } | undefined;

  const close = () => {
    clearTimeout(hideTimer);
    hideTimer = undefined;
    queued = undefined;
    ready = false;
    if (popup && !popup.isDestroyed()) popup.destroy();
    popup = undefined;
  };

  const place = (target: BrowserWindow) => {
    const area = screen.getPrimaryDisplay().workArea;
    target.setPosition(area.x + area.width - toastWidth - toastMargin, area.y + area.height - toastHeight - toastMargin);
  };

  const deliver = (payload: { title: string; body: string; roomId?: string }) => {
    if (!popup || popup.isDestroyed()) return;
    place(popup);
    popup.webContents.send("toast:data", payload);
    if (!popup.isVisible()) popup.showInactive();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(close, toastLifetimeMs);
  };

  const show = (title: string, body: string, roomId?: string) => {
    const payload = { title: title.slice(0, 120), body: body.slice(0, 280), roomId };
    if (popup && !popup.isDestroyed() && ready) {
      deliver(payload);
      return;
    }
    queued = payload;
    if (popup && !popup.isDestroyed()) return;
    ready = false;
    popup = new BrowserWindow({
      width: toastWidth, height: toastHeight, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, frame: false,
      transparent: true, hasShadow: false, show: false,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const current = popup;
    current.setMenu(null);
    current.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    current.webContents.on("will-navigate", (event) => event.preventDefault());
    current.webContents.on("will-attach-webview", (event) => event.preventDefault());
    current.once("ready-to-show", () => {
      if (popup !== current || current.isDestroyed()) return;
      ready = true;
      if (queued) {
        const next = queued;
        queued = undefined;
        deliver(next);
      }
    });
    current.on("closed", () => { if (popup === current) close(); });
    void current.loadURL(page);
  };

  const validateToast = (event: IpcMainInvokeEvent) => {
    if (!popup || event.sender !== popup.webContents || event.senderFrame?.parent !== null ||
        event.senderFrame?.url !== page) {
      throw new Error("Invalid platform request");
    }
  };

  ipcMain.handle("toast:open", (event, roomId: unknown) => {
    validateToast(event);
    close();
    restoreWindow();
    if (typeof roomId === "string" && roomId.length > 0 && roomId.length <= 256 && !window.isDestroyed()) {
      window.webContents.send("notification:open-room", roomId);
    }
  });
  ipcMain.handle("toast:dismiss", (event) => {
    validateToast(event);
    close();
  });

  window.on("closed", close);
  return { show, close };
}
