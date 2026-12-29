/**
 * F-55: Smart settings search with bilingual DE/EN synonyms, typo-tolerant fuzzy matching,
 * and an optional hook for local embedding similarity (no network calls, graceful fallback).
 */

export type SettingsSearchEntry = {
  id: string;
  label: string;
  section: string;
  element: HTMLElement;
  /** Optional helper/description text adjacent to the control (`.setting-hint`). */
  description?: string;
};

export type SemanticScorer = (query: string, entries: readonly SettingsSearchEntry[]) => Promise<Map<string, number> | undefined>;

let semanticScorer: SemanticScorer | undefined;

/** Optional registration for local embedding-based ranking (settings + chat share the local engine). */
export function registerSettingsSemanticScorer(scorer: SemanticScorer | undefined) {
  semanticScorer = scorer;
}

const synonymGroups: readonly (readonly string[])[] = [
  ["schrift", "schriftart", "schriftgröße", "font", "size", "text", "groß", "klein", "lesbarkeit", "typography", "code"],
  ["aussehen", "darstellung", "appearance", "optik", "oberfläche", "ui", "look", "stil", "style", "layout", "dichte", "kompakt", "farbe", "farbschema", "theme", "palette", "dunkel", "hell", "dark", "light", "design", "akzent", "accent", "verlauf", "gradient", "hintergrund", "wallpaper"],
  ["avatar", "form", "profilbild", "kreis", "squircle", "shape"],
  ["animation", "effekt", "bewegung", "motion", "geschwindigkeit", "speed", "tipp", "schreibt", "typing", "punkte", "balken", "cursor", "ring", "löschen", "delete"],
  ["ton", "sound", "audio", "lautstärke", "volume", "klingel", "klingelton", "ringtone", "auflegen", "hangup", "beenden", "besetzt", "geräusch", "music", "chime", "melodie", "ausgabe", "eingabe"],
  ["benachrichtigung", "notification", "meldung", "popup", "toast", "ruhezeit", "quiet", "stumm", "mute", "dnd"],
  ["mikrofon", "mic", "lautsprecher", "speaker", "kopfhörer", "headset", "kamera", "cam", "video", "anruf", "call", "sprach", "voice", "stimme", "rauschen", "noise", "noisegate", "hall", "ptt", "push-to-talk"],
  ["overlay", "ingame", "in-game", "spiel", "hud", "anzeige", "einblendung"],
  ["sicherheit", "security", "datenschutz", "privacy", "pin", "passcode", "sperre", "bildschirmsperre", "lock", "passwort", "tresor", "vault", "gerät", "device", "verifizieren", "verify", "schlüssel", "recovery", "backup"],
  ["profil", "profile", "export", "import", "daten", "data", "einstellungen", "speichern", "datei", "cache", "speicher", "löschen", "aufräumen", "storage"],
  ["konto", "account", "login", "abmelden", "ausloggen", "logout", "konto wechseln", "zusatzkonto", "homeserver", "matrix"],
  ["tastatur", "shortcut", "hotkey", "kürzel", "taste", "sendetaste", "enter"],
  ["erweiterung", "extension", "ki", "ai", "llm", "embedded", "lokal", "whisper", "ocr", "mitschrift", "transkript", "transcript", "protokoll", "zusammenfassung", "summary", "untertitel", "spracherkennung", "aufnahme", "aufnehmen", "record", "recording", "glossar", "wörterbuch", "fachbegriffe", "snippet", "slash"],
  ["vorschau", "preview", "link", "karte", "map", "gif", "emoji", "suche", "search", "bilder", "medien"],
  ["sprache", "language", "deutsch", "english", "datum", "zeit", "format"],
  ["zoom", "skalierung", "scale", "größe", "barrierefreiheit", "accessibility", "kontrast", "contrast", "reduziert", "reduced"],
  ["update", "version", "diagnose", "open source", "github", "lizenz", "changelog", "neu", "release"],
];

