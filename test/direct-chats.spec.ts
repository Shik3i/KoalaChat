import { expect, test } from "@playwright/test";
import type { Conversation } from "../src/connector";
import { directChatActivity, directChats } from "../src/direct-chats";
import { normalizeMatrixId } from "../src/matrix";

test("Equal display names keep separate contacts and alternate activity keeps the configured primary room", () => {
  const room = (id: string, direct: string, details: Partial<Conversation>): Conversation => ({
    id, direct, name: "Bob", invited: false, canSend: true, canLoadOlder: false,
    favorite: false, memberCount: 2, updatedAt: 0, unread: 0, directMembership: "join", messages: [], ...details,
  });
  const main = room("!main:matrix.test", "@bob:one.test", { directOrder: 0, updatedAt: 1 });
  const alternate = room("!alternate:matrix.test", "@bob:one.test", { directOrder: 1, updatedAt: 8, unread: 2 });
  const separate = room("!other:matrix.test", "@bob:two.test", { directOrder: 0 });
  const chats = directChats([alternate, separate, main]);
  expect(chats.size).toBe(2);
  expect(chats.get(main.direct!)).toEqual([main, alternate]);
  expect(chats.get(separate.direct!)).toEqual([separate]);
  expect(directChatActivity(main, [main, alternate])).toMatchObject({ id: main.id, updatedAt: 8, unread: 2 });
  expect(normalizeMatrixId("  @Alice:Example.ORG ")).toBe("@alice:example.org");
});
