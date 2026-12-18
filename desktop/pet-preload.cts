import { contextBridge, ipcRenderer } from "electron";
import type { PetOverlay, PetView } from "./pet-contract.cjs";

let listener: ((view: PetView) => void) | undefined;
ipcRenderer.on("pet:view", (_event, view: PetView) => listener?.(view));

contextBridge.exposeInMainWorld("koalaPetOverlay", {
  ready: (reduced) => ipcRenderer.invoke("pet:ready", reduced),
  motion: (reduced) => ipcRenderer.invoke("pet:motion", reduced),
  onView: (callback) => { listener = callback; },
  hover: (hit) => ipcRenderer.invoke("pet:hover", hit),
  command: (command) => ipcRenderer.invoke("pet:command", command),
} satisfies PetOverlay);
