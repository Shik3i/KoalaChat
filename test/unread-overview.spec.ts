import { expect, test } from "@playwright/test";
import type { Conversation, Message } from "../src/connector";
import { collectUnreadChats } from "../src/unread-overview";

const own = "@me:example.org";
const peer = "@peer:example.org";
const message = (id: string, sender = peer, extra: Partial<Message> = {}): Message => ({ id, sender, timestamp: Number(id.slice(1)), body: id, ...extra });
const room = (id: string, unread: number, messages: Message[], extra: Partial<Conversation> = {}): Conversation => ({
  id, name: id, invited: false, favorite: false, memberCount: 2, updatedAt: 0, unread, canSend: true, canLoadOlder: false, messages, ...extra,
});

test("the unread overview previews the newest unread main-timeline messages and stops at an own message", () => {
  const rooms = [
    room("!a", 4, [message("$1"), message("$2", own), message("$3"), message("$4", peer, { threadRootId: "$3" }), message("$5"), message("$6"), message("$7")]),
  ];
  const [chat] = collectUnreadChats(rooms, () => own, () => false);
  expect(chat.count).toBe(4);
  // At most three previews, oldest first, thread replies left out.
  expect(chat.messages.map((entry) => entry.id)).toEqual(["$5", "$6", "$7"]);
  const short = collectUnreadChats([room("!b", 5, [message("$1"), message("$2", own), message("$3")])], () => own, () => false);
  expect(short[0].messages.map((entry) => entry.id)).toEqual(["$3"]);
});

test("the unread overview skips read and invited chats and sorts mentions first, muted chats last", () => {
  const rooms = [
    room("!read", 0, [message("$1")]),
    room("!invite", 3, [message("$1")], { invited: true }),
    room("!marked", 0, [message("$1")], { markedUnread: true, updatedAt: 1 }),
    room("!new", 1, [message("$9")]),
    room("!muted", 2, [message("$20"), message("$30")]),
    room("!mention", 1, [message("$2", peer, { highlight: true })]),
    room("!inbox", 1, [message("$3")], { inbox: [{ id: "$3", sender: peer, timestamp: 3, kind: "mention" }] }),
  ];
  const chats = collectUnreadChats(rooms, () => own, (entry) => entry.id === "!muted");
  expect(chats.map((chat) => [chat.room.id, chat.mention, chat.muted])).toEqual([
    ["!inbox", true, false], ["!mention", true, false], ["!new", false, false], ["!marked", false, false], ["!muted", false, true],
  ]);
  expect(chats.find((chat) => chat.room.id === "!marked")?.messages).toEqual([]);
});
