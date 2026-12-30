/**
 * Builds a concise (<= 200 char) room-specific glossary prompt for Whisper from participant names
 * and frequently repeated capitalized terms in recent messages — dramatically improving proper-noun
 * recognition without leaking full chat history.
 */

const stopWords = new Set([
  "ich", "du", "er", "sie", "es", "wir", "ihr", "der", "die", "das", "ein", "eine", "und", "oder",
  "aber", "nicht", "auch", "noch", "schon", "mal", "jetzt", "hier", "dort", "wenn", "weil", "dass",
  "the", "and", "for", "with", "that", "this", "from", "have", "what", "when", "where", "your",
  "hallo", "hey", "moin", "danke", "bitte", "ok", "okay", "ja", "nein", "gut", "alles", "klar",
]);

export function buildRoomWhisperGlossary(
  participantNames: readonly string[],
  recentBodies: readonly string[],
  maxChars = 200,
): string {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const clean = raw.replace(/^[@#]+/u, "").replace(/[^\p{L}\p{N}._-]/gu, "").trim();
    if (clean.length < 2 || clean.length > 32) return;
    const key = clean.toLocaleLowerCase();
    if (stopWords.has(key) || seen.has(key)) return;
    seen.add(key);
    ordered.push(clean);
  };

  for (const name of participantNames) {
    for (const part of name.split(/\s+/u)) add(part);
  }

  const termCounts = new Map<string, { word: string; count: number }>();
  for (const body of recentBodies.slice(-80)) {
    const matches = body.match(/\b[A-ZÄÖÜ][a-zäöüßA-ZÄÖÜ0-9_-]{2,28}\b/gu) ?? [];
    for (const token of matches) {
      const key = token.toLocaleLowerCase();
      if (stopWords.has(key) || seen.has(key)) continue;
      const entry = termCounts.get(key) ?? { word: token, count: 0 };
      entry.count += 1;
      termCounts.set(key, entry);
    }
  }

  const frequent = [...termCounts.values()]
    .filter((entry) => entry.count >= 2)
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .map((entry) => entry.word);
  for (const word of frequent) add(word);

  let out = "";
  for (const term of ordered) {
    const next = out ? `${out}, ${term}` : term;
    if (next.length > maxChars) break;
    out = next;
  }
  return out;
}
