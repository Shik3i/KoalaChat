/**
 * Spoken voice command detection and confirmation parser for live dictation.
 *
 * Commands are strictly matched at the END of a dictated utterance and ALWAYS trigger a
 * confirmation dialog before sending or discarding a message, so normal speech never sends
 * a message accidentally.
 */

export type DictationCommandKind = "send" | "cancel";

export type DetectedDictationCommand = {
  kind: DictationCommandKind;
  /** Transcript with the trailing command phrase removed. */
  cleanedText: string;
  /** The exact matched trigger word/phrase (for displaying in the confirmation dialog). */
  trigger: string;
};

export type ConfirmationAnswer = "yes" | "no" | "unknown";

const SEND_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s,.;:!?])((?:nachricht\s+)?abschicken|absenden|senden|schick(?:'s|\s+es|\s+das)?\s+ab|send\s+it|send\s+message|send)[.!?,;\s]*$/iu,
];

const CANCEL_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s,.;:!?])(diktat\s+abbrechen|abbrechen|verwerfen|cancel\s+dictation|discard)[.!?,;\s]*$/iu,
];

const YES_TOKENS = new Set([
  "ja", "jup", "jap", "jo", "genau", "stimmt", "richtig", "ok", "okay", "klar", "bestätigen",
  "senden", "abschicken", "absenden", "mach", "machen", "los", "yes", "yeah", "yep", "sure", "confirm", "send",
]);

const NO_TOKENS = new Set([
  "nein", "nee", "ne", "nö", "no", "nope", "nicht", "abbrechen", "stop", "stopp", "halt",
  "behalten", "falsch", "warte", "wait", "keep", "cancel", "nevermind",
]);

/**
 * Checks whether the end of a dictated utterance contains a voice command such as
 * `"senden"` or `"abschicken"`. Returns `undefined` when no trailing command matches.
 */
export function detectDictationCommand(rawText: string): DetectedDictationCommand | undefined {
  const trimmed = rawText.trim();
  if (!trimmed) return undefined;
  for (const re of SEND_PATTERNS) {
    const m = re.exec(trimmed);
    if (!m) continue;
    const trigger = (m[1] ?? "").trim();
    const cleanedText = trimmed.slice(0, m.index).replace(/[\s,;:\-–—]+$/u, "").trim();
    // Require actual message content before a send command so saying just "senden" won't trigger empty send.
    if (!cleanedText) return undefined;
    return { kind: "send", cleanedText, trigger };
  }
  for (const re of CANCEL_PATTERNS) {
    const m = re.exec(trimmed);
    if (!m) continue;
    const trigger = (m[1] ?? "").trim();
    const cleanedText = trimmed.slice(0, m.index).replace(/[\s,;:\-–—]+$/u, "").trim();
    return { kind: "cancel", cleanedText, trigger };
  }
  return undefined;
}

/**
 * Parses a short spoken confirmation reply (`"ja"`, `"nein"`, `"yes"`, `"no"`, etc.).
 * Prioritizes explicit negation when phrases like `"nein, nicht senden"` occur.
 * When `kind === "cancel"`, repeating `"abbrechen"` / `"cancel"` confirms cancellation.
 */
export function parseConfirmationAnswer(rawReply: string, kind: DictationCommandKind = "send"): ConfirmationAnswer {
  const tokens = rawReply
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/u)
    .filter(Boolean);
  if (!tokens.length) return "unknown";
  if (kind === "cancel") {
    const hasCancelConfirm = tokens.some((tok) => tok === "abbrechen" || tok === "verwerfen" || tok === "cancel" || tok === "discard");
    const hasExplicitNo = tokens.some((tok) => tok !== "abbrechen" && tok !== "cancel" && NO_TOKENS.has(tok));
    if (hasExplicitNo) return "no";
    if (hasCancelConfirm) return "yes";
  }
  if (tokens.some((tok) => NO_TOKENS.has(tok))) return "no";
  if (tokens.some((tok) => YES_TOKENS.has(tok))) return "yes";
  return "unknown";
}
