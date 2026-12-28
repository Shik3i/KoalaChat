import { contextBridge, ipcRenderer } from "electron";

let updateHandler: ((payload: unknown) => void) | undefined;

ipcRenderer.on("overlay:update", (_event, payload: unknown) => {
  updateHandler?.(payload);
});

contextBridge.exposeInMainWorld("koalaOverlay", {
  ready: () => ipcRenderer.invoke("overlay:ready"),
  onUpdate: (handler: (payload: unknown) => void) => { updateHandler = handler; },
  drag: (phase: "start" | "move" | "end") => ipcRenderer.invoke("overlay:drag", phase),
});
