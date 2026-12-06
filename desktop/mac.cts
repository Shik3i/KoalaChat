import { app, Menu, systemPreferences } from "electron";

/** What macOS expects beyond the shared desktop shell: an application menu and the Dock. */
export function setupMacShell(restoreWindow: () => void) {
  // Without these roles Command+C/V/X, Command+W and Command+Q do nothing. Reload and the
  // developer tools of Electron's default menu stay out.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu" },
    { role: "fileMenu" },
    { role: "editMenu" },
    { label: "View", submenu: [{ role: "togglefullscreen" }] },
    { role: "windowMenu" },
  ]));
  // A click on the Dock icon brings back a window that was closed to the menu bar.
  app.on("activate", restoreWindow);
}

/** A refused screen recording permission only shows up as an empty or useless source list. */
export function screenAccessDenied() {
  if (process.platform !== "darwin") return false;
  const status = systemPreferences.getMediaAccessStatus("screen");
  return status === "denied" || status === "restricted";
}
