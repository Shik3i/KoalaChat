/**
 * Shared deterministic intent and action detection for both call transcripts and text chats.
 * Zero network, zero model cost: extracts dates/times, YouTube links, tasks (/todo), polls (/poll),
 * sync/watch-party hints, questions directed at the owner, and quick 1-click emoji reactions.
 */

export type IntentKind = "question" | "appointment" | "sync" | "party" | "poll" | "todo";

export type IntentCandidate = {
  kind: IntentKind;
  key: string;
  sure: boolean;
  url?: string;
  when?: { start: number; label: string };
  todoText?: string;
};

export type Thresholds = { lo: number; hi: number };

const youtube = /\b(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?[^\s]*v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?:[^\s]*?[?&]t=(\d+))?/iu;
const questionWords = /^(?:wer|was|wann|wo|wie|warum|wieso|weshalb|welche[rsnm]?|kannst|könntest|hast|bist|willst|magst|würdest|sollen|sollten|soll|machst|gehst|kommst|weißt|who|what|when|where|why|how|which|can|could|would|will|do|did|are|have|should)\b/iu;
const addressed = /\b(?:du|dir|dich|dein\w*|ihr|euch|you|your)\b/iu;
const syncWords = /\b(?:synchron\w*|sync(?:en|t|e)?|koala ?sync|gleichzeitig (?:schauen|gucken|abspielen|starten)|watch (?:it )?together)\b/iu;
const partyWords = /\b(?:watch ?party|koala ?party|youtube|musikvideo|music video)\b/iu;
const pollWords = /\b(?:abstimm\w*|abstimmen|umfrage|voten|vote|poll|wer ist dafür)\b/iu;
const todoWords = /^(?:bitte\s+)?(?:nicht vergessen|vergiss nicht|denk daran|todo|to-do|aufgabe|remember to|don't forget)\b[:\s-]*(.+)?$/iu;
const weekdays: Record<string, number> = {
  sonntag: 0, montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};
const numberWords: Record<string, number> = {
  eins: 1, ein: 1, eine: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12,
  dreizehn: 13, vierzehn: 14, fünfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19, zwanzig: 20,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * A date and time named in a sentence, relative to `now`: "morgen um zehn", "am Montag um 15 Uhr",
 * "übermorgen 14:30", "am 24.12. um 18 Uhr", "tomorrow at 3 pm". Ignores greetings like "guten Morgen"
 * and "heute morgen". Undefined without a valid time.
 */
export function parseWhen(text: string, now: number): { start: number; label: string } | undefined {
  const lower = text.toLowerCase();
  const withoutMorningGreeting = lower
    .replace(/\b(?:guten|schönen|moin)\s+morgen\b/gu, " ")
    .replace(/\bheute\s+morgen\b/gu, "heute")
    .replace(/\bmorgens?\b/gu, " ");
  const base = new Date(now);
  base.setSeconds(0, 0);
  let day: Date | undefined;
  const date = /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})?/u.exec(lower);
  if (date) {
    const year = date[3] ? (date[3].length === 2 ? 2000 + Number(date[3]) : Number(date[3])) : base.getFullYear();
    day = new Date(year, Number(date[2]) - 1, Number(date[1]));
    if (!date[3] && day.getTime() < new Date(base.getFullYear(), base.getMonth(), base.getDate()).getTime()) day.setFullYear(year + 1);
  } else if (/(?<!\p{L})übermorgen(?!\p{L})|\bday after tomorrow\b/u.test(lower)) {
    day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 2);
  } else if (/(?<!\p{L})morgen(?!\p{L})|\btomorrow\b/u.test(withoutMorningGreeting)) {
    day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1);
  } else if (/\bheute\b|\btoday\b|\btonight\b|\bheute abend\b/u.test(lower)) {
    day = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  } else {
    const weekday = Object.keys(weekdays).find((name) => new RegExp(`\\b${name}\\b`, "u").test(lower));
    if (weekday) {
      const add = ((weekdays[weekday] - base.getDay() + 7) % 7) || 7;
      day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + add);
    }
  }
  let hour: number | undefined;
  let minute = 0;
  const clockTime = /\b(\d{1,2})[:.](\d{2})\s*(?:uhr)?\b/u.exec(lower.replace(/\b\d{1,2}\.\d{1,2}\.(\d{2,4})?/u, " "));
  const uhr = /\b(?:um\s+)?(\d{1,2})\s*uhr(?:\s*(\d{1,2}))?\b/u.exec(lower);
  const ampm = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/u.exec(lower);
  const spoken = /\bum\s+([a-zäöüß]+)(?!\p{L})(?:\s+uhr)?|\bat\s+([a-z]+)(?:\s+o'?clock)?\b/u.exec(lower);
  if (clockTime) { hour = Number(clockTime[1]); minute = Number(clockTime[2]); }
  else if (uhr) { hour = Number(uhr[1]); minute = uhr[2] ? Number(uhr[2]) : 0; }
  else if (ampm) { hour = Number(ampm[1]) % 12 + (ampm[3] === "pm" ? 12 : 0); minute = ampm[2] ? Number(ampm[2]) : 0; }
  else if (spoken && numberWords[spoken[1] ?? spoken[2]] !== undefined) hour = numberWords[spoken[1] ?? spoken[2]];
  if (hour !== undefined && /\b(?:nachmittags?|abends?|in the (?:afternoon|evening))\b/u.test(lower) && hour < 12) hour += 12;
  if (hour === undefined && !day) return undefined;
  if (hour !== undefined && (hour > 23 || minute > 59)) return undefined;
  if (!day) {
    day = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    if (hour !== undefined && (hour < base.getHours() || (hour === base.getHours() && minute <= base.getMinutes()))) day.setDate(day.getDate() + 1);
  }
  if (hour === undefined) return undefined;
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime();
  const at = new Date(start);
  return { start, label: `${pad(at.getDate())}.${pad(at.getMonth() + 1)}. ${pad(at.getHours())}:${pad(at.getMinutes())}` };
}

