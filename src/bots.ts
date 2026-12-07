import type { Conversation, Message } from "./connector";

/**
 * Local bot marking. Matrix has no standard flag for bots, so the mark lives only in this profile:
 * nothing is written to the account or the room, and other clients never learn about it.
 */

export const botFormats = ["rich", "markdown", "plain"] as const;
export type BotFormat = typeof botFormats[number];
export const botWaitChoices = [0, 1, 2, 5, 15, 60] as const;

export type BotSettings = {
  format: BotFormat;
  /** Title line with name, model and run time above a message. */
  card: boolean;
  /** Consecutive notices of the bot shrink into one compact status block. */
  collapseStatus: boolean;
  /** No notifications, except for a direct mention. */
  quiet: boolean;
  subdued: boolean;
  /** Minutes without a reaction before the chat says so; 0 turns the hint off. */
  waitMinutes: number;
  /** Comma-separated keywords or emojis; when non-empty, notifications only fire if a message matches. */
  notifyFilter: string;
};

export type Bots = Record<string, BotSettings>;

export const defaultBot: BotSettings = { format: "rich", card: false, collapseStatus: true, quiet: true, subdued: false, waitMinutes: 2, notifyFilter: "" };

export function parseBots(input: unknown): Bots {
  const result: Bots = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return result;
  for (const [userId, value] of Object.entries(input).slice(0, 500)) {
    if (!userId.startsWith("@") || !value || typeof value !== "object") continue;
    const raw = value as Partial<BotSettings>;
    result[userId] = {
      format: botFormats.includes(raw.format!) ? raw.format! : defaultBot.format,
      card: typeof raw.card === "boolean" ? raw.card : defaultBot.card,
      collapseStatus: typeof raw.collapseStatus === "boolean" ? raw.collapseStatus : defaultBot.collapseStatus,
      quiet: typeof raw.quiet === "boolean" ? raw.quiet : defaultBot.quiet,
      subdued: typeof raw.subdued === "boolean" ? raw.subdued : defaultBot.subdued,
      waitMinutes: (botWaitChoices as readonly number[]).includes(raw.waitMinutes!) ? raw.waitMinutes! : defaultBot.waitMinutes,
      notifyFilter: typeof raw.notifyFilter === "string" ? raw.notifyFilter.slice(0, 500) : defaultBot.notifyFilter,
    };
  }
  return result;
}

export function matchesBotFilter(body: string, filter: string): boolean {
  const terms = filter.split(/[,;\n]/u).map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (!terms.length) return false;
  const hay = body.toLowerCase();
  return terms.some((term) => hay.includes(term));
}

/** A hint for the person page only; a mark is never set automatically. */
export function looksLikeBot(userId: string, displayName: string): boolean {
  const [local = "", domain = ""] = userId.slice(1).split(":");
  const word = /(?:^|[^a-z])(?:bot|agent|assistant|hermes|bridge)(?:$|[^a-z])|bot$/iu;
  return word.test(local) || word.test(displayName) || /^(?:bots?|agents?)\./iu.test(domain);
}

/** The marked bot a chat is a conversation with: the direct partner, or the other side of a two-person room. */
export function chatBot(room: Conversation, own: string, bots: Bots): string | undefined {
  if (room.direct) return bots[room.direct] ? room.direct : undefined;
  if (room.memberCount !== 2) return undefined;
  return room.members?.find((member) => member.userId !== own && bots[member.userId])?.userId;
}

export type BotSilence = { minutes: number; read: boolean };

/** Set when your latest message in a bot chat has had no reply and no reaction for the chosen time. */
export function botSilence(room: Conversation, own: string, bots: Bots, now = Date.now()): BotSilence | undefined {
  const bot = chatBot(room, own, bots);
  const wait = bot ? bots[bot].waitMinutes : 0;
  if (!bot || !wait || room.invited) return undefined;
  const index = room.messages.findLastIndex((message) => message.sender === own);
  if (index < 0 || room.messages.slice(index + 1).some((message) => message.sender !== own)) return undefined;
  const sent = room.messages[index];
  if (room.threadReplies?.some((reply) => reply.sender !== own && reply.timestamp > sent.timestamp)) return undefined;
  if (sent.reactions?.some((reaction) => reaction.count > (reaction.ownEventId ? 1 : 0))) return undefined;
  const minutes = Math.floor((now - sent.timestamp) / 60_000);
  return minutes >= wait ? { minutes, read: Boolean(sent.readBy?.includes(bot)) } : undefined;
}

export type ThreadSummary = { rootId: string; root?: Message; replies: number; unread: number; lastActivity: number; last: Message };

/** Threads of a room, unread ones first, then by latest activity. `seenAt` is the local read time per root. */
export function roomThreads(room: Conversation, own: string, seenAt: (rootId: string) => number): ThreadSummary[] {
  const threads = new Map<string, ThreadSummary>();
  for (const reply of room.threadReplies ?? []) {
    const rootId = reply.threadRootId;
    if (!rootId || rootId === reply.id) continue;
    let thread = threads.get(rootId);
    if (!thread) {
      thread = { rootId, root: room.messages.find((message) => message.id === rootId), replies: 0, unread: 0, lastActivity: 0, last: reply };
      threads.set(rootId, thread);
    }
    thread.replies++;
    if (reply.sender !== own && reply.timestamp > seenAt(rootId)) thread.unread++;
    if (reply.timestamp >= thread.lastActivity) {
      thread.lastActivity = reply.timestamp;
      thread.last = reply;
    }
  }
  return [...threads.values()].sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || b.lastActivity - a.lastActivity);
}
