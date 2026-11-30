import { app, BrowserWindow, clipboard, dialog, ipcMain, Notification, protocol, safeStorage, session, shell, type IpcMainInvokeEvent } from "electron";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { types } from "node:util";
import { assertSafeExternalUrl, login, parseSession, profileKeys, type Session } from "./profile.cjs";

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
  function writeSecure(target: string, value: Buffer) {
    writeFileSync(target + ".tmp", value, { mode: 0o600, flush: true });
    renameSync(target + ".tmp", target);
  }
  function readSecure(target: string) {
    requireSecureStorage();
    try {
      return safeStorage.decryptString(readFileSync(target));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new Error("Could not read the secure vault");
    }
  }
  function unlinkIfPresent(path: string) {
    try { unlinkSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  let active: { origin: string; keys: ReturnType<typeof profileKeys>; session: Session } | undefined;
  let sessionReadError: unknown;
  let loggingIn = false;
  const sessionFile = join(vault, "session");
  function activateSession(session: Session) {
    active = { session, keys: profileKeys(session), origin: new URL(session.baseUrl).origin };
  }
  try {
    const stored = readSecure(sessionFile);
    if (stored !== null) activateSession(parseSession(stored));
  } catch (error) {
    sessionReadError = error;
  }
  let closeId = 0;
  let closeRequest: { id: number; timeout: NodeJS.Timeout } | undefined;
  let closeApproved = false;
  window.on("close", (event) => {
    if (closeApproved || !active || window.webContents.isCrashed()) return;
    event.preventDefault();
    if (closeRequest) return;
    const id = ++closeId;
    const timeout = setTimeout(() => {
      closeRequest = undefined;
      if (window.isDestroyed()) return;
      window.webContents.send("drafts:close-cancelled");
      void dialog.showMessageBox(window, {
        type: "warning", message: "Die App konnte das Speichern der Entwürfe nicht bestätigen.",
      });
    }, 5000);
    closeRequest = { id, timeout };
    window.webContents.send("drafts:close-request", id);
  });
  ipcMain.handle("drafts:close-result", (event, id: unknown, saved: unknown) => {
    validateSender(event);
    if (!closeRequest || closeRequest.id !== id) return;
    clearTimeout(closeRequest.timeout);
    closeRequest = undefined;
    if (saved === true) {
      closeApproved = true;
      setImmediate(() => window.close());
    }
  });
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const target = new URL(details.url);
    const local = target.protocol === "koala:" && target.host === "app";
    const matrix = active?.origin === target.origin && ["https:", "http:"].includes(target.protocol);
    callback({ cancel: !local && !matrix });
  });
  ipcMain.handle("session:login", async (event, server: unknown, user: unknown, password: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (active || sessionReadError || loggingIn) throw new Error("A Matrix session is already active");
    loggingIn = true;
    try {
      const session = await login(server, user, password);
      validateSender(event);
      writeSecure(sessionFile, safeStorage.encryptString(JSON.stringify(session)));
      activateSession(session);
      return session;
    } finally {
      loggingIn = false;
    }
  });
  function attachmentPath(event: IpcMainInvokeEvent, scope: unknown, id: unknown) {
    validateSender(event);
    if (!active || scope !== active.keys.state ||
        typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
      throw new Error("Invalid attachment reference");
    }
    requireSecureStorage();
    return join(attachmentVault, scope + "-" + id);
  }
  ipcMain.handle("attachment:store", (event, scope: unknown, id: unknown, bytes: unknown) => {
    const path = attachmentPath(event, scope, id);
    if (!types.isUint8Array(bytes) || !bytes.byteLength || bytes.byteLength > 25 * 1024 * 1024) {
      throw new Error("Invalid attachment data");
    }
    const data = safeStorage.encryptString(Buffer.from(bytes).toString("base64"));
    const prefix = active!.keys.state + "-";
    const stored = readdirSync(attachmentVault, { withFileTypes: true })
      .filter((file) => file.isFile() && file.name.startsWith(prefix))
      .map((file) => join(attachmentVault, file.name))
      .filter((file) => file !== path && file !== path + ".tmp");
    const usage = stored.reduce((total, file) => total + statSync(file).size, data.length);
    // safeStorage protects Base64. The disk limit includes its encoding and encryption overhead.
    if (stored.length >= 64 || usage > 44 * 1024 * 1024) throw new Error("Attachment vault limit exceeded");
    writeSecure(path, data);
  });
  ipcMain.handle("attachment:read", (event, scope: unknown, id: unknown) =>
    new Uint8Array(Buffer.from(safeStorage.decryptString(readFileSync(attachmentPath(event, scope, id))), "base64")));
  ipcMain.handle("attachment:discard", (event, scope: unknown, id: unknown) => {
    unlinkIfPresent(attachmentPath(event, scope, id));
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
    if (typeof name !== "string" || !types.isUint8Array(bytes) || bytes.byteLength > 25 * 1024 * 1024) {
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
  ipcMain.handle("session:download-media", async (event, value: unknown) => {
    validateSender(event);
    if (!active || typeof value !== "string" || value.length > 8192) throw new Error("Invalid media URL");
    let current = new URL(value);
    if (current.origin !== active.origin) throw new Error("Invalid media URL");
    let response: Response | undefined;
    for (let hop = 0; hop < 4; hop++) {
      const sameOrigin = current.origin === active.origin;
      if (!sameOrigin) await assertSafeExternalUrl(current);
      const next = await fetch(current, {
        headers: sameOrigin ? { Authorization: "Bearer " + active.session.accessToken } : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      if (next.status >= 300 && next.status < 400) {
        const location = next.headers.get("location");
        void next.body?.cancel();
        if (!location || hop === 3) throw new Error("Too many media redirects");
        const resolved = new URL(location, current);
        if (resolved.origin !== active.origin) await assertSafeExternalUrl(resolved);
        current = resolved;
        continue;
      }
      response = next;
      break;
    }
    if (!response?.ok || !response.body) throw new Error("Download fehlgeschlagen.");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const limit = 25 * 1024 * 1024;
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      total += chunk.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new Error("Der Anhang überschreitet 25 MiB.");
      }
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  });
  ipcMain.handle("platform:notify", (event, title: unknown, body: unknown) => {
    validateSender(event);
    if (process.env.KOALA_LAB_PROFILE || typeof title !== "string" || typeof body !== "string" ||
        !Notification.isSupported()) return;
    const note = new Notification({ title: title.slice(0, 120), body: body.slice(0, 280) });
    note.on("click", () => {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    });
    note.show();
  });
  ipcMain.handle("platform:badge", (event, count: unknown) => {
    validateSender(event);
    if (process.env.KOALA_LAB_PROFILE || typeof count !== "number" || !Number.isFinite(count)) return;
    app.setBadgeCount(Math.max(0, Math.min(9999, Math.trunc(count))));
  });
  for (const action of ["load", "save"]) {
    ipcMain.handle("vault:" + action, (event, key: unknown, value: unknown) => {
      validateSender(event);
      if (action === "load" && key === "session") {
        if (sessionReadError) throw sessionReadError;
        return active ? JSON.stringify(active.session) : null;
      }
      if (typeof key !== "string" || !active || !Object.values(active.keys).includes(key)) {
        throw new Error("Invalid vault request");
      }
      const target = join(vault, key);
      if (action === "load") return readSecure(target);
      requireSecureStorage();
      if (typeof value !== "string" || Buffer.byteLength(value) > 8 * 1024 * 1024) {
        throw new Error("Invalid vault value");
      }
      writeSecure(target, safeStorage.encryptString(value));
    });
  }
  function forgetSession() {
    if (loggingIn) throw new Error("A Matrix login is in progress");
    unlinkIfPresent(sessionFile);
    unlinkIfPresent(sessionFile + ".tmp");
    active = undefined;
    sessionReadError = undefined;
    setImmediate(() => { void window.loadURL(entry); });
  }
  ipcMain.handle("vault:forget-session", (event) => {
    validateSender(event);
    forgetSession();
  });
  ipcMain.handle("vault:remove-profile", (event) => {
    validateSender(event);
    if (!active) throw new Error("No active Matrix profile");
    const keys = active.keys;
    for (const key of Object.values(keys)) {
      unlinkIfPresent(join(vault, key));
      unlinkIfPresent(join(vault, key + ".tmp"));
    }
    for (const name of readdirSync(attachmentVault)) {
      if (name.startsWith(keys.state + "-")) unlinkIfPresent(join(attachmentVault, name));
    }
    forgetSession();
  });
  app.on("second-instance", () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  await window.loadURL(entry);
}

app.on("window-all-closed", () => app.quit());
