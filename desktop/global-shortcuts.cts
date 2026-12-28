import { app, BrowserWindow, globalShortcut, ipcMain, type IpcMainInvokeEvent } from "electron";
import { testBackground } from "./test-background.cjs";

/**
 * System-wide shortcuts: bring KoalaChat forward at the last unread mention, or answer that mention
 * from a small window without switching to the app. The reply window only ever sees the one excerpt
 * the main window hands over; sending stays with the main window and its encryption.
 */

export type GlobalCommandName =
  | "focus-mention"
  | "reply-mention"
  | "toggle-mute"
  | "toggle-deafen"
  | "toggle-overlay"
  | "toggle-camera"
  | "toggle-screen-share"
  | "hangup"
  | "ptt-toggle";

export type GlobalShortcutMap = {
  focus?: string;
  reply?: string;
  toggleMute?: string;
  toggleDeafen?: string;
  toggleOverlay?: string;
  toggleCamera?: string;
  toggleScreenShare?: string;
  hangup?: string;
  pttToggle?: string;
};

type Options = {
  window: BrowserWindow;
  restoreWindow(): void;
  validateSender(event: IpcMainInvokeEvent, allowLocked?: boolean): void;
  isLocked(): boolean;
  origin: string;
  preload: string;
  onOverlayToggle?(): void;
};

type Context = {
  roomId: string; accountId?: string; eventId: string; threadRootId?: string;
  title: string; excerpt: string; placeholder: string; send: string; close: string; failed: string;
};

const accelerator = /^Mod\+(?:Alt\+)?(?:Shift\+)?[A-Z0-9]$/u;
const textLimit = 16_000;

function parseContext(value: unknown): Context | undefined {
  if (!value || typeof value !== "object") return;
  const input = value as Record<string, unknown>;
  const field = (key: string, max: number) => typeof input[key] === "string" ? (input[key] as string).slice(0, max) : "";
  const context: Context = {
    roomId: field("roomId", 256), accountId: field("accountId", 256) || undefined, eventId: field("eventId", 256),
    threadRootId: field("threadRootId", 256) || undefined, title: field("title", 160), excerpt: field("excerpt", 400),
    placeholder: field("placeholder", 80), send: field("send", 40), close: field("close", 40), failed: field("failed", 160),
  };
  return context.roomId && context.eventId ? context : undefined;
}

export function setupGlobalShortcuts({ window, restoreWindow, validateSender, isLocked, origin, preload, onOverlayToggle }: Options) {
  const allowed = !process.env.KOALA_LAB_PROFILE || process.env.KOALA_TEST_GLOBAL_SHORTCUTS === "1";
  const page = origin + "/quick-reply.html";
  const bindings = [
    ["focus", "focus-mention"],
    ["reply", "reply-mention"],
    ["toggleMute", "toggle-mute"],
    ["toggleDeafen", "toggle-deafen"],
    ["toggleOverlay", "toggle-overlay"],
    ["toggleCamera", "toggle-camera"],
    ["toggleScreenShare", "toggle-screen-share"],
    ["hangup", "hangup"],
    ["pttToggle", "ptt-toggle"],
  ] as const;
  let registered = "";
  let result: Record<keyof GlobalShortcutMap, boolean> = {
    focus: true, reply: true, toggleMute: true, toggleDeafen: true, toggleOverlay: true,
    toggleCamera: true, toggleScreenShare: true, hangup: true, pttToggle: true,
  };
  let popup: BrowserWindow | undefined;
  let context: Context | undefined;
  let pending: ((sent: boolean) => void) | undefined;

  const command = (name: GlobalCommandName) => {
    if (window.isDestroyed()) return;
    // A locked profile only comes forward; nothing about its chats or overlay is changed elsewhere.
    if (isLocked()) return restoreWindow();
    if (name === "toggle-overlay" && onOverlayToggle) {
      onOverlayToggle();
      return;
    }
    if (name === "focus-mention") restoreWindow();
    window.webContents.send("global:command", name);
  };

  const closePopup = () => {
    pending?.(false);
    pending = undefined;
    context = undefined;
    if (popup && !popup.isDestroyed()) popup.destroy();
    popup = undefined;
  };

  const openPopup = () => {
    if (popup && !popup.isDestroyed()) popup.destroy();
    popup = new BrowserWindow({
      width: 440, height: 250, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      alwaysOnTop: true, skipTaskbar: true, title: "KoalaChat", autoHideMenuBar: true, backgroundColor: "#14151e",
      show: false,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const current = popup;
    current.setMenu(null);
    current.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    current.webContents.on("will-navigate", (event) => event.preventDefault());
    current.webContents.on("will-attach-webview", (event) => event.preventDefault());
    current.once("ready-to-show", () => { current.show(); current.focus(); });
    current.on("closed", () => { if (popup === current) closePopup(); });
    void current.loadURL(page);
  };

  const validatePopup = (event: IpcMainInvokeEvent) => {
    if (!popup || event.sender !== popup.webContents || event.senderFrame?.parent !== null ||
        event.senderFrame?.url !== page || isLocked()) {
      throw new Error("Invalid platform request");
    }
  };

  ipcMain.handle("global:set", (event, value: unknown) => {
    validateSender(event, true);
    const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    const key = JSON.stringify(bindings.map(([name]) => input[name] ?? ""));
    if (!allowed || key === registered) return result;
    registered = key;
    globalShortcut.unregisterAll();
    result = {
      focus: true, reply: true, toggleMute: true, toggleDeafen: true, toggleOverlay: true,
      toggleCamera: true, toggleScreenShare: true, hangup: true, pttToggle: true,
    };
    for (const [name, action] of bindings) {
      const combo = input[name];
      if (typeof combo !== "string" || !accelerator.test(combo)) continue;
      try { result[name] = testBackground || globalShortcut.register(combo.replace("Mod", "CommandOrControl"), () => command(action)); }
      catch { result[name] = false; }
    }
    return result;
  });
  ipcMain.handle("global:reply-context", (event, value: unknown) => {
    validateSender(event);
    context = parseContext(value);
    if (context) openPopup();
    else restoreWindow();
  });
  ipcMain.handle("global:reply-result", (event, sent: unknown) => {
    validateSender(event);
    pending?.(sent === true);
    pending = undefined;
  });
  ipcMain.handle("quick:context", (event) => { validatePopup(event); return context; });
  ipcMain.handle("quick:close", (event) => { validatePopup(event); closePopup(); });
  ipcMain.handle("quick:send", async (event, text: unknown) => {
    validatePopup(event);
    if (!context || pending || typeof text !== "string" || !text.trim() || text.length > textLimit) return false;
    const { roomId, accountId, eventId, threadRootId } = context;
    const sent = await new Promise<boolean>((done) => {
      const timer = setTimeout(() => { pending = undefined; done(false); }, 30_000);
      pending = (ok) => { clearTimeout(timer); done(ok); };
      window.webContents.send("global:reply-submit", { roomId, accountId, eventId, threadRootId, text: text.trim() });
    });
    if (sent) setImmediate(closePopup);
    return sent;
  });

  if (!allowed) return { closePopup };
  if (process.env.KOALA_LAB_PROFILE) app.on("koala:test-shortcut" as never, ((name: GlobalCommandName) => command(name)) as never);
  window.on("closed", closePopup);
  app.on("will-quit", () => globalShortcut.unregisterAll());
  return { closePopup };
}
