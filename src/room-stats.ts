import type { Message } from "./connector";

/**
 * Figures about one conversation, worked out on this device from the messages that are loaded.
 * Nothing here is stored or sent anywhere.
 */

/** Silence after which the next message counts as starting a conversation. */
export const conversationGapMs = 6 * 3600_000;

export type PersonStats = {
  id: string;
  messages: number;
  words: number;
  characters: number;
  longest: number;
  started: number;
  replies: number;
  threads: number;
  images: number;
  videos: number;
  voice: number;
  voiceMs: number;
  audio: number;
  files: number;
  bytes: number;
  links: number;
  locations: number;
  polls: number;
  checklists: number;
  questions: number;
  emojis: number;
  reactionsGiven: number;
  reactionsReceived: number;
  edited: number;
  nightOwl: number;
  /** Median time until this person answers someone else within a conversation. */
  answerMs?: number;
};

export type Ranked = { key: string; count: number };

export type RoomStats = {
  total: Omit<PersonStats, "id" | "answerMs">;
  people: PersonStats[];
  undecrypted: number;
  first?: number;
  last?: number;
  activeDays: number;
  /** Monday first. */
  weekdays: number[];
  hours: number[];
  /** [weekday][hour] */
  heat: number[][];
  /** "2026-12", oldest first, without gaps. */
  months: Ranked[];
  busiestDay?: { day: number; count: number };
  streak?: { days: number; from: number; to: number };
  silence?: { ms: number; from: number; to: number };
  words: Ranked[];
  emojiRanking: Ranked[];
  reactionRanking: Ranked[];
  domains: Ranked[];
  popular: { id: string; sender: string; excerpt: string; reactions: number }[];
};

const stopWords = new Set(("aber alle allem allen alles also andere anderen auch auf aus bei beim bin bis bist bitte da dabei damit dann das dass dein deine dem den denn der des dich die dies diese diesem diesen dieser dieses dir doch dort du durch ein eine einem einen einer eines einfach er es etwas euch euer für gar gibt habe haben hast hat hatte hier hin ich ihm ihn ihr ihre im immer in ins ist ja jetzt kann kannst kein keine man mal mein meine mich mir mit muss nach nicht nichts noch nun nur ob oder ohne schon sehr sein seine sich sie sind so soll sollte sonst über um und uns unser unter viel vom von vor war waren was weg weil weiter wenn wer werde werden wie wieder will wir wird wirst wo wurde würde zu zum zur " +
  "about after again all also and any are because been before being but can could did does doing don down each few for from further had has have having her here hers him his how into its just more most not now off once only other our out over own same she should some such than that the their them then there these they this those through too under until very was were what when where which while who whom why will with would you your yours").split(" "));

const emptyCounts = () => ({
  messages: 0, words: 0, characters: 0, longest: 0, started: 0, replies: 0, threads: 0, images: 0, videos: 0,
  voice: 0, voiceMs: 0, audio: 0, files: 0, bytes: 0, links: 0, locations: 0, polls: 0, checklists: 0,
  questions: 0, emojis: 0, reactionsGiven: 0, reactionsReceived: 0, edited: 0, nightOwl: 0,
});

const linkPattern = /\bhttps?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]/giu;
const wordPattern = /[\p{L}][\p{L}\p{N}'’-]*/gu;
const emojiPattern = /(?![©®™])\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier}|‍\p{Extended_Pictographic}️?)*/gu;

const dayStart = (timestamp: number) => new Date(timestamp).setHours(0, 0, 0, 0);
/** Calendar days between two day starts; rounding covers clock changes. */
const daysApart = (from: number, to: number) => Math.round((to - from) / 86_400_000);
const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

function ranking(counts: Map<string, number>, limit: number, minimum = 1): Ranked[] {
  return [...counts].filter(([, count]) => count >= minimum)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit).map(([key, count]) => ({ key, count }));
}

const bump = (counts: Map<string, number>, key: string, by = 1) => counts.set(key, (counts.get(key) ?? 0) + by);

/**
 * @param complete whether the messages reach back to the beginning; otherwise the oldest one
 * is not counted as having started a conversation.
 */
