import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("koalaPlatform", {
  load: (key: string) => ipcRenderer.invoke("vault:load", key),
  save: (key: string, value: string) => ipcRenderer.invoke("vault:save", key, value),
  login: (server: string, user: string, password: string) => ipcRenderer.invoke("session:login", server, user, password),
  forgetSession: () => ipcRenderer.invoke("vault:forget-session"),
  removeProfile: () => ipcRenderer.invoke("vault:remove-profile"),
  copy: (value: string) => ipcRenderer.invoke("platform:copy", value),
  openLink: (url: string) => ipcRenderer.invoke("platform:open-link", url),
  download: (name: string, bytes: Uint8Array) => ipcRenderer.invoke("platform:download", name, bytes),
  storeAttachment: (scope: string, id: string, bytes: Uint8Array) => ipcRenderer.invoke("attachment:store", scope, id, bytes),
  readAttachment: (scope: string, id: string) => ipcRenderer.invoke("attachment:read", scope, id),
  discardAttachment: (scope: string, id: string) => ipcRenderer.invoke("attachment:discard", scope, id),
});
