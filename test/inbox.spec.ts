import { expect, test } from "@playwright/test";
import { collectInbox } from "../src/inbox";
import { matrixMentionIds } from "../src/mentions";

const account = "@me:example.org";
const peer = "@peer:example.org";
const msg = (id: string, content: Record<string, unknown>, threadRootId?: string) => ({
  id, sender: peer, timestamp: 1, type: "m.room.message", content, threadRootId, encrypted: true,
});
const signal = (id: string, type: string, callId: string, sender = peer, encrypted = true) => ({
  id, sender, timestamp: 1, type: "m.call." + type, content: { call_id: callId }, encrypted,
});

test("inbox uses structured mentions, skips expired and read events, and groups unread replies", () => {
  const events = [
    msg("plain", { body: account }),
    msg("oldReply", { body: "old" }, "$thread"),
    msg("reply", { body: "latest" }, "$thread"),
    msg("read", { "m.mentions": { user_ids: [account] } }),
    msg("expired", { "m.mentions": { user_ids: [account] }, "im.koalachat.expires_at": 1 }),
    msg("mention", { "m.mentions": { user_ids: [account] }, body: "ping" }),
  ];
  expect(collectInbox(events, account, (event) => event.id === "read", 2)
    .map(({ id, kind }) => [id, kind])).toEqual([["mention", "mention"], ["reply", "thread"]]);
});

test("inbox records ended calls only when the caller hung up before local answer or rejection", () => {
  const events = [
    signal("missed", "invite", "c1"), signal("finished", "hangup", "c1"),
    signal("answered", "invite", "c2"), signal("accept", "answer", "c2", account), signal("ended", "hangup", "c2"),
    signal("rejected", "invite", "c3"), signal("decline", "reject", "c3", account), signal("ended2", "hangup", "c3"),
    signal("active", "invite", "c4"),
    signal("plain", "invite", "c5", peer, false), signal("plain-end", "hangup", "c5", peer, false),
    signal("other", "invite", "c6"), signal("other-end", "hangup", "c6", "@other:example.org"),
  ];
  expect(collectInbox(events, account, () => false).map(({ id }) => id)).toEqual(["missed"]);
});

test("composer mentions resolve exact IDs and unambiguous display names", () => {
  const members = [
    { userId: account, displayName: "Me" },
    { userId: peer, displayName: "Ada Lovelace" },
    { userId: "@ada:example.org", displayName: "Ada" },
    { userId: "@one:example.org", displayName: "Alex" },
    { userId: "@two:example.org", displayName: "Alex" },
  ];
  expect(matrixMentionIds("@Ada Lovelace, @Alex @two:example.org @Me", members, account))
    .toEqual([peer, "@two:example.org"]);
  expect(matrixMentionIds("email@Ada and @Adam", members, account)).toEqual([]);
});
