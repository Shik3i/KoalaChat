// Test-only Electron entry that behaves like a plain browser: no preload, so no window.koalaPlatform.
const { app, BrowserWindow } = require("electron");

if (process.env.KOALA_WEB_PROFILE) app.setPath("userData", process.env.KOALA_WEB_PROFILE);

function open() {
  const window = new BrowserWindow({
    width: Number(process.env.KOALA_WEB_WIDTH) || 1000,
    height: Number(process.env.KOALA_WEB_HEIGHT) || 700,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "allow" }));
  window.loadURL(process.env.KOALA_WEB_TEST_URL);
}

app.whenReady().then(open);
app.on("window-all-closed", () => app.quit());
