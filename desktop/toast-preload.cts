import { contextBridge, ipcRenderer } from "electron";

let handler: ((payload: unknown) => void) | undefined;
ipcRenderer.on("toast:data", (_event, payload: unknown) => handler?.(payload));

contextBridge.exposeInMainWorld("koalaToast", {
  onData: (fn: (payload: unknown) => void) => { handler = fn; },
  open: (id: number) => ipcRenderer.invoke("toast:open", id),
  dismiss: (id: number) => ipcRenderer.invoke("toast:dismiss", id),
});
