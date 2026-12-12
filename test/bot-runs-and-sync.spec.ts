import { expect, test } from "@playwright/test";
import { botCommands, BotRuns, defaultBot, runQuietMs, type Bots } from "../src/bots";
import { mergeBotMarks } from "../src/bot-sync";
import type { Conversation, Message } from "../src/connector";
import { matchingSlashCommands } from "../src/extensions";
import { defaultPreferences } from "../src/preferences";
import { parseSettingsFile, serializeSettings } from "../src/settings-file";
import { defaultAppearance } from "../src/settings";

const me = "@me:example.org";
const agent = "@hermes:example.org";
const now = 1_800_000_000_000;

test("marks travel between devices, the later change wins and removals stay removed", () => {
  const laptop: Bots = { [agent]: { ...defaultBot, quiet: false } };
  const laptopStamps = { [agent]: 100 };
  const first = mergeBotMarks(laptop, laptopStamps, undefined, () => true, now);
  expect(first.changed).toBe(false);
  expect(first.content!.bots[agent].at).toBe(100);

  const desktop: Bots = {};
  const desktopStamps = {};
  expect(mergeBotMarks(desktop, desktopStamps, first.content, () => true, now)).toEqual({ changed: true, content: undefined });
  expect(desktop[agent].quiet).toBe(false);

  // Removed on the desktop: the account learns it, and the laptop drops the mark instead of restoring it.
  delete desktop[agent];
  Object.assign(desktopStamps, { [agent]: 200 });
  const removal = mergeBotMarks(desktop, desktopStamps, first.content, () => true, now);
  expect(removal.content!.bots[agent]).toEqual({ at: 200, settings: null });
  expect(mergeBotMarks(laptop, laptopStamps, removal.content, () => true, now)).toEqual({ changed: true, content: undefined });
  expect(laptop).toEqual({});

  // A bot of another account is not written here, and a time in the far future is ignored.
  expect(mergeBotMarks({ [agent]: defaultBot }, {}, undefined, () => false, now).content).toBeUndefined();
  const untouched: Bots = {};
  expect(mergeBotMarks(untouched, {}, { bots: { [agent]: { at: now * 2, settings: defaultBot } } }, () => true, now).changed).toBe(false);
});

test("a run ends once after the bot went quiet, and old history is no run", () => {
  const message = (id: string, sender: string, body: string, timestamp: number) => ({ id, sender, body, timestamp }) as Message;
  const room = (messages: Message[], typing = false) => ({ id: "!r", name: "Hermes", direct: agent, messages, unread: 0,
    typingNames: typing ? ["Hermes"] : undefined }) as unknown as Conversation;
  const bots: Bots = { [agent]: defaultBot };
  const runs = new BotRuns();
  const old = [message("$1", me, "hi", now - 3_600_000), message("$2", agent, "hallo", now - 3_500_000)];
  expect(runs.update([room(old)], () => me, bots, now)).toEqual([]);
  expect(runs.anyRunning).toBe(false);

  const asked = [...old, message("$3", me, "los", now)];
  runs.update([room(asked)], () => me, bots, now);
  expect(runs.running(room(asked))).toBe(true);
  runs.update([room([...asked, message("$4", agent, "lese", now + 1000)])], () => me, bots, now + 1000);
  // Streaming edits and typing keep it going.
  const grown = [...asked, message("$4", agent, "lese Datei", now + 1000)];
  expect(runs.update([room(grown)], () => me, bots, now + runQuietMs)).toEqual([]);
  expect(runs.update([room(grown, true)], () => me, bots, now + 3 * runQuietMs)).toEqual([]);
  expect(runs.update([room(grown)], () => me, bots, now + 3 * runQuietMs + 1000)).toEqual([]);
  const done = runs.update([room(grown)], () => me, bots, now + 4 * runQuietMs + 1000);
  expect(done.map((run) => [run.bot, run.messages])).toEqual([[agent, 1]]);
  expect(runs.update([room(grown)], () => me, bots, now + 9 * runQuietMs)).toEqual([]);
});

test("commands of the bot come first and replace built-in ones of the same name", () => {
  const commands = botCommands("/new, /model /Code; böse! /new");
  expect(commands).toEqual(["new", "model", "code"]);
  expect(matchingSlashCommands("/co", [], commands).map((command) => command.trigger)).toEqual(["code"]);
  expect(matchingSlashCommands("/", [], commands).slice(0, 3).map((command) => command.trigger)).toEqual(commands);
});

test("a settings file carries no secrets and cannot loosen security", () => {
  const own = { ...defaultPreferences, lockPinHash: "a".repeat(64), accountNotifications: { [me]: "off" as const }, uiZoom: 110 };
  const text = serializeSettings(defaultAppearance, own);
  expect(text).not.toContain("a".repeat(64));
  expect(text).not.toContain(me);
  const file = JSON.parse(text);
  Object.assign(file.preferences, { allowUnverifiedDevices: true, lockPinHash: "", launchAtLogin: true, bubbleRadius: "kaputt" });
  const loaded = parseSettingsFile(file, { ...own, uiZoom: 100 })!;
  expect(loaded.preferences.uiZoom).toBe(110);
  expect(loaded.preferences.allowUnverifiedDevices).toBe(false);
  expect(loaded.preferences.launchAtLogin).toBe(false);
  expect(loaded.preferences.lockPinHash).toBe(own.lockPinHash);
  expect(loaded.preferences.bubbleRadius).toBe(defaultPreferences.bubbleRadius);
  expect(parseSettingsFile({ format: "koalachat.appearance", version: 1 }, own)).toBeUndefined();
});
