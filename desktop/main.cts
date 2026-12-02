import { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, Menu, nativeImage, Notification, protocol, safeStorage, screen, session, shell, Tray, type IpcMainInvokeEvent } from "electron";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { types } from "node:util";
import { createAppIconPng, createBadgePng } from "./icon.cjs";
import {
  fetchLlmModels,
  normalizeLlmBaseUrl,
  parseStoredLlmProfiles,
  streamLlmCompletion,
  toPublicLlmProfile,
  transcribeLlmAudio,
  type LlmChatMessage,
  type StoredLlmProfile,
} from "./llm.cjs";
import { collectRedactedDiagnostics } from "./updater.cjs";
import { assertSafeExternalUrl, discoverLoginFlows, login, loginWithToken, parseSession, profileKeys, type Session } from "./profile.cjs";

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
  "media-src 'self' blob:",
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

type WindowBounds = { x?: number; y?: number; width: number; height: number; maximized?: boolean };

function loadWindowBounds(file: string): WindowBounds {
  const fallback: WindowBounds = { width: 1120, height: 760 };
  if (process.env.KOALA_LAB_PROFILE) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<WindowBounds>;
    const width = typeof parsed.width === "number" && parsed.width >= 720 && parsed.width <= 4096 ? parsed.width : 1120;
    const height = typeof parsed.height === "number" && parsed.height >= 540 && parsed.height <= 4096 ? parsed.height : 760;
    const hasCoords = typeof parsed.x === "number" && typeof parsed.y === "number" && Number.isFinite(parsed.x) && Number.isFinite(parsed.y);
    const onDisplay = hasCoords && screen.getAllDisplays().some((d) => {
      const b = d.workArea;
      return parsed.x! + width > b.x + 80 && parsed.x! < b.x + b.width - 80 &&
        parsed.y! + height > b.y + 80 && parsed.y! < b.y + b.height - 80;
    });
    return {
      width, height,
      ...(onDisplay ? { x: parsed.x, y: parsed.y } : {}),
      maximized: Boolean(parsed.maximized),
    };
  } catch {
    return fallback;
  }
}

let tray: Tray | undefined;
let quitting = false;

