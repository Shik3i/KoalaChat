// Test-only Electron entry that behaves like a plain browser: no preload, so no window.koalaPlatform.
const { app, BrowserWindow } = require("electron");

const background = process.env.KOALA_TEST_VISIBLE !== "1";

if (process.env.KOALA_WEB_PROFILE) app.setPath("userData", process.env.KOALA_WEB_PROFILE);
if (background) {
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("mute-audio");
}

function open() {
  const window = new BrowserWindow({
    width: Number(process.env.KOALA_WEB_WIDTH) || 1000,
    height: Number(process.env.KOALA_WEB_HEIGHT) || 700,
    show: !background,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  if (background) {
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
    window.setSkipTaskbar(true);
    window.showInactive();
  }
  window.webContents.setWindowOpenHandler(() => ({ action: "allow" }));
  window.loadURL(process.env.KOALA_WEB_TEST_URL);
}

app.whenReady().then(open);
app.on("window-all-closed", () => app.quit());
