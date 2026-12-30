import { app, BrowserWindow, clipboard, ClipboardItem, desktopCapturer, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, protocol, safeStorage, screen, session, shell, Tray, type IpcMainInvokeEvent } from "electron";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { lstat, open as openFile, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { atomicRenameWithRetry } from "./atomic-write.cjs";
import { createServer } from "node:http";
import * as nodeModule from "node:module";
import { extname, isAbsolute, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { types } from "node:util";
import "./release-env.cjs";
import { Autostart, isManagedWindowsInstall } from "./autostart.cjs";
import { idleSignal, maxSavedAttachment, parseEncryptedFile, saveDecrypted } from "./media-save.cjs";
import { createBadgePng } from "./icon.cjs";
import { screenAccessDenied, setupMacShell } from "./mac.cjs";
import { setupTestBackground, testBackground } from "./test-background.cjs";
import { getMainLocale, mt, mtp, setMainLocale } from "./i18n.cjs";
import { ProfileVault } from "./profile-vault.cjs";
import { PersistentWhisperServer } from "./whisper-server.cjs";
import { optimalWhisperThreads, WhisperCudaExtension, WhisperExtension } from "./whisper-extension.cjs";
import { transcriptAudioWindows } from "./transcript-audio-pass.cjs";
import { isValidArchivedWav, mixTranscriptAudioToFile, parseArchivedAudioName, type ExportAudioSection, type TranscriptAudioSegmentInfo } from "./transcript-audio-export.cjs";
import { CallTranscriptStore, spoolEntries, transcriptProfileTag, validSpoolSeq, validSpoolSession, validTranscriptName } from "./call-transcripts.cjs";
import { CallRecordingStore } from "./call-recordings.cjs";
import { OcrExtension } from "./ocr-extension.cjs";
import { bundledCatalog, catalogPublicKey, compareCatalogChanges, fetchSignedCatalog, miniLlmManifest, verifyCatalog, whisperCudaManifest, whisperManifest } from "./extension-catalog.cjs";
import { gbnfGrammars, MiniLlmExtension, type GbnfGrammarId } from "./mini-llm-extension.cjs";
import { discoverLocalLlmEndpoints } from "./llm-discover.cjs";
import {
  completeLlmQuick,
  embedLlmTexts,
  fetchLlmModels,
  isLocalLlmEndpoint,
  normalizeLlmAlias,
  normalizeLlmKind,
  parseStoredLlmProfiles,
  probeLlmEndpoint,
  secureLlmBaseUrl,
  streamLlmCompletion,
  toPublicLlmProfile,
  transcribeLlmAudio,
  type LlmChatMessage,
  type StoredLlmProfile,
} from "./llm.cjs";
import { collectRedactedDiagnostics, compareSemver } from "./updater.cjs";
import { setupAppUpdate } from "./app-update-host.cjs";
import { clearMapTileCache, setupMapTiles } from "./map-tiles.cjs";
import { setupGlobalShortcuts } from "./global-shortcuts.cjs";
import { setupOverlayWindow } from "./overlay-window.cjs";
import { CustomAssetsStore } from "./custom-assets.cjs";
import { setupToastWindow } from "./toast-window.cjs";
import { setupPetWindow } from "./pet-window.cjs";
import { parseToastConfig } from "./toast-placement.cjs";
import { checkRtcService, fetchSfuToken, ownCallHost, sfuOrigins, sfuUrl, transportHost, wellKnownTransports, type RtcTokenRequest } from "./rtc.cjs";
import { discoverLoginFlows, fetchPublicMedia, login, loginWithToken, parseSession, registration, profileKeys, publicSession, type Session } from "./profile.cjs";
import { clearAllowedGifUrls, proxyGifFetch, proxyGifSearch } from "./gif-proxy.cjs";
import { httpFetch, setMainProxyRules } from "./http-client.cjs";
import { isLabHomeserver } from "./net-guard.cjs";
import {
  accountActionUrl, authorizationUrl, deviceScope, discoverOAuth, exchangeCode, newDeviceId, pkcePair, refreshTokens,
  registerClient, revokeTokens, type ClientStore, type OAuthSessionInfo,
} from "./oauth.cjs";

const origin = "koala://app";
const entry = origin + "/index.html";
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  // PDF.js character maps and fonts; license texts ship beside them.
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
};
const csp = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*",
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
} else if (app.isPackaged) {
  // True portable data mode (#35): if `portable.flag` or a `data/` directory sits beside the executable, store all data there.
  const exeDir = resolve(app.getPath("exe"), "..");
  const portableDir = join(exeDir, "data");
  if (existsSync(join(exeDir, "portable.flag")) || existsSync(portableDir)) {
    try {
      mkdirSync(portableDir, { recursive: true, mode: 0o700 });
      app.setPath("userData", portableDir);
    } catch { /* fall back to standard OS userData */ }
  }
}

setupTestBackground();

// Enable Node's built-in V8 compile cache (Node 22+/26) for faster CJS cold starts in normal runs.
if (!process.env.KOALA_LAB_PROFILE) {
  try {
    const enableCache = (nodeModule as { enableCompileCache?: (dir?: string) => unknown }).enableCompileCache;
    if (typeof enableCache === "function") enableCache(join(app.getPath("userData"), "compile-cache"));
  } catch { /* compile cache is purely an optimization */ }
}

// Apply GPU hardware-acceleration toggle before app.whenReady() takes effect.
if (!process.env.KOALA_LAB_PROFILE) {
  try {
    const earlyStartup = JSON.parse(readFileSync(join(app.getPath("userData"), "desktop-startup.json"), "utf8")) as { disableGpu?: unknown };
    if (earlyStartup.disableGpu === true) app.disableHardwareAcceleration();
  } catch { /* no startup config yet */ }
}

// Capture cold-launch deep links on macOS before app.whenReady() resolves.
const pendingDeepLinks: string[] = [];
const isDeepLinkArg = (raw: string) =>
  /^(?:koalachat|matrix):/iu.test(raw) || /^--action=(?:new-chat|self-chat|lock)$/u.test(raw);
