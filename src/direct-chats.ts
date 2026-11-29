import type { Conversation } from "./connector";

function priority(room: Conversation): number {
  if (room.invited) return 1;
  if (room.directMembership === "join") return 3;
  if (room.directMembership === "invite") return 2;
  return 0;
}

function compare(a: Conversation, b: Conversation): number {
  return priority(b) - priority(a) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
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
