/**
 * F-46 M3: changes the owner makes to a transcript in the management view. Pure, so file layout, wording and
 * timestamps can be checked in tests: renaming a speaker touches names only, sharing takes the head only.
 */
import { isMarker, parseTranscript, renderTranscript, type ParsedTranscript } from "./call-transcript-doc";
import { t } from "./i18n";

/** Speakers in the raw text, most lines first. */
export function speakersOf(parsed: ParsedTranscript): string[] {
  const counts = new Map<string, number>();
  for (const entry of parsed.entries) if (!isMarker(entry)) counts.set(entry.speaker, (counts.get(entry.speaker) ?? 0) + 1);
  for (const name of parsed.meta.participants) if (!counts.has(name)) counts.set(name, 0);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

function cleanName(value: string): string {
  return value.replace(/[*:\n\r|<>]/gu, "").replace(/\s+/gu, " ").trim().slice(0, 80);
}

/**
 * Renames speakers (`{ "SPEAKER_1": "Justus" }`) in raw lines, participants and the head (quotes, cleaned lines,
 * task owners). Times, wording, markers, title and the record of spooled sections stay as they are.
 * Returns undefined when the file is not a transcript or nothing would change.
 */
export function renameSpeakers(text: string, names: Record<string, string>): string | undefined {
  const parsed = parseTranscript(text);
  if (!parsed) return undefined;
  const map = new Map<string, string>();
  for (const [from, to] of Object.entries(names)) {
    const target = cleanName(to);
    if (target && target !== from) map.set(from, target);
  }
  if (!map.size) return undefined;
  const rename = (name: string) => map.get(name) ?? name;
  const entries = parsed.entries.map((entry) => isMarker(entry) ? entry : { ...entry, speaker: rename(entry.speaker) });
  const participants = [...new Set(parsed.meta.participants.map(rename))];
  let headText = parsed.headText;
  for (const [from, to] of map) {
    const name = escapeRegExp(from);
    headText = headText
      // Quotes: `> „…" — Name, 17:14`
      .replace(new RegExp(`(" — )${name}(, \\d{2}:\\d{2})`, "gu"), `$1${to}$2`)
      // Cleaned lines: `> 17:03:12 **Name:** …`
      .replace(new RegExp(`(\\d{2}:\\d{2}:\\d{2} \\*\\*)${name}(:\\*\\*)`, "gu"), `$1${to}$2`)
      // Task owner cell: `| … | Name | … |`
      .replace(new RegExp(`(\\| )${name}( \\|)`, "gu"), `$1${to}$2`);
  }
  return renderTranscript({ meta: { ...parsed.meta, participants }, entries, headText, applied: parsed.applied });
}

/**
 * The message that "Share summary" posts in the call's chat: title and the head, never a raw line.
 * Undefined while the file has no summary.
 */
export function shareText(parsed: ParsedTranscript): string | undefined {
  const head = parsed.headText.trim();
  if (!head || /^> \[!info\]/mu.test(head) || !parsed.meta.summaryBy) return undefined;
  const title = parsed.meta.title || t("transcripts.headingDefault", { room: parsed.meta.room });
  const body = head.split(/\r?\n/u).map((line) => {
    const callout = /^> \[!\w+\]-?\s*(.*)$/u.exec(line);
    if (callout) return `**${callout[1]}**`;
    return line.replace(/^> ?/u, "");
  }).join("\n")
    // The cleaned transcript in the head is still the wording of the call; it stays out of the chat.
    .replace(/\*\*[^*\n]+\*\*\n(?:\d{2}:\d{2}:\d{2} \*\*[^\n]*\n?\n?)+/gu, (block) =>
      /^\*\*[^*\n]+\*\*\n\d{2}:\d{2}:\d{2} \*\*/u.test(block) ? "" : block);
  return `📝 **${title}**\n\n${body.replace(/\n{3,}/gu, "\n\n").trim()}\n\n_${t("transcripts.shareFooter", { model: parsed.meta.summaryBy })}_`;
}