/** A YouTube link said or pasted in chat or a call; only youtube.com and youtu.be count. */
export function youtubeLink(text: string): string | undefined {
  const match = youtube.exec(text);
  return match ? `https://youtu.be/${match[1]}${match[2] ? `?t=${match[2]}` : ""}` : undefined;
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0; let na = 0; let nb = 0;
  for (let index = 0; index < Math.min(a.length, b.length); index++) { dot += a[index] * b[index]; na += a[index] ** 2; nb += b[index] ** 2; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Thresholds from a small labelled set: `lo` keeps at least `recall` of the hits (a wrong chip costs little, a
 * missed one does), `hi` is the lowest score above which at least `precision` of the hits are right.
 */
export function calibrate(samples: { score: number; positive: boolean }[], recall = 0.9, precision = 0.95): Thresholds {
  const positives = samples.filter((sample) => sample.positive).map((sample) => sample.score).sort((a, b) => b - a);
  if (!positives.length) return { lo: 1, hi: 1 };
  const lo = positives[Math.min(positives.length - 1, Math.ceil(positives.length * recall) - 1)];
  const scores = [...new Set(samples.map((sample) => sample.score))].sort((a, b) => a - b);
  let hi = 1;
  for (const score of scores) {
    const above = samples.filter((sample) => sample.score >= score);
    if (above.length && above.filter((sample) => sample.positive).length / above.length >= precision) { hi = score; break; }
  }
  return { lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
}

/** Deterministic intent extraction for a single chat message. */
export function detectTextIntents(text: string, own: boolean, now = Date.now()): IntentCandidate[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const out: IntentCandidate[] = [];
  const url = youtubeLink(trimmed);
  if (url) out.push({ kind: "party", key: url, sure: true, url });
  else if (partyWords.test(trimmed)) out.push({ kind: "party", key: "party", sure: false });
  const when = parseWhen(trimmed, now);
  if (when) out.push({ kind: "appointment", key: String(when.start), sure: true, when });
  if (syncWords.test(trimmed)) out.push({ kind: "sync", key: "sync", sure: true });
  if (pollWords.test(trimmed)) out.push({ kind: "poll", key: "poll", sure: true });
  const todoMatch = todoWords.exec(trimmed);
  if (todoMatch) {
    const cleaned = (todoMatch[1] || trimmed).replace(/^[,\s:-]+/u, "").trim().slice(0, 140);
    if (cleaned.length >= 3) out.push({ kind: "todo", key: cleaned.toLowerCase().slice(0, 60), sure: true, todoText: cleaned });
  }
  if (!own && /\?\s*$/u.test(trimmed)) {
    out.push({ kind: "question", key: trimmed.toLowerCase().replace(/\W+/gu, " ").trim().slice(0, 80), sure: addressed.test(trimmed) || questionWords.test(trimmed) });
  } else if (!own && questionWords.test(trimmed) && addressed.test(trimmed)) {
    out.push({ kind: "question", key: trimmed.toLowerCase().replace(/\W+/gu, " ").trim().slice(0, 80), sure: false });
  }
  return out;
}

/** Instant 0-ms rule-based reaction emojis for short incoming messages. */
export function quickEmojiSuggestions(text: string): string[] {
  const lower = text.trim().toLowerCase();
  if (!lower || lower.length > 260) return [];
  if (/\b(?:danke|vielen dank|thanks|thank you|thx|merci)\b/iu.test(lower)) return ["🙏", "😊", "❤️"];
  if (/\b(?:super|klasse|top|geil|nice|awesome|great|perfekt|perfect|erledigt|geschafft|done)\b/iu.test(lower)) return ["👍", "🎉", "🔥"];
  if (/\b(?:haha|hihi|lol|lmao|rofl|lustig|funny|😂|🤣)\b/iu.test(lower)) return ["😂", "😄"];
  if (/\b(?:sorry|tut mir leid|entschuldig\w*|schade|leider|krank|sick)\b/iu.test(lower)) return ["🫂", "👍"];
  if (/\b(?:alles gute|herzlichen glückwunsch|glückwunsch|congrats|happy birthday|geburtstag)\b/iu.test(lower)) return ["🎉", "🥳", "❤️"];
  if (/\b(?:ok|okay|passt|alles klar|verstanden|sounds good|got it|einverstanden)\b/iu.test(lower)) return ["👍", "✅"];
  return [];
}

/** Instant 0-ms rule-based short text reply chips for common incoming messages. */
export function quickRuleReplies(text: string): string[] {
  const lower = text.trim().toLowerCase();
  if (!lower || lower.length > 240) return [];
  if (/\b(?:danke|vielen dank|thanks|thank you|thx)\b/iu.test(lower)) return ["Gerne!", "Kein Problem!"];
  if (/\b(?:bist du da|zeit\?|kurz zeit|awake|there\?)\b/iu.test(lower)) return ["Ja, bin da!", "Bin gleich zurück."];
  if (/\b(?:passt(?: das)?|geht klar|ok\?|okay\?|einverstanden\?)\b/iu.test(lower)) return ["Passt mir gut!", "Schauen wir gleich."];
  if (/\b(?:guten morgen|good morning|moin)\b/iu.test(lower)) return ["Guten Morgen!"];
  if (/\b(?:gute nacht|good night|schlaf gut)\b/iu.test(lower)) return ["Gute Nacht!"];
  return [];
}