export function analyseRoom(messages: Message[], options: { since?: number; complete?: boolean } = {}): RoomStats {
  const unique = new Map(messages.map((message) => [message.id, message]));
  const ordered = [...unique.values()]
    .filter((message) => Number.isFinite(message.timestamp) && message.timestamp >= (options.since ?? -Infinity))
    .sort((a, b) => a.timestamp - b.timestamp);
  const people = new Map<string, PersonStats>();
  const person = (id: string) => {
    let entry = people.get(id);
    if (!entry) people.set(id, entry = { id, ...emptyCounts() });
    return entry;
  };
  const total = emptyCounts();
  const weekdays = Array<number>(7).fill(0);
  const hours = Array<number>(24).fill(0);
  const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const days = new Map<string, number>();
  const months = new Map<string, number>();
  const words = new Map<string, number>();
  const emojis = new Map<string, number>();
  const reactions = new Map<string, number>();
  const domains = new Map<string, number>();
  const popular: RoomStats["popular"] = [];
  const answers = new Map<string, number[]>();
  const roots = new Set(ordered.flatMap((message) => message.threadRootId ? [message.threadRootId] : []));
  let undecrypted = 0;
  let previous: Message | undefined;
  let silence: RoomStats["silence"];
  let seen = 0;

  for (const message of ordered) {
    if (message.missingKeys) { undecrypted++; continue; }
    const entry = person(message.sender);
    const add = (key: keyof ReturnType<typeof emptyCounts>, by = 1) => { entry[key] += by; total[key] += by; };
    const date = new Date(message.timestamp);
    const weekday = (date.getDay() + 6) % 7;
    add("messages");
    seen++;
    weekdays[weekday]++;
    hours[date.getHours()]++;
    heat[weekday][date.getHours()]++;
    if (date.getHours() < 5) add("nightOwl");
    bump(days, String(dayStart(message.timestamp)));
    bump(months, monthKey(date));

    // Thread replies run beside the room's conversation and say nothing about who opened it.
    if (!message.threadRootId) {
      const gap = previous ? message.timestamp - previous.timestamp : undefined;
      if (gap === undefined ? options.complete && options.since === undefined : gap >= conversationGapMs) add("started");
      if (previous && gap !== undefined) {
        if (!silence || gap > silence.ms) silence = { ms: gap, from: previous.timestamp, to: message.timestamp };
        if (gap < conversationGapMs && previous.sender !== message.sender) {
          const list = answers.get(message.sender) ?? [];
          list.push(gap);
          answers.set(message.sender, list);
        }
      }
      previous = message;
    }
    if (roots.has(message.id)) add("threads");
    if (message.replyTo) add("replies");
    if (message.edited) add("edited");
    if (message.poll) add("polls");
    if (message.checklist) add("checklists");
    if (message.geoUri) add("locations");

    const file = message.attachment;
    if (file) {
      if (file.videoType) add("videos");
      else if (file.voice) { add("voice"); add("voiceMs", file.durationMs ?? 0); }
      else if (file.audioType) add("audio");
      else if (file.imageType) add("images");
      else add("files");
      add("bytes", file.size ?? 0);
    }

    // A file name, a location or a checklist's stand-in text is not something the person wrote.
    const text = message.checklist || message.geoUri || file && message.body === file.name ? "" : message.body;
    const links = text.match(linkPattern) ?? [];
    add("links", links.length);
    for (const link of links) {
      try { bump(domains, new URL(link).hostname.replace(/^www\./u, "")); } catch { /* not an address after all */ }
    }
    const prose = text.replace(/```[\s\S]*?```/gu, " ").replace(linkPattern, " ").replace(/@[\w.=/+-]+:[\w.-]+/gu, " ");
    const tokens = prose.match(wordPattern) ?? [];
    add("words", tokens.length);
    add("characters", text.length);
    if (text.length > entry.longest) entry.longest = text.length;
    if (text.length > total.longest) total.longest = text.length;
    if (/\?(?:\s|$)/u.test(prose)) add("questions");
    for (const token of tokens) {
      const word = token.toLowerCase();
      if (word.length >= 3 && !stopWords.has(word)) bump(words, word);
    }
    const marks = prose.match(emojiPattern) ?? [];
    add("emojis", marks.length);
    for (const mark of marks) bump(emojis, mark);

    let received = 0;
    for (const reaction of message.reactions ?? []) {
      received += reaction.count;
      bump(reactions, reaction.key, reaction.count);
      for (const sender of reaction.senders ?? []) {
        person(sender).reactionsGiven++;
        total.reactionsGiven++;
      }
    }
    add("reactionsReceived", received);
    if (received) {
      popular.push({ id: message.id, sender: message.sender, reactions: received,
        excerpt: (message.body || message.attachment?.name || message.poll?.question || "").slice(0, 120) });
    }
  }

  for (const [id, list] of answers) {
    list.sort((a, b) => a - b);
    const middle = list.length >> 1;
    person(id).answerMs = list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
  }

  const readable = ordered.filter((message) => !message.missingKeys);
  const dayList = [...days].map(([day, count]) => ({ day: Number(day), count })).sort((a, b) => a.day - b.day);
  let streak: RoomStats["streak"];
  let from = 0;
  for (let index = 0; index < dayList.length; index++) {
    if (index && daysApart(dayList[index - 1].day, dayList[index].day) !== 1) from = index;
    const length = index - from + 1;
    if (!streak || length > streak.days) streak = { days: length, from: dayList[from].day, to: dayList[index].day };
  }
  const timeline: Ranked[] = [];
  if (readable.length) {
    const cursor = new Date(readable[0].timestamp);
    cursor.setDate(1);
    const end = monthKey(new Date(readable[readable.length - 1].timestamp));
    for (let guard = 0; guard < 600; guard++) {
      const key = monthKey(cursor);
      timeline.push({ key, count: months.get(key) ?? 0 });
      if (key === end) break;
      cursor.setMonth(cursor.getMonth() + 1);
    }
  }

  return {
    total, undecrypted,
    people: [...people.values()].sort((a, b) => b.messages - a.messages || a.id.localeCompare(b.id)),
    first: seen ? readable[0].timestamp : undefined,
    last: seen ? readable[readable.length - 1].timestamp : undefined,
    activeDays: dayList.length, weekdays, hours, heat, months: timeline,
    busiestDay: dayList.reduce<RoomStats["busiestDay"]>((best, item) => !best || item.count > best.count ? item : best, undefined),
    streak, silence,
    words: ranking(words, 30, 2),
    emojiRanking: ranking(emojis, 12),
    reactionRanking: ranking(reactions, 12),
    domains: ranking(domains, 10),
    popular: popular.sort((a, b) => b.reactions - a.reactions).slice(0, 5),
  };
}
