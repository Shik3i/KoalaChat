import type { Message, StatsStreamEvent } from "./connector";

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

const WORD_MAP_SOFT_LIMIT = 100_000;
const ANSWER_RESERVOIR_CAP = 4_096;

/**
 * Incremental, memory-bounded accumulator for conversation statistics.
 * Uses compact typed arrays (10 bytes/message) for chronological gap/answer computation
 * and prunes high-cardinality maps so 500k–2M+ messages stay within a few dozen MB.
 */
export class StatsAccumulator {
  private readonly since: number;
  private readonly seenIds = new Set<string>();
  private readonly redactedIds = new Set<string>();
  private readonly editedBodies = new Map<string, string>();
  private readonly threadRootIds = new Set<string>();
  private readonly people = new Map<string, PersonStats>();
  private readonly senderIds: string[] = [];
  private readonly senderIndex = new Map<string, number>();
  private readonly total = emptyCounts();
  private readonly weekdays = Array<number>(7).fill(0);
  private readonly hours = Array<number>(24).fill(0);
  private readonly heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  private readonly days = new Map<number, number>();
  private readonly months = new Map<string, number>();
  private readonly words = new Map<string, number>();
  private nextWordPruneAt = WORD_MAP_SOFT_LIMIT + 1;
  private readonly emojis = new Map<string, number>();
  private readonly reactions = new Map<string, number>();
  private readonly domains = new Map<string, number>();
  private readonly popularTop: { id: string; sender: string; excerpt: string; reactions: number }[] = [];
  private readonly pendingReactions = new Map<string, { count: number; keys: Map<string, number>; senders: Set<string> }>();
  private readonly messageMetaForPopular = new Map<string, { sender: string; excerpt: string }>();

  // Compact typed-array timeline for chronological pass (ts + senderIdx, only non-thread messages).
  private tlCap = 1024;
  private tlLen = 0;
  private tlTs = new Float64Array(this.tlCap);
  private tlSender = new Uint32Array(this.tlCap);
  private tlThreadMessageIds = new Set<string>();

  private undecrypted = 0;
  private seen = 0;
  private minTs = Infinity;
  private maxTs = -Infinity;

  constructor(options: { since?: number } = {}) {
    this.since = options.since ?? -Infinity;
  }

  private person(id: string): PersonStats {
    let entry = this.people.get(id);
    if (!entry) {
      entry = { id, ...emptyCounts() };
      this.people.set(id, entry);
    }
    return entry;
  }

  private indexOfSender(id: string): number {
    let idx = this.senderIndex.get(id);
    if (idx === undefined) {
      idx = this.senderIds.length;
      this.senderIds.push(id);
      this.senderIndex.set(id, idx);
    }
    return idx;
  }

  private pushTimelinePoint(ts: number, senderIdx: number) {
    if (this.tlLen === this.tlCap) {
      const nextCap = this.tlCap * 2;
      const nextTs = new Float64Array(nextCap);
      nextTs.set(this.tlTs);
      const nextSender = new Uint32Array(nextCap);
      nextSender.set(this.tlSender);
      this.tlTs = nextTs;
      this.tlSender = nextSender;
      this.tlCap = nextCap;
    }
    this.tlTs[this.tlLen] = ts;
    this.tlSender[this.tlLen] = senderIdx;
    this.tlLen++;
  }

  private pruneWordsIfNeeded() {
    if (this.words.size < this.nextWordPruneAt) return;
    for (const [key, count] of this.words) {
      if (count <= 1) this.words.delete(key);
    }
    this.nextWordPruneAt = Math.max(WORD_MAP_SOFT_LIMIT + 1, this.words.size + 5_000);
  }

  private recordPopular(id: string, sender: string, excerpt: string, reactionCount: number) {
    if (reactionCount <= 0) return;
    const existing = this.popularTop.find((item) => item.id === id);
    if (existing) {
      existing.reactions = Math.max(existing.reactions, reactionCount);
    } else if (this.popularTop.length < 5) {
      this.popularTop.push({ id, sender, excerpt, reactions: reactionCount });
    } else {
      let minIdx = 0;
      for (let i = 1; i < this.popularTop.length; i++) {
        if (this.popularTop[i].reactions < this.popularTop[minIdx].reactions) minIdx = i;
      }
      if (reactionCount > this.popularTop[minIdx].reactions) {
        this.popularTop[minIdx] = { id, sender, excerpt, reactions: reactionCount };
      }
    }
  }

