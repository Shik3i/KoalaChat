import { contextBridge, ipcRenderer, webFrame } from "electron";
import type { DesktopPetSettings, KoalaActivity } from "./pet-contract.cjs";

let flushDrafts: (() => Promise<boolean>) | undefined;
let cancelClose: (() => void) | undefined;
let openRoomHandler: ((roomId: string) => void) | undefined;
let openUpdateHandler: (() => void) | undefined;
let llmStreamHandler: ((event: unknown) => void) | undefined;
let windowMoveHandler: ((x: number, y: number) => void) | undefined;
let petEnabledHandler: ((enabled: boolean) => void) | undefined;
ipcRenderer.on("pet:enabled", (_event, enabled: unknown) => {
  if (typeof enabled === "boolean") petEnabledHandler?.(enabled);
});
let downloadProgress: ((id: "whisper" | "ocr" | "mini-llm", received: number, total: number, bytesPerSec?: number) => void) | undefined;
ipcRenderer.on("drafts:close-request", (_event, id: number) => {
  void Promise.resolve().then(() => flushDrafts?.() ?? true).catch(() => false)
    .then((saved) => ipcRenderer.invoke("drafts:close-result", id, saved)).catch(() => {});
});
ipcRenderer.on("drafts:close-cancelled", () => cancelClose?.());
ipcRenderer.on("notification:open-room", (_event, roomId: unknown) => {
  if (typeof roomId === "string") openRoomHandler?.(roomId);
});
ipcRenderer.on("notification:open-update", () => openUpdateHandler?.());
ipcRenderer.on("window:moved", (_event, x: unknown, y: unknown) => {
  if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) windowMoveHandler?.(x, y);
});
ipcRenderer.on("llm:stream-event", (_event, payload: unknown) => {
  llmStreamHandler?.(payload);
});
ipcRenderer.on("extensions:download-progress", (_event, id, received, total, bytesPerSec) => {
  if ((id === "whisper" || id === "ocr" || id === "mini-llm") && Number.isFinite(received) && Number.isFinite(total)) {
    downloadProgress?.(id, received, total, typeof bytesPerSec === "number" && Number.isFinite(bytesPerSec) ? bytesPerSec : undefined);
  }
});

let updateStateHandler: ((state: unknown) => void) | undefined;
ipcRenderer.on("update:state", (_event, state: unknown) => updateStateHandler?.(state));
let miniLlmStatusHandler: ((status: unknown) => void) | undefined;
ipcRenderer.on("extensions:mini-llm-status-changed", (_event, status: unknown) => miniLlmStatusHandler?.(status));

let globalCommandHandler: ((name: string) => void) | undefined;
let deepLinkHandler: ((link: string) => void) | undefined;
let overlayEnabledHandler: ((enabled: boolean) => void) | undefined;
let replySubmitHandler: ((reply: unknown) => Promise<boolean>) | undefined;
ipcRenderer.on("global:command", (_event, name: unknown) => {
  if (typeof name === "string") globalCommandHandler?.(name);
});
ipcRenderer.on("platform:deep-link", (_event, link: unknown) => {
  if (typeof link === "string") deepLinkHandler?.(link);
});
ipcRenderer.on("overlay:enabled-changed", (_event, enabled: unknown) => {
  if (typeof enabled === "boolean") overlayEnabledHandler?.(enabled);
});
ipcRenderer.on("global:reply-submit", (_event, reply: unknown) => {
  void Promise.resolve().then(() => replySubmitHandler?.(reply) ?? false).catch(() => false)
    .then((sent) => ipcRenderer.invoke("global:reply-result", sent)).catch(() => {});
});

