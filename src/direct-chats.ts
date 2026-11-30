import type { Conversation } from "./connector";

function priority(room: Conversation): number {
  if (room.invited) return 1;
  if (room.directMembership === "join") return 3;
  if (room.directMembership === "invite") return 2;
  return 0;
}

function compare(a: Conversation, b: Conversation): number {
  const last = Number.MAX_SAFE_INTEGER;
  return priority(b) - priority(a) || (a.directOrder ?? last) - (b.directOrder ?? last) ||
    (a.createdAt ?? last) - (b.createdAt ?? last) || a.id.localeCompare(b.id);
}

export function directChats(rooms: Conversation[]): Map<string, Conversation[]> {
  const chats = new Map<string, Conversation[]>();
  for (const room of rooms) {
    if (!room.direct) continue;
    const existing = chats.get(room.direct);
    if (existing) existing.push(room);
    else chats.set(room.direct, [room]);
  }
  for (const histories of chats.values()) histories.sort(compare);
  return chats;
}

export function directChatActivity(primary: Conversation, histories: Conversation[]): Conversation {
  if (histories.length < 2) return primary;
  return {
    ...primary,
    updatedAt: Math.max(...histories.map((room) => room.updatedAt)),
    unread: histories.reduce((total, room) => total + room.unread, 0),
    markedUnread: histories.some((room) => room.markedUnread),
  };
}