  addBatch(events: (Message | StatsStreamEvent)[]) {
    for (const raw of events) {
      const streamEv = raw as StatsStreamEvent;
      if (streamEv.redacts) {
        this.redactedIds.add(streamEv.redacts);
        continue;
      }
      if (streamEv.replaces) {
        if (!this.editedBodies.has(streamEv.replaces)) {
          this.editedBodies.set(streamEv.replaces, streamEv.body);
        }
        continue;
      }
      if (streamEv.reactionTarget && streamEv.reactionKey) {
        const target = streamEv.reactionTarget;
        let pending = this.pendingReactions.get(target);
        if (!pending) {
          pending = { count: 0, keys: new Map(), senders: new Set() };
          this.pendingReactions.set(target, pending);
        }
        pending.count++;
        bump(pending.keys, streamEv.reactionKey);
        if (raw.sender) pending.senders.add(raw.sender);
        bump(this.reactions, streamEv.reactionKey);
        if (raw.sender) {
          this.person(raw.sender).reactionsGiven++;
          this.total.reactionsGiven++;
        }
        const meta = this.messageMetaForPopular.get(target);
        if (meta) {
          this.person(meta.sender).reactionsReceived++;
          this.total.reactionsReceived++;
          this.recordPopular(target, meta.sender, meta.excerpt, pending.count);
        }
        continue;
      }

      if (!Number.isFinite(raw.timestamp) || raw.timestamp < this.since) continue;
      if (this.seenIds.has(raw.id) || this.redactedIds.has(raw.id)) continue;
      this.seenIds.add(raw.id);

      if (raw.missingKeys) {
        this.undecrypted++;
        continue;
      }

      const entry = this.person(raw.sender);
      const add = (key: keyof ReturnType<typeof emptyCounts>, by = 1) => { entry[key] += by; this.total[key] += by; };
      const date = new Date(raw.timestamp);
      const weekday = (date.getDay() + 6) % 7;
      add("messages");
      this.seen++;
      if (raw.timestamp < this.minTs) this.minTs = raw.timestamp;
      if (raw.timestamp > this.maxTs) this.maxTs = raw.timestamp;
      this.weekdays[weekday]++;
      this.hours[date.getHours()]++;
      this.heat[weekday][date.getHours()]++;
      if (date.getHours() < 5) add("nightOwl");
      bump(this.days as unknown as Map<string, number>, dayStart(raw.timestamp) as unknown as string);
      bump(this.months, monthKey(date));

      if (raw.threadRootId) {
        this.threadRootIds.add(raw.threadRootId);
        if (this.seenIds.has(raw.threadRootId) && !this.tlThreadMessageIds.has(raw.threadRootId)) {
          this.tlThreadMessageIds.add(raw.threadRootId);
        }
      } else {
        this.pushTimelinePoint(raw.timestamp, this.indexOfSender(raw.sender));
      }

      if (raw.replyTo) add("replies");
      const editedBody = this.editedBodies.get(raw.id);
      if (raw.edited || editedBody !== undefined) {
        add("edited");
        this.editedBodies.delete(raw.id);
      }
      if (raw.poll) add("polls");
      if (raw.checklist) add("checklists");
      if (raw.geoUri) add("locations");

      const file = raw.attachment;
      if (file) {
        if (file.videoType) add("videos");
        else if (file.voice) { add("voice"); add("voiceMs", file.durationMs ?? 0); }
        else if (file.audioType) add("audio");
        else if (file.imageType) add("images");
        else add("files");
        add("bytes", file.size ?? 0);
      }

      const body = editedBody ?? raw.body;
      const text = raw.checklist || raw.geoUri || (file && body === file.name) ? "" : body;
      const links = text.match(linkPattern) ?? [];
      add("links", links.length);
      for (const link of links) {
        try { bump(this.domains, new URL(link).hostname.replace(/^www\./u, "")); } catch { /* not an address after all */ }
      }
      const prose = text.replace(/```[\s\S]*?```/gu, " ").replace(linkPattern, " ").replace(/@[\w.=/+-]+:[\w.-]+/gu, " ");
      const tokens = prose.match(wordPattern) ?? [];
      add("words", tokens.length);
      add("characters", text.length);
      if (text.length > entry.longest) entry.longest = text.length;
      if (text.length > this.total.longest) this.total.longest = text.length;
      if (/\?(?:\s|$)/u.test(prose)) add("questions");
      for (const token of tokens) {
        const word = token.toLowerCase();
        if (word.length >= 3 && !stopWords.has(word)) bump(this.words, word);
      }
      this.pruneWordsIfNeeded();

      const marks = prose.match(emojiPattern) ?? [];
      add("emojis", marks.length);
      for (const mark of marks) bump(this.emojis, mark);

      const pollQuestion = (raw as Message).poll?.question ?? streamEv.pollQuestion ?? "";
      const excerpt = (body || file?.name || pollQuestion || "").slice(0, 120);

      let received = 0;
      for (const reaction of raw.reactions ?? []) {
        received += reaction.count;
        bump(this.reactions, reaction.key, reaction.count);
        for (const sender of reaction.senders ?? []) {
          this.person(sender).reactionsGiven++;
          this.total.reactionsGiven++;
        }
      }
      const pending = this.pendingReactions.get(raw.id);
      if (pending) {
        received += pending.count;
        this.pendingReactions.delete(raw.id);
      }
      if (received) {
        add("reactionsReceived", received);
        this.recordPopular(raw.id, raw.sender, excerpt, received);
      }
      if (this.messageMetaForPopular.size < 50_000) {
        this.messageMetaForPopular.set(raw.id, { sender: raw.sender, excerpt });
      }
    }
  }

