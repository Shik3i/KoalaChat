import { contextBridge, ipcRenderer } from "electron";

let flushDrafts: (() => Promise<boolean>) | undefined;
let cancelClose: (() => void) | undefined;
let openRoomHandler: ((roomId: string) => void) | undefined;
let llmStreamHandler: ((event: unknown) => void) | undefined;
ipcRenderer.on("drafts:close-request", (_event, id: number) => {
  void Promise.resolve().then(() => flushDrafts?.() ?? true).catch(() => false)
    .then((saved) => ipcRenderer.invoke("drafts:close-result", id, saved)).catch(() => {});
});
ipcRenderer.on("drafts:close-cancelled", () => cancelClose?.());
ipcRenderer.on("notification:open-room", (_event, roomId: unknown) => {
  if (typeof roomId === "string") openRoomHandler?.(roomId);
});
ipcRenderer.on("llm:stream-event", (_event, payload: unknown) => {
  llmStreamHandler?.(payload);
});

contextBridge.exposeInMainWorld("koalaPlatform", {
  load: (key: string) => ipcRenderer.invoke("vault:load", key),
  save: (key: string, value: string) => ipcRenderer.invoke("vault:save", key, value),
  login: (server: string, user: string, password: string) => ipcRenderer.invoke("session:login", server, user, password),
  listExtraSessions: () => ipcRenderer.invoke("session:list-extra"),
  addExtraSession: (server: string, user: string, password: string) => ipcRenderer.invoke("session:add-extra", server, user, password),
  removeExtraSession: (userId: string) => ipcRenderer.invoke("session:remove-extra", userId),
  forgetSession: () => ipcRenderer.invoke("vault:forget-session"),
  removeProfile: () => ipcRenderer.invoke("vault:remove-profile"),
  beforeClose: (flush: () => Promise<boolean>, cancel: () => void) => {
    flushDrafts = flush;
    cancelClose = cancel;
  },
  copy: (value: string) => ipcRenderer.invoke("platform:copy", value),
  openLink: (url: string) => ipcRenderer.invoke("platform:open-link", url),
  download: (name: string, bytes: Uint8Array) => ipcRenderer.invoke("platform:download", name, bytes),
  downloadMedia: (url: string) => ipcRenderer.invoke("session:download-media", url),
  notify: (title: string, body: string, roomId?: string) => ipcRenderer.invoke("platform:notify", title, body, roomId),
  onOpenRoom: (handler: (roomId: string) => void) => { openRoomHandler = handler; },
  configureDesktop: (config: { closeToTray: boolean; launchAtLogin?: boolean; startMinimized?: boolean }) =>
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
  onLlmStreamEvent: (handler: (event: unknown) => void) => { llmStreamHandler = handler; },
  storeAttachment: (scope: string, id: string, bytes: Uint8Array) => ipcRenderer.invoke("attachment:store", scope, id, bytes),
  readAttachment: (scope: string, id: string) => ipcRenderer.invoke("attachment:read", scope, id),
  discardAttachment: (scope: string, id: string) => ipcRenderer.invoke("attachment:discard", scope, id),
});
