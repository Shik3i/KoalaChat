/**
 * Transient in-call "away" detection from live transcript lines (#100).
 * Deterministic DE/EN rules run first (0 ms); optional local mini-LLM fallback uses constrained
 * GBNF JSON output (`awayState`). State is strictly ephemeral in memory (never written to `.md`,
 * settings, or Matrix presence) and never triggers for the local user or while paused.
 */

export type AwayReason = "toilette" | "essen" | "kaffee" | "telefon" | "tuer" | "rauchen" | "kurz" | "sonstiges";

export type AwayClassification = {
  state: "away" | "back" | "none";
  reason?: AwayReason;
  confidence: "rule" | "model";
};

export type AwayEntry = {
  speakerId: string;
  speakerName: string;
  reason: AwayReason;
  since: number;
};

export type AwayReturnNotice = {
  speakerId: string;
  speakerName: string;
  durationMs: number;
  returnedAt: number;
};

const AWAY_TIMEOUT_MS = 15 * 60 * 1000;

const thirdPersonOrQuote = /\b(?:hat gesagt|meinte|sagte|er geht|sie geht|der ist|die ist|he said|she said|he's going|she's going)\b/iu;
const pastTense = /\b(?:war (?:kurz|gerade|eben|schon)|bin gerade (?:zurück|wieder)|was (?:just )?(?:at|in|getting)|came back)\b/iu;

const backPattern = /^(?:(?:so|ok|okay|hey|yo|alles klar)[,.\s!]*)?(?:(?:ich )?bin wieder da|wieder da|bin zurück|back(?: now)?|i(?:'m| am) back|so[,.\s!]*$)/iu;

const awayAnnouncePattern = /\b(?:(?:ich )?(?:bin|muss|geh|gehe|hol|hole|mach|mache|bin mal|bin kurz|bin eben|bin gleich|bin sofort|bis gleich|kurz weg|mal kurz|eben kurz)|i(?:'m| am) (?:gonna|going to|stepping|popping|heading)|brb|be right back|gotta (?:go|run|grab|hit|use|take)|need to (?:use|grab|take|go)|step away|grab(?:bing)? a)\b/iu;

const reasonRules: readonly [AwayReason, RegExp][] = [
  ["toilette", /\b(?:pissen|pinkeln|klo|toilette|wc|pipi|kacken|pullern|bad(?:ezimmer)?|restroom|bathroom|toilet|pee|washroom)\b/iu],
  ["kaffee", /\b(?:kaffee|tee|coffee|tea|drink|wasser|trinken|water)\b/iu],
  ["essen", /\b(?:essen|küche|snack|food|eat|lunch|dinner|kitchen|pizza|sandwich)\b/iu],
  ["telefon", /\b(?:telefon|anruf|handy|call|phone)\b/iu],
  ["tuer", /\b(?:tür|klingel|post|paket|door|bell|delivery|package)\b/iu],
  ["rauchen", /\b(?:rauch(?:en)?|zigarette|kippe|vape|smoke|cigarette)\b/iu],
  ["kurz", /\b(?:gleich wieder|bis gleich|kurz weg|sekunde|moment|brb|be right back|one sec|right back)\b/iu],
];

function detectReason(text: string): AwayReason {
  for (const [reason, pattern] of reasonRules) {
    if (pattern.test(text)) return reason;
  }
  return "sonstiges";
}

/** Stage 1: deterministic DE/EN rule classifier with strict false-positive guards. */
export function classifyAwayRule(rawText: string): AwayClassification | undefined {
  const text = rawText.trim();
  if (!text || text.length < 2) return undefined;
  // Ignore questions, third-person quotes, and past-tense statements.
  if (/\?\s*$/u.test(text)) return { state: "none", confidence: "rule" };
  if (thirdPersonOrQuote.test(text)) return { state: "none", confidence: "rule" };
  if (backPattern.test(text)) return { state: "back", confidence: "rule" };
  if (pastTense.test(text)) return { state: "none", confidence: "rule" };
  if (awayAnnouncePattern.test(text)) {
    return { state: "away", reason: detectReason(text), confidence: "rule" };
  }
  return undefined; // Ambiguous — eligible for optional local mini-LLM fallback.
}

export function parseAwayModelJson(raw: string): AwayClassification | undefined {
  try {
    const clean = raw.replace(/<think>[\s\S]*?<\/think>/gu, "").trim();
    const obj = JSON.parse(clean) as { state?: unknown; reason?: unknown };
    if (obj.state !== "away" && obj.state !== "back" && obj.state !== "none") return undefined;
    const validReasons = new Set<AwayReason>(["toilette", "essen", "kaffee", "telefon", "tuer", "rauchen", "kurz", "sonstiges"]);
    const reason = typeof obj.reason === "string" && validReasons.has(obj.reason as AwayReason)
      ? obj.reason as AwayReason : "sonstiges";
    return obj.state === "away"
      ? { state: "away", reason, confidence: "model" }
      : { state: obj.state, confidence: "model" };
  } catch {
    return undefined;
  }
}

export type AwayFallbackClassifier = (text: string) => Promise<AwayClassification | undefined>;

export class CallAwayTracker {
  private readonly away = new Map<string, AwayEntry>();
  private paused = false;

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  clear(): void {
    this.away.clear();
  }

  /** Currently away speakers sorted by longest absence first. */
  list(now = Date.now()): AwayEntry[] {
    this.pruneExpired(now);
    return [...this.away.values()].sort((a, b) => a.since - b.since);
  }

  pruneExpired(now = Date.now()): string[] {
    const expired: string[] = [];
    for (const [id, entry] of this.away) {
      if (now - entry.since >= AWAY_TIMEOUT_MS) {
        this.away.delete(id);
        expired.push(id);
      }
    }
    return expired;
  }

  async ingestLine(
    line: { speakerId: string; speakerName: string; text: string; own: boolean; at: number },
    fallback?: AwayFallbackClassifier,
  ): Promise<{ changed: boolean; returned?: AwayReturnNotice }> {
    if (this.paused || line.own) return { changed: false };
    this.pruneExpired(line.at);

    const existing = this.away.get(line.speakerId);
    const rule = classifyAwayRule(line.text);
    const decision = rule ?? (fallback ? await fallback(line.text).catch(() => undefined) : undefined);

    if (decision?.state === "away") {
      this.away.set(line.speakerId, {
        speakerId: line.speakerId,
        speakerName: line.speakerName,
        reason: decision.reason ?? "sonstiges",
        since: existing?.since ?? line.at,
      });
      return { changed: true };
    }

    // Any "back" statement OR any new non-away utterance by the same speaker marks them returned.
    if (existing) {
      this.away.delete(line.speakerId);
      return {
        changed: true,
        returned: {
          speakerId: existing.speakerId,
          speakerName: existing.speakerName,
          durationMs: Math.max(0, line.at - existing.since),
          returnedAt: line.at,
        },
      };
    }
    return { changed: false };
  }
}