const queryStopwords = new Set([
  "wie", "wo", "was", "kann", "ich", "man", "mir", "mein", "meine", "meinen", "der", "die", "das",
  "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "ist", "sind", "wird", "mache",
  "machen", "ändere", "ändern", "stelle", "stellen", "einstellen", "aktivieren", "deaktivieren",
  "ausschalten", "anschalten", "und", "oder", "für", "auf", "aus", "mit", "bei", "von", "zu", "im", "in",
  "how", "where", "what", "can", "the", "and", "for", "with", "change", "set", "turn", "enable", "disable", "find",
]);

const synonymLookup = new Map<string, Set<string>>();
for (const group of synonymGroups) {
  for (const term of group) {
    const key = fold(term);
    let bucket = synonymLookup.get(key);
    if (!bucket) synonymLookup.set(key, bucket = new Set());
    for (const peer of group) bucket.add(fold(peer));
  }
}

function fold(value: string): string {
  return value.toLocaleLowerCase()
    .normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/ß/gu, "ss")
    .trim();
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function fuzzyMatch(token: string, hayWords: readonly string[]): boolean {
  if (token.length < 4) return false;
  const maxDist = token.length >= 7 ? 2 : 1;
  return hayWords.some((word) => Math.abs(word.length - token.length) <= maxDist && editDistance(token, word) <= maxDist);
}

function expandToken(token: string): string[] {
  const expanded = new Set<string>([token]);
  const direct = synonymLookup.get(token);
  if (direct) for (const peer of direct) expanded.add(peer);
  if (token.length >= 4) {
    for (const [key, peers] of synonymLookup.entries()) {
      if (key.includes(token) || token.includes(key)) {
        for (const peer of peers) expanded.add(peer);
      }
    }
  }
  return [...expanded];
}

export function rankSettingsEntries(
  query: string,
  entries: readonly SettingsSearchEntry[],
  limit = 16,
  semanticScores?: ReadonlyMap<string, number>,
): SettingsSearchEntry[] {
  const foldedQuery = fold(query);
  if (foldedQuery.length < 2) return [];
  const rawTokens = foldedQuery.split(/\s+/u).filter((t) => t.length >= 2);
  if (!rawTokens.length) return [];
  const filteredTokens = rawTokens.filter((t) => !queryStopwords.has(t));
  const tokens = filteredTokens.length ? filteredTokens : rawTokens;

  const scored: Array<{ entry: SettingsSearchEntry; score: number }> = [];
  for (const entry of entries) {
    const label = fold(entry.label);
    const description = entry.description ? fold(entry.description) : "";
    const hay = `${label} ${description} ${fold(entry.section)}`;
    const hayWords = hay.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    let score = 0;
    if (label === foldedQuery) score += 120;
    else if (label.startsWith(foldedQuery)) score += 70;
    else if (label.includes(foldedQuery)) score += 50;
    else if (description && description.includes(foldedQuery)) score += 32;
    else if (hay.includes(foldedQuery)) score += 25;

    let matchedTokens = 0;
    for (const token of tokens) {
      if (label.includes(token)) { score += 18; matchedTokens++; continue; }
      if (description && description.includes(token)) { score += 13; matchedTokens++; continue; }
      if (hay.includes(token)) { score += 10; matchedTokens++; continue; }
      const synonyms = expandToken(token);
      if (synonyms.some((syn) => label.includes(syn))) { score += 9; matchedTokens++; continue; }
      if (synonyms.some((syn) => hay.includes(syn))) { score += 5; matchedTokens++; continue; }
      if (fuzzyMatch(token, hayWords)) { score += 6; matchedTokens++; }
    }
    if (matchedTokens === tokens.length && tokens.length > 1) score += 14;
    const semantic = semanticScores?.get(entry.id);
    if (semantic && semantic > 0.2) score += semantic * 45;
    if (score > 0) scored.push({ entry, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((item) => item.entry);
}

export async function searchSettingsWithFallback(
  query: string,
  entries: readonly SettingsSearchEntry[],
  limit = 16,
): Promise<SettingsSearchEntry[]> {
  if (!semanticScorer || query.trim().length < 3) {
    return rankSettingsEntries(query, entries, limit);
  }
  try {
    const scores = await semanticScorer(query, entries);
    return rankSettingsEntries(query, entries, limit, scores);
  } catch {
    return rankSettingsEntries(query, entries, limit);
  }
}
