/** F-46: text side of the call transcript: Whisper cues and the noise Whisper invents for quiet or music. */

export type Cue = { startMs: number; endMs: number; text: string };

/** Repeated context is only removed at a cut where we know the same audio was supplied twice. */
export function trimRepeatedContext(text: string, previous: string) {
  const normalize = (word: string) => word.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
  const words = text.split(/\s+/u);
  const old = previous.split(/\s+/u).map(normalize);
  const incoming = words.map(normalize);
  for (let count = Math.min(old.length, words.length, 6); count >= 2; count--) {
    if (incoming.slice(0, count).every((word, index) => word && word === old[old.length - count + index])) {
      return words.slice(count).join(" ");
    }
  }
  return text;
}

/** Reads the SRT the Whisper extension returns into cues with offsets inside the section. */
export function parseSrt(srt: string): Cue[] {
  const cues: Cue[] = [];
  const time = (h: string, m: string, s: string, ms: string) => ((+h * 60 + +m) * 60 + +s) * 1000 + +ms;
  for (const block of srt.replace(/\r/gu, "").split(/\n{2,}/u)) {
    const lines = block.trim().split("\n");
    const index = lines.findIndex((line) => line.includes("-->"));
    if (index < 0) continue;
    const match = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3}) --> (\d{2}):(\d{2}):(\d{2})[,.](\d{3})/u.exec(lines[index].trim());
    const text = lines.slice(index + 1).join(" ").replace(/\s+/gu, " ").trim();
    if (!match || !text) continue;
    cues.push({
      startMs: time(match[1], match[2], match[3], match[4]),
      endMs: time(match[5], match[6], match[7], match[8]),
      text,
    });
  }
  return cues;
}

const stockPhrases = [
  /untertitel(?:ung)? (?:im auftrag )?(?:des|der|von) /iu,
  /untertitel der amara\.org-community/iu,
  /amara\.org/iu,
  /^(?:vielen )?dank f(?:ü|ue)rs? (?:zuschauen|zuh(?:ö|oe)ren)[.!]*$/iu,
  /^bis zum n(?:ä|ae)chsten mal[.!]*$/iu,
  /^thanks? (?:you )?for watching[.!]*$/iu,
  /^please subscribe/iu,
  /^copyright /iu,
  /^(?:swr|wdr|ndr|zdf|ard) \d{4}$/iu,
];

/**
 * True for Whisper output that is not speech: sound tags like [Lachen] or (Musik), note symbols,
 * empty punctuation and the stock subtitle credits Whisper hallucinates over silence.
 * The raw transcript keeps such lines; only the cleaned text for the summary drops them.
 */
export function isWhisperNoise(text: string): boolean {
  const value = text.trim();
  if (!value) return true;
  if (/^[\s♪♫♬🎵🎶.,!?…\-–—*]*$/u.test(value)) return true;
  const withoutTags = value.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪[^♪]*♪/gu, "").trim();
  if (!withoutTags || /^[\s♪♫♬.,!?…\-–—]*$/u.test(withoutTags)) return true;
  return stockPhrases.some((pattern) => pattern.test(withoutTags));
}
