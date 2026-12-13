import { contextBridge, ipcRenderer } from "electron";

let handler: ((payload: unknown) => void) | undefined;
ipcRenderer.on("toast:data", (_event, payload: unknown) => handler?.(payload));

contextBridge.exposeInMainWorld("koalaToast", {
  onData: (fn: (payload: unknown) => void) => { handler = fn; },
  open: (roomId: string) => ipcRenderer.invoke("toast:open", roomId),
  dismiss: () => ipcRenderer.invoke("toast:dismiss"),
});
