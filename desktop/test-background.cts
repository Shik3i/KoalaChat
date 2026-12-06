import { app, type BrowserWindow } from "electron";

/**
 * Test runs on a computer somebody is using. Windows are fully transparent, let clicks through,
 * never take the focus, stay off the taskbar and make no sound. Only lab profiles can ask for this.
 *
 * They stay where the app puts them: moved off every screen they would pick up the scaling of
 * whichever monitor is nearest, and tests would get other sizes than in a visible run.
 */
export const testBackground = Boolean(process.env.KOALA_LAB_PROFILE) && process.env.KOALA_TEST_BACKGROUND === "1";

function keepOutOfSight(window: BrowserWindow) {
  const hide = () => {
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
    window.setSkipTaskbar(true);
  };
  const reveal = () => {
    hide();
    window.showInactive();
    window.setSkipTaskbar(true);
  };
  window.show = reveal;
  window.restore = reveal;
  window.focus = () => {};
  window.maximize = () => {};
  hide();
}

export function setupTestBackground() {
  if (!testBackground) return;
  // Without these Chromium may treat a window nobody can see as hidden and stop drawing it.
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("mute-audio");
  app.on("browser-window-created", (_event, window) => keepOutOfSight(window));
}
