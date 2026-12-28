import type { Conversation, Message } from "./connector";

/**
 * Local bot marking. Matrix has no standard flag for bots, so the mark lives only in this profile:
 * nothing is written to the account or the room, and other clients never learn about it.
 */

export const botFormats = ["rich", "markdown", "plain"] as const;
export type BotFormat = typeof botFormats[number];
export const botWaitChoices = [0, 1, 2, 5, 15, 60] as const;

export type KeywordRule = {
  include: string;
  exclude: string;
  wholeWords: boolean;
};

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
  /** F-58: comma-separated keywords that suppress notifications even if include matches. */
  excludeFilter?: string;
  /** F-58: match whole words instead of substrings. */
  wholeWords?: boolean;
  /** One notification when the bot has finished its run, also while its messages are muted. */
  notifyDone: boolean;
  /** Text the stop button sends while a run is going on; empty hides the button. */
  stopCommand: string;
  /** Commands of the bot ("/new, /model") offered in the composer of its chat. */
  commands: string;
};

export type Bots = Record<string, BotSettings>;

export const defaultBot: BotSettings = { format: "rich", card: false, collapseStatus: true, quiet: true, subdued: false, waitMinutes: 2, notifyFilter: "",
  excludeFilter: "", wholeWords: false, notifyDone: true, stopCommand: "/stop", commands: "" };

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
      excludeFilter: typeof raw.excludeFilter === "string" ? raw.excludeFilter.slice(0, 500) : "",
      wholeWords: typeof raw.wholeWords === "boolean" ? raw.wholeWords : false,
      notifyDone: typeof raw.notifyDone === "boolean" ? raw.notifyDone : defaultBot.notifyDone,
      stopCommand: typeof raw.stopCommand === "string" ? raw.stopCommand.trim().slice(0, 100) : defaultBot.stopCommand,
      commands: typeof raw.commands === "string" ? raw.commands.slice(0, 1000) : defaultBot.commands,
    };
  }
  return result;
}

