import { app, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createAppUpdater, releasePage, type UpdateState } from "./app-update.cjs";
import { canInstallMacUpdate, macAppBundlePath, spawnMacUpdateHelper } from "./mac-update.cjs";
import { trustedUpdateKeys } from "./updater.cjs";

/** Connects the updater to the window and hands a verified archive to the setup helper on quit. */

const helperName = "Uninstall-KoalaChat.exe";

export function setupAppUpdate({ window, validateSender }: {
  window: BrowserWindow;
  validateSender(event: IpcMainInvokeEvent): void;
}) {
  const directory = join(app.getPath("userData"), "updates");
  const installation = dirname(process.execPath);
  const keyFile = join(__dirname, "../update-public.pem");
  const supported = app.isPackaged && existsSync(keyFile);
  // Only managed Windows installs or writable macOS .app bundles (outside AppTranslocation) are replaced.
  const canInstallWin = supported && process.platform === "win32" && Boolean(process.env.LOCALAPPDATA) &&
    installation.toLowerCase() === join(process.env.LOCALAPPDATA!, "Programs", "KoalaChat").toLowerCase() &&
    existsSync(join(installation, helperName));
  const macBundle = supported ? macAppBundlePath(process.execPath) : undefined;
  const canInstallMac = supported && canInstallMacUpdate(process.execPath);
  const canInstall = canInstallWin || canInstallMac;
  const unsupported: UpdateState = { phase: "unsupported", current: app.getVersion(), canInstall: false };
  const updater = supported ? createAppUpdater({
    current: app.getVersion(), keys: trustedUpdateKeys([readFileSync(keyFile, "utf8")]), directory, canInstall,
    onState: (state) => { if (!window.isDestroyed()) window.webContents.send("update:state", state); },
  }) : undefined;
  let pending: { archive: string; version: string } | undefined;
  if (updater) void updater.clear();

  app.on("will-quit", () => {
    if (!pending) return;
    try {
      if (canInstallMac && macBundle) {
        spawnMacUpdateHelper({ pid: process.pid, archive: pending.archive, bundlePath: macBundle, updatesDirectory: directory });
        return;
      }
      // The helper replaces the program folder, so it has to run from outside of it.
      const helper = join(directory, "KoalaChat-Update.exe");
      copyFileSync(join(installation, helperName), helper);
      spawn(helper, ["/update", `/payload=${pending.archive}`, `/dir=${installation}`, `/version=${pending.version}`],
        { cwd: directory, detached: true, stdio: "ignore" }).unref();
    } catch (error) {
      console.error("Update helper could not be started", error);
    }
  });

  ipcMain.handle("update:status", (event) => {
    validateSender(event);
    return updater?.state() ?? unsupported;
  });
  ipcMain.handle("update:check", (event) => {
    validateSender(event);
    return updater?.check() ?? unsupported;
  });
  ipcMain.handle("update:install", async (event) => {
    validateSender(event);
    const version = updater?.state().version;
    if (!updater || !version) return;
    if (!canInstall) return void await shell.openExternal(releasePage(version));
    pending = { archive: await updater.download(), version };
    // The normal quit path saves drafts first; the helper starts once the app really exits.
    app.quit();
  });
  return {
    clearPending: () => { pending = undefined; },
  };
}
