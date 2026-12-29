/**
 * Deterministic, zero-latency natural-language query parser for chat search (DE/EN).
 * Extracts structured filters (relative dates, media/file intent, sender, room) and strips
 * conversational stopwords so keyword, fuzzy, and semantic search focus on the real topic.
 */

export type ParsedNaturalQuery = {
  /** Cleaned topic text (stopwords and extracted filter phrases removed). */
  text: string;
  /** Extracted sender hint ("von Anna" / "from Max"), if any. */
  sender?: string;
  /** Extracted room hint ("in Team" / "im Dev-Chat"), if any. */
  room?: string;
  /** True when the user asked for media/files/attachments/photos/PDFs. */
  mediaOnly?: boolean;
  /** Epoch ms floor for extracted relative date expressions. */
  dateFrom?: number;
  /** Epoch ms ceiling for extracted relative date expressions. */
  dateTo?: number;
  /** True when at least one structured filter was inferred from natural phrasing. */
  hasInferredFilter: boolean;
};

const stopwords = new Set([
  "ich", "du", "wir", "ihr", "sie", "es", "der", "die", "das", "den", "dem", "des",
  "ein", "eine", "einen", "einem", "einer", "und", "oder", "aber", "nach", "über", "ueber",
  "mit", "bei", "für", "fuer", "auf", "aus", "zum", "zur", "vom", "mal", "bitte", "mir",
  "mich", "dir", "dich", "uns", "euch", "wo", "wann", "wie", "was", "wer", "warum", "finde",
  "suche", "zeig", "zeige", "such", "nachricht", "nachrichten", "chat", "geschrieben", "gesagt",
  "geschickt", "gesendet", "hat", "haben", "hab", "habe", "war", "sind", "ist", "noch", "schon",
  "the", "and", "for", "with", "about", "that", "this", "what", "when", "where", "who",
  "find", "show", "search", "message", "messages", "sent", "said", "wrote", "did", "was", "are",
  "have", "has", "been", "from", "please", "me", "my",
]);

const mediaPattern = /\b(?:bild|bilder|foto|fotos|video|videos|pdf|dokument|dokumente|datei|dateien|anhang|anhänge|anhaenge|sprachnachricht|audio|media|medien|photo|photos|image|images|file|files|attachment|attachments|voice)\b/iu;

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0).getTime();
}

function endOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999).getTime();
}

export function parseNaturalSearch(raw: string, now = Date.now()): ParsedNaturalQuery {
  let working = raw.trim();
  if (!working) return { text: "", hasInferredFilter: false };
  const ref = new Date(now);
  let dateFrom: number | undefined;
  let dateTo: number | undefined;
  let sender: string | undefined;
  let room: string | undefined;
  let mediaOnly: boolean | undefined;

  const consume = (pattern: RegExp, apply: (match: RegExpMatchArray) => void) => {
    const match = working.match(pattern);
    if (!match) return;
    apply(match);
    working = working.replace(match[0], " ");
  };

  // Relative date expressions (DE + EN)
  consume(/\b(?:vorgestern|day before yesterday)\b/iu, () => {
    const day = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 2);
    dateFrom = startOfDay(day);
    dateTo = endOfDay(day);
  });
  consume(/\b(?:gestern|yesterday)\b/iu, () => {
    const day = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 1);
    dateFrom = startOfDay(day);
    dateTo = endOfDay(day);
  });
  consume(/\b(?:heute|today)\b/iu, () => {
    dateFrom = startOfDay(ref);
    dateTo = endOfDay(ref);
  });
  consume(/\b(?:letzte[rn]?\s+woche|last\s+week)\b/iu, () => {
    const dow = (ref.getDay() + 6) % 7; // Monday = 0
    const thisMonday = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - dow);
    const prevMonday = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7);
    const prevSunday = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 1);
    dateFrom = startOfDay(prevMonday);
    dateTo = endOfDay(prevSunday);
  });
  consume(/\b(?:diese[rn]?\s+woche|this\s+week)\b/iu, () => {
    const dow = (ref.getDay() + 6) % 7;
    const thisMonday = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - dow);
    dateFrom = startOfDay(thisMonday);
    dateTo = endOfDay(ref);
  });
  consume(/\b(?:letzte[rn]?\s+monat|last\s+month)\b/iu, () => {
    const start = new Date(ref.getFullYear(), ref.getMonth() - 1, 1);
    const end = new Date(ref.getFullYear(), ref.getMonth(), 0);
    dateFrom = startOfDay(start);
    dateTo = endOfDay(end);
  });
  consume(/\b(?:diese[rn]?\s+monat|this\s+month)\b/iu, () => {
    const start = new Date(ref.getFullYear(), ref.getMonth(), 1);
    dateFrom = startOfDay(start);
    dateTo = endOfDay(ref);
  });

  // Sender ("von Anna", "from Max") — only grab a single name token unless quoted
  consume(/\b(?:von|from)\s+(?:"([^"]{2,40})"|([\p{L}\p{N}._@:-]{2,32}))/iu, (match) => {
    const candidate = (match[1] ?? match[2] ?? "").trim();
    if (candidate && !stopwords.has(candidate.toLocaleLowerCase("de"))) sender = candidate;
  });

  // Room ("in Team", "im Dev-Chat")
  consume(/\b(?:in|im)\s+(?:"([^"]{2,40})"|([\p{L}\p{N}_-]{2,32}))/iu, (match) => {
    const candidate = (match[1] ?? match[2] ?? "").trim();
    if (candidate && !stopwords.has(candidate.toLocaleLowerCase("de"))) room = candidate;
  });

  // File / media intent — keep "pdf" as a keyword too so PDF queries rank PDFs first
  const mediaMatch = working.match(mediaPattern);
  if (mediaMatch) {
    mediaOnly = true;
    const word = mediaMatch[0].toLocaleLowerCase("de");
    if (word !== "pdf") working = working.replace(mediaMatch[0], " ");
  }

  const tokens = working
    .replace(/[^\p{L}\p{N}\s._+-]+/gu, " ")
    .split(/\s+/u)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !stopwords.has(token.toLocaleLowerCase("de")));

  const hasInferredFilter = Boolean(sender || room || mediaOnly || dateFrom !== undefined || dateTo !== undefined);
  // If nothing remains after stopword removal and no structured filter matched, fall back to the raw query.
  const text = tokens.length ? tokens.join(" ") : (hasInferredFilter ? "" : raw.trim());
  return {
    text,
    ...(sender ? { sender } : {}),
    ...(room ? { room } : {}),
    ...(mediaOnly ? { mediaOnly } : {}),
    ...(dateFrom !== undefined ? { dateFrom } : {}),
    ...(dateTo !== undefined ? { dateTo } : {}),
    hasInferredFilter,
  };
}
