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

/** Resolve exact Matrix IDs and unambiguous labels inserted by the composer. */
export function matrixMentionIds(
  body: string,
  members: readonly { userId: string; displayName: string }[],
  selfId: string,
): string[] {
  if (!body.includes("@")) return [];
  const labels = new Map<string, string | undefined>();
  for (const { userId, displayName } of members) {
    if (!displayName) continue;
    if (labels.has(displayName) && labels.get(displayName) !== userId) labels.set(displayName, undefined);
    else labels.set(displayName, userId);
  }
  for (const { userId } of members) {
    if (userId.startsWith("@")) labels.set(userId.slice(1), userId);
  }
  const found = new Set<string>();
  const ordered = [...labels.keys()].sort((a, b) => b.length - a.length);
  for (const match of body.matchAll(/(?:^|[\s(])@/gu)) {
    const rest = body.slice(match.index + match[0].length);
    const label = ordered.find((name) =>
      rest.startsWith(name) && /^(?:$|[\s),.!?;])/u.test(rest.slice(name.length)));
    const id = label ? labels.get(label) : undefined;
    if (id && id !== selfId) found.add(id);
    if (found.size >= 50) break;
  }
  return [...found];
}
