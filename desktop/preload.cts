import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("koalaPlatform", {
  load: (key: string) => ipcRenderer.invoke("vault:load", key),
  save: (key: string, value: string) => ipcRenderer.invoke("vault:save", key, value),
  copy: (value: string) => ipcRenderer.invoke("platform:copy", value),
  openLink: (url: string) => ipcRenderer.invoke("platform:open-link", url),
  download: (name: string, bytes: Uint8Array) => ipcRenderer.invoke("platform:download", name, bytes),
});
