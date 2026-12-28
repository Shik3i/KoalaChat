import { expect, test } from "@playwright/test";
import { changelogEntries, changelogStartupAction, isNewerVersion } from "../src/changelog";
import { defaultPreferences, parsePreferences } from "../src/preferences";
import { serializeSettings } from "../src/settings-file";

test("changelogStartupAction stays silent on first install and opens once after an update", () => {
  expect(changelogStartupAction("0.14.1", "")).toBe("silent-init");
  expect(changelogStartupAction("0.14.1", "0.14.1")).toBe("none");
  expect(changelogStartupAction("0.14.1", "0.14.0")).toBe("show");
  expect(changelogStartupAction("0.14.1", "0.15.0")).toBe("none");
  expect(isNewerVersion("0.14.1", "0.14.0")).toBe(true);
  expect(isNewerVersion("0.14.0", "0.14.1")).toBe(false);
  expect(isNewerVersion("0.14.1", "0.14.1")).toBe(false);
  expect(changelogEntries[0]?.version).toBe("0.14.1");
  expect(changelogEntries[0]?.items.de.length).toBeGreaterThan(0);
  expect(changelogEntries[0]?.items.en.length).toBeGreaterThan(0);
});

test("lastSeenVersion stays device-only and parses cleanly", () => {
  const prefs = parsePreferences({ lastSeenVersion: "0.13.9" });
  expect(prefs.lastSeenVersion).toBe("0.13.9");
  const appearance = { mode: "dark" as const, accent: "violet" as const, density: "comfortable" as const, text: "normal" as const, bubbles: "rounded" as const, font: "system" as const, width: "reading" as const };
  const exported = JSON.parse(serializeSettings(appearance, { ...defaultPreferences, lastSeenVersion: "0.14.0" }));
  expect(exported.preferences.lastSeenVersion).toBeUndefined();
});