async function open() {
  const assets = resolve(__dirname, "../dist");
  const windowStateFile = join(app.getPath("userData"), "window-state.json");
  const initialBounds = loadWindowBounds(windowStateFile);
  const appIcon = nativeImage.createFromBuffer(createAppIconPng(64));
  let closeToTray = !process.env.KOALA_LAB_PROFILE || process.env.KOALA_TEST_TRAY === "1";
  app.on("before-quit", () => { quitting = true; });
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
    ...initialBounds,
    minWidth: 720, minHeight: 540, backgroundColor: "#14151e", icon: appIcon,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"), sandbox: true,
      contextIsolation: true, nodeIntegration: false,
    },
  });
  if (initialBounds.maximized) window.maximize();
  if (!process.env.KOALA_LAB_PROFILE) {
    let boundsTimer: NodeJS.Timeout | undefined;
    const scheduleBoundsSave = () => {
      if (boundsTimer) clearTimeout(boundsTimer);
      boundsTimer = setTimeout(() => {
        if (window.isDestroyed()) return;
        const maximized = window.isMaximized();
        const rect = maximized ? window.getNormalBounds() : window.getBounds();
        writeFileSync(windowStateFile, JSON.stringify({ ...rect, maximized }), { mode: 0o600 });
      }, 250);
    };
    window.on("resize", scheduleBoundsSave);
    window.on("move", scheduleBoundsSave);
  }
  const restoreWindow = () => {
    if (window.isDestroyed()) return;
    if (!window.isVisible()) window.show();
    if (window.isMinimized()) window.restore();
    window.focus();
  };
  if (!process.env.KOALA_LAB_PROFILE || process.env.KOALA_TEST_TRAY === "1") {
    tray = new Tray(nativeImage.createFromBuffer(createAppIconPng(32)));
    tray.setToolTip("KoalaChat");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "KoalaChat öffnen", click: restoreWindow },
      { type: "separator" },
      { label: "Beenden", click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on("click", restoreWindow);
  }
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const allowedOrigin = details?.requestingUrl?.startsWith(origin + "/") || contents.getURL() === entry;
    callback(contents === window.webContents && allowedOrigin && (permission === "media" || permission === "display-capture"));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) =>
    contents === window.webContents && requestingOrigin === origin &&
    (permission === "media" || permission === "display-capture"),
  );
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (request.frame?.url !== entry) {
      callback({});
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
      callback(sources[0] ? { video: sources[0] } : {});
    } catch {
      callback({});
    }
  });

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
  let extraSessions: Session[] = [];
  let llmProfiles: StoredLlmProfile[] = [];
  const llmStreams = new Map<string, AbortController>();
  let sessionReadError: unknown;
  let loggingIn = false;
  const sessionFile = join(vault, "session");
  function extraSessionsPath() {
    return active ? join(vault, active.keys.state + "-extra-sessions") : undefined;
  }
  function llmProfilesPath() {
    return active ? join(vault, active.keys.state + "-llm-profiles") : undefined;
  }
  function loadExtraSessions(): Session[] {
    const file = extraSessionsPath();
    if (!file) return [];
    try {
      const raw = readSecure(file);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map((item) => parseSession(JSON.stringify(item))) : [];
    } catch {
      return [];
    }
  }
  function loadLlmProfiles(): StoredLlmProfile[] {
    const file = llmProfilesPath();
    if (!file) return [];
    try {
      return parseStoredLlmProfiles(readSecure(file));
    } catch {
      return [];
    }
  }
  function saveExtraSessions() {
    const file = extraSessionsPath();
    if (!file) throw new Error("No active Matrix session");
    requireSecureStorage();
    writeSecure(file, safeStorage.encryptString(JSON.stringify(extraSessions)));
  }
  function saveLlmProfiles() {
    const file = llmProfilesPath();
    if (!file) throw new Error("No active Matrix session");
    requireSecureStorage();
    writeSecure(file, safeStorage.encryptString(JSON.stringify(llmProfiles)));
  }
  function activateSession(session: Session) {
    active = { session, keys: profileKeys(session), origin: new URL(session.baseUrl).origin };
    extraSessions = loadExtraSessions();
    llmProfiles = loadLlmProfiles();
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
    if (closeApproved || window.webContents.isCrashed()) return;
    if (quitting && !active) return;
    if (closeToTray && !quitting && !active) {
      event.preventDefault();
      window.hide();
      return;
    }
    if (!active) return;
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
      if (closeToTray && !quitting && tray) {
        window.hide();
        return;
      }
      closeApproved = true;
      setImmediate(() => window.close());
    }
  });
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const target = new URL(details.url);
    const local = target.protocol === "koala:" && target.host === "app";
    const allowedOrigin = active?.origin === target.origin ||
      extraSessions.some((item) => new URL(item.baseUrl).origin === target.origin);
    const matrix = allowedOrigin && ["https:", "http:"].includes(target.protocol);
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
  ipcMain.handle("session:login-flows", (event, server: unknown) => {
    validateSender(event);
    return discoverLoginFlows(server);
  });
  ipcMain.handle("session:login-sso", async (event, server: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (active || sessionReadError || loggingIn) throw new Error("A Matrix session is already active");
    loggingIn = true;
    let callbackServer: ReturnType<typeof createServer> | undefined;
    try {
      const { baseUrl } = await discoverLoginFlows(server);
      const token = await new Promise<string>((resolveToken, rejectToken) => {
        const timeout = setTimeout(() => rejectToken(new Error("SSO login timed out")), 120_000);
        callbackServer = createServer((req, res) => {
          const url = new URL(req.url || "/", "http://127.0.0.1");
          if (url.pathname !== "/sso-callback") {
            res.writeHead(404).end();
            return;
          }
          const loginToken = url.searchParams.get("loginToken");
          if (!loginToken) {
            res.writeHead(400, { "content-type": "text/html; charset=utf-8" }).end("<h1>Anmeldung abgebrochen</h1>");
            clearTimeout(timeout);
            rejectToken(new Error("Missing SSO token"));
            return;
          }
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
            .end("<h1>Anmeldung erfolgreich</h1><p>Du kannst dieses Fenster schließen und zu KoalaChat zurückkehren.</p>");
          clearTimeout(timeout);
          resolveToken(loginToken);
        });
        callbackServer.listen(0, "127.0.0.1", () => {
          const port = (callbackServer!.address() as { port: number }).port;
          const redirectUrl = `http://127.0.0.1:${port}/sso-callback`;
          const ssoUrl = `${baseUrl}/_matrix/client/v3/login/sso/redirect?redirectUrl=${encodeURIComponent(redirectUrl)}`;
          if (process.env.KOALA_TEST_SSO_AUTO === "1") {
            void fetch(ssoUrl, { redirect: "follow" }).catch((err) => {
              clearTimeout(timeout);
              rejectToken(err);
            });
          } else {
            void shell.openExternal(ssoUrl);
          }
        });
      });
      const session = await loginWithToken(baseUrl, token);
      validateSender(event);
      writeSecure(sessionFile, safeStorage.encryptString(JSON.stringify(session)));
      activateSession(session);
      return session;
    } finally {
      loggingIn = false;
      await new Promise<void>((done) => callbackServer ? callbackServer.close(() => done()) : done());
    }
  });
  ipcMain.handle("session:list-extra", (event) => {
    validateSender(event);
    return active ? extraSessions.slice() : [];
  });
  ipcMain.handle("session:add-extra", async (event, server: unknown, user: unknown, password: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (!active || loggingIn) throw new Error("Primary session required");
    loggingIn = true;
    try {
      const session = await login(server, user, password);
      validateSender(event);
      if (session.userId === active.session.userId) throw new Error("Account already connected as primary session");
      extraSessions = [...extraSessions.filter((item) => item.userId !== session.userId), session];
      saveExtraSessions();
      return session;
    } finally {
      loggingIn = false;
    }
  });
  ipcMain.handle("session:remove-extra", (event, userId: unknown) => {
    validateSender(event);
    if (!active || typeof userId !== "string") throw new Error("Invalid extra session");
    extraSessions = extraSessions.filter((item) => item.userId !== userId);
    saveExtraSessions();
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
    const ownerSession = current.origin === active.origin ? active.session :
      extraSessions.find((item) => new URL(item.baseUrl).origin === current.origin);
    if (!ownerSession) throw new Error("Invalid media URL");
    const ownerOrigin = new URL(ownerSession.baseUrl).origin;
    let response: Response | undefined;
    for (let hop = 0; hop < 4; hop++) {
      const sameOrigin = current.origin === ownerOrigin;
      if (!sameOrigin) await assertSafeExternalUrl(current);
      const next = await fetch(current, {
        headers: sameOrigin ? { Authorization: "Bearer " + ownerSession.accessToken } : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      if (next.status >= 300 && next.status < 400) {
        const location = next.headers.get("location");
        void next.body?.cancel();
        if (!location || hop === 3) throw new Error("Too many media redirects");
        const resolved = new URL(location, current);
        if (resolved.origin !== ownerOrigin) await assertSafeExternalUrl(resolved);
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
  ipcMain.handle("platform:notify", (event, title: unknown, body: unknown, roomId: unknown) => {
    validateSender(event);
    if ((process.env.KOALA_LAB_PROFILE && process.env.KOALA_TEST_TRAY !== "1") ||
        typeof title !== "string" || typeof body !== "string" || !Notification.isSupported()) return;
    const note = new Notification({ title: title.slice(0, 120), body: body.slice(0, 280), icon: appIcon });
    note.on("click", () => {
      restoreWindow();
      if (typeof roomId === "string" && roomId.length > 0 && roomId.length <= 256) {
        window.webContents.send("notification:open-room", roomId);
      }
    });
    note.show();
  });
  let startupMinApplied = false;
  ipcMain.handle("platform:configure-desktop", (event, cfg: unknown) => {
    validateSender(event);
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return;
    const obj = cfg as { closeToTray?: unknown; launchAtLogin?: unknown; startMinimized?: unknown };
    if (typeof obj.closeToTray === "boolean") {
      closeToTray = (!process.env.KOALA_LAB_PROFILE || process.env.KOALA_TEST_TRAY === "1") && obj.closeToTray;
    }
    if (!process.env.KOALA_LAB_PROFILE && typeof obj.launchAtLogin === "boolean") {
      try { app.setLoginItemSettings({ openAtLogin: obj.launchAtLogin }); } catch {}
    }
    if (!startupMinApplied) {
      startupMinApplied = true;
      if (!process.env.KOALA_LAB_PROFILE && obj.startMinimized === true && !window.isDestroyed()) {
        if (tray && closeToTray) window.hide();
        else window.minimize();
      }
    }
  });
  ipcMain.handle("platform:badge", (event, count: unknown) => {
    validateSender(event);
    if (process.env.KOALA_LAB_PROFILE || typeof count !== "number" || !Number.isFinite(count)) return;
    const clean = Math.max(0, Math.min(9999, Math.trunc(count)));
    app.setBadgeCount(clean);
    if (process.platform === "win32" && !window.isDestroyed()) {
      window.setOverlayIcon(
        clean > 0 ? nativeImage.createFromBuffer(createBadgePng(clean)) : null,
        clean > 0 ? `${clean} ungelesene Nachrichten` : "",
      );
    }
  });
  ipcMain.handle("platform:diagnostics", (event) => {
    validateSender(event);
    return collectRedactedDiagnostics({
      appVersion: app.getVersion(), platform: process.platform, arch: process.arch,
      electron: process.versions.electron, node: process.versions.node,
      activeAccounts: active ? 1 + extraSessions.length : 0,
      vaultFileCount: readdirSync(vault).length,
    });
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
  ipcMain.handle("llm:list-profiles", (event) => {
    validateSender(event);
    return active ? llmProfiles.map(toPublicLlmProfile) : [];
  });
  ipcMain.handle("llm:save-profile", (event, rawInput: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (!active || !rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
      throw new Error("Ungültige KI-Profil-Anfrage");
    }
    const input = rawInput as Record<string, unknown>;
    const id = typeof input.id === "string" && input.id.trim() ? input.id.trim().slice(0, 80) : randomUUID();
    const existing = llmProfiles.find((p) => p.id === id);
    const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 80) : "KI-Profil";
    const baseUrl = normalizeLlmBaseUrl(input.baseUrl);
    const apiKey = input.clearApiKey === true
      ? ""
      : typeof input.apiKey === "string" && input.apiKey.trim().length > 0
        ? input.apiKey.trim().slice(0, 4096)
        : existing?.apiKey ?? "";
    const model = typeof input.model === "string" ? input.model.trim().slice(0, 200) : "";
    const transcriptionModel = typeof input.transcriptionModel === "string" ? input.transcriptionModel.trim().slice(0, 200) : "";
    const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.slice(0, 8000) : "";
    const temperature = typeof input.temperature === "number" && Number.isFinite(input.temperature)
      ? Math.max(0, Math.min(2, input.temperature)) : 0.7;
    const maxTokens = typeof input.maxTokens === "number" && Number.isFinite(input.maxTokens)
      ? Math.max(64, Math.min(32768, Math.round(input.maxTokens))) : 2048;
    const updated: StoredLlmProfile = {
      id, name, baseUrl, apiKey, model, transcriptionModel, systemPrompt, temperature, maxTokens,
    };
    const next = existing ? llmProfiles.map((p) => (p.id === id ? updated : p)) : [...llmProfiles, updated];
    if (next.length > 16) throw new Error("Maximal 16 KI-Profile möglich");
    llmProfiles = next;
    saveLlmProfiles();
    return llmProfiles.map(toPublicLlmProfile);
  });
  ipcMain.handle("llm:delete-profile", (event, id: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (!active || typeof id !== "string" || !id) throw new Error("Ungültiges KI-Profil");
    llmProfiles = llmProfiles.filter((p) => p.id !== id);
    saveLlmProfiles();
    return llmProfiles.map(toPublicLlmProfile);
  });
  ipcMain.handle("llm:models", async (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error("Ungültige Modellanfrage");
    }
    const opts = rawOpts as { profileId?: unknown; baseUrl?: unknown; apiKey?: unknown };
    const existing = typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined;
    const baseUrl = typeof opts.baseUrl === "string" && opts.baseUrl.trim() ? opts.baseUrl : existing?.baseUrl;
    const apiKey = typeof opts.apiKey === "string" && opts.apiKey.trim() ? opts.apiKey.trim() : existing?.apiKey ?? "";
    return fetchLlmModels(baseUrl, apiKey);
  });
  ipcMain.handle("llm:stream", (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error("Ungültige KI-Stream-Anfrage");
    }
    const opts = rawOpts as {
      requestId?: unknown; profileId?: unknown; messages?: unknown; temperature?: unknown; maxTokens?: unknown;
    };
    const requestId = typeof opts.requestId === "string" && opts.requestId ? opts.requestId.slice(0, 80) : "";
    const profile = typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined;
    if (!requestId || !profile || !profile.model || !Array.isArray(opts.messages)) {
      throw new Error("KI-Profil oder Modell unvollständig");
    }
    const messages: LlmChatMessage[] = [];
    for (const msg of opts.messages.slice(-100)) {
      if (!msg || typeof msg !== "object") continue;
      const role = (msg as { role?: unknown }).role;
      const content = (msg as { content?: unknown }).content;
      if ((role === "system" || role === "user" || role === "assistant") && typeof content === "string") {
        messages.push({ role, content: content.slice(0, 128_000) });
      }
    }
    const controller = new AbortController();
    if (!llmStreams.has(requestId) && llmStreams.size >= 4) {
      throw new Error("Zu viele parallele KI-Anfragen (max. 4).");
    }
    llmStreams.get(requestId)?.abort();
    llmStreams.set(requestId, controller);
    const temperature = typeof opts.temperature === "number" && Number.isFinite(opts.temperature)
      ? Math.max(0, Math.min(2, opts.temperature)) : profile.temperature;
    const maxTokens = typeof opts.maxTokens === "number" && Number.isFinite(opts.maxTokens)
      ? Math.max(64, Math.min(32768, Math.round(opts.maxTokens))) : profile.maxTokens;
    void streamLlmCompletion({
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      model: profile.model,
      messages,
      temperature,
      maxTokens,
      signal: controller.signal,
      onDelta: (text) => {
        if (!window.isDestroyed()) window.webContents.send("llm:stream-event", { requestId, type: "delta", text });
      },
    }).then((stats) => {
      if (!window.isDestroyed()) {
        window.webContents.send("llm:stream-event", {
          requestId, type: "done", durationMs: stats.durationMs, totalChars: stats.totalChars,
        });
      }
    }).catch((err) => {
      if (!window.isDestroyed()) {
        window.webContents.send("llm:stream-event", {
          requestId, type: "error", error: err instanceof Error ? err.message : "KI-Anfrage fehlgeschlagen",
        });
      }
    }).finally(() => {
      llmStreams.delete(requestId);
    });
  });
  ipcMain.handle("llm:abort", (event, requestId: unknown) => {
    validateSender(event);
    if (typeof requestId === "string") llmStreams.get(requestId)?.abort();
  });
  ipcMain.handle("llm:transcribe", async (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error("Ungültige Transkriptions-Anfrage");
    }
    const opts = rawOpts as { profileId?: unknown; audioBytes?: unknown; mimeType?: unknown; fileName?: unknown };
    const profile = typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined;
    if (!profile || !types.isUint8Array(opts.audioBytes)) {
      throw new Error("Ungültiges KI-Profil oder Audiodaten");
    }
    const text = await transcribeLlmAudio({
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      model: profile.transcriptionModel || "whisper-1",
      audioBytes: opts.audioBytes,
      mimeType: typeof opts.mimeType === "string" ? opts.mimeType : "audio/webm",
      fileName: typeof opts.fileName === "string" ? opts.fileName : "voice.webm",
    });
    return { text };
  });
  function forgetSession() {
    if (loggingIn) throw new Error("A Matrix login is in progress");
    for (const ctrl of llmStreams.values()) ctrl.abort();
    llmStreams.clear();
    unlinkIfPresent(sessionFile);
    unlinkIfPresent(sessionFile + ".tmp");
    active = undefined;
    extraSessions = [];
    llmProfiles = [];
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
    const extraFile = extraSessionsPath();
    if (extraFile) {
      unlinkIfPresent(extraFile);
      unlinkIfPresent(extraFile + ".tmp");
    }
    const llmFile = llmProfilesPath();
    if (llmFile) {
      unlinkIfPresent(llmFile);
      unlinkIfPresent(llmFile + ".tmp");
    }
    for (const name of readdirSync(attachmentVault)) {
      if (name.startsWith(keys.state + "-")) unlinkIfPresent(join(attachmentVault, name));
    }
    forgetSession();
  });
  app.on("second-instance", restoreWindow);
  await window.loadURL(entry);
}

app.on("window-all-closed", () => {
  if (!tray || quitting || (process.env.KOALA_LAB_PROFILE && process.env.KOALA_TEST_TRAY !== "1")) app.quit();
});
