/**
 * Local Follow-up Radar: surfaces unanswered incoming questions directed at you and unresolved
 * own promises ("ich schick dir das später") strictly on device — never sends or notifies loudly.
 */

export type RadarMessage = {
  roomId: string;
  eventId: string;
  sender: string;
  body: string;
  timestamp: number;
};

export type FollowupItem = {
  kind: "unanswered-question" | "open-promise";
  roomId: string;
  eventId: string;
  sender: string;
  excerpt: string;
  timestamp: number;
  ageMs: number;
};

const promisePattern = /\b(?:ich schick(?:e)? (?:dir|euch)|ich meld(?:e)? mich|ich kümmer(?:e)? mich|mach(?:e)? ich (?:später|nachher|morgen)|i(?:'ll| will) send|i(?:'ll| will) get back|i(?:'ll| will) handle)\b/iu;
const questionHint = /\?\s*$|\b(?:kannst du|könntest du|hast du|weißt du|wann|wo|warum|could you|can you|do you|did you)\b/iu;

export function findOpenFollowups(
  rooms: ReadonlyArray<{ roomId: string; messages: readonly RadarMessage[] }>,
  ownUserId: string,
  options: { now?: number; minAgeMs?: number; maxAgeMs?: number; limit?: number } = {},
): FollowupItem[] {
  const now = options.now ?? Date.now();
  const minAgeMs = options.minAgeMs ?? 30 * 60 * 1000;
  const maxAgeMs = options.maxAgeMs ?? 7 * 24 * 3600 * 1000;
  const limit = options.limit ?? 12;
  const items: FollowupItem[] = [];

  for (const room of rooms) {
    const sorted = [...room.messages].sort((a, b) => a.timestamp - b.timestamp);
    let seenLaterOwn = false;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const msg = sorted[i];
      const laterOwn = seenLaterOwn;
      if (msg.sender === ownUserId) seenLaterOwn = true;
      if (laterOwn) continue;
      const ageMs = now - msg.timestamp;
      if (ageMs < minAgeMs || ageMs > maxAgeMs) continue;
      const body = msg.body.trim();
      if (!body) continue;

      if (msg.sender !== ownUserId && questionHint.test(body)) {
        items.push({
          kind: "unanswered-question",
          roomId: room.roomId,
          eventId: msg.eventId,
          sender: msg.sender,
          excerpt: body.replace(/\s+/gu, " ").slice(0, 120),
          timestamp: msg.timestamp,
          ageMs,
        });
      } else if (msg.sender === ownUserId && promisePattern.test(body)) {
        items.push({
          kind: "open-promise",
          roomId: room.roomId,
          eventId: msg.eventId,
          sender: msg.sender,
          excerpt: body.replace(/\s+/gu, " ").slice(0, 120),
          timestamp: msg.timestamp,
          ageMs,
        });
      }
    }
  }

  return items.sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
}
