import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import type { LoginItemApi } from "../desktop/autostart.cts";

const require = createRequire(import.meta.url);
const { Autostart, autostartArgument } = require("../dist-main/autostart.cjs") as typeof import("../desktop/autostart.cts");

/** The Windows registry entry plus the Task Manager switch, as Electron reports them. */
function windows(entry?: { args: string[]; enabled: boolean }) {
  const writes: unknown[] = [];
  const state = { entry };
  const api: LoginItemApi = {
    getLoginItemSettings: (options) => ({
      openAtLogin: Boolean(state.entry && state.entry.args.join() === (options?.args ?? []).join()),
      executableWillLaunchAtLogin: Boolean(state.entry?.enabled),
    }),
    setLoginItemSettings: (settings) => {
      writes.push(settings);
      state.entry = settings.openAtLogin ? { args: settings.args ?? [], enabled: settings.enabled !== false } : undefined;
    },
  };
  return { api, state, writes };
}

test("autostart follows the system switch and only a start at login counts as one", () => {
  const fresh = windows();
  const autostart = new Autostart(fresh.api, "win32", ["KoalaChat.exe"]);
  expect(autostart.enabled()).toBe(false);
  expect(autostart.startedAtLogin()).toBe(false);
  autostart.set(true);
  expect(fresh.state.entry).toEqual({ args: [autostartArgument], enabled: true });
  expect(autostart.enabled()).toBe(true);
  autostart.set(true);
  expect(fresh.writes).toHaveLength(1);

  // Switched off in the Task Manager: shown as off, and a restart does not switch it on again.
  fresh.state.entry!.enabled = false;
  expect(autostart.enabled()).toBe(false);
  autostart.migrate();
  autostart.set(false);
  expect(fresh.writes).toHaveLength(1);
  autostart.set(true);
  expect(autostart.enabled()).toBe(true);
  autostart.set(false);
  expect(fresh.state.entry).toBeUndefined();

  expect(new Autostart(fresh.api, "win32", ["KoalaChat.exe", autostartArgument]).startedAtLogin()).toBe(true);
});

test("an entry from before 0.7.1 gets the argument and keeps its switch", () => {
  for (const enabled of [true, false]) {
    const old = windows({ args: [], enabled });
    const autostart = new Autostart(old.api, "win32", []);
    autostart.migrate();
    expect(old.state.entry).toEqual({ args: [autostartArgument], enabled });
    expect(autostart.enabled()).toBe(enabled);
  }
  const none = windows();
  new Autostart(none.api, "win32", []).migrate();
  expect(none.writes).toHaveLength(0);
});
