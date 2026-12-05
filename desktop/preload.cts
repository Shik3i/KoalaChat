import { contextBridge, ipcRenderer } from "electron";

let flushDrafts: (() => Promise<boolean>) | undefined;
let cancelClose: (() => void) | undefined;
let openRoomHandler: ((roomId: string) => void) | undefined;
let llmStreamHandler: ((event: unknown) => void) | undefined;
let windowMoveHandler: ((x: number, y: number) => void) | undefined;
let downloadProgress: ((id: "whisper" | "ocr", received: number, total: number) => void) | undefined;
ipcRenderer.on("drafts:close-request", (_event, id: number) => {
  void Promise.resolve().then(() => flushDrafts?.() ?? true).catch(() => false)
    .then((saved) => ipcRenderer.invoke("drafts:close-result", id, saved)).catch(() => {});
});
ipcRenderer.on("drafts:close-cancelled", () => cancelClose?.());
ipcRenderer.on("notification:open-room", (_event, roomId: unknown) => {
  if (typeof roomId === "string") openRoomHandler?.(roomId);
});
ipcRenderer.on("window:moved", (_event, x: unknown, y: unknown) => {
  if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) windowMoveHandler?.(x, y);
});
ipcRenderer.on("llm:stream-event", (_event, payload: unknown) => {
  llmStreamHandler?.(payload);
});
ipcRenderer.on("extensions:download-progress", (_event, id, received, total) => {
  if ((id === "whisper" || id === "ocr") && Number.isFinite(received) && Number.isFinite(total)) {
    downloadProgress?.(id, received, total);
  }
});

contextBridge.exposeInMainWorld("koalaPlatform", {
  whisperStatus: () => ipcRenderer.invoke("extensions:status"),
  installWhisper: () => ipcRenderer.invoke("extensions:install"),
  enableWhisper: (enabled: boolean) => ipcRenderer.invoke("extensions:enable", enabled),
  transcribeWhisper: (bytes: Uint8Array, language?: "auto" | "de" | "en", format?: "text" | "srt") =>
    ipcRenderer.invoke("extensions:transcribe", bytes, language, format),
  cancelWhisper: () => ipcRenderer.invoke("extensions:cancel"),
  uninstallWhisper: () => ipcRenderer.invoke("extensions:uninstall"),
  ocrStatus: () => ipcRenderer.invoke("extensions:ocr-status"),
  installOcr: () => ipcRenderer.invoke("extensions:ocr-install"),
  enableOcr: (enabled: boolean) => ipcRenderer.invoke("extensions:ocr-enable", enabled),
  uninstallOcr: () => ipcRenderer.invoke("extensions:ocr-uninstall"),
  canUpdateExtensions: () => ipcRenderer.invoke("extensions:update-available"),
  updateExtensions: () => ipcRenderer.invoke("extensions:update"),
  cancelExtensionInstall: (id: "whisper" | "ocr") => ipcRenderer.invoke("extensions:cancel-install", id),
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
  openAccountPage: (userId: string, action: string, deviceId?: string) =>
    ipcRenderer.invoke("session:account-url", userId, action, deviceId),
  forgetSession: () => ipcRenderer.invoke("vault:forget-session"),
  removeProfile: () => ipcRenderer.invoke("vault:remove-profile"),
  beforeClose: (flush: () => Promise<boolean>, cancel: () => void) => {
    flushDrafts = flush;
    cancelClose = cancel;
  },
  copy: (value: string) => ipcRenderer.invoke("platform:copy", value),
  copyImage: (png: Uint8Array) => ipcRenderer.invoke("platform:copy-image", png),
  readClipboardImage: () => ipcRenderer.invoke("platform:read-clipboard-image"),
  openLink: (url: string) => ipcRenderer.invoke("platform:open-link", url),
  download: (name: string, bytes: Uint8Array) => ipcRenderer.invoke("platform:download", name, bytes),
  downloadMedia: (url: string, userId: string, deviceId: string) =>
    ipcRenderer.invoke("session:download-media", url, userId, deviceId),
  notify: (title: string, body: string, roomId?: string) => ipcRenderer.invoke("platform:notify", title, body, roomId),
  onOpenRoom: (handler: (roomId: string) => void) => { openRoomHandler = handler; },
  onWindowMove: (handler: ((x: number, y: number) => void) | undefined) => {
    windowMoveHandler = typeof handler === "function" ? handler : undefined;
  },
  configureDesktop: (config: { closeToTray?: boolean; launchAtLogin?: boolean; startMinimized?: boolean; locale?: string }) =>
    ipcRenderer.invoke("platform:configure-desktop", config),
  setBadge: (count: number) => ipcRenderer.invoke("platform:badge", count),
  loginFlows: (server: string) => ipcRenderer.invoke("session:login-flows", server),
  loginSso: (server: string) => ipcRenderer.invoke("session:login-sso", server),
  exportDiagnostics: () => ipcRenderer.invoke("platform:diagnostics"),
  llmListProfiles: () => ipcRenderer.invoke("llm:list-profiles"),
  llmSaveProfile: (input: unknown) => ipcRenderer.invoke("llm:save-profile", input),
  llmDeleteProfile: (id: unknown) => ipcRenderer.invoke("llm:delete-profile", id),
  llmFetchModels: (opts: unknown) => ipcRenderer.invoke("llm:models", opts),
  llmStream: (opts: unknown) => ipcRenderer.invoke("llm:stream", opts),
  llmAbort: (requestId: unknown) => ipcRenderer.invoke("llm:abort", requestId),
  llmTranscribe: (opts: unknown) => ipcRenderer.invoke("llm:transcribe", opts),
  llmEmbed: (opts: unknown) => ipcRenderer.invoke("llm:embed", opts),
  onLlmStreamEvent: (handler: (event: unknown) => void) => { llmStreamHandler = handler; },
  storeAttachment: (scope: string, id: string, bytes: Uint8Array) => ipcRenderer.invoke("attachment:store", scope, id, bytes),
  readAttachment: (scope: string, id: string) => ipcRenderer.invoke("attachment:read", scope, id),
  discardAttachment: (scope: string, id: string) => ipcRenderer.invoke("attachment:discard", scope, id),
});
