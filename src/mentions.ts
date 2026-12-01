import type { RoomMemberInfo } from "./connector";

export type MentionMatch = {
  start: number;
  query: string;
  items: RoomMemberInfo[];
};

export function matchingMentions(
  text: string,
  cursor: number,
  members: readonly RoomMemberInfo[],
  selfId: string,
): MentionMatch | undefined {
  if (!members.length || cursor < 1 || cursor > text.length) return undefined;
  const before = text.slice(0, cursor);
  const match = /(?:^|[\s(])@([^\s@]{0,64})$/u.exec(before);
  if (!match) return undefined;
  const query = match[1].toLocaleLowerCase("de");
  const start = before.length - match[1].length - 1;
  const items = members
    .filter((member) => member.userId !== selfId)
    .filter((member) => !query ||
      member.displayName.toLocaleLowerCase("de").includes(query) ||
      member.userId.toLocaleLowerCase("de").includes(query))
    .slice(0, 8);
  if (!items.length) return undefined;
  return { start, query, items };
}
