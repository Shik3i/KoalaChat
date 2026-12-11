import { expect, test } from "@playwright/test";
import type { MatrixEvent, Room } from "matrix-js-sdk";
import { MatrixConnector } from "../src/matrix";
import { NotificationTracker } from "../src/notifications";
import { defaultPreferences, parsePreferences } from "../src/preferences";
import type { Conversation } from "../src/connector";
import type { Platform } from "../src/platform";

const own = "@local:example.test";
const remote = "@remote:example.test";

test("opening a chat sends a public read receipt by default, also for profiles saved before 0.6.3 (F-38)", () => {
  expect(defaultPreferences.readOnOpen).toBe("public");
  expect(parsePreferences({}).readOnOpen).toBe("public");
  // Old profiles stored the former default `manual` without having chosen it.
  expect(parsePreferences({ readOnOpen: "manual" }).readOnOpen).toBe("public");
  // A choice saved after the migration stays.
  expect(parsePreferences({ readOnOpen: "manual", readDefaultsVersion: 1 }).readOnOpen).toBe("manual");
  expect(parsePreferences({ readOnOpen: "private" }).readOnOpen).toBe("private");
  expect(parsePreferences({ readOnOpen: "manual" }).readDefaultsVersion).toBe(1);
});

type Fixture = { id: string; sender: string; message?: boolean; threadRoot?: string };

function unreadOf(events: Fixture[], readUpTo: string | undefined, notifications = 0): number {
  const index = events.findIndex((event) => event.id === readUpTo);
  const room = {
    getMyMembership: () => "join",
    getUnreadNotificationCount: () => notifications,
    getLiveTimeline: () => ({
      getEvents: () => events.map((event) => ({ getId: () => event.id, getSender: () => event.sender, fixture: event })),
    }),
    hasUserReadEvent: (_user: string, id: string) => index >= 0 && events.findIndex((event) => event.id === id) <= index,
  } as unknown as Room;
  const connector = {
    ready: true, account: own,
    canAcknowledge: (event: MatrixEvent & { fixture: Fixture }) => event.fixture.sender !== own && event.fixture.message !== false,
    threadRootOf: (event: MatrixEvent & { fixture: Fixture }) => event.fixture.threadRoot,
  };
  return MatrixConnector.prototype.unreadMessages.call(connector as unknown as MatrixConnector, room);
}

test("the unread count is the number of messages after the own read position, not the push count (F-38)", () => {
  const events: Fixture[] = [
    { id: "$1", sender: remote }, { id: "$2", sender: remote },
    { id: "$3", sender: remote, message: false },
    { id: "$4", sender: remote, threadRoot: "$2" },
    { id: "$5", sender: remote, threadRoot: "$5" },
    { id: "$6", sender: remote },
  ];
  // Push rules matched nothing (count 0), three messages are still unread: $5 is a thread root, $4 a reply.
  expect(unreadOf(events, "$2", 0)).toBe(2);
  expect(unreadOf(events, "$1", 0)).toBe(3);
  expect(unreadOf(events, "$6", 4)).toBe(0);
  // An own message means everything before it was seen.
  expect(unreadOf([...events, { id: "$7", sender: own }, { id: "$8", sender: remote }], undefined)).toBe(1);
  // Read position before the loaded window: the server count is the lower bound.
  expect(unreadOf(events, undefined, 12)).toBe(12);
});

test("rooms muted in KoalaChat or by push rule stay out of the badge", () => {
  const tracker = new NotificationTracker();
  const badges: number[] = [];
  const platform = { setBadge: async (count: number) => { badges.push(count); } } as unknown as Platform;
  const room = (id: string, unread: number, extra: Partial<Conversation> = {}) =>
    ({ id, name: id, unread, messages: [], ...extra }) as unknown as Conversation;
  tracker.update(true, [room("!a:x", 2), room("!b:x", 5, { pushMuted: true }), room("!c:x", 7)], [], new Set([own]),
    { ...defaultPreferences, desktopNotifications: "all" }, platform, new Date(), { "!c:x": { mode: "off" } });
  expect(badges).toEqual([2]);
});
