// Starts a packaged KoalaChat with an empty profile and checks that it comes up.
//
//   node scripts/smoke-desktop.mjs <path to the packaged executable>
//
// Needs no homeserver. On macOS it also checks the application menu and the Dock behaviour.
import { _electron, expect } from "@playwright/test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const executable = process.argv[2];
if (!executable) throw new Error("Usage: node scripts/smoke-desktop.mjs <packaged executable>");
const output = resolve(".local/smoke");
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), "koalachat-smoke-"));
const app = await _electron.launch({
  executablePath: resolve(executable),
  env: {
    ...process.env, KOALA_LAB_PROFILE: profile, KOALA_TEST_TRAY: "1",
    KOALA_TEST_BACKGROUND: process.env.KOALA_TEST_VISIBLE === "1" ? "0" : "1",
  },
});
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await expect(page.getByLabel("Homeserver", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await app.evaluate(({ app }) => [app.isPackaged, app.getName()])).toEqual([true, "koalachat"]);
  await page.screenshot({ path: join(output, `${process.platform}-login.png`) });
  // Windows and Linux ship without Electron's default menu: no reload, no developer tools.
  if (process.platform !== "darwin") expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu())).toBeNull();
  if (process.platform === "darwin") {
    const roles = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((item) => item.role?.toLowerCase() ?? item.label));
    expect(roles).toEqual(["appmenu", "filemenu", "editmenu", "View", "windowmenu"]);
    // Closing keeps the app in the menu bar; a click on the Dock icon brings the window back.
    const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect.poll(visible).toBe(false);
    await app.evaluate(({ app }) => { app.emit("activate"); });
    await expect.poll(visible).toBe(true);
  }
  expect(errors).toEqual([]);
  console.log(`Smoke test passed on ${process.platform}-${process.arch}`);
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