export function parseKeywordList(raw: string): string[] {
  return raw.split(/[,;\n]/u).map((part) => part.trim().toLowerCase()).filter(Boolean).slice(0, 100);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function matchesTerm(hay: string, term: string, wholeWords: boolean): boolean {
  if (!wholeWords || !/[\p{L}\p{N}_]/u.test(term)) return hay.includes(term);
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(term)}(?![\\p{L}\\p{N}_])`, "iu").test(hay);
}

/** F-58: evaluates inclusion and exclusion keyword lists (exclude always wins over include). */
export function evaluateKeywordRule(body: string, rule: KeywordRule): boolean {
  const hay = body.toLowerCase();
  const excludes = parseKeywordList(rule.exclude);
  if (excludes.some((term) => matchesTerm(hay, term, rule.wholeWords))) return false;
  const includes = parseKeywordList(rule.include);
  if (!includes.length) return true;
  return includes.some((term) => matchesTerm(hay, term, rule.wholeWords));
}

export function previewKeywordMatches(
  messages: readonly Pick<Message, "id" | "body" | "sender">[],
  rule: KeywordRule,
  own?: string,
): { checked: number; matched: number; excluded: number; ids: string[] } {
  const recent = messages.filter((m) => m.sender !== own && Boolean(m.body?.trim())).slice(-20);
  const excludes = parseKeywordList(rule.exclude);
  let matched = 0;
  let excluded = 0;
  const ids: string[] = [];
  for (const m of recent) {
    const hay = m.body.toLowerCase();
    if (excludes.some((term) => matchesTerm(hay, term, rule.wholeWords))) {
      excluded++;
      continue;
    }
    if (evaluateKeywordRule(m.body, rule)) {
      matched++;
      ids.push(m.id);
    }
  }
  return { checked: recent.length, matched, excluded, ids };
}

export function matchesBotFilter(body: string, filter: string, excludeFilter = "", wholeWords = false): boolean {
  const terms = parseKeywordList(filter);
  const excludes = parseKeywordList(excludeFilter);
  if (!terms.length && !excludes.length) return false;
  return evaluateKeywordRule(body, { include: filter, exclude: excludeFilter, wholeWords });
}

/** A hint for the person page only; a mark is never set automatically. */
export function looksLikeBot(userId: string, displayName: string): boolean {
  const [local = "", domain = ""] = userId.slice(1).split(":");
  const word = /(?:^|[^a-z])(?:bot|agent|assistant|hermes|bridge)(?:$|[^a-z])|bot$/iu;
  return word.test(local) || word.test(displayName) || /^(?:bots?|agents?)\./iu.test(domain);
}

/** The marked bot a chat is a conversation with: direct partner, 2-person room, or bot room (F-56). */
export function chatBot(room: Conversation, own: string, bots: Bots, botRooms?: ReadonlySet<string>): string | undefined {
  if (room.direct) return bots[room.direct] ? room.direct : undefined;
  if (botRooms?.has(room.id)) {
    const lastOther = room.messages.findLast((m) => m.sender !== own)?.sender;
    if (lastOther) return lastOther;
    return room.members?.find((member) => member.userId !== own)?.userId;
  }
  if (room.memberCount !== 2) return undefined;
  return room.members?.find((member) => member.userId !== own && bots[member.userId])?.userId;
}

/** F-56: resolves effective bot settings for any sender, honoring room-level bot/feed marking. */
export function effectiveBotSettings(
  roomId: string,
  sender: string,
  own: string,
  bots: Bots,
  botRooms?: ReadonlySet<string>,
): BotSettings | undefined {
  if (sender === own) return undefined;
  if (bots[sender]) return bots[sender];
  if (botRooms?.has(roomId)) return defaultBot;
  return undefined;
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

/** The commands of a bot without the slash, as far as the composer can offer them. */
export function botCommands(commands: string): string[] {
  const names = commands.split(/[\s,;]+/u).map((part) => part.replace(/^\/+/u, "").toLowerCase());
  return [...new Set(names.filter((name) => /^[a-z0-9_-]{1,32}$/u.test(name)))].slice(0, 50);
}

/** A bot counts as finished after this long without a new message, an edit or typing. */
export const runQuietMs = 15_000;

export type FinishedRun = { room: Conversation; bot: string; messages: number };
type Run = { signature: string; changedAt: number; startedAt: number; active: boolean };

/**
 * Follows the runs of marked bots: a run starts with your message, goes on while the bot types,
 * writes or edits, and ends when it has been quiet for a while. Old history never counts as a run.
 */
export class BotRuns {
  private readonly runs = new Map<string, Run>();

  static key(room: Conversation): string {
    return `${room.accountId ?? ""}\n${room.id}`;
  }

  running(room: Conversation): boolean {
    return this.runs.get(BotRuns.key(room))?.active === true;
  }

  elapsedSeconds(room: Conversation, now = Date.now()): number | undefined {
    const run = this.runs.get(BotRuns.key(room));
    if (!run?.active || !run.startedAt) return undefined;
    return Math.max(0, Math.floor((now - run.startedAt) / 1000));
  }

  get anyRunning(): boolean {
    for (const run of this.runs.values()) if (run.active) return true;
    return false;
  }

  /** Returns the runs that ended since the last call. */
  update(rooms: readonly Conversation[], ownFor: (room: Conversation) => string, bots: Bots, now = Date.now()): FinishedRun[] {
    const finished: FinishedRun[] = [];
    const seen = new Set<string>();
    for (const room of Object.keys(bots).length ? rooms : []) {
      const own = ownFor(room);
      const bot = room.invited ? undefined : chatBot(room, own, bots);
      if (!bot) continue;
      const key = BotRuns.key(room);
      seen.add(key);
      const start = room.messages.findLastIndex((message) => message.sender === own);
      const replies = room.messages.slice(start + 1).filter((message) => message.sender === bot);
      const last = replies.at(-1) ?? room.messages[start];
      const signature = last ? `${replies.length}:${last.id}:${last.body.length}` : "";
      const previous = this.runs.get(key);
      // What is there on first sight keeps its own time, so a chat opened later is no new run.
      const changedAt = previous ? (previous.signature === signature ? previous.changedAt : now) : last?.timestamp ?? 0;
      const typing = Boolean(room.typingNames?.length);
      const waiting = start >= 0 && !replies.length;
      const patience = waiting ? Math.max(1, bots[bot].waitMinutes) * 60_000 : runQuietMs;
      const active = typing || Boolean(last && now - changedAt < patience);
      const startedAt = active
        ? (previous?.active ? previous.startedAt : (last?.timestamp || now))
        : 0;
      if (previous?.active && !active && replies.length) finished.push({ room, bot, messages: replies.length });
      this.runs.set(key, { signature, changedAt: typing ? now : changedAt, startedAt, active });
    }
    for (const key of this.runs.keys()) if (!seen.has(key)) this.runs.delete(key);
    return finished;
  }
}
