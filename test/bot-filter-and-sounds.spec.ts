import { expect, test } from "@playwright/test";
import { defaultBot, matchesBotFilter, parseBots } from "../src/bots";
import { NotificationTracker } from "../src/notifications";
import type { Conversation } from "../src/connector";
import type { Platform } from "../src/platform";
import { defaultPreferences } from "../src/preferences";

test("matchesBotFilter matches keywords and emojis case-insensitively", () => {
  expect(matchesBotFilter("Bitte Berechtigung bestätigen ✅", "berechtigung, ❌")).toBe(true);
  expect(matchesBotFilter("Soll ich fortfahren? ❌", "berechtigung, ❌")).toBe(true);
  expect(matchesBotFilter("Normale Statusmeldung ohne Treffer", "berechtigung, ✅, ❌")).toBe(false);
  expect(matchesBotFilter("Alles", "")).toBe(false);
});

test("parseBots preserves notifyFilter and defaults to empty string", () => {
  const parsed = parseBots({
    "@hermes:example.org": { ...defaultBot, notifyFilter: "Berechtigung, ✅" },
    "@other:example.org": { format: "plain" },
  });
  expect(parsed["@hermes:example.org"].notifyFilter).toBe("Berechtigung, ✅");
  expect(parsed["@other:example.org"].notifyFilter).toBe("");
});

test("NotificationTracker suppresses non-matching bot messages and notifies on filter match", () => {
  const notifications: Array<{ title: string; body: string }> = [];
  const platform = {
    notify: (title: string, body: string) => {
      notifications.push({ title, body });
    },
    setBadge: () => {},
  } as unknown as Platform;

  const tracker = new NotificationTracker();
  const room = (messages: Conversation["messages"]): Conversation => ({
    id: "!bot:example.org",
    accountId: "@me:example.org",
    name: "Hermes",
    unread: messages.length,
    messages,
  });
  const prefs = { ...defaultPreferences, desktopNotifications: "all" as const, notificationSound: false, messageStyle: "preview" as const };
  const accounts = new Set(["@me:example.org"]);
  const filter = "Berechtigung, ✅";

  // Prime with empty room
  tracker.update(true, [room([])], [], accounts, prefs, platform);
  // Non-matching message from bot -> suppressed
  tracker.update(
    true,
    [room([{ id: "$1", sender: "@hermes:example.org", body: "Suche Dateien...", timestamp: 100 }])],
    [],
    accounts,
    prefs,
    platform,
    new Date(),
    {},
    false,
    (sender, _roomId, body) => sender === "@hermes:example.org" ? !matchesBotFilter(body, filter) : false,
  );
  expect(notifications).toHaveLength(0);

  // Matching message from bot -> notifies
  tracker.update(
    true,
    [room([
      { id: "$1", sender: "@hermes:example.org", body: "Suche Dateien...", timestamp: 100 },
      { id: "$2", sender: "@hermes:example.org", body: "Berechtigung erforderlich ✅", timestamp: 200 },
    ])],
    [],
    accounts,
    prefs,
    platform,
    new Date(),
    {},
    false,
    (sender, _roomId, body) => sender === "@hermes:example.org" ? !matchesBotFilter(body, filter) : false,
  );
  expect(notifications).toHaveLength(1);
  expect(notifications[0].body).toContain("Berechtigung erforderlich");
});
