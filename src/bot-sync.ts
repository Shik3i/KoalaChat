import { parseBots, type Bots, type BotSettings } from "./bots";

/** Matrix account data with the bot marks, shared between the devices of one account. */
export const botMarksType = "net.shik3i.koala.bots";

/** When each mark was last changed here; a removed mark keeps its time so the removal wins too. */
export type BotStamps = Record<string, number>;
type RemoteMark = { at: number; settings: BotSettings | null };

function parseMarks(content: unknown, now: number): Map<string, RemoteMark> {
  const marks = new Map<string, RemoteMark>();
  const raw = content && typeof content === "object" ? (content as { bots?: unknown }).bots : undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return marks;
  for (const [userId, value] of Object.entries(raw).slice(0, 500)) {
    if (!userId.startsWith("@") || !value || typeof value !== "object") continue;
    const { at, settings } = value as { at?: unknown; settings?: unknown };
    // A time far in the future would win forever.
    if (typeof at !== "number" || !Number.isFinite(at) || at < 1 || at > now + 86_400_000) continue;
    if (settings === null) marks.set(userId, { at, settings: null });
    else {
      const parsed = parseBots({ [userId]: settings })[userId];
      if (parsed) marks.set(userId, { at, settings: parsed });
    }
  }
  return marks;
}

export function parseBotStamps(value: unknown): BotStamps {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([userId, at]) =>
    userId.startsWith("@") && typeof at === "number" && Number.isFinite(at) && at > 0).slice(0, 1000));
}

/**
 * Joins the marks of this device with those of an account; the later change of each bot wins. Changes
 * `bots` and `stamps` in place. `content` is set when the account lacks something from here. Only bots
 * the account shares a chat with go there, so one account never learns the contacts of another.
 */
export function mergeBotMarks(bots: Bots, stamps: BotStamps, remote: unknown, known: (userId: string) => boolean,
  now = Date.now()): { changed: boolean; content?: { version: 1; bots: Record<string, RemoteMark> } } {
  const marks = parseMarks(remote, now);
  let changed = false;
  for (const [userId, mark] of marks) {
    if (mark.at <= (stamps[userId] ?? 0)) continue;
    if (mark.settings) bots[userId] = mark.settings;
    else delete bots[userId];
    stamps[userId] = mark.at;
    changed = true;
  }
  let missing = false;
  for (const userId of new Set([...Object.keys(bots), ...Object.keys(stamps)])) {
    const there = marks.get(userId);
    // Marks from before 0.7.1 have no time; any dated change elsewhere beats them.
    const at = stamps[userId] ?? 1;
    if (there ? there.at >= at : !bots[userId] || !known(userId)) continue;
    marks.set(userId, { at, settings: bots[userId] ?? null });
    missing = true;
  }
  return { changed, content: missing ? { version: 1, bots: Object.fromEntries(marks) } : undefined };
}
