import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("quickReply", {
  context: () => ipcRenderer.invoke("quick:context"),
  send: (text: string) => ipcRenderer.invoke("quick:send", text),
  close: () => ipcRenderer.invoke("quick:close"),
});