  snapshot(options: { complete?: boolean } = {}): RoomStats {
    // Sort timeline points chronologically using index array to keep typed arrays compact.
    const order = new Uint32Array(this.tlLen);
    for (let i = 0; i < this.tlLen; i++) order[i] = i;
    order.sort((a, b) => this.tlTs[a] - this.tlTs[b]);

    // Reset per-snapshot chronological fields on people & total.
    this.total.started = 0;
    this.total.threads = 0;
    for (const p of this.people.values()) {
      p.started = 0;
      p.threads = 0;
      p.answerMs = undefined;
    }

    // Count threads accurately across all seen thread roots.
    for (const rootId of this.threadRootIds) {
      if (this.seenIds.has(rootId)) {
        const meta = this.messageMetaForPopular.get(rootId);
        if (meta) {
          this.person(meta.sender).threads++;
          this.total.threads++;
        }
      }
    }

    // Bounded reservoir per person for answer latency median.
    const answerSamples = new Map<number, { buf: number[]; seen: number }>();
    let prevTs: number | undefined;
    let prevSender = -1;
    let silence: RoomStats["silence"];

    for (let i = 0; i < this.tlLen; i++) {
      const idx = order[i];
      const ts = this.tlTs[idx];
      const senderIdx = this.tlSender[idx];
      const gap = prevTs !== undefined ? ts - prevTs : undefined;
      if (gap === undefined ? options.complete && this.since === -Infinity : gap >= conversationGapMs) {
        this.person(this.senderIds[senderIdx]).started++;
        this.total.started++;
      }
      if (prevTs !== undefined && gap !== undefined) {
        if (!silence || gap > silence.ms) silence = { ms: gap, from: prevTs, to: ts };
        if (gap < conversationGapMs && prevSender !== senderIdx) {
          let reservoir = answerSamples.get(senderIdx);
          if (!reservoir) {
            reservoir = { buf: [], seen: 0 };
            answerSamples.set(senderIdx, reservoir);
          }
          reservoir.seen++;
          if (reservoir.buf.length < ANSWER_RESERVOIR_CAP) {
            reservoir.buf.push(gap);
          } else {
            // Deterministic stride replacement keeps distribution representative without RNG overhead.
            const slot = reservoir.seen % ANSWER_RESERVOIR_CAP;
            if (reservoir.seen % Math.max(2, Math.floor(reservoir.seen / ANSWER_RESERVOIR_CAP)) === 0) {
              reservoir.buf[slot] = gap;
            }
          }
        }
      }
      prevTs = ts;
      prevSender = senderIdx;
    }

    for (const [senderIdx, reservoir] of answerSamples) {
      const list = reservoir.buf.slice().sort((a, b) => a - b);
      if (!list.length) continue;
      const middle = list.length >> 1;
      this.person(this.senderIds[senderIdx]).answerMs =
        list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
    }

    const dayList = [...this.days].map(([day, count]) => ({ day: Number(day), count })).sort((a, b) => a.day - b.day);
    let streak: RoomStats["streak"];
    let from = 0;
    for (let index = 0; index < dayList.length; index++) {
      if (index && daysApart(dayList[index - 1].day, dayList[index].day) !== 1) from = index;
      const length = index - from + 1;
      if (!streak || length > streak.days) streak = { days: length, from: dayList[from].day, to: dayList[index].day };
    }

    const timeline: Ranked[] = [];
    if (this.seen) {
      const cursor = new Date(this.minTs);
      cursor.setDate(1);
      const end = monthKey(new Date(this.maxTs));
      for (let guard = 0; guard < 600; guard++) {
        const key = monthKey(cursor);
        timeline.push({ key, count: this.months.get(key) ?? 0 });
        if (key === end) break;
        cursor.setMonth(cursor.getMonth() + 1);
      }
    }

    return {
      total: { ...this.total },
      people: [...this.people.values()].map((p) => ({ ...p }))
        .sort((a, b) => b.messages - a.messages || a.id.localeCompare(b.id)),
      undecrypted: this.undecrypted,
      first: this.seen ? this.minTs : undefined,
      last: this.seen ? this.maxTs : undefined,
      activeDays: dayList.length,
      weekdays: [...this.weekdays],
      hours: [...this.hours],
      heat: this.heat.map((row) => [...row]),
      months: timeline,
      busiestDay: dayList.reduce<RoomStats["busiestDay"]>((best, item) => !best || item.count > best.count ? item : best, undefined),
      streak,
      silence,
      words: ranking(this.words, 30, 2),
      emojiRanking: ranking(this.emojis, 12),
      reactionRanking: ranking(this.reactions, 12),
      domains: ranking(this.domains, 10),
      popular: [...this.popularTop].sort((a, b) => b.reactions - a.reactions).slice(0, 5),
    };
  }
}

/**
 * @param complete whether the messages reach back to the beginning; otherwise the oldest one
 * is not counted as having started a conversation.
 */
export function analyseRoom(messages: Message[], options: { since?: number; complete?: boolean } = {}): RoomStats {
  const acc = new StatsAccumulator({ since: options.since });
  acc.addBatch(messages);
  return acc.snapshot({ complete: options.complete });
}
