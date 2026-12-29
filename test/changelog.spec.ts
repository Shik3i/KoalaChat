import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { changelogEntries, changelogStartupAction, isNewerVersion } from "../src/changelog";
import { defaultPreferences, parsePreferences } from "../src/preferences";
import { serializeSettings } from "../src/settings-file";

const packageVersion = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

test("the newest changelog entry matches the package version, so the What's new dialog never shows an older release", () => {
  const newest = changelogEntries[0];
  expect(newest?.version).toBe(packageVersion);
  expect(newest?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  for (const entry of changelogEntries) {
    expect(entry.items.de.length, entry.version).toBeGreaterThan(0);
    expect(entry.items.en.length, entry.version).toBe(entry.items.de.length);
  }
  for (let index = 1; index < changelogEntries.length; index++) {
    expect(isNewerVersion(changelogEntries[index - 1].version, changelogEntries[index].version), `${changelogEntries[index - 1].version} > ${changelogEntries[index].version}`).toBe(true);
  }
});

test("changelogStartupAction stays silent on first install and opens once after an update", () => {
  expect(changelogStartupAction("0.14.2", "")).toBe("silent-init");
  expect(changelogStartupAction("0.14.2", "0.14.2")).toBe("none");
  expect(changelogStartupAction("0.14.2", "0.14.1")).toBe("show");
  expect(changelogStartupAction("0.14.2", "0.15.0")).toBe("none");
  expect(isNewerVersion("0.14.2", "0.14.1")).toBe(true);
  expect(isNewerVersion("0.14.1", "0.14.2")).toBe(false);
  expect(isNewerVersion("0.14.2", "0.14.2")).toBe(false);
});

test("lastSeenVersion stays device-only and parses cleanly", () => {
  const prefs = parsePreferences({ lastSeenVersion: "0.13.9" });
  expect(prefs.lastSeenVersion).toBe("0.13.9");
  const appearance = { mode: "dark" as const, accent: "violet" as const, density: "comfortable" as const, text: "normal" as const, bubbles: "rounded" as const, font: "system" as const, width: "reading" as const };
  const exported = JSON.parse(serializeSettings(appearance, { ...defaultPreferences, lastSeenVersion: "0.14.0" }));
  expect(exported.preferences.lastSeenVersion).toBeUndefined();
});