contextBridge.exposeInMainWorld("koalaPlatform", {
  setGlobalShortcuts: (combos: Record<string, string>) => ipcRenderer.invoke("global:set", combos),
  onGlobalCommand: (handler: (name: string) => void) => { globalCommandHandler = handler; },
  onDeepLink: (handler: ((link: string) => void) | undefined) => {
    deepLinkHandler = typeof handler === "function" ? handler : undefined;
  },
  consumeDeepLinks: () => ipcRenderer.invoke("platform:consume-deep-links"),
  onOverlayEnabledChanged: (handler: ((enabled: boolean) => void) | undefined) => {
    overlayEnabledHandler = typeof handler === "function" ? handler : undefined;
  },
  saveCustomWallpaper: (bytes: Uint8Array, scope?: string) => ipcRenderer.invoke("assets:save-wallpaper", bytes, scope),
  removeCustomWallpaper: (file: string) => ipcRenderer.invoke("assets:remove-wallpaper", file),
  saveCustomSound: (name: string, bytes: Uint8Array) => ipcRenderer.invoke("assets:save-sound", name, bytes),
  removeCustomSound: (file: string) => ipcRenderer.invoke("assets:remove-sound", file),
  saveCustomCss: (css: string) => ipcRenderer.invoke("assets:save-css", css),
  configureOverlay: (config: unknown) => ipcRenderer.invoke("overlay:configure", config),
  updateOverlayState: (state: unknown) => ipcRenderer.invoke("overlay:state", state),
  toggleOverlay: () => ipcRenderer.invoke("overlay:toggle"),
  toggleOverlayLock: () => ipcRenderer.invoke("overlay:toggle-lock"),
  onQuickReply: (handler: (reply: unknown) => Promise<boolean>) => { replySubmitHandler = handler; },
  openQuickReply: (context: unknown) => ipcRenderer.invoke("global:reply-context", context),
  setZoom: (percent: number) => {
    if (Number.isFinite(percent)) webFrame.setZoomFactor(Math.min(200, Math.max(70, percent)) / 100);
  },
  whisperStatus: () => ipcRenderer.invoke("extensions:status"),
  installWhisper: () => ipcRenderer.invoke("extensions:install"),
  whisperQualityStatus: () => ipcRenderer.invoke("extensions:whisper-quality-status"),
  installWhisperQuality: (quality: string) => ipcRenderer.invoke("extensions:whisper-quality-install", quality),
  whisperCudaStatus: () => ipcRenderer.invoke("extensions:whisper-cuda-status"),
  installWhisperCuda: () => ipcRenderer.invoke("extensions:whisper-cuda-install"),
  enableWhisperCuda: (enabled: boolean) => ipcRenderer.invoke("extensions:whisper-cuda-enable", enabled),
  uninstallWhisperCuda: () => ipcRenderer.invoke("extensions:whisper-cuda-uninstall"),
  enableWhisper: (enabled: boolean) => ipcRenderer.invoke("extensions:enable", enabled),
  transcribeWhisper: (bytes: Uint8Array, language?: "auto" | "de" | "en", format?: "text" | "srt",
    options?: { quality?: "base" | "small" | "turbo"; vad?: boolean; prompt?: string }) =>
    ipcRenderer.invoke("extensions:transcribe", bytes, language, format, options),
  cancelWhisper: () => ipcRenderer.invoke("extensions:cancel"),
  uninstallWhisper: () => ipcRenderer.invoke("extensions:uninstall"),
  transcriptsStatus: () => ipcRenderer.invoke("transcripts:status"),
  chooseTranscriptFolder: (reset?: boolean) => ipcRenderer.invoke("transcripts:choose-folder", reset === true),
  listTranscripts: () => ipcRenderer.invoke("transcripts:list"),
  readTranscript: (name: string) => ipcRenderer.invoke("transcripts:read", name),
  writeTranscript: (name: string, text: string, create: boolean) => ipcRenderer.invoke("transcripts:write", name, text, create),
  trashTranscript: (name: string) => ipcRenderer.invoke("transcripts:trash", name),
  restoreTranscript: (name: string) => ipcRenderer.invoke("transcripts:restore", name),
  purgeTranscript: (name: string) => ipcRenderer.invoke("transcripts:purge", name),
  claimTranscript: (name: string, trashed: boolean) => ipcRenderer.invoke("transcripts:claim", name, trashed === true),
  openTranscript: (name?: string) => ipcRenderer.invoke("transcripts:open", name),
  spoolTranscriptAudio: (session: string, seq: number, wav: Uint8Array, info: string) =>
    ipcRenderer.invoke("transcripts:spool-put", session, seq, wav, info),
  spoolTranscriptMeta: (session: string, meta: string, expectedFolder?: string) =>
    ipcRenderer.invoke("transcripts:spool-meta", session, meta, expectedFolder),
  listTranscriptSpool: () => ipcRenderer.invoke("transcripts:spool-list"),
  transcribeSpooled: (session: string, seq: number, language: string, quality?: string, vad?: boolean, prompt?: string) =>
    ipcRenderer.invoke("transcripts:spool-transcribe", session, seq, language, quality, vad, prompt),
  startCallRecording: (room: string, start?: number) => ipcRenderer.invoke("recordings:start", room, start),
  appendCallRecording: (id: string, pcm16: Uint8Array) => ipcRenderer.invoke("recordings:append", id, pcm16),
  finishCallRecording: (id: string) => ipcRenderer.invoke("recordings:finish", id),
  openCallRecordingsFolder: () => ipcRenderer.invoke("recordings:open-folder"),
  cancelSpooledTranscription: () => ipcRenderer.invoke("transcripts:spool-cancel"),
  dropTranscriptSpool: (session: string, seq?: number) => ipcRenderer.invoke("transcripts:spool-drop", session, seq),
  keepTranscriptAudio: (session: string, seq: number, file: string) => ipcRenderer.invoke("transcripts:audio-keep", session, seq, file),
  listTranscriptAudio: (files: string[]) => ipcRenderer.invoke("transcripts:audio-list", files),
  listTranscriptAudioSegments: (file: string) => ipcRenderer.invoke("transcripts:audio-segments", file),
  readTranscriptAudioSegment: (file: string, session: string, seq: number) =>
    ipcRenderer.invoke("transcripts:audio-read", file, session, seq),
  saveTranscriptAudio: (file: string, speaker?: string) => ipcRenderer.invoke("transcripts:audio-save", file, speaker),
  refineTranscriptAudio: (file: string, language: string, quality: string) =>
    ipcRenderer.invoke("transcripts:audio-refine", file, language, quality),
  dropTranscriptAudio: (file: string) => ipcRenderer.invoke("transcripts:audio-drop", file),
  sweepTranscriptAudio: (days: number) => ipcRenderer.invoke("transcripts:audio-sweep", days),
  ocrStatus: () => ipcRenderer.invoke("extensions:ocr-status"),
  installOcr: () => ipcRenderer.invoke("extensions:ocr-install"),
  enableOcr: (enabled: boolean) => ipcRenderer.invoke("extensions:ocr-enable", enabled),
  uninstallOcr: () => ipcRenderer.invoke("extensions:ocr-uninstall"),
  canUpdateExtensions: () => ipcRenderer.invoke("extensions:update-available"),
  updateExtensions: () => ipcRenderer.invoke("extensions:update"),
  checkExtensionUpdates: () => ipcRenderer.invoke("extensions:check"),
  applyExtensionUpdates: () => ipcRenderer.invoke("extensions:apply"),
  extensionCatalogSnapshot: () => ipcRenderer.invoke("extensions:catalog-snapshot"),
  whisperServerStatus: () => ipcRenderer.invoke("whisper-server:status"),
  whisperServerStart: (opts: { language?: string; quality?: "base" | "small" | "turbo"; greedy?: boolean; threads?: number; useGpu?: boolean; vad?: boolean; owner?: "call" | "dictation" }) => ipcRenderer.invoke("whisper-server:start", opts),
  whisperServerInfer: (wavBytes: Uint8Array, opts?: { language?: string; prompt?: string }) => ipcRenderer.invoke("whisper-server:infer", wavBytes, opts),
  whisperServerStop: (owner?: "call" | "dictation") => ipcRenderer.invoke("whisper-server:stop", owner),
  onExtensionCatalogUpdated: (listener: (snapshot: { revision: number; expiresAt: number; catalog: Record<string, unknown> }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: { revision: number; expiresAt: number; catalog: Record<string, unknown> }) => listener(snapshot);
    ipcRenderer.on("extensions:catalog-updated", handler);
    return () => { ipcRenderer.removeListener("extensions:catalog-updated", handler); };
  },
  cancelExtensionInstall: (id: "whisper" | "whisper-cuda" | "ocr" | "mini-llm" | "mini-llm-embedding") => ipcRenderer.invoke("extensions:cancel-install", id),
  onExtensionDownloadProgress: (handler: typeof downloadProgress) => { downloadProgress = handler; },
  profileProtectionStatus: () => ipcRenderer.invoke("profile-protection:status"),
  enableProfileProtection: (passphrase: string, recoveryCode: string) =>
    ipcRenderer.invoke("profile-protection:enable", passphrase, recoveryCode),
  unlockProfile: (credential: string, recovery: boolean) => ipcRenderer.invoke("profile-protection:unlock", credential, recovery),
  lockProfile: () => ipcRenderer.invoke("profile-protection:lock"),
  load: (key: string) => ipcRenderer.invoke("vault:load", key),
  save: (key: string, value: string) => ipcRenderer.invoke("vault:save", key, value),
  login: (server: string, user: string, password: string) => ipcRenderer.invoke("session:login", server, user, password),
  listExtraSessions: () => ipcRenderer.invoke("session:list-extra"),
  addExtraSession: (server: string, user: string, password: string) => ipcRenderer.invoke("session:add-extra", server, user, password),
  addExtraSessionBrowser: (server: string) => ipcRenderer.invoke("session:add-extra-browser", server),
  removeExtraSession: (userId: string) => ipcRenderer.invoke("session:remove-extra", userId),
  refreshSession: (userId: string) => ipcRenderer.invoke("session:refresh", userId),
  revokeSession: (userId: string) => ipcRenderer.invoke("session:revoke", userId),
  rtcToken: (userId: string, request: unknown) => ipcRenderer.invoke("rtc:token", userId, request),
  rtcRelease: (url: string) => ipcRenderer.invoke("rtc:release", url),
  openAccountPage: (userId: string, action: string, deviceId?: string) =>
    ipcRenderer.invoke("session:account-url", userId, action, deviceId),
  forgetSession: () => ipcRenderer.invoke("vault:forget-session"),
  removeProfile: () => ipcRenderer.invoke("vault:remove-profile"),
  rtcCheck: (service: string) => ipcRenderer.invoke("rtc:check", service),
  rtcWellKnown: (userId: string) => ipcRenderer.invoke("rtc:well-known", userId),
  mapTile: (z: number, x: number, y: number) => ipcRenderer.invoke("map:tile", z, x, y),
  updateStatus: () => ipcRenderer.invoke("update:status"),
  checkForUpdate: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  onUpdateState: (handler: (state: unknown) => void) => { updateStateHandler = handler; },
  beforeClose: (flush: () => Promise<boolean>, cancel: () => void) => {
    flushDrafts = flush;
    cancelClose = cancel;
  },
  copy: (value: string) => ipcRenderer.invoke("platform:copy", value),
  copyImage: (png: Uint8Array) => ipcRenderer.invoke("platform:copy-image", png),
  readClipboardImage: () => ipcRenderer.invoke("platform:read-clipboard-image"),
  gifSearch: (config: { enabled: boolean; endpoint: string; apiKey: string }, query: string) =>
    ipcRenderer.invoke("platform:gif-search", config, query),
  gifFetch: (url: string, kind: "preview" | "full") =>
    ipcRenderer.invoke("platform:gif-fetch", url, kind),
  openLink: (url: string) => ipcRenderer.invoke("platform:open-link", url),
  download: (name: string, bytes: Uint8Array) => ipcRenderer.invoke("platform:download", name, bytes),
  downloadMedia: (url: string, userId: string, deviceId: string, priority?: "high") =>
    ipcRenderer.invoke("session:download-media", url, userId, deviceId, priority === "high" ? "high" : undefined),
  saveMedia: (url: string, userId: string, deviceId: string, name: string,
    file: { key: string; iv: string; sha256: string }, limit: number) =>
    ipcRenderer.invoke("session:save-media", url, userId, deviceId, name, file, limit),
  notify: (title: string, body: string, roomId?: string, options?: { avatar?: string; initials?: string }) =>
    ipcRenderer.invoke("platform:notify", title, body, roomId, options),
  announceUpdate: (version: string, canInstall?: boolean) => ipcRenderer.invoke("platform:announce-update", version, canInstall),
  displays: () => ipcRenderer.invoke("platform:displays"),
  onOpenRoom: (handler: (roomId: string) => void) => { openRoomHandler = handler; },
  onOpenUpdate: (handler: () => void) => { openUpdateHandler = typeof handler === "function" ? handler : undefined; },
  onWindowMove: (handler: ((x: number, y: number) => void) | undefined) => {
    windowMoveHandler = typeof handler === "function" ? handler : undefined;
  },
  configureDesktop: (config: {
    closeToTray?: boolean; launchAtLogin?: boolean; startMinimized?: boolean;
    locale?: string; toast?: unknown; spellcheck?: boolean; spellcheckLanguages?: string[];
    disableGpu?: boolean; contentProtection?: boolean; proxyRules?: string;
  }) => ipcRenderer.invoke("platform:configure-desktop", config),
  desktopCapabilities: () => ipcRenderer.invoke("platform:desktop-capabilities"),
  spellcheckLanguages: () => ipcRenderer.invoke("platform:spellcheck-languages"),
  configureDesktopPet: (settings: DesktopPetSettings) => ipcRenderer.invoke("platform:configure-desktop-pet", settings),
  setKoalaActivity: (activity: KoalaActivity, locked: boolean) => ipcRenderer.invoke("platform:koala-activity", activity, locked),
  onDesktopPetEnabled: (handler: ((enabled: boolean) => void) | undefined) => { petEnabledHandler = handler; },
  launchAtLogin: () => ipcRenderer.invoke("platform:launch-at-login"),
  setBadge: (count: number) => ipcRenderer.invoke("platform:badge", count),
  loginFlows: (server: string) => ipcRenderer.invoke("session:login-flows", server),
  loginSso: (server: string, create?: boolean) => ipcRenderer.invoke("session:login-sso", server, create === true),
  registration: (server: string, step: unknown) => ipcRenderer.invoke("session:register", server, step),
  exportDiagnostics: () => ipcRenderer.invoke("platform:diagnostics"),
  llmListProfiles: () => ipcRenderer.invoke("llm:list-profiles"),
  llmDiscover: () => ipcRenderer.invoke("llm:discover"),
  llmSaveProfile: (input: unknown) => ipcRenderer.invoke("llm:save-profile", input),
  llmDeleteProfile: (id: unknown) => ipcRenderer.invoke("llm:delete-profile", id),
  llmFetchModels: (opts: unknown) => ipcRenderer.invoke("llm:models", opts),
  llmStream: (opts: unknown) => ipcRenderer.invoke("llm:stream", opts),
  llmAbort: (requestId: unknown) => ipcRenderer.invoke("llm:abort", requestId),
  llmQuick: (opts: unknown) => ipcRenderer.invoke("llm:quick", opts),
  llmQuickAbort: (channel: unknown) => ipcRenderer.invoke("llm:quick-abort", channel),
  llmProbe: (opts: unknown) => ipcRenderer.invoke("llm:probe", opts),
  llmTranscribe: (opts: unknown) => ipcRenderer.invoke("llm:transcribe", opts),
  llmEmbed: (opts: unknown) => ipcRenderer.invoke("llm:embed", opts),
  miniLlmStatus: () => ipcRenderer.invoke("extensions:mini-llm-status"),
  miniLlmEnable: (enabled: boolean) => ipcRenderer.invoke("extensions:mini-llm-enable", enabled),
  miniLlmInstall: () => ipcRenderer.invoke("extensions:mini-llm-install"),
  miniLlmInstallEmbedding: () => ipcRenderer.invoke("extensions:mini-llm-install-embedding"),
  miniLlmUninstall: () => ipcRenderer.invoke("extensions:mini-llm-uninstall"),
  miniLlmStart: () => ipcRenderer.invoke("extensions:mini-llm-start"),
  miniLlmStop: () => ipcRenderer.invoke("extensions:mini-llm-stop"),
  onMiniLlmStatusChanged: (handler: (status: unknown) => void) => {
    miniLlmStatusHandler = handler;
    return () => { if (miniLlmStatusHandler === handler) miniLlmStatusHandler = undefined; };
  },
  isOnBattery: () => ipcRenderer.invoke("platform:is-on-battery"),
  onLlmStreamEvent: (handler: (event: unknown) => void) => { llmStreamHandler = handler; },
  storeAttachment: (scope: string, id: string, bytes: Uint8Array) => ipcRenderer.invoke("attachment:store", scope, id, bytes),
  readAttachment: (scope: string, id: string) => ipcRenderer.invoke("attachment:read", scope, id),
  discardAttachment: (scope: string, id: string) => ipcRenderer.invoke("attachment:discard", scope, id),
  mediaCachePut: (key: string, mime: string, bytes: Uint8Array) => ipcRenderer.invoke("media-cache:put", key, mime, bytes),
  mediaCacheGet: (key: string) => ipcRenderer.invoke("media-cache:get", key),
  mediaCacheClear: () => ipcRenderer.invoke("media-cache:clear"),
  mediaCacheStats: () => ipcRenderer.invoke("media-cache:stats"),
});