app.on("open-url", (event, url) => {
  event.preventDefault();
  const trimmed = url.trim().slice(0, 512);
  if (isDeepLinkArg(trimmed)) pendingDeepLinks.push(trimmed);
});
for (const arg of process.argv.slice(1)) {
  const trimmed = arg.trim().slice(0, 512);
  if (isDeepLinkArg(trimmed)) pendingDeepLinks.push(trimmed);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  process.on("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection in main process:", reason instanceof Error ? reason.message : String(reason));
  });
  void app.whenReady().then(open).catch((error) => {
    dialog.showErrorBox("KoalaChat", error instanceof Error ? error.message : String(error));
    app.quit();
  });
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
  // Electron's default menu offers reload, force reload and the developer tools in the finished app.
  if (app.isPackaged && process.platform !== "darwin") Menu.setApplicationMenu(null);
  const assets = resolve(__dirname, "../dist");
  const userData = app.getPath("userData");
  const catalogCache = join(userData, "extension-catalog.json");
  function isMiniLlmEnabled(): boolean {
    return !!active && protectedVault.read(miniLlmPreference()) === "true";
  }
  function miniLlmStatusWithPref() {
    return { ...miniLlm.status(), enabled: isMiniLlmEnabled() };
  }
  function attachMiniLlmListener() {
    miniLlm.setStatusListener(() => {
      if (!window.isDestroyed()) {
        window.webContents.send("extensions:mini-llm-status-changed", miniLlmStatusWithPref());
      }
    });
  }
  const canonicalJson = (value: unknown): string => {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  };
  let release = { revision: 0, catalog: bundledCatalog };
  if (catalogPublicKey) {
    try {
      const cached = verifyCatalog(readFileSync(catalogCache, "utf8"), catalogPublicKey, Date.now());
      const bundledMini = bundledCatalog.miniLlm;
      const cachedMini = cached.catalog.miniLlm;
      const bundledMacMini = bundledCatalog.macMiniLlm;
      const cachedMacMini = cached.catalog.macMiniLlm;
      const miniOk = !bundledMini || (Boolean(cachedMini) &&
        compareSemver(cachedMini!.version, bundledMini.version) >= 0 &&
        (!bundledMini.embeddingModel || Boolean(cachedMini!.embeddingModel)));
      const macMiniOk = !bundledMacMini || (Boolean(cachedMacMini) &&
        compareSemver(cachedMacMini!.version, bundledMacMini.version) >= 0 &&
        (!bundledMacMini.embeddingModel || Boolean(cachedMacMini!.embeddingModel)));
      if (cached.catalog.extensions.every(({ version }, index) =>
        compareSemver(version, bundledCatalog.extensions[index].version) >= 0) &&
        (!bundledCatalog.macWhisper || !cached.catalog.macWhisper ||
          compareSemver(cached.catalog.macWhisper.version, bundledCatalog.macWhisper.version) >= 0) &&
        miniOk && macMiniOk) release = cached;
    } catch { /* The bundled catalog is the offline fallback. */ }
  }
  let whisper = new WhisperExtension(userData, whisperManifest(release.catalog));
  let whisperCuda = new WhisperCudaExtension(userData, whisperCudaManifest(release.catalog));
  let ocr = new OcrExtension(userData, release.catalog.extensions[1]);
  const ocrVersions = new Map([[release.catalog.extensions[1].version, ocr]]);
  const windowStateFile = join(app.getPath("userData"), "window-state.json");
  const initialBounds = loadWindowBounds(windowStateFile);
  // Kept next to the window state so the toasts already sit right when the first message arrives.
  const toastConfigFile = join(userData, "notification-toasts.json");
  const readToastConfig = () => {
    try { return parseToastConfig(JSON.parse(readFileSync(toastConfigFile, "utf8"))); }
    catch { return parseToastConfig(undefined); }
  };
  let toastConfig = readToastConfig();
  // Read before BrowserWindow creation so login autostart with startMinimized never flashes a window.
  const startupConfigFile = join(userData, "desktop-startup.json");
  type StartupConfig = { startMinimized: boolean; closeToTray: boolean; spellcheck: boolean; spellcheckLanguages: string[]; disableGpu: boolean; contentProtection: boolean };
  const parseStartupConfig = (raw: unknown): StartupConfig => {
    const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const langs = Array.isArray(obj.spellcheckLanguages)
      ? obj.spellcheckLanguages.filter((l): l is string => typeof l === "string" && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/u.test(l)).slice(0, 8)
      : [];
    return {
      startMinimized: obj.startMinimized === true,
      closeToTray: obj.closeToTray !== false,
      spellcheck: obj.spellcheck !== false,
      spellcheckLanguages: langs,
      disableGpu: obj.disableGpu === true,
      contentProtection: obj.contentProtection === true,
    };
  };
  let startupConfig: StartupConfig = (() => {
    try { return parseStartupConfig(JSON.parse(readFileSync(startupConfigFile, "utf8"))); }
    catch { return parseStartupConfig(undefined); }
  })();
  const saveStartupConfig = () => {
    const partial = `${startupConfigFile}.${process.pid}.${randomUUID().slice(0, 8)}.part`;
    void writeFile(partial, JSON.stringify(startupConfig), { mode: 0o600, flush: true })
      .then(() => atomicRenameWithRetry(partial, startupConfigFile))
      .catch(async () => { await unlink(partial).catch(() => {}); });
  };
  const autostart = new Autostart(app, process.platform, process.argv);
  const autostartPortable = process.platform === "win32" && app.isPackaged &&
    !isManagedWindowsInstall(process.execPath, process.env.LOCALAPPDATA, existsSync);
  // A development run would register the bare Electron binary; portable Windows builds must not touch HKCU Run.
  const autostartUsable = autostart.supported && !process.env.KOALA_LAB_PROFILE && app.isPackaged && !autostartPortable;
  const startHidden = !process.env.KOALA_LAB_PROFILE && startupConfig.startMinimized && autostart.startedAtLogin();
  const customAssets = new CustomAssetsStore(userData);
  const appIcon = nativeImage.createFromPath(join(assets, "brand", "icon.png"));
  let closeToTray = (!process.env.KOALA_LAB_PROFILE || process.env.KOALA_TEST_TRAY === "1") && startupConfig.closeToTray;
  app.on("before-quit", () => { quitting = true; });
  protocol.handle("koala", async (request) => {
    const url = new URL(request.url);
    if (url.host !== "app" || request.method !== "GET") return new Response(null, { status: 403 });
    try {
      const customAssetMatch = /^\/custom-asset\/(wallpaper|sound|css)\/([a-z0-9][a-z0-9._-]{0,80})$/iu.exec(url.pathname);
      if (customAssetMatch) {
        if (!active || protectedVault.locked) return new Response(null, { status: 403 });
        const asset = await customAssets.readAssetAsync(customAssetMatch[1], customAssetMatch[2], active.keys.state);
        return asset ? new Response(new Uint8Array(asset.bytes), { headers: {
          "Content-Type": asset.mime, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        } }) : new Response(null, { status: 404 });
      }
      const modelPath = /^\/ocr-model\/([\d.]+)\/([a-z]+\.traineddata)$/u.exec(url.pathname);
      if (modelPath) {
        if (!active || protectedVault.locked) return new Response(null, { status: 403 });
        const model = await ocrVersions.get(modelPath[1])?.model(modelPath[2]);
        return model ? new Response(new Uint8Array(model), { headers: {
          "Content-Type": "application/octet-stream", "Cache-Control": "no-store",
        } }) : new Response(null, { status: 404 });
      }
      const file = resolve(assets, "." + decodeURIComponent(url.pathname));
      const type = mime[extname(file)];
      if (!type || !file.startsWith(assets + sep)) return new Response(null, { status: 404 });
      const info = await lstat(file);
      if (info.isSymbolicLink() || !info.isFile()) return new Response(null, { status: 404 });
      const isHashedAsset = /^\/assets\/.+-[\w-]{6,}\.(?:js|css|wasm|woff2|png|webp|svg)$/u.test(url.pathname);
      const headers: Record<string, string> = {
        "Content-Type": type,
        "Content-Length": String(info.size),
        "Content-Security-Policy": /^\/assets\/ocr-worker-[\w-]+\.js$/u.test(url.pathname)
          ? "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'" : csp,
        "X-Content-Type-Options": "nosniff",
        ...(isHashedAsset ? { "Cache-Control": "public, max-age=31536000, immutable" } : {}),
      };
      // Stream large bundles/WASM instead of buffering megabytes in the main process heap.
      if (info.size >= 64 * 1024) {
        const handle = await openFile(file, "r");
        try {
          const body = Readable.toWeb(handle.createReadStream()) as ReadableStream<Uint8Array>;
          return new Response(body, { headers });
        } catch (error) {
          await handle.close().catch(() => {});
          throw error;
        }
      }
      return new Response(await readFile(file), { headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  const window = new BrowserWindow({
    ...initialBounds,
    title: "KoalaChat",
    minWidth: 720, minHeight: 540, backgroundColor: "#14151e", icon: appIcon, show: !testBackground && !startHidden,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"), sandbox: true,
      contextIsolation: true, nodeIntegration: false,
      spellcheck: startupConfig.spellcheck,
      // A hidden window must keep syncing: otherwise messages and their toasts only turn up when
      // the window is focused again.
      backgroundThrottling: false,
    },
  });
  if (startupConfig.contentProtection) {
    try { window.setContentProtection(true); } catch {}
  }
  const applySpellcheck = () => {
    const ses = window.webContents.session;
    ses.setSpellCheckerEnabled(startupConfig.spellcheck);
    if (typeof ses.availableSpellCheckerLanguages !== "undefined") {
      if (startupConfig.spellcheckLanguages.length > 0) {
        const available = new Set(ses.availableSpellCheckerLanguages);
        const valid = startupConfig.spellcheckLanguages.filter((lang) => available.has(lang));
        if (valid.length > 0) ses.setSpellCheckerLanguages(valid);
      } else {
        ses.setSpellCheckerLanguages([]);
      }
    }
  };
  applySpellcheck();
  window.webContents.on("context-menu", (_event, params) => {
    const template: Electron.MenuItemConstructorOptions[] = [];
    if (params.misspelledWord && params.dictionarySuggestions.length > 0) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
        template.push({
          label: suggestion,
          click: () => window.webContents.replaceMisspelling(suggestion),
        });
      }
      template.push({ type: "separator" });
    }
    if (params.misspelledWord) {
      template.push({
        label: mt("desktop.addToDictionary"),
        click: () => window.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      });
      template.push({ type: "separator" });
    }
    if (params.isEditable) {
      template.push(
        { role: "cut", label: mt("desktop.contextCut"), enabled: params.editFlags.canCut },
        { role: "copy", label: mt("desktop.contextCopy"), enabled: params.editFlags.canCopy },
        { role: "paste", label: mt("desktop.contextPaste"), enabled: params.editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll", label: mt("desktop.contextSelectAll"), enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText.trim()) {
      template.push({ role: "copy", label: mt("desktop.contextCopy"), enabled: params.editFlags.canCopy });
    }
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window });
  });
  window.on("focus", () => { if (!window.isDestroyed()) window.flashFrame(false); });
  if (process.env.KOALA_LAB_PROFILE && process.env.KOALA_TEST_MUTE_AUDIO === "1") {
    window.webContents.setAudioMuted(true);
  }
  if (testBackground) window.show();
  if (initialBounds.maximized && !startHidden) window.maximize();
  // Live window position for the sign-in koala's shake reaction (renderer: platform.onWindowMove).
  let moveThrottleTimer: NodeJS.Timeout | undefined;
  window.on("move", () => {
    if (window.isDestroyed() || moveThrottleTimer) return;
    moveThrottleTimer = setTimeout(() => {
      moveThrottleTimer = undefined;
      if (window.isDestroyed()) return;
      const [x, y] = window.getPosition();
      window.webContents.send("window:moved", x, y);
    }, 32);
  });
  if (!process.env.KOALA_LAB_PROFILE) {
    let boundsTimer: NodeJS.Timeout | undefined;
    const scheduleBoundsSave = () => {
      if (boundsTimer) clearTimeout(boundsTimer);
      boundsTimer = setTimeout(() => {
        if (window.isDestroyed()) return;
        const maximized = window.isMaximized();
        const rect = maximized ? window.getNormalBounds() : window.getBounds();
        const tmp = `${windowStateFile}.${randomUUID()}.tmp`;
        void writeFile(tmp, JSON.stringify({ ...rect, maximized }), { mode: 0o600, flag: "wx", flush: true })
          .then(() => atomicRenameWithRetry(tmp, windowStateFile))
          .catch(() => unlinkIfPresent(tmp));
      }, 400);
    };
    window.on("resize", scheduleBoundsSave);
    window.on("move", scheduleBoundsSave);
  }
  let pendingMaximizeOnShow = Boolean(initialBounds.maximized && startHidden);
  const restoreWindow = () => {
    if (window.isDestroyed()) return;
    if (!window.isVisible()) window.show();
    if (window.isMinimized()) window.restore();
    if (pendingMaximizeOnShow) {
      pendingMaximizeOnShow = false;
      window.maximize();
    }
    window.focus();
  };
  let petWindow: ReturnType<typeof setupPetWindow> | undefined;
  let unreadBadgeCount = 0;
  const updateTrayTooltip = () => {
    tray?.setToolTip(unreadBadgeCount > 0 ? `KoalaChat — ${mtp("desktop.badgeUnread", unreadBadgeCount)}` : "KoalaChat");
  };
  const updateTrayMenu = () => {
    tray?.setContextMenu(Menu.buildFromTemplate([
      { label: mt("desktop.trayOpen"), click: restoreWindow },
      { label: mt("settings.desktopPet"), type: "checkbox", checked: petWindow?.enabled() ?? false,
        enabled: petWindow?.available() ?? false, click: () => { if (!protectedVault.locked) petWindow?.toggle(); } },
      { type: "separator" },
      { label: mt("desktop.trayQuit"), click: () => { quitting = true; app.quit(); } },
    ]));
    updateTrayTooltip();
  };
  if (!process.env.KOALA_LAB_PROFILE || process.env.KOALA_TEST_TRAY === "1") {
    // The macOS menu bar is 22 points high and opens the menu on click by itself.
    const size = process.platform === "darwin" ? 18 : 32;
    tray = new Tray(appIcon.resize({ width: size, height: size }));
    updateTrayTooltip();
    updateTrayMenu();
    if (process.platform !== "darwin") tray.on("click", restoreWindow);
  }
  // Never leave startHidden running invisibly when tray is missing or closeToTray is disabled.
  if (startHidden && (!tray || !closeToTray) && !window.isDestroyed()) {
    window.minimize();
    if (!window.isVisible()) window.showInactive();
  }
  if (process.platform === "darwin") setupMacShell(restoreWindow);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const allowedOrigin = details?.requestingUrl?.startsWith(origin + "/") || contents.getURL() === entry;
    callback(!protectedVault.locked && contents === window.webContents && allowedOrigin &&
      (permission === "media" || permission === "display-capture" || permission === "speaker-selection"));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) =>
    // Chromium passes the origin with a trailing slash; without this every device stays anonymous.
    contents === window.webContents && requestingOrigin.replace(/\/$/u, "") === origin &&
    (permission === "media" || permission === "display-capture" || permission === "speaker-selection"),
  );
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (request.frame?.url !== entry) {
      callback({});
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 },
      });
      if (!sources.length || screenAccessDenied()) {
        if (screenAccessDenied()) await dialog.showMessageBox(window, { type: "info", message: mt("desktop.macScreenPermission") });
        callback({});
        return;
      }
      const { response } = await dialog.showMessageBox(window, {
        type: "question",
        message: mt("desktop.chooseShareSource"),
        buttons: [mt("common.cancel"), ...sources.map((source) => source.name.slice(0, 100))],
        defaultId: 0,
        cancelId: 0,
      });
      // The renderer only asks for audio when the user wants the shared sound in the call.
      const source = response > 0 ? sources[response - 1] : undefined;
      callback(source ? { video: source, ...(request.audioRequested ? { audio: "loopback" as const } : {}) } : {});
    } catch {
      callback({});
    }
  }, { useSystemPicker: true });

  const protectedVault = new ProfileVault(app.getPath("userData"), safeStorage);
  let checkingExtensionUpdates = false;
  let installingExtensions = 0;
  const extensionDownloads = new Map<string, AbortController>();
  async function installExtension(id: "whisper" | "whisper-cuda" | "ocr" | "mini-llm" | "mini-llm-embedding", timeout: number, install: (signal: AbortSignal) => Promise<void>) {
    if (checkingExtensionUpdates || extensionDownloads.has(id)) throw new Error(mt("extensions.busy"));
    const download = new AbortController();
    extensionDownloads.set(id, download);
    installingExtensions++;
    try { await install(AbortSignal.any([profileAbort.signal, download.signal, AbortSignal.timeout(timeout)])); }
    catch (error) {
      if (download.signal.aborted) throw new Error(mt("extensions.cancelled"));
      throw error;
    } finally {
      extensionDownloads.delete(id);
      installingExtensions--;
    }
  }
  function reportDownload(event: IpcMainInvokeEvent, id: "whisper" | "whisper-cuda" | "ocr" | "mini-llm" | "mini-llm-embedding", total: number) {
    const profileSignal = profileAbort.signal;
    return (received: number, metrics?: { bytesPerSec: number }) => {
      if (!event.sender.isDestroyed() && !profileSignal.aborted) {
        event.sender.send("extensions:download-progress", id, received, total, metrics?.bytesPerSec ?? 0);
      }
    };
  }
  ipcMain.handle("extensions:cancel-install", (event, id: unknown) => {
    validateSender(event);
    if (id === "whisper" || id === "whisper-cuda" || id === "ocr" || id === "mini-llm" || id === "mini-llm-embedding") {
      extensionDownloads.get(id)?.abort();
    }
  });
  ipcMain.handle("extensions:update-available", (event) => {
    validateSender(event);
    return Boolean(catalogPublicKey);
  });
  function assertUnlockedProfile() {
    if (!active || protectedVault.locked) throw new Error(mt("vault.locked"));
  }
  function validateCatalogUpgrade(next: ReturnType<typeof verifyCatalog>) {
    if (next.revision < release.revision) throw new Error(mt("extensions.integrityFailed"));
    if (next.revision === release.revision) {
      if (canonicalJson(next.catalog) !== canonicalJson(release.catalog)) throw new Error(mt("extensions.integrityFailed"));
      return false;
    }
    for (const [index, entry] of next.catalog.extensions.entries()) {
      const previous = release.catalog.extensions[index];
      const comparison = compareSemver(entry.version, previous.version);
      if (comparison < 0 || (comparison === 0 && canonicalJson(entry) !== canonicalJson(previous))) {
        throw new Error(mt("extensions.integrityFailed"));
      }
    }
    if (release.catalog.macWhisper && !next.catalog.macWhisper) {
      throw new Error(mt("extensions.integrityFailed"));
    }
    if (next.catalog.macWhisper && release.catalog.macWhisper) {
      const cmp = compareSemver(next.catalog.macWhisper.version, release.catalog.macWhisper.version);
      if (cmp < 0 || (cmp === 0 && canonicalJson(next.catalog.macWhisper) !== canonicalJson(release.catalog.macWhisper))) {
        throw new Error(mt("extensions.integrityFailed"));
      }
    }
    const prevMini = miniLlmManifest(release.catalog);
    const nextMini = miniLlmManifest(next.catalog);
    if (prevMini && nextMini) {
      const cmp = compareSemver(nextMini.version, prevMini.version);
      if (cmp < 0 || (cmp === 0 && canonicalJson(nextMini) !== canonicalJson(prevMini))) {
        throw new Error(mt("extensions.integrityFailed"));
      }
    }
    return true;
  }
  let pendingCatalogEnvelope: { envelope: string; parsed: ReturnType<typeof verifyCatalog> } | undefined;
  ipcMain.handle("extensions:check", async (event) => {
    validateSender(event);
    assertUnlockedProfile();
    if (!catalogPublicKey || checkingExtensionUpdates || installingExtensions) {
      throw new Error(mt("extensions.downloadFailed"));
    }
    checkingExtensionUpdates = true;
    const signal = AbortSignal.any([profileAbort.signal, AbortSignal.timeout(30_000)]);
    try {
      const envelope = await fetchSignedCatalog(signal);
      const next = verifyCatalog(envelope, catalogPublicKey);
      const hasNewRevision = validateCatalogUpgrade(next);
      pendingCatalogEnvelope = hasNewRevision ? { envelope, parsed: next } : undefined;
      return compareCatalogChanges(release, next, {
        whisper: whisper.status().installed,
        ocr: (await ocr.status()).installed,
        miniLlm: miniLlm.status().installed,
      });
    } finally { checkingExtensionUpdates = false; }
  });
  async function applyCatalogUpdate(signal: AbortSignal, cached?: { envelope: string; parsed: ReturnType<typeof verifyCatalog> }) {
    const envelope = cached?.envelope ?? await fetchSignedCatalog(signal);
    const next = cached?.parsed ?? verifyCatalog(envelope, catalogPublicKey!);
    if (!validateCatalogUpgrade(next)) return false;
    const nextWhisper = new WhisperExtension(userData, whisperManifest(next.catalog));
    const nextWhisperCuda = new WhisperCudaExtension(userData, whisperCudaManifest(next.catalog));
    const nextOcr = new OcrExtension(userData, next.catalog.extensions[1]);
    const nextMiniLlm = new MiniLlmExtension(userData, miniLlmManifest(next.catalog));
    if (whisper.status().installed) {
      await persistentWhisperServer.stop();
      await nextWhisper.install(signal, whisper.status().version);
    }
    if ((await ocr.status()).installed) await nextOcr.install(signal, ocr);
    const prevMini = miniLlmManifest(release.catalog);
    const targetMini = miniLlmManifest(next.catalog);
    if (miniLlm.status().installed && targetMini && (!prevMini || compareSemver(targetMini.version, prevMini.version) > 0)) {
      await miniLlm.stopAndWait();
      await nextMiniLlm.install(signal);
    }
    // Schema v2 generic packages[] update path (#98): verifies matching platform entries & records package manifest.
    if (Array.isArray(next.catalog.packages) && next.catalog.packages.length > 0) {
      const hostPlatform = `${process.platform}-${process.arch}`;
      const applicable = next.catalog.packages.filter((pkg) => !pkg.platform || pkg.platform === "any" || pkg.platform === hostPlatform);
      if (applicable.length > 0) {
        const pkgDir = join(userData, "extensions", "packages");
        mkdirSync(pkgDir, { recursive: true, mode: 0o700 });
        const metaPath = join(pkgDir, "catalog-packages.json");
        const tmpMeta = `${metaPath}.${randomUUID()}.tmp`;
        try {
          writeFileSync(tmpMeta, JSON.stringify({ revision: next.revision, packages: applicable }, null, 2), { flag: "wx", mode: 0o600, flush: true });
          await atomicRenameWithRetry(tmpMeta, metaPath);
        } finally { unlinkIfPresent(tmpMeta); }
      }
    }
    signal.throwIfAborted();
    const temporary = catalogCache + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(temporary, envelope, { flag: "wx", mode: 0o600, flush: true });
      await atomicRenameWithRetry(temporary, catalogCache);
    } finally { unlinkIfPresent(temporary); }
    release = next;
    whisper = nextWhisper;
    whisperCuda = nextWhisperCuda;
    ocr = nextOcr;
    miniLlm = nextMiniLlm;
    attachMiniLlmListener();
    ocrVersions.set(next.catalog.extensions[1].version, ocr);
    pendingCatalogEnvelope = undefined;
    if (!window.isDestroyed()) {
      window.webContents.send("extensions:catalog-updated", {
        revision: release.revision,
        expiresAt: "expiresAt" in release ? (release as { expiresAt: number }).expiresAt : 0,
        catalog: release.catalog,
      });
    }
    return true;
  }
  ipcMain.handle("whisper-server:status", (event) => {
    validateSender(event);
    return {
      running: persistentWhisperServer.isRunning,
      modelLoadCount: persistentWhisperServer.modelLoadCount,
      activeModel: persistentWhisperServer.activeModel,
    };
  });
  ipcMain.handle("whisper-server:start", async (event, rawOpts: unknown) => {
    validateSender(event);
    assertUnlockedProfile();
    if (checkingExtensionUpdates || installingExtensions) throw new Error(mt("extensions.busy"));
    if (protectedVault.read(whisperPreference()) !== "true") throw new Error(mt("extensions.notInstalled"));
    if (!rawOpts || typeof rawOpts !== "object") throw new Error("Invalid whisper-server options");
    const opts = rawOpts as { language?: unknown; quality?: unknown; greedy?: unknown; threads?: unknown; useGpu?: unknown; vad?: unknown; owner?: unknown };
    const status = whisper.status();
    if (!status.installed) throw new Error(mt("extensions.notInstalled"));
    if (!await whisper.verified()) throw new Error(mt("extensions.integrityFailed"));
    const cpuBinaryPath = await whisper.ensureServerBinary(profileAbort.signal);
    const cudaEnabled = active && protectedVault.read(whisperCudaPreference()) === "true";
    const cudaBinaryPath = cudaEnabled ? await whisperCuda.serverBinary() : undefined;
    const binaryPath = cudaBinaryPath ?? cpuBinaryPath;
    if (!binaryPath) throw new Error("whisper-server binary unavailable");
    const requestedQuality = opts.quality === "turbo" || opts.quality === "small" || opts.quality === "base" ? opts.quality : "base";
    const resolved = await whisper.resolveModel(requestedQuality);
    const vadModelPath = opts.vad === true ? await whisper.vadModelPath() : undefined;
    const safeLang = typeof opts.language === "string" && ["de", "en", "auto"].includes(opts.language.toLowerCase()) ? opts.language.toLowerCase() : "de";
    const defaultThreads = optimalWhisperThreads();
    const useGpu = Boolean(cudaBinaryPath) || opts.useGpu === true || whisper.hasGpuBackend();
    const owner = opts.owner === "call" || opts.owner === "dictation" ? opts.owner : undefined;
    await persistentWhisperServer.start({
      binaryPath,
      cpuBinaryPath,
      modelPath: resolved.path,
      language: safeLang,
      threads: typeof opts.threads === "number" && Number.isFinite(opts.threads) ? opts.threads : defaultThreads,
      useGpu,
      greedy: opts.greedy === true,
      vadModelPath,
      owner,
    }, profileAbort.signal);
    return {
      running: persistentWhisperServer.isRunning,
      modelLoadCount: persistentWhisperServer.modelLoadCount,
      quality: resolved.quality,
      modelName: resolved.name,
      backend: persistentWhisperServer.activeBackend,
    };
  });
  ipcMain.handle("whisper-server:infer", async (event, rawWav: unknown, rawOpts: unknown) => {
    validateSender(event);
    assertUnlockedProfile();
    if (protectedVault.read(whisperPreference()) !== "true") throw new Error(mt("extensions.notInstalled"));
    if (!types.isUint8Array(rawWav) || rawWav.byteLength === 0 || rawWav.byteLength > 20 * 1024 * 1024) {
      throw new Error("Invalid WAV audio payload");
    }
    const opts = rawOpts && typeof rawOpts === "object" ? rawOpts as { language?: unknown; prompt?: unknown } : {};
    const safeLang = typeof opts.language === "string" && ["de", "en", "auto"].includes(opts.language.toLowerCase()) ? opts.language.toLowerCase() : "de";
    return await persistentWhisperServer.infer(rawWav, {
      language: safeLang,
      prompt: typeof opts.prompt === "string" ? opts.prompt.slice(-200) : undefined,
      signal: profileAbort.signal,
    });
  });
  ipcMain.handle("whisper-server:stop", async (event, owner?: unknown) => {
    validateSender(event);
    const safeOwner = owner === "call" || owner === "dictation" ? owner : undefined;
    await persistentWhisperServer.releaseLease(safeOwner);
    return { running: persistentWhisperServer.isRunning };
  });
  ipcMain.handle("extensions:catalog-snapshot", (event) => {
    validateSender(event);
    return {
      revision: release.revision,
      expiresAt: "expiresAt" in release ? (release as { expiresAt: number }).expiresAt : 0,
      catalog: release.catalog,
    };
  });
  ipcMain.handle("extensions:apply", async (event) => {
    validateSender(event);
    assertUnlockedProfile();
    if (!catalogPublicKey || checkingExtensionUpdates || installingExtensions) {
      throw new Error(mt("extensions.downloadFailed"));
    }
    checkingExtensionUpdates = true;
    const signal = AbortSignal.any([profileAbort.signal, AbortSignal.timeout(900_000)]);
    try {
      return await applyCatalogUpdate(signal, pendingCatalogEnvelope);
    } finally { checkingExtensionUpdates = false; }
  });
  ipcMain.handle("extensions:update", async (event) => {
    validateSender(event);
    assertUnlockedProfile();
    if (!catalogPublicKey || checkingExtensionUpdates || installingExtensions) {
      throw new Error(mt("extensions.downloadFailed"));
    }
    checkingExtensionUpdates = true;
    const signal = AbortSignal.any([profileAbort.signal, AbortSignal.timeout(900_000)]);
    try {
      return await applyCatalogUpdate(signal);
    } finally { checkingExtensionUpdates = false; }
  });
  function ocrPreference() {
    if (!active || protectedVault.locked) throw new Error(mt("vault.locked"));
    return join(vault, active.keys.state + "-ocr");
  }
  ipcMain.handle("extensions:ocr-status", async (event) => {
    validateSender(event);
    const path = ocrPreference();
    return { ...await ocr.status(), enabled: path === ocrPreference() && protectedVault.read(path) === "true" };
  });
  ipcMain.handle("extensions:ocr-install", async (event) => {
    validateSender(event);
    ocrPreference();
    await installExtension("ocr", 90_000, (signal) => ocr.install(signal, undefined,
      reportDownload(event, "ocr", ocr.downloadSize)));
  });
  ipcMain.handle("extensions:ocr-enable", async (event, enabled: unknown) => {
    validateSender(event);
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    const path = ocrPreference();
    if (enabled === true && !(await ocr.status()).installed) throw new Error(mt("extensions.integrityFailed"));
    if (path !== ocrPreference()) throw new Error(mt("vault.locked"));
    protectedVault.write(path, String(enabled === true));
  });
  ipcMain.handle("extensions:ocr-uninstall", async (event) => {
    validateSender(event);
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    if (checkingExtensionUpdates || installingExtensions) throw new Error(mt("extensions.busy"));
    protectedVault.write(ocrPreference(), "false");
    installingExtensions++;
    try { await ocr.uninstall(); }
    finally { installingExtensions--; }
  });
  const vault = protectedVault.root;
  const attachmentVault = join(vault, "attachments");
  mkdirSync(attachmentVault, { recursive: true, mode: 0o700 });
  const mediaCacheVault = join(vault, "media-cache");
  mkdirSync(mediaCacheVault, { recursive: true, mode: 0o700 });
  let attachmentWritePath: string | undefined;
  let vaultMigrating = false;
  function validateSender(event: IpcMainInvokeEvent, allowLocked = false) {
    if (event.sender !== window.webContents || event.senderFrame?.parent !== null ||
        event.senderFrame?.url !== entry) throw new Error("Invalid platform request");
    if (protectedVault.locked && !allowLocked) throw new Error(mt("vault.locked"));
  }
  function requireSecureStorage() {
    if (protectedVault.configured) {
      if (protectedVault.locked) throw new Error(mt("vault.locked"));
      return;
    }
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
      throw new Error("Secure platform storage is unavailable");
    }
  }
  function readSecure(target: string) {
    requireSecureStorage();
    try {
      return protectedVault.read(target);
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
  // SFU origins returned by a MatrixRTC token exchange, counted per running call (see rtc:token, rtc:release).
  const rtcOrigins = new Map<string, number>();
  // Call servers outside the own homeserver that the user agreed to in this run (S-03).
  const approvedCallHosts = new Set<string>();
  let llmProfiles: StoredLlmProfile[] = [];
  const llmStreams = new Map<string, AbortController>();
  const llmQuickAborts = new Map<string, AbortController>();
  let miniLlm = new MiniLlmExtension(userData, miniLlmManifest(release.catalog));
  attachMiniLlmListener();
  const visibleNotifications = new Set<Notification>();
  let profileAbort = new AbortController();
  let sessionReadError: unknown;
  let loggingIn = false;
  const sessionFile = join(vault, "session");
  function whisperPreference() {
    if (!active) throw new Error(mt("vault.locked"));
    return join(vault, active.keys.state + "-whisper");
  }
  function whisperCudaPreference() {
    if (!active) throw new Error(mt("vault.locked"));
    return join(vault, active.keys.state + "-whisper-cuda");
  }
  function whisperCudaStatusWithPref() {
    const status = whisperCuda.status();
    return {
      ...status,
      enabled: Boolean(active && status.installed && protectedVault.read(whisperCudaPreference()) === "true"),
    };
  }
  ipcMain.handle("extensions:whisper-cuda-status", (event) => {
    validateSender(event);
    whisperPreference();
    return whisperCudaStatusWithPref();
  });
  ipcMain.handle("extensions:whisper-cuda-install", async (event) => {
    validateSender(event);
    whisperPreference();
    const total = whisperCuda.status().size;
    await installExtension("whisper-cuda", 1_800_000, (signal) => whisperCuda.install(signal,
      reportDownload(event, "whisper-cuda", total)));
    if (active && await whisperCuda.verified(false)) {
      protectedVault.write(whisperCudaPreference(), "true");
    }
    await persistentWhisperServer.stop();
    return whisperCudaStatusWithPref();
  });
  ipcMain.handle("extensions:whisper-cuda-enable", async (event, enabled: unknown) => {
    validateSender(event);
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    const path = whisperCudaPreference();
    const next = enabled === true;
    if (next && !await whisperCuda.verified(false)) throw new Error(mt("extensions.integrityFailed"));
    validateSender(event);
    if (path !== whisperCudaPreference()) throw new Error(mt("vault.locked"));
    protectedVault.write(path, String(next));
    await persistentWhisperServer.stop();
    return whisperCudaStatusWithPref();
  });
  ipcMain.handle("extensions:whisper-cuda-uninstall", async (event) => {
    validateSender(event);
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    if (checkingExtensionUpdates || installingExtensions) throw new Error(mt("extensions.busy"));
    protectedVault.write(whisperCudaPreference(), "false");
    installingExtensions++;
    try {
      await persistentWhisperServer.stop();
      await whisperCuda.uninstall();
    } finally { installingExtensions--; }
    return whisperCudaStatusWithPref();
  });
  function miniLlmPreference() {
    if (!active) throw new Error(mt("vault.locked"));
    return join(vault, active.keys.state + "-mini-llm");
  }
  ipcMain.handle("extensions:status", (event) => {
    validateSender(event);
    return { ...whisper.status(), enabled: !!active && protectedVault.read(whisperPreference()) === "true" };
  });
  ipcMain.handle("extensions:install", async (event) => {
    validateSender(event);
    whisperPreference();
    await installExtension("whisper", 180_000, (signal) => whisper.install(signal, undefined,
      reportDownload(event, "whisper", whisper.status().size)));
  });
  ipcMain.handle("extensions:whisper-quality-status", (event) => {
    validateSender(event);
    whisperPreference();
    return whisper.qualityStatus();
  });
  ipcMain.handle("extensions:whisper-quality-install", async (event, quality: unknown) => {
    validateSender(event);
    whisperPreference();
    if (quality !== "base" && quality !== "small" && quality !== "turbo") throw new Error(mt("extensions.downloadFailed"));
    const models = whisperManifest(release.catalog).models;
    const total = quality === "base" ? (models?.vad.size ?? 0) : (models?.vad.size ?? 0) + (models?.[quality]?.size ?? 0);
    await installExtension("whisper", 900_000, (signal) => whisper.installQuality(quality, signal,
      reportDownload(event, "whisper", total)));
  });
  ipcMain.handle("extensions:enable", async (event, enabled: unknown) => {
    validateSender(event);
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    const path = whisperPreference();
    if (enabled === true && !await whisper.verified()) throw new Error(mt("extensions.integrityFailed"));
    validateSender(event);
    if (path !== whisperPreference()) throw new Error(mt("vault.locked"));
    protectedVault.write(path, String(enabled === true));
  });
  let whisperJob: AbortController | undefined;
  let transcriptJob: AbortController | undefined;
  let transcriptRefineJob: AbortController | undefined;
  const persistentWhisperServer = new PersistentWhisperServer();
  app.on("will-quit", () => {
    void persistentWhisperServer.stop();
    miniLlm.stop();
    whisperJob?.abort();
    transcriptJob?.abort();
    transcriptRefineJob?.abort();
  });
  let whisperTail: Promise<unknown> = Promise.resolve();
  /** One Whisper process at a time: voice messages and call transcript sections take turns. */
  function withWhisper<T>(run: () => Promise<T>): Promise<T> {
    const next = whisperTail.then(run, run);
    whisperTail = next.catch(() => {});
    return next;
  }
  ipcMain.handle("extensions:transcribe", async (event, bytes: unknown, language: unknown = "auto", format: unknown = "text", rawOpts?: unknown) => {
    validateSender(event);
    if (checkingExtensionUpdates || installingExtensions) throw new Error(mt("extensions.busy"));
    if (protectedVault.read(whisperPreference()) !== "true" || !types.isUint8Array(bytes) ||
        (language !== "auto" && language !== "de" && language !== "en") || (format !== "text" && format !== "srt")) {
      throw new Error(mt("extensions.invalidAudio"));
    }
    if (whisperJob) throw new Error(mt("extensions.busy"));
    const optsObj = rawOpts && typeof rawOpts === "object" ? rawOpts as { quality?: unknown; vad?: unknown; prompt?: unknown } : undefined;
    const requestedQuality = optsObj?.quality === "turbo" || optsObj?.quality === "small" || optsObj?.quality === "base"
      ? optsObj.quality : "base";
    const job = new AbortController();
    whisperJob = job;
    try {
      const resolved = await whisper.resolveModel(requestedQuality);
      // A call transcript section may hold Whisper for a few seconds; the voice message waits its turn.
      return await withWhisper(() => whisper.transcribe(bytes, language, AbortSignal.any([
        job.signal, profileAbort.signal, AbortSignal.timeout(300_000),
      ]), format, {
        quality: resolved.quality,
        vad: optsObj?.vad === true,
        prompt: typeof optsObj?.prompt === "string" ? optsObj.prompt : undefined,
      }));
    } finally { whisperJob = undefined; }
  });
  ipcMain.handle("extensions:cancel", (event) => {
    validateSender(event);
    whisperJob?.abort();
  });
  ipcMain.handle("extensions:uninstall", async (event) => {
    validateSender(event);
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    if (checkingExtensionUpdates || installingExtensions || whisperJob || transcriptJob || transcriptRefineJob) throw new Error(mt("extensions.busy"));
    protectedVault.write(whisperPreference(), "false");
    installingExtensions++;
    try {
      await persistentWhisperServer.stop();
      await whisper.uninstall();
    }
    finally { installingExtensions--; }
  });
  // F-46: call transcripts. Files live in a folder of the owner's choice; audio waits encrypted in the vault spool.
  function transcriptFolderPreference() {
    if (!active) throw new Error(mt("vault.locked"));
    return join(vault, active.keys.state + "-transcripts-folder");
  }
  function defaultTranscriptFolder() {
    // Lab and test profiles never write into the real documents folder.
    if (process.env.KOALA_LAB_PROFILE) return join(userData, "Anrufe");
    return join(app.getPath("documents"), "KoalaChat", "Anrufe");
  }
  function transcriptFolder() {
    const chosen = readSecure(transcriptFolderPreference());
    return chosen && isAbsolute(chosen) ? chosen : defaultTranscriptFolder();
  }
  function transcriptProfile() {
    if (!active) throw new Error(mt("vault.locked"));
    return transcriptProfileTag(active.keys.state);
  }
  const transcripts = new CallTranscriptStore(transcriptFolder, transcriptProfile);
  const recordings = new CallRecordingStore(transcriptFolder, () => active ? transcriptProfileTag(active.keys.state) : undefined);
  let recordingsFlushed = false;
  ipcMain.handle("recordings:start", async (event, room: unknown, start: unknown) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    return recordings.start(typeof room === "string" ? room : "Anruf", typeof start === "number" ? start : Date.now());
  });
  ipcMain.handle("recordings:append", async (event, id: unknown, pcm16: unknown) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    if (typeof id !== "string" || !types.isUint8Array(pcm16)) throw new Error("Invalid recording chunk");
    await recordings.append(id, pcm16);
  });
  ipcMain.handle("recordings:finish", async (event, id: unknown) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    if (typeof id !== "string") throw new Error("Invalid recording id");
    return recordings.finish(id);
  });
  ipcMain.handle("recordings:open-folder", async (event) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    const error = await shell.openPath(await recordings.folder());
    if (error) throw new Error(error);
  });
  app.on("before-quit", (event) => {
    if (recordingsFlushed) return;
    event.preventDefault();
    recordingsFlushed = true;
    void Promise.race([
      recordings.closeAll().catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
    ]).finally(() => app.quit());
  });
  const transcriptSpool = join(vault, "transcript-spool");
  mkdirSync(transcriptSpool, { recursive: true, mode: 0o700 });
  let transcriptFolderChanging = false;
  let transcriptMetaWrites = 0;
  const maxSpoolAudioBytes = 512 * 1024 * 1024;
  let reservedSpoolBytes = 0;
  function spoolPath(session: unknown, seq?: unknown, kind: "wav" | "info" = "wav") {
    if (!active || vaultMigrating || !validSpoolSession(session) || (seq !== undefined && !validSpoolSeq(seq))) {
      throw new Error("Invalid transcript spool reference");
    }
    requireSecureStorage();
    return join(transcriptSpool, `${active.keys.state}-${session}` + (seq === undefined ? ".json" : `-${seq}.${kind}`));
  }
  ipcMain.handle("transcripts:status", (event) => {
    validateSender(event);
    const chosen = readSecure(transcriptFolderPreference());
    return { folder: transcriptFolder(), custom: Boolean(chosen && isAbsolute(chosen)), profile: transcriptProfile() };
  });
  ipcMain.handle("transcripts:choose-folder", async (event, reset: unknown) => {
    validateSender(event);
    const preference = transcriptFolderPreference();
    const result = reset === true ? undefined : await dialog.showOpenDialog(window, {
      defaultPath: transcriptFolder(), properties: ["openDirectory", "createDirectory"],
    });
    validateSender(event);
    if (preference !== transcriptFolderPreference()) throw new Error(mt("vault.locked"));
    const chosen = result && !result.canceled ? result.filePaths[0] : undefined;
    if (reset !== true && (!chosen || !isAbsolute(chosen))) return transcriptFolder();
    if (transcriptFolderChanging || transcriptMetaWrites) throw new Error(mt("transcripts.folderBusy"));
    transcriptFolderChanging = true;
    try {
      const stateKey = active!.keys.state;
      const names = await readdir(transcriptSpool);
      if (preference !== transcriptFolderPreference()) throw new Error(mt("vault.locked"));
      if (spoolEntries(names, stateKey).size || names.some((name) => name.startsWith(`${stateKey}-`) && name.endsWith(".wav"))) {
        throw new Error(mt("transcripts.folderBusy"));
      }
      if (reset === true) unlinkIfPresent(preference);
      else protectedVault.write(preference, chosen!);
      return transcriptFolder();
    } finally { transcriptFolderChanging = false; }
  });
  ipcMain.handle("transcripts:list", (event) => {
    validateSender(event);
    transcriptFolderPreference();
    return transcripts.list();
  });
  ipcMain.handle("transcripts:read", (event, name: unknown) => {
    validateSender(event);
    transcriptFolderPreference();
    return transcripts.read(name);
  });
  ipcMain.handle("transcripts:write", (event, name: unknown, text: unknown, create: unknown) => {
    validateSender(event);
    transcriptFolderPreference();
    return transcripts.write(name, text, create === true);
  });
  ipcMain.handle("transcripts:trash", (event, name: unknown) => {
    validateSender(event);
    transcriptFolderPreference();
    return transcripts.trash(name);
  });
  ipcMain.handle("transcripts:restore", (event, name: unknown) => {
    validateSender(event);
    transcriptFolderPreference();
    return transcripts.restore(name);
  });
  ipcMain.handle("transcripts:purge", (event, name: unknown) => {
    validateSender(event);
    transcriptFolderPreference();
    return transcripts.purge(name);
  });
  ipcMain.handle("transcripts:claim", (event, name: unknown, trashed: unknown) => {
    validateSender(event);
    transcriptFolderPreference();
    return transcripts.claim(name, trashed);
  });
  ipcMain.handle("transcripts:open", async (event, name: unknown) => {
    validateSender(event);
    transcriptFolderPreference();
    const error = await shell.openPath(await transcripts.pathFor(name ?? undefined));
    if (error) throw new Error(error);
  });
  ipcMain.handle("transcripts:spool-put", async (event, session: unknown, seq: unknown, bytes: unknown, info: unknown) => {
    validateSender(event);
    const path = spoolPath(session, seq);
    const infoPath = spoolPath(session, seq, "info");
    if (!types.isUint8Array(bytes) || bytes.byteLength <= 44 || bytes.byteLength > 19_200_044) {
      throw new Error(mt("extensions.invalidAudio"));
    }
    if (typeof info !== "string" || Buffer.byteLength(info) > 4096) throw new Error("Invalid transcript spool data");
    // Speaker and time first, the audio last: a section exists once its audio is renamed into place, and then
    // everything needed to transcribe it again is on the disk.
    const scope = active!.keys.state;
    const signal = profileAbort.signal;
    reservedSpoolBytes += bytes.byteLength;
    const temp = path + "." + randomUUID() + ".tmp";
    try {
      const names = await readdir(transcriptSpool);
      const sizes = await Promise.all(names.filter((name) => name.startsWith(`${scope}-`) && name.endsWith(".wav"))
        .map((name) => stat(join(transcriptSpool, name)).then((entry) => entry.size, (error) => {
          if (error.code === "ENOENT") return 0;
          throw error;
        })));
      if (sizes.reduce((sum, size) => sum + size, 0) + reservedSpoolBytes > maxSpoolAudioBytes) {
        throw new Error(mt("transcripts.spoolFull"));
      }
      signal.throwIfAborted();
      await protectedVault.writeAsync(infoPath, info, { flush: true });
      signal.throwIfAborted();
      const data = await protectedVault.encodeAttachment(path, bytes);
      signal.throwIfAborted();
      await writeFile(temp, data, { mode: 0o600, flag: "wx", flush: true });
      signal.throwIfAborted();
      await atomicRenameWithRetry(temp, path);
    } finally {
      reservedSpoolBytes -= bytes.byteLength;
      unlinkIfPresent(temp);
    }
  });
  ipcMain.handle("transcripts:spool-meta", async (event, session: unknown, meta: unknown, expectedFolder: unknown) => {
    validateSender(event);
    const path = spoolPath(session);
    if (typeof meta !== "string" || Buffer.byteLength(meta) > 1024 * 1024) throw new Error("Invalid transcript spool data");
    if (transcriptFolderChanging || (expectedFolder !== undefined && expectedFolder !== transcriptFolder())) {
      throw new Error(mt("transcripts.folderBusy"));
    }
    transcriptMetaWrites++;
    try { await protectedVault.writeAsync(path, meta, { flush: true }); }
    finally { transcriptMetaWrites--; }
  });
  ipcMain.handle("transcripts:spool-list", async (event) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    requireSecureStorage();
    const stateKey = active.keys.state;
    const signal = profileAbort.signal;
    const names = await readdir(transcriptSpool);
    signal.throwIfAborted();
    const sessions = spoolEntries(names, stateKey);
    const result: { session: string; meta: string | null; chunks: { seq: number; info: string }[]; audio: number[] }[] = [];
    for (const [session, entry] of sessions) {
      const chunks: { seq: number; info: string }[] = [];
      for (const seq of entry.seqs) {
        signal.throwIfAborted();
        const info = await protectedVault.readAsync(spoolPath(session, seq, "info")).catch(() => null);
        if (info) chunks.push({ seq, info });
      }
      // Sections written before info files existed only have audio; their speaker and time are in the meta.
      const prefix = `${stateKey}-${session}-`;
      const audio = names.flatMap((name) => {
        const match = name.startsWith(prefix) ? /^(\d{1,6})\.wav$/u.exec(name.slice(prefix.length)) : null;
        return match ? [Number(match[1])] : [];
      });
      signal.throwIfAborted();
      result.push({ session, meta: entry.meta ? await protectedVault.readAsync(spoolPath(session)) : null, chunks, audio });
    }
    signal.throwIfAborted();
    return result;
  });
  ipcMain.handle("transcripts:spool-transcribe", async (event, session: unknown, seq: unknown, language: unknown,
    quality: unknown = "base", vad: unknown = false, prompt: unknown = "") => {
    validateSender(event);
    const path = spoolPath(session, seq);
    if ((language !== "auto" && language !== "de" && language !== "en") ||
        (quality !== "base" && quality !== "small" && quality !== "turbo") ||
        protectedVault.read(whisperPreference()) !== "true") throw new Error(mt("extensions.invalidAudio"));
    if (transcriptJob) throw new Error(mt("extensions.busy"));
    const job = new AbortController();
    transcriptJob = job;
    try {
      const signal = AbortSignal.any([job.signal, profileAbort.signal]);
      const resolved = await whisper.resolveModel(quality);
      return await withWhisper(async () => {
        signal.throwIfAborted();
        const bytes = await protectedVault.readAttachment(path);
        if (!bytes.byteLength) throw new Error(mt("extensions.invalidAudio"));
        try {
          return await whisper.transcribe(bytes, language, AbortSignal.any([signal, AbortSignal.timeout(300_000)]), "srt",
            { quality: resolved.quality, vad: vad === true, prompt: typeof prompt === "string" ? prompt : undefined });
        } finally { bytes.fill(0); }
      });
    } finally { transcriptJob = undefined; }
  });
  ipcMain.handle("transcripts:spool-cancel", (event) => {
    validateSender(event);
    transcriptJob?.abort();
  });
  ipcMain.handle("transcripts:spool-drop", async (event, session: unknown, seq: unknown) => {
    validateSender(event);
    if (seq !== undefined && seq !== null) {
      // Audio before info, so a crash in between leaves an info file, never audio without its speaker and time.
      unlinkIfPresent(spoolPath(session, seq));
      unlinkIfPresent(spoolPath(session, seq, "info"));
      return;
    }
    const meta = spoolPath(session);
    const prefix = meta.slice(transcriptSpool.length + 1, -".json".length) + "-";
    const names = (await readdir(transcriptSpool)).filter((name) => name.startsWith(prefix));
    for (const name of names) if (/^\d{1,6}\.wav$/u.test(name.slice(prefix.length))) unlinkIfPresent(join(transcriptSpool, name));
    for (const name of names) if (/^\d{1,6}\.info$/u.test(name.slice(prefix.length))) unlinkIfPresent(join(transcriptSpool, name));
    unlinkIfPresent(meta);
  });
  // F-46 M3: audio of transcribed sections, kept only when the owner switched it on; per profile, encrypted.
  const transcriptAudio = join(vault, "transcript-audio");
  mkdirSync(transcriptAudio, { recursive: true, mode: 0o700 });
  function audioPrefix(file: unknown) {
    if (!active || vaultMigrating || !validTranscriptName(file)) throw new Error("Invalid transcript audio reference");
    requireSecureStorage();
    return `${active.keys.state}-${createHash("sha256").update(file).digest("hex").slice(0, 16)}-`;
  }
  let transcriptAudioJobs = 0;
  ipcMain.handle("transcripts:audio-keep", async (event, session: unknown, seq: unknown, file: unknown) => {
    validateSender(event);
    const from = spoolPath(session, seq);
    const target = join(transcriptAudio, `${audioPrefix(file)}${session}-${seq}.wav`);
    const info = await protectedVault.readAsync(spoolPath(session, seq, "info")).catch(() => null);
    transcriptAudioJobs++;
    try {
      const bytes = await protectedVault.readAttachment(from);
      if (!bytes.byteLength) throw new Error(mt("extensions.invalidAudio"));
      try {
        const data = await protectedVault.encodeAttachment(target, bytes);
        const temp = target + "." + randomUUID() + ".tmp";
        try {
          await writeFile(temp, data, { mode: 0o600, flag: "wx", flush: true });
          await atomicRenameWithRetry(temp, target);
          if (info) await protectedVault.writeAsync(target + ".info", info, { flush: true });
        } finally { unlinkIfPresent(temp); }
      } finally { bytes.fill(0); }
    } finally {
      transcriptAudioJobs--;
    }
  });
  ipcMain.handle("transcripts:audio-list", async (event, files: unknown) => {
    validateSender(event);
    if (!Array.isArray(files) || files.length > 2_000) throw new Error("Invalid transcript audio reference");
    const names = await readdir(transcriptAudio);
    const allNames = new Set(names);
    const result: Record<string, { sections: number; bytes: number; oldest: number; refinable?: number }> = {};
    for (const file of files) {
      if (!validTranscriptName(file)) continue;
      const prefix = audioPrefix(file);
      for (const name of names) {
        if (!name.startsWith(prefix) || !name.endsWith(".wav")) continue;
        const info = await lstat(join(transcriptAudio, name)).catch(() => undefined);
        if (!info?.isFile()) continue;
        const entry = result[file] ?? { sections: 0, bytes: 0, oldest: info.mtimeMs };
        entry.sections++;
        entry.bytes += info.size;
        entry.oldest = Math.min(entry.oldest, info.mtimeMs);
        if (allNames.has(name + ".info")) entry.refinable = (entry.refinable ?? 0) + 1;
        result[file] = entry;
      }
    }
    return result;
  });
  async function readTranscriptAudioSegments(file: unknown) {
    const prefix = audioPrefix(file);
    await transcripts.read(file);
    const names = await readdir(transcriptAudio);
    const segments: (TranscriptAudioSegmentInfo & { path: string })[] = [];
    for (const name of names) {
      const parsedName = parseArchivedAudioName(name, prefix);
      if (!parsedName) continue;
      const path = join(transcriptAudio, name);
      const info = await lstat(path).catch(() => undefined);
      if (!info?.isFile()) continue;
      let at = Math.round(info.mtimeMs);
      let speaker = "";
      let source = `${parsedName.session}`;
      const meta = await protectedVault.readAsync(path + ".info").catch(() => null);
      if (meta) {
        try {
          const parsed = JSON.parse(meta) as { at?: unknown; speaker?: unknown; source?: unknown };
          if (typeof parsed.at === "number" && Number.isSafeInteger(parsed.at)) at = parsed.at;
          if (typeof parsed.speaker === "string" && parsed.speaker.length <= 512) speaker = parsed.speaker;
          if (typeof parsed.source === "string" && parsed.source.length <= 512) source = parsed.source;
        } catch { /* fallback to file mtime */ }
      }
      // Encrypted attachment envelope adds a small overhead; subtract approximate header when estimating duration.
      const approxPcm = Math.max(0, info.size - 72);
      segments.push({
        session: parsedName.session,
        seq: parsedName.seq,
        at,
        speaker,
        source,
        bytes: info.size,
        durationMs: Math.round(approxPcm / 32),
        path,
      });
    }
    segments.sort((a, b) => a.at - b.at || a.session.localeCompare(b.session) || a.seq - b.seq);
    return segments.slice(0, 2_000);
  }
  ipcMain.handle("transcripts:audio-segments", async (event, file: unknown) => {
    validateSender(event);
    const segments = await readTranscriptAudioSegments(file);
    return segments.map(({ path: _path, ...rest }) => rest);
  });
  ipcMain.handle("transcripts:audio-read", async (event, file: unknown, session: unknown, seq: unknown) => {
    validateSender(event);
    if (!validSpoolSession(session) || !validSpoolSeq(seq)) throw new Error("Invalid transcript audio reference");
    const prefix = audioPrefix(file);
    await transcripts.read(file);
    const path = join(transcriptAudio, `${prefix}${session}-${seq}.wav`);
    const info = await lstat(path).catch(() => undefined);
    if (!info?.isFile() || info.isSymbolicLink()) throw new Error(mt("extensions.invalidAudio"));
    const data = await protectedVault.readAttachment(path);
    const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    try {
      if (!isValidArchivedWav(buf)) throw new Error(mt("extensions.invalidAudio"));
      return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    } finally {
      buf.fill(0);
    }
  });
  ipcMain.handle("transcripts:audio-save", async (event, file: unknown, speakerFilter: unknown) => {
    validateSender(event);
    const initialPrefix = audioPrefix(file);
    const filter = typeof speakerFilter === "string" && speakerFilter.length > 0 && speakerFilter.length <= 512 ? speakerFilter : undefined;
    const allSegments = await readTranscriptAudioSegments(file);
    const chosen = filter === undefined
      ? allSegments
      : filter === "__unknown__"
        ? allSegments.filter((s) => s.speaker === "")
        : allSegments.filter((s) => s.speaker === filter);
    if (!chosen.length) throw new Error(mt("transcripts.whisperNoAudio"));
    const stem = String(file).replace(/\.md$/iu, "").replace(/[<>:"/\\|?*]+/gu, "_").slice(0, 100) || "anruf";
    const speakerSlug = filter && filter !== "__unknown__"
      ? "-" + filter.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 40)
      : filter === "__unknown__" ? "-unknown" : "";
    const owner = BrowserWindow.fromWebContents(event.sender);
    const saveOpts = {
      defaultPath: `${stem}${speakerSlug}.wav`,
      filters: [{ name: "WAV Audio", extensions: ["wav"] }],
    };
    const pick = owner ? await dialog.showSaveDialog(owner, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (pick.canceled || !pick.filePath) return { saved: false };
    validateSender(event);
    if (audioPrefix(file) !== initialPrefix) return { saved: false };
    const sections: ExportAudioSection[] = chosen.map((s) => ({ path: s.path, at: s.at, speaker: s.speaker, source: s.source }));
    const signal = AbortSignal.any([profileAbort.signal, AbortSignal.timeout(300_000)]);
    transcriptAudioJobs++;
    try {
      const res = await mixTranscriptAudioToFile(sections, (p) => {
        signal.throwIfAborted();
        return protectedVault.readAttachment(p);
      }, pick.filePath, signal);
      return { saved: true, durationMs: res.durationMs, sections: res.sections };
    } finally {
      transcriptAudioJobs--;
    }
  });
  ipcMain.handle("transcripts:audio-refine", async (event, file: unknown, language: unknown, quality: unknown) => {
    validateSender(event);
    if ((language !== "de" && language !== "en" && language !== "auto") ||
        (quality !== "base" && quality !== "small" && quality !== "turbo") ||
        protectedVault.read(whisperPreference()) !== "true") throw new Error(mt("extensions.invalidAudio"));
    if (transcriptRefineJob || transcriptJob || whisperJob) throw new Error(mt("extensions.busy"));
    const prefix = audioPrefix(file);
    const job = new AbortController();
    const signal = AbortSignal.any([profileAbort.signal, job.signal]);
    transcriptRefineJob = job;
    try {
      await transcripts.read(file);
      const sections: { path: string; at: number; speaker: string; source: string }[] = [];
      for (const name of await readdir(transcriptAudio)) {
        signal.throwIfAborted();
        if (!name.startsWith(prefix) || !/^[0-9a-f-]{36}-\d{1,6}\.wav$/u.test(name.slice(prefix.length))) continue;
        const path = join(transcriptAudio, name);
        const data = await protectedVault.readAsync(path + ".info").catch(() => null);
        if (!data) continue;
        let parsed: { at?: unknown; speaker?: unknown; source?: unknown };
        try { parsed = JSON.parse(data) as { at?: unknown; speaker?: unknown; source?: unknown }; }
        catch { continue; }
        const { at, speaker, source } = parsed;
        if (typeof at !== "number" || !Number.isSafeInteger(at) || typeof speaker !== "string" || speaker.length > 512) continue;
        sections.push({ path, at, speaker, source: typeof source === "string" ? source : name });
        if (sections.length > 2_000) throw new Error(mt("transcripts.spoolFull"));
      }
      if (!sections.length) throw new Error(mt("transcripts.whisperNoAudio"));
      const resolved = await whisper.resolveModel(quality);
      const results: { at: number; speaker: string; srt: string }[] = [];
      for await (const { wav, at, speaker } of transcriptAudioWindows(sections, (path) => {
        signal.throwIfAborted();
        return protectedVault.readAttachment(path);
      })) {
        try {
          const srt = await withWhisper(() => whisper.transcribe(wav, language, AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
            "srt", { quality: resolved.quality, vad: false }));
          results.push({ at, speaker, srt });
        } finally { wav.fill(0); }
      }
      signal.throwIfAborted();
      return results;
    } finally { transcriptRefineJob = undefined; }
  });
  ipcMain.handle("transcripts:audio-drop", async (event, file: unknown) => {
    validateSender(event);
    const prefix = audioPrefix(file);
    for (const name of await readdir(transcriptAudio)) if (name.startsWith(prefix)) unlinkIfPresent(join(transcriptAudio, name));
  });
  /** Deletes this profile's kept audio older than `days`; 0 (audio off) deletes all of it. */
  ipcMain.handle("transcripts:audio-sweep", async (event, days: unknown) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 3_650) throw new Error("Invalid retention");
    const prefix = active.keys.state + "-";
    const before = Date.now() - days * 86_400_000;
    let removed = 0;
    for (const name of await readdir(transcriptAudio)) {
      if (!name.startsWith(prefix)) continue;
      const info = await lstat(join(transcriptAudio, name)).catch(() => undefined);
      if (info?.isFile() && (days === 0 || info.mtimeMs <= before)) { unlinkIfPresent(join(transcriptAudio, name)); removed++; }
    }
    return removed;
  });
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
    protectedVault.write(file, JSON.stringify(extraSessions));
  }
  function saveLlmProfiles() {
    const file = llmProfilesPath();
    if (!file) throw new Error("No active Matrix session");
    requireSecureStorage();
    protectedVault.write(file, JSON.stringify(llmProfiles));
  }
  function activateSession(session: Session) {
    active = { session, keys: profileKeys(session), origin: new URL(session.baseUrl).origin };
    extraSessions = loadExtraSessions();
    llmProfiles = loadLlmProfiles();
  }
  function loadSession() {
    sessionReadError = undefined;
    if (protectedVault.locked) return;
    try {
      const stored = readSecure(sessionFile);
      if (stored !== null) activateSession(parseSession(stored));
    } catch (error) {
      sessionReadError = error;
    }
  }
  loadSession();
  let closePopup: (() => void) | undefined;
  let closeToast: (() => void) | undefined;
  let clearPendingUpdate: (() => void) | undefined;
  let overlayWindow: ReturnType<typeof setupOverlayWindow> | undefined;
  function clearSessionMemory() {
    closePopup?.();
    closeToast?.();
    overlayWindow?.clear();
    clearAllowedGifUrls();
    approvedCallHosts.clear();
    pendingDeepLinks.length = 0;
    pendingCatalogEnvelope = undefined;
    void recordings.closeAll().catch(() => {});
    clearMapTileCache();
    profileAbort.abort();
    profileAbort = new AbortController();
    for (const ctrl of llmStreams.values()) ctrl.abort();
    llmStreams.clear();
    for (const ctrl of llmQuickAborts.values()) ctrl.abort();
    llmQuickAborts.clear();
    void persistentWhisperServer.stop();
    miniLlm.stop();
    for (const note of visibleNotifications) note.close();
    visibleNotifications.clear();
    active = undefined;
    extraSessions = [];
    rtcOrigins.clear();
    llmProfiles = [];
    sessionReadError = undefined;
  }
  function lockProtectedProfile() {
    petWindow?.suspend();
    if (!protectedVault.configured) return;
    clearSessionMemory();
    protectedVault.lock();
    unreadBadgeCount = 0;
    app.setBadgeCount(0);
    if (process.platform === "win32") window.setOverlayIcon(null, "");
    setImmediate(() => { if (!window.isDestroyed()) void window.loadURL(entry); });
  }
  ipcMain.handle("profile-protection:status", (event) => {
    validateSender(event, true);
    return { enabled: protectedVault.configured, locked: protectedVault.locked };
  });
  ipcMain.handle("profile-protection:enable", async (event, passphrase: unknown, recovery: unknown) => {
    validateSender(event);
    if (!active || loggingIn || attachmentWritePath || vaultMigrating || refreshing.size > 0 ||
        transcriptMetaWrites > 0 || transcriptFolderChanging || whisperJob || transcriptJob || transcriptRefineJob ||
        typeof passphrase !== "string" || typeof recovery !== "string") {
      throw new Error(mt("vault.setupFailed"));
    }
    requireSecureStorage();
    vaultMigrating = true;
    try {
      await mediaCacheWrites;
      await protectedVault.drainAll();
      await protectedVault.enable(passphrase, recovery);
    }
    finally {
      vaultMigrating = false;
      if (protectedVault.configured) lockProtectedProfile();
    }
  });
  ipcMain.handle("profile-protection:unlock", async (event, credential: unknown, recovery: unknown) => {
    validateSender(event, true);
    if (typeof credential !== "string" || !await protectedVault.unlock(credential, recovery === true)) return false;
    loadSession();
    setImmediate(() => { if (!window.isDestroyed()) void window.loadURL(entry); });
    return true;
  });
  ipcMain.handle("profile-protection:lock", (event) => {
    validateSender(event);
    lockProtectedProfile();
  });
  let closeId = 0;
  let closeRequest: { id: number; timeout: NodeJS.Timeout } | undefined;
  let closeApproved = false;
  window.on("close", (event) => {
    if (closeApproved || window.webContents.isCrashed()) return;
    if (quitting && !active) return;
    if (closeToTray && !quitting && !active && tray) {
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
      quitting = false;
      clearPendingUpdate?.();
      if (window.isDestroyed()) return;
      window.webContents.send("drafts:close-cancelled");
      void dialog.showMessageBox(window, {
        type: "warning", message: mt("desktop.closeConfirmWarning"),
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
        lockProtectedProfile();
        window.hide();
        return;
      }
      closeApproved = true;
      setImmediate(() => window.close());
    } else {
      quitting = false;
      clearPendingUpdate?.();
    }
  });
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    let target: URL;
    try { target = new URL(details.url); }
    catch { callback({ cancel: true }); return; }
    const local = target.protocol === "koala:" && target.host === "app";
    let allowedOrigin = active?.origin === target.origin;
    if (!allowedOrigin && extraSessions.length) {
      for (const item of extraSessions) {
        if (item.baseUrl.startsWith(target.origin)) {
          try { if (new URL(item.baseUrl).origin === target.origin) { allowedOrigin = true; break; } } catch {}
        }
      }
    }
    const matrix = allowedOrigin && ["https:", "http:"].includes(target.protocol);
    const rtc = rtcOrigins.has(target.origin === "null" ? `${target.protocol}//${target.host}` : target.origin);
    callback({ cancel: !local && !matrix && !rtc });
  });
  ipcMain.handle("session:login", async (event, server: unknown, user: unknown, password: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (active || sessionReadError || loggingIn) throw new Error("A Matrix session is already active");
    loggingIn = true;
    try {
      const session = await login(server, user, password);
      validateSender(event);
      protectedVault.write(sessionFile, JSON.stringify(session));
      activateSession(session);
      return publicSession(session);
    } finally {
      loggingIn = false;
    }
  });
  ipcMain.handle("session:register", async (event, server: unknown, step: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (active || sessionReadError || loggingIn) throw new Error("A Matrix session is already active");
    loggingIn = true;
    try {
      const reply = await registration(server, step);
      if (!reply.session) return reply;
      validateSender(event);
      protectedVault.write(sessionFile, JSON.stringify(reply.session));
      activateSession(reply.session);
      return { ...reply, session: publicSession(reply.session) };
    } finally {
      loggingIn = false;
    }
  });
  // The login form checks the homeserver while people type. The renderer debounces and caches;
  // this bucket bounds discovery traffic even if the renderer misbehaves (burst 6, then 1 per 4 s).
  let discoveryTokens = 6;
  let discoveryRefilled = Date.now();
  ipcMain.handle("session:login-flows", (event, server: unknown) => {
    validateSender(event);
    const now = Date.now();
    discoveryTokens = Math.min(6, discoveryTokens + (now - discoveryRefilled) / 4_000);
    discoveryRefilled = now;
    if (discoveryTokens < 1) throw new Error("RATE_LIMIT:" + Math.ceil((1 - discoveryTokens) * 4));
    discoveryTokens -= 1;
    return discoverLoginFlows(server);
  });
  const oauthClientsFile = join(userData, "oauth-clients.json");
  const legacyOauthClientsFile = join(vault, "oauth-clients.json");
  if (!existsSync(oauthClientsFile) && existsSync(legacyOauthClientsFile)) {
    const tmp = oauthClientsFile + "." + randomUUID() + ".tmp";
    try {
      const legacyRaw = readFileSync(legacyOauthClientsFile, "utf8");
      writeFileSync(tmp, legacyRaw, { mode: 0o600, flush: true });
      renameSync(tmp, oauthClientsFile);
      unlinkIfPresent(legacyOauthClientsFile);
    } catch { /* Ignore unreadable legacy file; remove below if still present. */ }
    finally { unlinkIfPresent(tmp); }
  }
  unlinkIfPresent(legacyOauthClientsFile);
  const oauthClients: ClientStore = {
    get(key) {
      try {
        const value = (JSON.parse(readFileSync(oauthClientsFile, "utf8")) as Record<string, unknown>)[key];
        return typeof value === "string" ? value : undefined;
      } catch { return undefined; }
    },
    set(key, clientId) {
      let all: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(readFileSync(oauthClientsFile, "utf8")) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) all = parsed as Record<string, unknown>;
      } catch { /* first client */ }
      delete all[key];
      all[key] = clientId;
      const keys = Object.keys(all);
      while (keys.length > 32) {
        delete all[keys.shift()!];
      }
      const tmp = oauthClientsFile + "." + randomUUID() + ".tmp";
      try {
        writeFileSync(tmp, JSON.stringify(all), { mode: 0o600, flush: true });
        renameSync(tmp, oauthClientsFile);
      } finally { unlinkIfPresent(tmp); }
    },
  };
  /**
   * Signs in in the system browser and returns over a one-shot loopback server. OAuth 2.0
   * (authorization code + PKCE) when the homeserver delegates auth, else legacy SSO with a login token.
   */
  async function browserLogin(server: unknown, create = false): Promise<Session> {
    const flows = await discoverLoginFlows(server);
    const metadata = flows.oauth ? await discoverOAuth(flows.baseUrl) : undefined;
    if (!metadata && !flows.sso) throw new Error("LOGIN_NO_BROWSER_FLOW");
    const state = randomBytes(16).toString("base64url");
    const pkce = pkcePair();
    const deviceId = newDeviceId();
    let callbackServer: ReturnType<typeof createServer> | undefined;
    let oauthInfo: OAuthSessionInfo | undefined;
    let redirectUri = "";
    let cancelled = false;
    try {
      const params = await new Promise<URLSearchParams>((resolveParams, rejectParams) => {
        const timeout = setTimeout(() => { cancelled = true; rejectParams(new Error("Browser login timed out")); }, 300_000);
        const page = (ok: boolean) => `<!doctype html><html lang="${getMainLocale()}"><meta charset="utf-8"><h1>${
          mt(ok ? "desktop.ssoSuccessTitle" : "desktop.ssoCancelledTitle")}</h1>${ok ? `<p>${mt("desktop.ssoSuccessBody")}</p>` : ""}</html>`;
        let settled = false;
        callbackServer = createServer((req, res) => {
          if (settled) {
            res.writeHead(409).end();
            return;
          }
          let url: URL;
          try {
            url = new URL(req.url || "/", "http://127.0.0.1");
          } catch {
            res.writeHead(400).end();
            return;
          }
          const expectedPath = metadata ? "/callback" : `/callback/${state}`;
          if (url.pathname !== expectedPath) {
            res.writeHead(404).end();
            return;
          }
          const sameState = (candidate: string | null) => {
            if (!candidate) return false;
            const a = Buffer.from(candidate, "utf8");
            const b = Buffer.from(state, "utf8");
            return a.length === b.length && timingSafeEqual(a, b);
          };
          const valid = metadata
            ? sameState(url.searchParams.get("state")) && Boolean(url.searchParams.get("code"))
            : Boolean(url.searchParams.get("loginToken"));
          if (metadata && !sameState(url.searchParams.get("state"))) {
            // Not our request (stale tab or a forged redirect): ignore it and keep waiting.
            res.writeHead(400, { "content-type": "text/html; charset=utf-8" }).end(page(false));
            return;
          }
          settled = true;
          res.writeHead(valid ? 200 : 400, { "content-type": "text/html; charset=utf-8" }).end(page(valid));
          clearTimeout(timeout);
          if (valid) resolveParams(url.searchParams);
          else rejectParams(new Error("Browser login cancelled"));
        });
        callbackServer.on("error", (error) => { clearTimeout(timeout); rejectParams(error); });
        callbackServer.listen(0, "127.0.0.1", () => {
          void (async () => {
            const port = (callbackServer!.address() as { port: number }).port;
            redirectUri = metadata ? `http://127.0.0.1:${port}/callback` : `http://127.0.0.1:${port}/callback/${state}`;
            let target: string;
            if (metadata) {
              const clientId = await registerClient(metadata, redirectUri, oauthClients);
              oauthInfo = {
                issuer: metadata.issuer, clientId, tokenEndpoint: metadata.token_endpoint,
                ...(metadata.revocation_endpoint ? { revocationEndpoint: metadata.revocation_endpoint } : {}),
                ...(metadata.account_management_uri ? { accountUrl: metadata.account_management_uri } : {}),
              };
              target = authorizationUrl(metadata, {
                clientId, redirectUri, scope: deviceScope(deviceId), state, challenge: pkce.challenge, locale: getMainLocale(), create,
              });
            } else {
              target = `${flows.baseUrl}/_matrix/client/v3/login/sso/redirect?redirectUrl=${encodeURIComponent(redirectUri)}`;
            }
            if (cancelled) return;
            if (process.env.KOALA_TEST_BROWSER_LOGIN_FILE && process.env.KOALA_LAB_PROFILE) {
              writeFileSync(process.env.KOALA_TEST_BROWSER_LOGIN_FILE, target);
            } else if (process.env.KOALA_TEST_SSO_AUTO === "1" && process.env.KOALA_LAB_PROFILE) {
              void fetch(target, { redirect: "follow" }).catch(rejectParams);
            } else {
              await shell.openExternal(target);
            }
          })().catch((error) => { clearTimeout(timeout); rejectParams(error); });
        });
      });
      if (!metadata || !oauthInfo) return loginWithToken(flows.baseUrl, params.get("loginToken")!);
      if (protectedVault.locked) throw new Error(mt("vault.locked"));
      const tokens = await exchangeCode(oauthInfo, params.get("code")!, redirectUri, pkce.verifier);
      if (protectedVault.locked) {
        void revokeTokens(oauthInfo, { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }).catch(() => {});
        throw new Error(mt("vault.locked"));
      }
      const whoami = await httpFetch(flows.baseUrl + "/_matrix/client/v3/account/whoami", {
        allowLab: isLabHomeserver(flows.baseUrl),
        signal: AbortSignal.timeout(15_000),
        headers: { authorization: "Bearer " + tokens.accessToken },
      });
      if (!whoami.ok) throw new Error("OAUTH_WHOAMI_FAILED:" + whoami.status);
      const identity = await whoami.json() as { user_id?: unknown; device_id?: unknown };
      if (typeof identity.device_id !== "string" || identity.device_id !== deviceId) throw new Error("OAUTH_DEVICE_MISMATCH");
      return parseSession(JSON.stringify({
        baseUrl: flows.baseUrl, userId: identity.user_id, deviceId, accessToken: tokens.accessToken,
        storagePassword: randomUUID() + randomUUID(), refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt,
        oauth: oauthInfo,
      }));
    } finally {
      cancelled = true;
      await new Promise<void>((done) => {
        if (!callbackServer) { done(); return; }
        callbackServer.closeAllConnections?.();
        callbackServer.close(() => done());
      });
    }
  }
  ipcMain.handle("session:login-sso", async (event, server: unknown, create: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (active || sessionReadError || loggingIn) throw new Error("A Matrix session is already active");
    loggingIn = true;
    try {
      const session = await browserLogin(server, create === true);
      try {
        validateSender(event);
        if (active || sessionReadError) throw new Error("A Matrix session is already active");
      } catch (guardError) {
        if (session.oauth) await revokeTokens(session.oauth, session).catch(() => {});
        throw guardError;
      }
      protectedVault.write(sessionFile, JSON.stringify(session));
      activateSession(session);
      return publicSession(session);
    } finally {
      loggingIn = false;
    }
  });
  function storeSession(session: Session) {
    if (active?.session.userId === session.userId && active.session.deviceId === session.deviceId) {
      active.session = session;
      protectedVault.write(sessionFile, JSON.stringify(session));
    } else if (extraSessions.some((item) => item.userId === session.userId)) {
      extraSessions = extraSessions.map((item) => item.userId === session.userId ? session : item);
      saveExtraSessions();
    }
  }
  function ownSession(userId: unknown): Session {
    const session = typeof userId === "string" ? [active?.session, ...extraSessions].find((item) => item?.userId === userId) : undefined;
    if (!session) throw new Error("Unknown Matrix session");
    return session;
  }
  // One refresh at a time per account: a refresh token is single-use on MAS.
  const refreshing = new Map<string, Promise<{ accessToken: string; expiresAt?: number }>>();
  ipcMain.handle("session:refresh", (event, userId: unknown) => {
    validateSender(event);
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    const session = ownSession(userId);
    if (!session.oauth || !session.refreshToken) throw new Error("OAUTH_REFRESH_REVOKED");
    const key = session.userId;
    let pending = refreshing.get(key);
    if (!pending) {
      const started = session;
      pending = refreshTokens(started.oauth!, started.refreshToken!).then((tokens) => {
        if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
        const current = ownSession(key);
        if (current.deviceId !== started.deviceId) throw new Error("OAUTH_REFRESH_REVOKED");
        storeSession({
          ...current, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken ?? current.refreshToken,
          ...(tokens.expiresAt ? { expiresAt: tokens.expiresAt } : {}),
        });
        return { accessToken: tokens.accessToken, ...(tokens.expiresAt ? { expiresAt: tokens.expiresAt } : {}) };
      }).finally(() => refreshing.delete(key));
      refreshing.set(key, pending);
    }
    return pending;
  });
  ipcMain.handle("session:revoke", async (event, userId: unknown) => {
    validateSender(event);
    const session = ownSession(userId);
    if (!session.oauth) return false;
    await revokeTokens(session.oauth, session);
    return true;
  });
  ipcMain.handle("session:account-url", (event, userId: unknown, action: unknown, deviceId: unknown) => {
    validateSender(event);
    const session = ownSession(userId);
    if (!session.oauth?.accountUrl ||
        !["org.matrix.session_end", "org.matrix.sessions_list", "org.matrix.profile"].includes(action as string) ||
        (deviceId !== undefined && (typeof deviceId !== "string" || deviceId.length > 256))) return null;
    const url = accountActionUrl(session.oauth.accountUrl, action as "org.matrix.session_end", deviceId as string | undefined);
    void shell.openExternal(url);
    return url;
  });
  ipcMain.handle("rtc:check", (event, service: unknown) => {
    validateSender(event);
    return checkRtcService(service, isLabHomeserver(active?.session.baseUrl));
  });
  // Homeservers without a transport of their own may announce one on the domain of the user ID.
  ipcMain.handle("rtc:well-known", async (event, userId: unknown) => {
    validateSender(event);
    const domain = ownSession(userId).userId.split(":").slice(1).join(":");
    try {
      const response = await fetchPublicMedia(new URL(`https://${domain}/.well-known/matrix/client`), AbortSignal.timeout(8_000));
      if (!response.ok || !response.body) return [];
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > 65_536) return [];
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      const text = new TextDecoder().decode(bytes);
      return text ? wellKnownTransports(JSON.parse(text), isLabHomeserver(ownSession(userId).baseUrl)) : [];
    } catch {
      return [];
    }
  });
  // MatrixRTC calls: the token exchange happens here so only the SFU it names becomes reachable.
  ipcMain.handle("rtc:token", async (event, userId: unknown, request: unknown) => {
    validateSender(event);
    const session = ownSession(userId);
    if (!request || typeof request !== "object") throw new Error("Invalid RTC request");
    const raw = request as Record<string, unknown>;
    const transport = raw.transport && typeof raw.transport === "object" ? raw.transport as Record<string, unknown> : {};
    // S-03: a call membership of another room member can name any server; say so before joining.
    // With MSC4195 (`url`) the homeserver itself fetches the token, so only the older direct
    // service hands the OpenID token to a server outside it.
    const host = new URL(transportHost({ livekit_service_url: transport.livekit_service_url, url: transport.url },
      isLabHomeserver(session.baseUrl))).host;
    if (typeof transport.url !== "string" && !ownCallHost("https://" + host, session) && !approvedCallHosts.has(host)) {
      const { response } = await dialog.showMessageBox(window, {
        type: "warning", title: mt("desktop.foreignCallTitle"), message: mt("desktop.foreignCallMessage", { host }),
        detail: mt("desktop.foreignCallDetail"), buttons: [mt("common.cancel"), mt("desktop.foreignCallJoin")],
        defaultId: 0, cancelId: 0, noLink: true,
      });
      validateSender(event);
      if (!active || profileAbort.signal.aborted || ownSession(userId).deviceId !== session.deviceId) {
        throw new Error(mt("vault.locked"));
      }
      if (response !== 1) throw new Error("RTC_FOREIGN_DECLINED");
      approvedCallHosts.add(host);
    }
    const callAbort = profileAbort.signal;
    const token = await fetchSfuToken(session, {
      roomId: raw.roomId as string, memberId: raw.memberId as string,
      transport: { livekit_service_url: transport.livekit_service_url, url: transport.url, server_name: transport.server_name },
    } satisfies RtcTokenRequest);
    validateSender(event);
    if (!active || callAbort.aborted || ownSession(userId).deviceId !== session.deviceId) {
      throw new Error(mt("vault.locked"));
    }
    for (const origin of sfuOrigins(token.url)) rtcOrigins.set(origin, (rtcOrigins.get(origin) ?? 0) + 1);
    return { url: token.url, jwt: token.jwt };
  });
  // A call that ended no longer needs its SFU: the renderer may not reach it afterwards (S-06).
  ipcMain.handle("rtc:release", (event, url: unknown) => {
    validateSender(event, true);
    let origins: string[];
    try { origins = sfuOrigins(sfuUrl(url, true)); } catch { return; }
    for (const origin of origins) {
      const count = (rtcOrigins.get(origin) ?? 0) - 1;
      if (count > 0) rtcOrigins.set(origin, count);
      else rtcOrigins.delete(origin);
    }
  });
  ipcMain.handle("session:list-extra", (event) => {
    validateSender(event);
    return active ? extraSessions.map(publicSession) : [];
  });
  ipcMain.handle("session:add-extra", async (event, server: unknown, user: unknown, password: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    if (!active || loggingIn) throw new Error("Primary session required");
    loggingIn = true;
    try {
      const session = await login(server, user, password);
      validateSender(event);
      if (session.userId === active.session.userId) throw new Error("Account already connected as primary session");
      extraSessions = [...extraSessions.filter((item) => item.userId !== session.userId), session];
      saveExtraSessions();
      return publicSession(session);
    } finally {
      loggingIn = false;
    }
  });
  ipcMain.handle("session:add-extra-browser", async (event, server: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    if (!active || loggingIn) throw new Error("Primary session required");
    loggingIn = true;
    try {
      const session = await browserLogin(server);
      try {
        validateSender(event);
        if (!active) throw new Error("Primary session required");
      } catch (guardError) {
        if (session.oauth) await revokeTokens(session.oauth, session).catch(() => {});
        throw guardError;
      }
      if (session.userId === active.session.userId) {
        if (session.oauth) await revokeTokens(session.oauth, session).catch(() => {});
        throw new Error("Account already connected as primary session");
      }
      extraSessions = [...extraSessions.filter((item) => item.userId !== session.userId), session];
      saveExtraSessions();
      return publicSession(session);
    } finally {
      loggingIn = false;
    }
  });
  ipcMain.handle("session:remove-extra", (event, userId: unknown) => {
    validateSender(event);
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    if (!active || typeof userId !== "string") throw new Error("Invalid extra session");
    extraSessions = extraSessions.filter((item) => item.userId !== userId);
    saveExtraSessions();
  });
  function attachmentPath(event: IpcMainInvokeEvent, scope: unknown, id: unknown) {
    validateSender(event);
    if (vaultMigrating || !active || scope !== active.keys.state ||
        typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
      throw new Error("Invalid attachment reference");
    }
    requireSecureStorage();
    return join(attachmentVault, scope + "-" + id);
  }
  const activeAttachmentReads = new Set<Promise<void>>();
  ipcMain.handle("attachment:store", async (event, scope: unknown, id: unknown, bytes: unknown) => {
    const path = attachmentPath(event, scope, id);
    const maxSingleAttachment = 256 * 1024 * 1024;
    if (!types.isUint8Array(bytes) || !bytes.byteLength || bytes.byteLength > maxSingleAttachment) {
      throw new Error("Invalid attachment data");
    }
    if (attachmentWritePath) throw new Error("Attachment vault write in progress");
    const signal = profileAbort.signal;
    const prefix = active!.keys.state + "-";
    const temp = path + "." + randomUUID() + ".tmp";
    attachmentWritePath = path;
    try {
      const data = await protectedVault.encodeAttachment(path, bytes);
      signal.throwIfAborted();
      const entries = await readdir(attachmentVault, { withFileTypes: true });
      const stored = entries
        .filter((file) => file.isFile() && file.name.startsWith(prefix) && !file.name.endsWith(".tmp"))
        .map((file) => join(attachmentVault, file.name))
        .filter((file) => file !== path);
      const sizes = await Promise.all(stored.map((file) => stat(file).then((s) => s.size).catch(() => 0)));
      const usage = sizes.reduce((total, size) => total + size, data.length);
      const vaultLimit = stored.length === 0 ? Math.ceil(maxSingleAttachment * 1.4) : 44 * 1024 * 1024;
      if (stored.length >= 64 || usage > vaultLimit) throw new Error("Attachment vault limit exceeded");
      await writeFile(temp, data, { mode: 0o600, flag: "wx", flush: true, signal });
      signal.throwIfAborted();
      await atomicRenameWithRetry(temp, path);
    } finally {
      attachmentWritePath = undefined;
      unlinkIfPresent(temp);
    }
  });
  ipcMain.handle("attachment:read", async (event, scope: unknown, id: unknown) => {
    const path = attachmentPath(event, scope, id);
    const signal = profileAbort.signal;
    while (activeAttachmentReads.size >= 2) {
      signal.throwIfAborted();
      let onAbort!: () => void;
      const abortPromise = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
      });
      abortPromise.catch(() => {});
      try { await Promise.race([...activeAttachmentReads, abortPromise]); }
      finally { signal.removeEventListener("abort", onAbort); }
      signal.throwIfAborted();
    }
    let release!: () => void;
    const slot = new Promise<void>((resolve) => { release = resolve; });
    activeAttachmentReads.add(slot);
    try {
      const bytes = await protectedVault.readAttachment(path);
      if (signal.aborted) {
        bytes.fill(0);
        signal.throwIfAborted();
      }
      return bytes;
    } finally {
      activeAttachmentReads.delete(slot);
      release();
    }
  });
  ipcMain.handle("attachment:discard", (event, scope: unknown, id: unknown) => {
    const path = attachmentPath(event, scope, id);
    if (attachmentWritePath === path) throw new Error("Attachment vault write in progress");
    unlinkIfPresent(path);
  });
  const mediaCacheMaxEntries = 128;
  const mediaCacheMaxBytes = 64 * 1024 * 1024;
  const mediaCacheMaxItemBytes = 10 * 1024 * 1024;
  const mediaCacheMagic = Buffer.from("KOALAMEDIA1\n", "utf8");
  const mediaCacheMimePattern = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu;
  let mediaCacheWrites: Promise<void> = Promise.resolve();
  function mediaCachePath(event: IpcMainInvokeEvent, key: unknown): string {
    validateSender(event);
    if (!active || loggingIn || vaultMigrating) throw new Error("No active profile");
    if (typeof key !== "string" || !key || key.length > 1024) throw new Error("Invalid media cache key");
    requireSecureStorage();
    const digest = createHash("sha256").update(key).digest("hex");
    return join(mediaCacheVault, `${active.keys.state}-${digest}`);
  }
  async function mediaCacheProfileEntries(prefix: string) {
    const names = (await readdir(mediaCacheVault)).filter((name) => name.startsWith(prefix) && !name.endsWith(".tmp"));
    const results = await Promise.all(names.map(async (name) => {
      const full = join(mediaCacheVault, name);
      try {
        const info = await stat(full);
        return info.isFile() ? { path: full, size: info.size, mtimeMs: info.mtimeMs } : undefined;
      } catch {
        return undefined;
      }
    }));
    return results.filter((item): item is { path: string; size: number; mtimeMs: number } => Boolean(item));
  }
  ipcMain.handle("media-cache:put", async (event, key: unknown, mime: unknown, bytes: unknown) => {
    const path = mediaCachePath(event, key);
    if (typeof mime !== "string" || !mime || mime.length > 128 || !mediaCacheMimePattern.test(mime)) {
      throw new Error("Invalid media mime type");
    }
    if (!types.isUint8Array(bytes) || !bytes.byteLength || bytes.byteLength > mediaCacheMaxItemBytes) {
      throw new Error("Invalid media cache data");
    }
    const signal = profileAbort.signal;
    const prefix = active!.keys.state + "-";
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const header = Buffer.from(JSON.stringify({ mime, sha256 }) + "\n", "utf8");
    const envelope = Buffer.concat([mediaCacheMagic, header, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)]);
    const encrypted = await protectedVault.encodeAttachment(path, envelope);
    signal.throwIfAborted();
    if (encrypted.length > mediaCacheMaxBytes) throw new Error("Media cache item exceeds limit");
    const runWrite = async () => {
      signal.throwIfAborted();
      const existing = (await mediaCacheProfileEntries(prefix)).filter((item) => item.path !== path);
      existing.sort((a, b) => a.mtimeMs - b.mtimeMs);
      let totalBytes = existing.reduce((sum, item) => sum + item.size, encrypted.length);
      let count = existing.length;
      for (const oldest of existing) {
        if (count < mediaCacheMaxEntries && totalBytes <= mediaCacheMaxBytes) break;
        unlinkIfPresent(oldest.path);
        totalBytes -= oldest.size;
        count--;
      }
      const temp = path + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temp, encrypted, { mode: 0o600, flag: "wx", flush: true, signal });
        signal.throwIfAborted();
        await atomicRenameWithRetry(temp, path);
      } finally {
        unlinkIfPresent(temp);
      }
    };
    const next = mediaCacheWrites.then(runWrite, runWrite);
    mediaCacheWrites = next.catch(() => {});
    await next;
  });
  ipcMain.handle("media-cache:get", async (event, key: unknown) => {
    const path = mediaCachePath(event, key);
    const signal = profileAbort.signal;
    try {
      const envelope = Buffer.from(await protectedVault.readAttachment(path));
      if (signal.aborted) { envelope.fill(0); signal.throwIfAborted(); }
      if (!envelope.length) return null;
      if (envelope.length < mediaCacheMagic.length + 2 || !envelope.subarray(0, mediaCacheMagic.length).equals(mediaCacheMagic)) {
        unlinkIfPresent(path);
        return null;
      }
      const rest = envelope.subarray(mediaCacheMagic.length);
      const newline = rest.indexOf(0x0a);
      if (newline <= 0) {
        unlinkIfPresent(path);
        return null;
      }
      const meta = JSON.parse(rest.subarray(0, newline).toString("utf8")) as { mime?: unknown; sha256?: unknown };
      const payload = rest.subarray(newline + 1);
      if (typeof meta.mime !== "string" || !mediaCacheMimePattern.test(meta.mime) ||
          typeof meta.sha256 !== "string" || !/^[0-9a-f]{64}$/u.test(meta.sha256) || !payload.byteLength) {
        unlinkIfPresent(path);
        return null;
      }
      const actualHash = createHash("sha256").update(payload).digest("hex");
      if (actualHash !== meta.sha256) {
        unlinkIfPresent(path);
        return null;
      }
      return { mime: meta.mime, bytes: new Uint8Array(payload) };
    } catch {
      return null;
    }
  });
  ipcMain.handle("media-cache:clear", async (event) => {
    validateSender(event);
    if (!active || loggingIn || vaultMigrating) return;
    requireSecureStorage();
    const prefix = active.keys.state + "-";
    const runClear = async () => {
      for (const entry of await mediaCacheProfileEntries(prefix)) unlinkIfPresent(entry.path);
    };
    const next = mediaCacheWrites.then(runClear, runClear);
    mediaCacheWrites = next.catch(() => {});
    await next;
  });
  ipcMain.handle("media-cache:stats", async (event) => {
    validateSender(event);
    if (!active || loggingIn || vaultMigrating) return { count: 0, bytes: 0, limitBytes: mediaCacheMaxBytes };
    requireSecureStorage();
    const entries = await mediaCacheProfileEntries(active.keys.state + "-");
    return { count: entries.length, bytes: entries.reduce((sum, item) => sum + item.size, 0), limitBytes: mediaCacheMaxBytes };
  });
  ipcMain.handle("platform:copy", (event, value: unknown) => {
    validateSender(event);
    if (typeof value !== "string" || Buffer.byteLength(value) > 5 * 1024 * 1024) {
      throw new Error("Invalid clipboard value");
    }
    clipboard.writeText(value);
  });
  // PNG images only, bounded: used by the QR extension to copy and read codes.
  ipcMain.handle("platform:copy-image", async (event, value: unknown) => {
    validateSender(event);
    assertUnlockedProfile();
    const bytes = value instanceof Uint8Array ? Buffer.from(value) : undefined;
    const png = bytes && bytes.byteLength >= 24 && bytes.byteLength <= 8 * 1024 * 1024 &&
      bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (!png) throw new Error("Invalid clipboard image");
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (!width || !height || width > 8192 || height > 8192 || width * height > 32_000_000 ||
        nativeImage.createFromBuffer(bytes).isEmpty()) {
      throw new Error("Invalid clipboard image");
    }
    await clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
  });
  ipcMain.handle("platform:read-clipboard-image", async (event) => {
    validateSender(event);
    assertUnlockedProfile();
    for (const item of await clipboard.read()) {
      const type = item.types.find((entry) => entry === "image/png") ?? item.types.find((entry) => entry.startsWith("image/"));
      if (!type) continue;
      const blob = await item.getType(type);
      if (!(blob instanceof Blob) || blob.size > 16 * 1024 * 1024) return null;
      // Normalise to PNG through nativeImage and bound the pixel count before handing it to the renderer.
      const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
      const { width, height } = image.getSize();
      if (image.isEmpty() || width * height > 16_000_000) return null;
      const out = image.toPNG();
      return out.byteLength <= 8 * 1024 * 1024 ? new Uint8Array(out) : null;
    }
    return null;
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
    assertUnlockedProfile();
    if (typeof name !== "string" || !types.isUint8Array(bytes) || bytes.byteLength > 25 * 1024 * 1024) {
      throw new Error("Invalid download");
    }
    const sanitized = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 180).replace(/^[. ]+|[. ]+$/g, "");
    const filename = !sanitized || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(sanitized)
      ? mt("desktop.downloadFallbackName") : sanitized;
    const target = await dialog.showSaveDialog(window, {
      defaultPath: join(app.getPath("downloads"), filename),
    });
    if (!target.canceled && target.filePath) {
      const partial = `${target.filePath}.${process.pid}.${randomUUID().slice(0, 8)}.part`;
      try {
        await writeFile(partial, bytes, { flush: true });
        await atomicRenameWithRetry(partial, target.filePath);
      } catch (err) {
        await unlink(partial).catch(() => {});
        throw err;
      }
    }
  });
  const activeMediaReads = new Set<Promise<void>>();
  /**
   * Opens a media response of one of the signed-in accounts: own homeserver media paths only,
   * background reads share 6 slots while interactive ("high") reads may use 2 extra express slots,
   * redirects followed to the same server or a public host. The caller reads the body and must call `release`.
   */
  const openMedia = async (value: unknown, userId: unknown, deviceId: unknown, signal: AbortSignal, highPriority = false) => {
    if (!active || typeof value !== "string" || value.length > 8192) throw new Error("Invalid media URL");
    let current = new URL(value);
    const ownerSession = [active.session, ...extraSessions].find((item) =>
      item.userId === userId && item.deviceId === deviceId && new URL(item.baseUrl).origin === current.origin);
    if (!ownerSession) throw new Error("Invalid media URL");
    const ownerBase = new URL(ownerSession.baseUrl);
    const ownerOrigin = ownerBase.origin;
    // Originals and the scaled copies used for profile pictures.
    const mediaPrefixes = ["download", "thumbnail"].map((kind) =>
      ownerBase.pathname.replace(/\/$/u, "") + `/_matrix/client/v1/media/${kind}/`);
    const isMediaPath = (url: URL) => !url.username && !url.password && mediaPrefixes.some((prefix) =>
      url.pathname.startsWith(prefix) && /^[^/]+\/[^/]+$/u.test(url.pathname.slice(prefix.length)));
    if (!isMediaPath(current)) throw new Error("Invalid media URL");
    const limitSlots = highPriority ? 10 : 6;
    while (activeMediaReads.size >= limitSlots) {
      signal.throwIfAborted();
      let onAbort!: () => void;
      const abortWait = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
      });
      abortWait.catch(() => {});
      try { await Promise.race([...activeMediaReads, abortWait]); }
      finally { signal.removeEventListener("abort", onAbort); }
      signal.throwIfAborted();
    }
    let releaseSlot!: () => void;
    const slot = new Promise<void>((resolve) => { releaseSlot = resolve; });
    activeMediaReads.add(slot);
    const release = () => {
      activeMediaReads.delete(slot);
      releaseSlot();
    };
    try {
      let response: Response | undefined;
      for (let hop = 0; hop < 4; hop++) {
        const sameOrigin = current.origin === ownerOrigin;
        if (sameOrigin && !isMediaPath(current)) throw new Error("Invalid media URL");
        const next = sameOrigin ? await httpFetch(current, {
          headers: { Authorization: "Bearer " + ownerSession.accessToken },
          allowLab: isLabHomeserver(ownerOrigin),
          redirect: "manual",
          signal,
        }) : await fetchPublicMedia(current, signal);
        if (next.status >= 300 && next.status < 400) {
          const location = next.headers.get("location");
          void next.body?.cancel();
          if (!location || hop === 3) throw new Error("Too many media redirects");
          current = new URL(location, current);
          continue;
        }
        response = next;
        break;
      }
      if (!response?.ok || !response.body) throw new Error(mt("desktop.downloadFailed"));
      const length = response.headers.get("content-length");
      const declared = length !== null && !response.headers.get("content-encoding") && /^\d+$/u.test(length)
        ? Number(length) : undefined;
      return { body: response.body, declared, release };
    } catch (error) {
      release();
      throw error;
    }
  };
  ipcMain.handle("session:download-media", async (event, value: unknown, userId: unknown, deviceId: unknown, priority?: unknown) => {
    validateSender(event);
    // E-02: a stalled transfer ends after 30 s without data, a slow but steady one is not cut off.
    const idle = idleSignal(30_000);
    const signal = AbortSignal.any([profileAbort.signal, idle.signal]);
    const opened = await openMedia(value, userId, deviceId, signal, priority === "high").catch((error) => { idle.stop(); throw error; });
    const { body, declared, release } = opened;
    try {
      const limit = 25 * 1024 * 1024;
      if (declared !== undefined && declared > limit) {
        await body.cancel();
        throw new Error(mt("desktop.attachmentExceeds25Mib"));
      }
      const sized = declared === undefined ? undefined : new Uint8Array(declared);
      const chunks: Uint8Array[] = [];
      const reader = body.getReader();
      let total = 0;
      try {
        for (;;) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          idle.touch();
          const start = total;
          total += chunk.byteLength;
          if (total > limit) throw new Error(mt("desktop.attachmentExceeds25Mib"));
          if (!sized) chunks.push(chunk);
          else {
            if (total > sized.length) throw new Error(mt("desktop.downloadFailed"));
            sized.set(chunk, start);
          }
        }
        if (sized) {
          if (total !== sized.length) throw new Error(mt("desktop.downloadFailed"));
          return sized;
        }
        const bytes = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return bytes;
      } finally { await reader.cancel().catch(() => {}); }
    } finally {
      idle.stop();
      release();
    }
  });
  /**
   * E-02: saves an encrypted attachment of any size up to the server's upload limit straight to a
   * file. The save dialog comes first; the ciphertext is decrypted and hash-checked while streaming.
   */
  ipcMain.handle("session:save-media", async (event, value: unknown, userId: unknown, deviceId: unknown,
    name: unknown, fileInfo: unknown, limit: unknown) => {
    validateSender(event);
    if (typeof name !== "string") throw new Error("Invalid download");
    const file = parseEncryptedFile(fileInfo);
    const maxBytes = typeof limit === "number" && Number.isFinite(limit) && limit > 0
      ? Math.min(limit, maxSavedAttachment) : maxSavedAttachment;
    const sanitized = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 180).replace(/^[. ]+|[. ]+$/g, "");
    const filename = !sanitized || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(sanitized)
      ? mt("desktop.downloadFallbackName") : sanitized;
    const target = await dialog.showSaveDialog(window, { defaultPath: join(app.getPath("downloads"), filename) });
    if (target.canceled || !target.filePath) return false;
    const idle = idleSignal(60_000);
    const signal = AbortSignal.any([profileAbort.signal, idle.signal]);
    const opened = await openMedia(value, userId, deviceId, signal).catch((error) => { idle.stop(); throw error; });
    const { body, declared, release } = opened;
    try {
      if (declared !== undefined && declared > maxBytes) {
        await body.cancel();
        throw new Error(mt("desktop.attachmentTooLargeForServer"));
      }
      await saveDecrypted(body, file, target.filePath, { signal, idle: idle.touch, limit: maxBytes });
      return true;
    } catch (error) {
      if (error instanceof Error && error.message === "ATTACHMENT_INTEGRITY") throw new Error(mt("desktop.attachmentIntegrity"));
      throw error;
    } finally {
      idle.stop();
      release();
    }
  });
  ipcMain.handle("platform:notify", (event, title: unknown, body: unknown, roomId: unknown, options: unknown) => {
    validateSender(event);
    if ((process.env.KOALA_LAB_PROFILE && process.env.KOALA_TEST_TRAY !== "1") ||
        typeof title !== "string" || typeof body !== "string") return;
    if (!window.isDestroyed() && (!window.isFocused() || !window.isVisible() || window.isMinimized())) {
      window.flashFrame(true);
    }
    const opts = options && typeof options === "object" && !Array.isArray(options)
      ? options as { avatar?: unknown; initials?: unknown } : undefined;
    const avatar = typeof opts?.avatar === "string" && opts.avatar.length <= 131_072 &&
      /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/u.test(opts.avatar)
      ? opts.avatar : undefined;
    const initials = typeof opts?.initials === "string"
      ? opts.initials.trim().slice(0, 4) || undefined : undefined;
    toastPopup.show({
      title, body, roomId: typeof roomId === "string" ? roomId : undefined, kind: "message", avatar, initials,
    });
  });
  /** A found release is announced like a message, so it no longer depends on somebody looking at the app. */
  ipcMain.handle("platform:announce-update", (event, version: unknown, canInstall: unknown) => {
    validateSender(event);
    if (process.env.KOALA_LAB_PROFILE && process.env.KOALA_TEST_TRAY !== "1") return;
    if (typeof version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/u.test(version)) return;
    toastPopup.show({
      title: mt("desktop.updateToastTitle"),
      body: mt(canInstall === false ? "desktop.updateToastBodyManual" : "desktop.updateToastBody", { version }),
      kind: "update",
    });
  });
  ipcMain.handle("platform:displays", (event) => {
    validateSender(event);
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((display) => ({
      id: String(display.id),
      label: display.label || `${display.size.width} × ${display.size.height}`,
      primary: display.id === primary,
      width: display.size.width,
      height: display.size.height,
    }));
  });
  let badgeIconCache: Electron.NativeImage | null = null;
  let lastBadgeVisible = false;
  const updateBadgeOverlay = (force = false) => {
    if (process.platform !== "win32" || window.isDestroyed()) return;
    const visible = unreadBadgeCount > 0;
    if (!force && visible === lastBadgeVisible && !visible) return;
    lastBadgeVisible = visible;
    if (visible && !badgeIconCache) {
      badgeIconCache = nativeImage.createFromBuffer(createBadgePng(1));
    }
    window.setOverlayIcon(
      visible ? badgeIconCache : null,
      visible ? mtp("desktop.badgeUnread", unreadBadgeCount) : "",
    );
  };
  let startupMinApplied = startHidden;
  if (autostartUsable) try { autostart.migrate(); } catch {}
  ipcMain.handle("platform:desktop-capabilities", (event) => {
    validateSender(event, true);
    return {
      autostart: autostartUsable,
      startMinimized: autostartUsable,
      closeToTray: !process.env.KOALA_LAB_PROFILE || process.env.KOALA_TEST_TRAY === "1",
      portable: autostartPortable,
      platform: process.platform,
    };
  });
  ipcMain.handle("platform:spellcheck-languages", (event) => {
    validateSender(event, true);
    const ses = window.webContents.session;
    return {
      available: [...(ses.availableSpellCheckerLanguages ?? [])],
      active: [...(ses.getSpellCheckerLanguages?.() ?? [])],
    };
  });
  ipcMain.handle("platform:launch-at-login", (event) => {
    validateSender(event);
    return autostartUsable ? autostart.enabled() : null;
  });
  ipcMain.handle("platform:configure-desktop", (event, cfg: unknown) => {
    validateSender(event);
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return;
    const obj = cfg as {
      closeToTray?: unknown; launchAtLogin?: unknown; startMinimized?: unknown;
      locale?: unknown; toast?: unknown; spellcheck?: unknown; spellcheckLanguages?: unknown;
      disableGpu?: unknown; contentProtection?: unknown; proxyRules?: unknown;
    };
    let startupDirty = false;
    if (obj.toast && typeof obj.toast === "object" && !Array.isArray(obj.toast)) {
      const next = parseToastConfig({ ...toastConfig, ...obj.toast as Record<string, unknown> });
      if (next.corner !== toastConfig.corner || next.display !== toastConfig.display || next.durationMs !== toastConfig.durationMs) {
        toastConfig = next;
        toastPopup?.setConfig(next);
        // Atomic rename: a reader (or a crash) never sees a half-written file.
        const partial = `${toastConfigFile}.${process.pid}.${randomUUID().slice(0, 8)}.part`;
        void writeFile(partial, JSON.stringify(next), { mode: 0o600, flush: true })
          .then(() => atomicRenameWithRetry(partial, toastConfigFile))
          .catch(async () => { await unlink(partial).catch(() => {}); });
      }
    }
    if (typeof obj.locale === "string" && obj.locale.length <= 32) {
      const previous = getMainLocale();
      if (setMainLocale(obj.locale) !== previous) {
        updateTrayMenu();
        petWindow?.refresh();
        if (unreadBadgeCount > 0) updateBadgeOverlay(true);
      }
    }
    if (typeof obj.closeToTray === "boolean") {
      closeToTray = (!process.env.KOALA_LAB_PROFILE || process.env.KOALA_TEST_TRAY === "1") && obj.closeToTray;
      if (startupConfig.closeToTray !== obj.closeToTray) {
        startupConfig = { ...startupConfig, closeToTray: obj.closeToTray };
        startupDirty = true;
      }
    }
    if (typeof obj.spellcheck === "boolean" && startupConfig.spellcheck !== obj.spellcheck) {
      startupConfig = { ...startupConfig, spellcheck: obj.spellcheck };
      startupDirty = true;
      applySpellcheck();
    }
    if (typeof obj.disableGpu === "boolean" && startupConfig.disableGpu !== obj.disableGpu) {
      startupConfig = { ...startupConfig, disableGpu: obj.disableGpu };
      startupDirty = true;
    }
    if (Array.isArray(obj.spellcheckLanguages)) {
      const valid = obj.spellcheckLanguages
        .filter((l): l is string => typeof l === "string" && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/u.test(l))
        .slice(0, 8);
      if (JSON.stringify(startupConfig.spellcheckLanguages) !== JSON.stringify(valid)) {
        startupConfig = { ...startupConfig, spellcheckLanguages: valid };
        startupDirty = true;
        applySpellcheck();
      }
    }
    if (typeof obj.contentProtection === "boolean" && !window.isDestroyed()) {
      try { window.setContentProtection(obj.contentProtection); } catch {}
      if (startupConfig.contentProtection !== obj.contentProtection) {
        startupConfig = { ...startupConfig, contentProtection: obj.contentProtection };
        startupDirty = true;
      }
    }
    if (typeof obj.proxyRules === "string") {
      const trimmed = obj.proxyRules.trim().slice(0, 256);
      const validProxy = trimmed === "" || /^(?:https?|socks(?:4a?|5h?)):\/\/(?:[^\s/@]+@)?[a-z0-9._\-\[\]:]+$/iu.test(trimmed);
      if (!validProxy) throw new Error("Unsupported proxy URL (allowed: http://, https://, socks4://, socks4a://, socks5://, socks5h://)");
      setMainProxyRules(trimmed);
      let chromiumRules = trimmed.replace(/^socks5h:\/\//iu, "socks5://").replace(/^socks4a:\/\//iu, "socks4://");
      if (chromiumRules) {
        try {
          const parsed = new URL(chromiumRules);
          parsed.username = "";
          parsed.password = "";
          chromiumRules = `${parsed.protocol}//${parsed.host}`;
        } catch { chromiumRules = ""; }
      }
      void session.defaultSession.setProxy(
        chromiumRules ? { proxyRules: chromiumRules, proxyBypassRules: "127.0.0.1,localhost,::1" } : { mode: "system" },
      ).catch((err) => {
        console.warn("[proxy] Chromium setProxy failed:", err instanceof Error ? err.message : String(err));
      });
    }
    if (autostartUsable && typeof obj.launchAtLogin === "boolean") {
      try { autostart.set(obj.launchAtLogin); } catch {}
    }
    if (typeof obj.startMinimized === "boolean") {
      if (startupConfig.startMinimized !== obj.startMinimized) {
        startupConfig = { ...startupConfig, startMinimized: obj.startMinimized };
        startupDirty = true;
      }
      if (!startupMinApplied) {
        startupMinApplied = true;
        if (!process.env.KOALA_LAB_PROFILE && obj.startMinimized === true && !window.isDestroyed() && autostart.startedAtLogin()) {
          if (tray && closeToTray) window.hide();
          else window.minimize();
        }
      }
    }
    if (startupDirty && !process.env.KOALA_LAB_PROFILE) saveStartupConfig();
  });
  ipcMain.handle("platform:gif-search", async (event, rawConfig: unknown, rawQuery: unknown) => {
    validateSender(event);
    assertUnlockedProfile();
    if (!rawConfig || typeof rawConfig !== "object" || typeof rawQuery !== "string") return [];
    const cfg = rawConfig as { enabled?: unknown; endpoint?: unknown; apiKey?: unknown };
    if (cfg.enabled !== true || typeof cfg.endpoint !== "string" || typeof cfg.apiKey !== "string") return [];
    return await proxyGifSearch(
      { enabled: true, endpoint: cfg.endpoint, apiKey: cfg.apiKey },
      rawQuery.slice(0, 120),
      { allowLab: Boolean(process.env.KOALA_LAB_PROFILE) || isLabHomeserver(active?.origin) },
    );
  });
  ipcMain.handle("platform:gif-fetch", async (event, rawUrl: unknown, rawKind: unknown) => {
    validateSender(event);
    assertUnlockedProfile();
    if (typeof rawUrl !== "string" || (rawKind !== "preview" && rawKind !== "full")) {
      throw new Error("Invalid GIF fetch request");
    }
    return await proxyGifFetch(rawUrl, rawKind, {
      allowLab: Boolean(process.env.KOALA_LAB_PROFILE) || isLabHomeserver(active?.origin),
    });
  });
  ipcMain.handle("platform:badge", (event, count: unknown) => {
    validateSender(event);
    if (process.env.KOALA_LAB_PROFILE || typeof count !== "number" || !Number.isFinite(count)) return;
    unreadBadgeCount = Math.max(0, Math.min(9999, Math.trunc(count)));
    app.setBadgeCount(unreadBadgeCount);
    if (tray) updateTrayTooltip();
    updateBadgeOverlay();
  });
  ipcMain.handle("assets:save-wallpaper", (event, bytes: unknown, scope: unknown) => {
    validateSender(event);
    if (protectedVault.locked || !active) throw new Error("Profile locked or inactive");
    if (!(bytes instanceof Uint8Array)) throw new Error("Invalid wallpaper bytes");
    return customAssets.saveWallpaper(bytes, typeof scope === "string" && scope.length <= 256 ? scope : "global", active.keys.state);
  });
  ipcMain.handle("assets:remove-wallpaper", (event, file: unknown) => {
    validateSender(event);
    if (protectedVault.locked || !active) return;
    if (typeof file === "string") customAssets.removeWallpaper(file, active.keys.state);
  });
  ipcMain.handle("assets:save-sound", (event, name: unknown, bytes: unknown) => {
    validateSender(event);
    if (protectedVault.locked || !active) throw new Error("Profile locked or inactive");
    if (!(bytes instanceof Uint8Array)) throw new Error("Invalid sound bytes");
    return customAssets.saveSound(typeof name === "string" ? name : "Sound", bytes, active.keys.state);
  });
  ipcMain.handle("assets:remove-sound", (event, file: unknown) => {
    validateSender(event);
    if (protectedVault.locked || !active) return;
    if (typeof file === "string") customAssets.removeSound(file, active.keys.state);
  });
  ipcMain.handle("assets:save-css", (event, css: unknown) => {
    validateSender(event);
    if (protectedVault.locked || !active) throw new Error("Profile locked or inactive");
    if (typeof css !== "string") throw new Error("Invalid CSS");
    return customAssets.saveCss(css, active.keys.state);
  });
  const toastPopup = setupToastWindow({
    window, restoreWindow, origin, preload: join(__dirname, "toast-preload.cjs"), config: toastConfig,
  });
  closeToast = toastPopup.close;
  petWindow = setupPetWindow({
    owner: window, origin, preload: join(__dirname, "pet-preload.cjs"), positionFile: join(userData, "desktop-pet-position.json"),
    restoreWindow, updateTray: updateTrayMenu, validateSender,
  });
  overlayWindow = setupOverlayWindow({
    owner: window, origin, preload: join(__dirname, "overlay-preload.cjs"),
    positionFile: join(userData, "overlay-position.json"), validateSender,
  });
  ipcMain.handle("overlay:toggle", (event) => {
    validateSender(event);
    assertUnlockedProfile();
    return overlayWindow!.toggleEnabled();
  });
  ipcMain.handle("overlay:toggle-lock", (event) => {
    validateSender(event);
    assertUnlockedProfile();
    return overlayWindow!.toggleLocked();
  });
  closePopup = setupGlobalShortcuts({
    window, restoreWindow, validateSender, isLocked: () => protectedVault.locked, origin,
    preload: join(__dirname, "quick-preload.cjs"),
    onOverlayToggle: () => {
      const enabled = overlayWindow!.toggleEnabled();
      if (!window.isDestroyed()) window.webContents.send("overlay:enabled-changed", enabled);
    },
  }).closePopup;
  // OS quick actions & deep-link protocol handlers (skip in lab/portable runs).
  const sendDeepLink = (raw: string) => {
    const trimmed = raw.trim().slice(0, 512);
    if (!isDeepLinkArg(trimmed)) return;
    restoreWindow();
    // Never deliver actions or chat targets while the private vault is locked.
    if (protectedVault.locked) return;
    if (!window.isDestroyed()) window.webContents.send("platform:deep-link", trimmed);
  };
  ipcMain.handle("platform:consume-deep-links", (event) => {
    validateSender(event);
    if (protectedVault.locked) return [];
    return pendingDeepLinks.splice(0, 8);
  });
  if (!process.env.KOALA_LAB_PROFILE && app.isPackaged && !autostartPortable) {
    try {
      app.setAsDefaultProtocolClient("koalachat");
      app.setAsDefaultProtocolClient("matrix");
    } catch { /* OS policy may refuse registration */ }
  }
  if (process.platform === "win32" && !process.env.KOALA_LAB_PROFILE && app.isPackaged && !autostartPortable) {
    try {
      app.setUserTasks([
        { program: process.execPath, arguments: "--action=new-chat", iconPath: process.execPath, iconIndex: 0, title: mt("desktop.jumpNewChat"), description: mt("desktop.jumpNewChat") },
        { program: process.execPath, arguments: "--action=self-chat", iconPath: process.execPath, iconIndex: 0, title: mt("desktop.jumpSelfChat"), description: mt("desktop.jumpSelfChat") },
        { program: process.execPath, arguments: "--action=lock", iconPath: process.execPath, iconIndex: 0, title: mt("desktop.jumpLock"), description: mt("desktop.jumpLock") },
      ]);
    } catch { /* ignore unsupported shell */ }
  }
  if (process.platform === "darwin" && app.dock && !process.env.KOALA_LAB_PROFILE) {
    try {
      app.dock.setMenu(Menu.buildFromTemplate([
        { label: mt("desktop.trayOpen"), click: restoreWindow },
        { label: mt("desktop.jumpSelfChat"), click: () => sendDeepLink("--action=self-chat") },
        { label: mt("desktop.jumpLock"), click: () => sendDeepLink("--action=lock") },
      ]));
    } catch { /* ignore */ }
  }
  // Route warm open-url events directly (cold-launch ones were captured before whenReady above).
  app.removeAllListeners("open-url");
  app.on("open-url", (event, url) => { event.preventDefault(); sendDeepLink(url); });
  clearPendingUpdate = setupAppUpdate({ window, validateSender }).clearPending;
  setupMapTiles(validateSender);
  ipcMain.handle("platform:diagnostics", (event) => {
    validateSender(event);
    assertUnlockedProfile();
    let buildInfo: { commit?: string; builtAt?: string } = {};
    try {
      const infoPath = join(app.getAppPath(), "build-info.json");
      if (existsSync(infoPath)) buildInfo = JSON.parse(readFileSync(infoPath, "utf8")) as { commit?: string; builtAt?: string };
    } catch { /* optional build metadata */ }
    return collectRedactedDiagnostics({
      appVersion: app.getVersion(), platform: process.platform, arch: process.arch,
      electron: process.versions.electron, node: process.versions.node,
      activeAccounts: active ? 1 + extraSessions.length : 0,
      vaultFileCount: readdirSync(vault).length,
      commit: buildInfo.commit,
      builtAt: buildInfo.builtAt,
    });
  });
  for (const action of ["load", "save"]) {
    ipcMain.handle("vault:" + action, async (event, key: unknown, value: unknown) => {
      validateSender(event);
      if (action === "load" && key === "session") {
        if (sessionReadError) throw sessionReadError;
        return active ? JSON.stringify(publicSession(active.session)) : null;
      }
      if (typeof key !== "string" || !active || !Object.values(active.keys).includes(key)) {
        throw new Error("Invalid vault request");
      }
      const target = join(vault, key);
      if (action === "load") return readSecure(target);
      requireSecureStorage();
      if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
      if (typeof value !== "string" || Buffer.byteLength(value) > 8 * 1024 * 1024) {
        throw new Error("Invalid vault value");
      }
      const critical = key === active.keys.llm;
      await protectedVault.writeAsync(target, value, { flush: critical });
    });
  }
  ipcMain.handle("llm:list-profiles", (event) => {
    validateSender(event);
    return active ? llmProfiles.map(toPublicLlmProfile) : [];
  });
  ipcMain.handle("llm:discover", async (event) => {
    validateSender(event);
    if (!active) return [];
    return discoverLocalLlmEndpoints(700);
  });
  function sameUrlOrigin(a: string | undefined, b: string | undefined): boolean {
    if (!a || !b) return false;
    try { return new URL(a).origin === new URL(b).origin; }
    catch { return false; }
  }
  ipcMain.handle("llm:save-profile", (event, rawInput: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    if (!active || !rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
      throw new Error(mt("ai.invalidProfileRequest"));
    }
    const input = rawInput as Record<string, unknown>;
    const id = typeof input.id === "string" && input.id.trim() ? input.id.trim().slice(0, 80) : randomUUID();
    const existing = llmProfiles.find((p) => p.id === id);
    const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 80) : mt("ai.defaultProfileName");
    const baseUrl = secureLlmBaseUrl(input.baseUrl);
    const apiKey = input.clearApiKey === true
      ? ""
      : typeof input.apiKey === "string" && input.apiKey.trim().length > 0
        ? input.apiKey.trim().slice(0, 4096)
        : sameUrlOrigin(baseUrl, existing?.baseUrl) ? existing!.apiKey : "";
    const model = typeof input.model === "string" ? input.model.trim().slice(0, 200) : "";
    const transcriptionModel = typeof input.transcriptionModel === "string" ? input.transcriptionModel.trim().slice(0, 200) : "";
    const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.slice(0, 8000) : "";
    const temperature = typeof input.temperature === "number" && Number.isFinite(input.temperature)
      ? Math.max(0, Math.min(2, input.temperature)) : 0.7;
    const maxTokens = typeof input.maxTokens === "number" && Number.isFinite(input.maxTokens)
      ? Math.max(64, Math.min(32768, Math.round(input.maxTokens))) : 2048;
    const alias = normalizeLlmAlias(input.alias);
    if (typeof input.alias === "string" && input.alias.trim() && !alias) throw new Error(mt("ai.aliasInvalid"));
    if (alias && llmProfiles.some((p) => p.id !== id && p.alias === alias)) throw new Error(mt("ai.aliasTaken", { alias }));
    const kind = normalizeLlmKind(input.kind);
    const embeddingModel = typeof input.embeddingModel === "string" ? input.embeddingModel.trim().slice(0, 200) : "";
    const updated: StoredLlmProfile = {
      id, name, baseUrl, apiKey, model, transcriptionModel, systemPrompt, temperature, maxTokens, alias, kind, embeddingModel,
    };
    const next = existing ? llmProfiles.map((p) => (p.id === id ? updated : p)) : [...llmProfiles, updated];
    if (next.length > 16) throw new Error(mt("ai.maxProfiles"));
    llmProfiles = next;
    saveLlmProfiles();
    return llmProfiles.map(toPublicLlmProfile);
  });
  ipcMain.handle("llm:delete-profile", (event, id: unknown) => {
    validateSender(event);
    requireSecureStorage();
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    if (!active || typeof id !== "string" || !id) throw new Error(mt("ai.invalidProfile"));
    llmProfiles = llmProfiles.filter((p) => p.id !== id);
    saveLlmProfiles();
    return llmProfiles.map(toPublicLlmProfile);
  });
  ipcMain.handle("llm:models", async (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error(mt("ai.invalidModelRequest"));
    }
    const opts = rawOpts as { profileId?: unknown; baseUrl?: unknown; apiKey?: unknown };
    const existing = typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined;
    const baseUrl = typeof opts.baseUrl === "string" && opts.baseUrl.trim() ? opts.baseUrl : existing?.baseUrl;
    const apiKey = typeof opts.apiKey === "string" && opts.apiKey.trim()
      ? opts.apiKey.trim()
      : existing && sameUrlOrigin(typeof baseUrl === "string" ? baseUrl : undefined, existing.baseUrl)
        ? existing.apiKey : "";
    return fetchLlmModels(baseUrl, apiKey);
  });
  ipcMain.handle("llm:stream", async (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error(mt("ai.invalidStreamRequest"));
    }
    const opts = rawOpts as {
      requestId?: unknown; profileId?: unknown; messages?: unknown; temperature?: unknown; maxTokens?: unknown;
      expectedTarget?: { baseUrl?: unknown; model?: unknown };
    };
    const requestId = typeof opts.requestId === "string" && opts.requestId ? opts.requestId.slice(0, 80) : "";
    if (!requestId || !Array.isArray(opts.messages)) {
      throw new Error(mt("ai.incompleteProfile"));
    }
    const controller = new AbortController();
    if (!llmStreams.has(requestId) && llmStreams.size >= 4) {
      throw new Error(mt("ai.tooManyStreams"));
    }
    // Register before any async startup (e.g. miniLlm.start) so llm:abort / logout cancels cleanly.
    llmStreams.get(requestId)?.abort();
    llmStreams.set(requestId, controller);
    const cleanupStream = () => {
      if (llmStreams.get(requestId) === controller) llmStreams.delete(requestId);
    };
    const embedded = opts.profileId === "__embedded_mini_llm__";
    let baseUrl: string;
    let apiKey: string;
    let model: string;
    let defaultTemp = 0.7;
    let defaultMaxTokens = 2048;
    try {
      if (embedded) {
        const ep = await miniLlm.start();
        if (controller.signal.aborted || !active) {
          cleanupStream();
          if (!window.isDestroyed()) {
            window.webContents.send("llm:stream-event", {
              requestId, type: "error", error: mt("extensions.cancelled"),
            });
          }
          return;
        }
        baseUrl = ep.baseUrl;
        apiKey = ep.apiKey;
        model = ep.model;
        defaultTemp = 0.3;
        defaultMaxTokens = 1024;
      } else {
        const profile = typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined;
        if (!profile || !profile.model) {
          throw new Error(mt("ai.incompleteProfile"));
        }
        if (opts.expectedTarget !== undefined &&
            (opts.expectedTarget?.baseUrl !== profile.baseUrl || opts.expectedTarget?.model !== profile.model)) {
          throw new Error(mt("transcripts.summaryTargetChanged"));
        }
        baseUrl = profile.baseUrl;
        apiKey = profile.apiKey;
        model = profile.model;
        defaultTemp = profile.temperature;
        defaultMaxTokens = profile.maxTokens;
      }
    } catch (err) {
      cleanupStream();
      throw err;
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
    const temperature = typeof opts.temperature === "number" && Number.isFinite(opts.temperature)
      ? Math.max(0, Math.min(2, opts.temperature)) : defaultTemp;
    const maxTokens = typeof opts.maxTokens === "number" && Number.isFinite(opts.maxTokens)
      ? Math.max(1, Math.min(32768, Math.round(opts.maxTokens))) : defaultMaxTokens;
    let deltaBuffer = "";
    let deltaTimer: NodeJS.Timeout | undefined;
    const flushDeltas = () => {
      if (deltaTimer) { clearTimeout(deltaTimer); deltaTimer = undefined; }
      if (deltaBuffer && !window.isDestroyed()) {
        window.webContents.send("llm:stream-event", { requestId, type: "delta", text: deltaBuffer });
      }
      deltaBuffer = "";
    };
    void streamLlmCompletion({
      baseUrl,
      apiKey,
      model,
      messages,
      temperature,
      maxTokens,
      signal: controller.signal,
      onDelta: (text) => {
        deltaBuffer += text;
        if (!deltaTimer) {
          deltaTimer = setTimeout(flushDeltas, 32);
        }
      },
    }).then((stats) => {
      flushDeltas();
      if (!window.isDestroyed()) {
        window.webContents.send("llm:stream-event", {
          requestId, type: "done", durationMs: stats.durationMs, totalChars: stats.totalChars,
        });
      }
    }).catch((err) => {
      flushDeltas();
      if (!window.isDestroyed()) {
        window.webContents.send("llm:stream-event", {
          requestId, type: "error", error: err instanceof Error ? err.message : mt("ai.requestFailed"),
        });
      }
    }).finally(() => {
      if (deltaTimer) clearTimeout(deltaTimer);
      cleanupStream();
    });
  });
  ipcMain.handle("llm:quick", async (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error(mt("ai.invalidStreamRequest"));
    }
    const opts = rawOpts as {
      channel?: unknown;
      profileId?: unknown;
      messages?: unknown;
      temperature?: unknown;
      maxTokens?: unknown;
      timeoutMs?: unknown;
      jsonObject?: unknown;
      grammar?: unknown;
      disableThinking?: unknown;
      requireLocal?: unknown;
    };
    const channel = typeof opts.channel === "string" && /^[a-z0-9_-]{1,32}$/iu.test(opts.channel) ? opts.channel : "default";
    const embedded = opts.profileId === "__embedded_mini_llm__";
    let baseUrl: string;
    let apiKey: string;
    let model: string;
    const runAbort = profileAbort.signal;
    if (embedded) {
      const ep = await miniLlm.start();
      validateSender(event);
      if (!active || runAbort.aborted) throw new Error(mt("vault.locked"));
      baseUrl = ep.baseUrl;
      apiKey = ep.apiKey;
      model = ep.model;
    } else {
      const profile = typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined;
      if (!profile || !profile.model || !Array.isArray(opts.messages)) {
        throw new Error(mt("ai.incompleteProfile"));
      }
      // Background/automatic quick jobs must never invoke an agent endpoint with tools or persistent memory.
      if (profile.kind === "agent") throw new Error(mt("ai.invalidStreamRequest"));
      const requireLocal = opts.requireLocal !== false;
      if (requireLocal && !isLocalLlmEndpoint(profile.baseUrl)) {
        throw new Error(mt("ai.embeddingLocalOnly"));
      }
      baseUrl = profile.baseUrl;
      apiKey = profile.apiKey;
      model = profile.model;
    }
    if (!Array.isArray(opts.messages)) throw new Error(mt("ai.invalidStreamRequest"));
    const messages: LlmChatMessage[] = [];
    for (const msg of opts.messages.slice(-24)) {
      if (!msg || typeof msg !== "object") continue;
      const role = (msg as { role?: unknown }).role;
      const content = (msg as { content?: unknown }).content;
      if ((role === "system" || role === "user" || role === "assistant") && typeof content === "string") {
        messages.push({ role, content: content.slice(0, 16_000) });
      }
    }
    if (!messages.length) throw new Error(mt("ai.invalidStreamRequest"));
    // Latest-wins per channel: cancel any superseded background request immediately.
    llmQuickAborts.get(channel)?.abort();
    const controller = new AbortController();
    llmQuickAborts.set(channel, controller);
    // Only allowlisted grammar IDs are resolved here, and only for the embedded llama-server.
    const grammar = embedded && typeof opts.grammar === "string" && Object.hasOwn(gbnfGrammars, opts.grammar)
      ? gbnfGrammars[opts.grammar as GbnfGrammarId]
      : undefined;
    try {
      return await completeLlmQuick({
        baseUrl,
        apiKey,
        model,
        messages,
        temperature: typeof opts.temperature === "number" && Number.isFinite(opts.temperature) ? opts.temperature : 0.2,
        maxTokens: typeof opts.maxTokens === "number" && Number.isFinite(opts.maxTokens) ? opts.maxTokens : 120,
        timeoutMs: typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 4_000,
        jsonObject: opts.jsonObject === true,
        grammar,
        disableThinking: opts.disableThinking !== false,
        signal: AbortSignal.any([controller.signal, profileAbort.signal]),
      });
    } finally {
      if (llmQuickAborts.get(channel) === controller) llmQuickAborts.delete(channel);
    }
  });
  ipcMain.handle("llm:quick-abort", (event, channel: unknown) => {
    validateSender(event);
    if (typeof channel === "string") llmQuickAborts.get(channel)?.abort();
  });
  ipcMain.handle("llm:probe", async (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error(mt("ai.invalidModelRequest"));
    }
    const opts = rawOpts as { profileId?: unknown };
    if (opts.profileId === "__embedded_mini_llm__") {
      const probeAbort = profileAbort.signal;
      const ep = await miniLlm.start();
      validateSender(event);
      if (!active || probeAbort.aborted) throw new Error(mt("vault.locked"));
      return probeLlmEndpoint({
        baseUrl: ep.baseUrl,
        apiKey: ep.apiKey,
        model: ep.model,
        signal: probeAbort,
      });
    }
    const profile = typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined;
    if (!profile || !profile.model) throw new Error(mt("ai.incompleteProfile"));
    return probeLlmEndpoint({
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      model: profile.model,
      signal: profileAbort.signal,
    });
  });
  ipcMain.handle("extensions:mini-llm-status", (event) => {
    validateSender(event);
    return miniLlmStatusWithPref();
  });
  ipcMain.handle("extensions:mini-llm-enable", async (event, enabled: unknown) => {
    validateSender(event);
    assertUnlockedProfile();
    if (vaultMigrating) throw new Error(mt("vault.setupFailed"));
    const path = miniLlmPreference();
    const next = enabled === true;
    if (next && !await miniLlm.verified()) throw new Error(mt("extensions.integrityFailed"));
    validateSender(event);
    if (path !== miniLlmPreference()) throw new Error(mt("vault.locked"));
    protectedVault.write(path, String(next));
    if (next) {
      await miniLlm.start(true);
    } else {
      miniLlm.stop();
    }
    return miniLlmStatusWithPref();
  });
  ipcMain.handle("extensions:mini-llm-install", async (event) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    await installExtension("mini-llm", 900_000, (signal) => miniLlm.install(signal,
      reportDownload(event, "mini-llm", miniLlm.status().size)));
    return miniLlmStatusWithPref();
  });
  ipcMain.handle("extensions:mini-llm-install-embedding", async (event) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    await installExtension("mini-llm-embedding", 900_000, (signal) => miniLlm.installEmbeddingModel(signal,
      reportDownload(event, "mini-llm-embedding", miniLlm.status().embeddingSize ?? 0)));
    return miniLlmStatusWithPref();
  });
  ipcMain.handle("extensions:mini-llm-uninstall", async (event) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    if (checkingExtensionUpdates || installingExtensions) throw new Error(mt("extensions.busy"));
    protectedVault.write(miniLlmPreference(), "false");
    await miniLlm.uninstall();
    return miniLlmStatusWithPref();
  });
  ipcMain.handle("extensions:mini-llm-start", async (event) => {
    validateSender(event);
    if (!active) throw new Error(mt("vault.locked"));
    const path = miniLlmPreference();
    protectedVault.write(path, "true");
    await miniLlm.start(true);
    return miniLlmStatusWithPref();
  });
  ipcMain.handle("extensions:mini-llm-stop", (event) => {
    validateSender(event);
    if (active) protectedVault.write(miniLlmPreference(), "false");
    miniLlm.stop();
    return miniLlmStatusWithPref();
  });
  ipcMain.handle("platform:is-on-battery", (event) => {
    validateSender(event);
    try { return powerMonitor.isOnBatteryPower(); }
    catch { return false; }
  });
  const activeLlmEmbeds = new Set<Promise<void>>();
  const activeHighEmbeds = new Set<Promise<void>>();
  ipcMain.handle("llm:embed", async (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error(mt("ai.invalidEmbeddingRequest"));
    }
    const opts = rawOpts as { profileId?: unknown; inputs?: unknown; priority?: unknown };
    const embeddedEmbed = opts.profileId === "__embedded_mini_llm__";
    const profile = embeddedEmbed ? undefined : (typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined);
    if ((!embeddedEmbed && !profile) || !Array.isArray(opts.inputs) || !opts.inputs.every((input) => typeof input === "string")) {
      throw new Error(mt("ai.invalidEmbeddingRequest"));
    }
    const high = opts.priority === "high";
    const signal = profileAbort.signal;
    // Reserve one slot so interactive queries (search, answered, live chips) never wait behind background batches.
    const maxTotal = 2;
    const backgroundLimit = 1;
    while (activeLlmEmbeds.size >= maxTotal || (!high && activeLlmEmbeds.size - activeHighEmbeds.size >= backgroundLimit)) {
      signal.throwIfAborted();
      let onAbort!: () => void;
      const abortWait = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
      });
      abortWait.catch(() => {});
      try { await Promise.race([...activeLlmEmbeds, abortWait]); }
      finally { signal.removeEventListener("abort", onAbort); }
      signal.throwIfAborted();
    }
    let release!: () => void;
    const slot = new Promise<void>((resolve) => { release = resolve; });
    activeLlmEmbeds.add(slot);
    if (high) activeHighEmbeds.add(slot);
    try {
      if (embeddedEmbed) {
        const ep = await miniLlm.startEmbedding();
        signal.throwIfAborted();
        return await embedLlmTexts({
          baseUrl: ep.baseUrl,
          apiKey: ep.apiKey,
          model: ep.model,
          inputs: opts.inputs as string[],
          signal,
        });
      }
      return await embedLlmTexts({
        baseUrl: profile!.baseUrl,
        apiKey: profile!.apiKey,
        model: profile!.embeddingModel,
        inputs: opts.inputs as string[],
        signal,
      });
    } finally {
      activeLlmEmbeds.delete(slot);
      activeHighEmbeds.delete(slot);
      release();
    }
  });
  ipcMain.handle("llm:abort", (event, requestId: unknown) => {
    validateSender(event);
    if (typeof requestId === "string") llmStreams.get(requestId)?.abort();
  });
  let llmTranscribeBusy = false;
  ipcMain.handle("llm:transcribe", async (event, rawOpts: unknown) => {
    validateSender(event);
    if (!active || !rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) {
      throw new Error(mt("ai.invalidTranscribeRequest"));
    }
    if (llmTranscribeBusy) throw new Error(mt("extensions.busy"));
    const opts = rawOpts as { profileId?: unknown; audioBytes?: unknown; mimeType?: unknown; fileName?: unknown };
    const profile = typeof opts.profileId === "string" ? llmProfiles.find((p) => p.id === opts.profileId) : undefined;
    if (!profile || !types.isUint8Array(opts.audioBytes)) {
      throw new Error(mt("ai.invalidTranscribeAudio"));
    }
    llmTranscribeBusy = true;
    try {
      const text = await transcribeLlmAudio({
        baseUrl: profile.baseUrl,
        apiKey: profile.apiKey,
        model: profile.transcriptionModel || "whisper-1",
        audioBytes: opts.audioBytes,
        mimeType: typeof opts.mimeType === "string" ? opts.mimeType : "audio/webm",
        fileName: typeof opts.fileName === "string" ? opts.fileName : "voice.webm",
        signal: profileAbort.signal,
      });
      return { text };
    } finally {
      llmTranscribeBusy = false;
    }
  });
  function forgetSession() {
    petWindow?.reset();
    if (loggingIn) throw new Error("A Matrix login is in progress");
    unlinkIfPresent(sessionFile);
    unlinkIfPresent(sessionFile + ".tmp");
    clearSessionMemory();
    if (protectedVault.configured) protectedVault.lock();
    setImmediate(() => { void window.loadURL(entry); });
  }
  ipcMain.handle("vault:forget-session", (event) => {
    validateSender(event);
    forgetSession();
  });
  ipcMain.handle("vault:remove-profile", async (event) => {
    validateSender(event);
    if (!active || loggingIn || vaultMigrating || attachmentWritePath || refreshing.size > 0 ||
        transcriptAudioJobs > 0 || transcriptFolderChanging || transcriptMetaWrites > 0 ||
        whisperJob || transcriptJob || transcriptRefineJob) {
      throw new Error("Cannot remove profile right now");
    }
    const keys = active.keys;
    protectedVault.cancelPrefix(join(vault, keys.state));
    await mediaCacheWrites;
    await protectedVault.drainAll();
    validateSender(event);
    if (!active || active.keys.state !== keys.state || loggingIn || vaultMigrating || attachmentWritePath ||
        refreshing.size > 0 || transcriptAudioJobs > 0 || transcriptFolderChanging || transcriptMetaWrites > 0 ||
        whisperJob || transcriptJob || transcriptRefineJob) {
      throw new Error("Cannot remove profile right now");
    }
    unlinkIfPresent(whisperPreference());
    unlinkIfPresent(miniLlmPreference());
    unlinkIfPresent(ocrPreference());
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
    for (const name of readdirSync(mediaCacheVault)) {
      if (name.startsWith(keys.state + "-")) unlinkIfPresent(join(mediaCacheVault, name));
    }
    for (const name of readdirSync(transcriptSpool)) {
      if (name.startsWith(keys.state + "-")) unlinkIfPresent(join(transcriptSpool, name));
    }
    for (const name of readdirSync(transcriptAudio)) {
      if (name.startsWith(keys.state + "-")) unlinkIfPresent(join(transcriptAudio, name));
    }
    unlinkIfPresent(join(vault, keys.state + "-transcripts-folder"));
    customAssets.clearProfile(keys.state);
    // Keep shared overlay-position.json if another profile's state file still exists in the vault.
    const otherProfiles = readdirSync(vault).some((name) => /^state-[0-9a-f]{64}$/u.test(name) && name !== keys.state);
    if (!otherProfiles) unlinkIfPresent(join(userData, "overlay-position.json"));
    forgetSession();
  });
  app.on("second-instance", (_event, argv) => {
    restoreWindow();
    const link = argv.find((arg) => /^(?:koalachat|matrix):/iu.test(arg) || /^--action=(?:new-chat|self-chat|lock)$/u.test(arg));
    if (link) sendDeepLink(link);
  });
  await window.loadURL(entry);
}

app.on("window-all-closed", () => {
  if (!tray || quitting || (process.env.KOALA_LAB_PROFILE && process.env.KOALA_TEST_TRAY !== "1")) app.quit();
});
