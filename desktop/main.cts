import { app, BrowserWindow, clipboard, dialog, ipcMain, protocol, safeStorage, session, shell, type IpcMainInvokeEvent } from "electron";
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { types } from "node:util";

const origin = "koala://app";
const entry = origin + "/index.html";
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
};
const csp = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
  "img-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

protocol.registerSchemesAsPrivileged([{ scheme: "koala", privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }]);

// Automated lab devices use independent Chromium and safeStorage state directories.
if (process.env.KOALA_LAB_PROFILE) {
  if (process.platform === "linux") {
    // Playwright's Electron loader selects the basic password store before app startup.
    app.commandLine.removeSwitch("password-store");
    app.commandLine.appendSwitch("password-store", "gnome-libsecret");
  }
  const profile = resolve(process.env.KOALA_LAB_PROFILE);
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath("userData", profile);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(open);
}

async function open() {
  const assets = resolve(__dirname, "../dist");
  protocol.handle("koala", async (request) => {
    const url = new URL(request.url);
    if (url.host !== "app" || request.method !== "GET") return new Response(null, { status: 403 });
    try {
      const file = resolve(assets, "." + decodeURIComponent(url.pathname));
      const type = mime[extname(file)];
      if (!type || !file.startsWith(assets + sep)) return new Response(null, { status: 404 });
      return new Response(await readFile(file), { headers: {
        "Content-Type": type, "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff",
      } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  const window = new BrowserWindow({
    width: 1120, height: 760, minWidth: 720, minHeight: 540, backgroundColor: "#14151e",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"), sandbox: true,
      contextIsolation: true, nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  const vault = join(app.getPath("userData"), "vault");
  mkdirSync(vault, { recursive: true, mode: 0o700 });
  const attachmentVault = join(vault, "attachments");
  mkdirSync(attachmentVault, { recursive: true, mode: 0o700 });
  function validateSender(event: IpcMainInvokeEvent) {
    if (event.sender !== window.webContents || event.senderFrame?.parent !== null ||
        event.senderFrame?.url !== entry) throw new Error("Invalid platform request");
  }
  function requireSecureStorage() {
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
      throw new Error("Secure platform storage is unavailable");
    }
  }
  function writeSecure(target: string, value: string) {
    writeFileSync(target + ".tmp", safeStorage.encryptString(value), { mode: 0o600, flush: true });
    renameSync(target + ".tmp", target);
  }
  function attachmentPath(event: IpcMainInvokeEvent, scope: unknown, id: unknown) {
    validateSender(event);
    if (typeof scope !== "string" || !/^state-[a-f0-9]{64}$/.test(scope) ||
        typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
      throw new Error("Invalid attachment reference");
    }
    requireSecureStorage();
    return join(attachmentVault, scope + "-" + id);
  }
  ipcMain.handle("attachment:store", (event, scope: unknown, id: unknown, bytes: unknown) => {
    const path = attachmentPath(event, scope, id);
    if (!types.isUint8Array(bytes) || !bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) {
      throw new Error("Invalid attachment data");
    }
    writeSecure(path, Buffer.from(bytes).toString("base64"));
  });
  ipcMain.handle("attachment:read", (event, scope: unknown, id: unknown) =>
    new Uint8Array(Buffer.from(safeStorage.decryptString(readFileSync(attachmentPath(event, scope, id))), "base64")));
  ipcMain.handle("attachment:discard", (event, scope: unknown, id: unknown) => {
    try { unlinkSync(attachmentPath(event, scope, id)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  });
  ipcMain.handle("platform:copy", (event, value: unknown) => {
    validateSender(event);
    if (typeof value !== "string" || Buffer.byteLength(value) > 5 * 1024 * 1024) {
      throw new Error("Invalid clipboard value");
    }
    clipboard.writeText(value);
  });
  ipcMain.handle("platform:open-link", async (event, value: unknown) => {
    validateSender(event);
    if (typeof value !== "string" || value.length > 8192) throw new Error("Invalid external URL");
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("Invalid external URL");
    }
    await shell.openExternal(url.href);
  });
  ipcMain.handle("platform:download", async (event, name: unknown, bytes: unknown) => {
    validateSender(event);
    if (typeof name !== "string" || !types.isUint8Array(bytes) || bytes.byteLength > 5 * 1024 * 1024) {
      throw new Error("Invalid download");
    }
    const sanitized = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 180).replace(/^[. ]+|[. ]+$/g, "");
    const filename = !sanitized || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(sanitized)
      ? "KoalaChat-Anhang" : sanitized;
    const target = await dialog.showSaveDialog(window, {
      defaultPath: join(app.getPath("downloads"), filename),
    });
    if (!target.canceled && target.filePath) await writeFile(target.filePath, bytes);
  });
  for (const action of ["load", "save"]) {
    ipcMain.handle("vault:" + action, (event, key: unknown, value: unknown) => {
      validateSender(event);
      if (typeof key !== "string" ||
          !/^(session|(?:state|cache|drafts)-[a-f0-9]{64})$/.test(key)) throw new Error("Invalid vault request");
      requireSecureStorage();
      const target = join(vault, key);
      if (action === "load") {
        try {
          return safeStorage.decryptString(readFileSync(target));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw new Error("Could not read the secure vault");
        }
      }
      if (typeof value !== "string" || Buffer.byteLength(value) > 8 * 1024 * 1024) {
        throw new Error("Invalid vault value");
      }
      writeSecure(target, value);
    });
  }
  ipcMain.handle("vault:forget-session", (event) => {
    validateSender(event);
    try {
      unlinkSync(join(vault, "session"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    setImmediate(() => { void window.loadURL(entry); });
  });
  app.on("second-instance", () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  await window.loadURL(entry);
}

app.on("window-all-closed", () => app.quit());
