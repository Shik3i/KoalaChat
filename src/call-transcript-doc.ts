/**
 * F-46: one Markdown file per transcribed call. The app writes the layout deterministically:
 * front matter (Obsidian properties), an optional head written from the LLM's JSON, then the raw transcript.
 * The file itself is the record; everything here is pure so layout, parsing and retention can be tested in Node.
 */
import { formatDateTime, t } from "./i18n";

export const transcriptGenerator = "koalachat";
export const headMarker = "<!-- koalachat:head -->";
export const transcriptMarker = "<!-- koalachat:transcript -->";
/** Last line of a file: which spooled sections are already in it, so a resume never writes a line twice. */
const segmentsPrefix = "<!-- koalachat:segments ";

export type TranscriptLanguage = "auto" | "de" | "en";

export type TranscriptMeta = {
  /** File stem, also the `call` property. */
  id: string;
  /** Title from the summary; the heading falls back to "Call with …". */
  title?: string;
  room: string;
  roomId: string;
  start: number;
  end?: number;
  participants: string[];
  language: TranscriptLanguage;
  transcribedBy: string;
  summaryBy?: string;
  /** True while the call runs or sections are still waiting for Whisper. */
  recording: boolean;
  /** Sections whose transcription failed; their audio waits in the spool for another try. */
  incomplete?: boolean;
  keep: boolean;
  /** Tag of the profile that owns the file; several profiles may share one folder. */
  profile?: string;
};

/** Spooled sections already written into the file, per spool session: `{ "<uuid>": [0, 1, 2, 5] }`. */
export type AppliedSegments = Record<string, number[]>;

export type TranscriptLine = { at: number; speaker: string; text: string };
export type TranscriptMarkerEntry = { at: number; marker: true };
export type TranscriptEntry = TranscriptLine | TranscriptMarkerEntry;

export type HeadTopic = { heading: string; from: number; to: number; text: string };
export type HeadTodo = { text: string; who: string; due: string };
export type HeadQuote = { at: number; speaker: string; text: string };
export type TranscriptHead = {
  title: string;
  summary: string;
  topics: HeadTopic[];
  decisions: string[];
  todos: HeadTodo[];
  questions: string[];
  quotes: HeadQuote[];
  /** Cleaned lines (filler words, case, punctuation), kept apart from the raw transcript. */
  cleaned: TranscriptLine[];
};

export const headSections = ["summary", "topics", "decisions", "todos", "questions", "quotes", "cleaned"] as const;
export type HeadSection = typeof headSections[number];
export type HeadSections = Record<HeadSection, boolean>;
export const defaultHeadSections: HeadSections = {
  summary: true, topics: true, decisions: true, todos: true, questions: true, quotes: true, cleaned: false,
};

export function isMarker(entry: TranscriptEntry): entry is TranscriptMarkerEntry {
  return "marker" in entry;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Local wall-clock time as HH:MM:SS, the format of the raw transcript lines. */
export function clock(at: number, seconds = true): string {
  const date = new Date(at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}${seconds ? ":" + pad(date.getSeconds()) : ""}`;
}

/** ISO 8601 with the local offset, as Obsidian shows date-time properties. */
export function localIso(at: number): string {
  const date = new Date(at);
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${clock(at)}` +
    `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

export function durationMinutes(meta: Pick<TranscriptMeta, "start" | "end">): number {
  return meta.end ? Math.max(0, Math.round((meta.end - meta.start) / 60_000)) : 0;
}

export function slug(value: string): string {
  const base = value.normalize("NFKD").replace(/[\u0300-\u036f]/gu, "").toLowerCase()
    .replace(/ß/gu, "ss").replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 40).replace(/-+$/u, "");
  return base || "anruf";
}

/** File stem for a call: `2026-12-18-1700-justus`. The store adds `-2`, `-3` … on collisions. */
export function transcriptId(room: string, start: number): string {
  const date = new Date(start);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}-${slug(room)}`;
}

/** One line of text: no line breaks, no HTML (Obsidian renders inline HTML), no table breaks where asked. */
function inline(value: string, table = false): string {
  let text = value.replace(/\s+/gu, " ").trim().replace(/</gu, "\\<").replace(/>/gu, "\\>");
  if (table) text = text.replace(/\|/gu, "\\|");
  return text;
}

function unescapeInline(value: string): string {
  return value.replace(/\\([<>|])/gu, "$1");
}

function speakerName(value: string): string {
  return value.replace(/[*:\n\r]/gu, "").replace(/\s+/gu, " ").trim().slice(0, 80) || "?";
}

const yamlString = (value: string) => JSON.stringify(value);

function frontMatter(meta: TranscriptMeta, plaintextNote: string): string {
  const lines = [
    "---",
    `call: ${yamlString(meta.id)}`,
    ...(meta.title ? [`title: ${yamlString(meta.title)}`] : []),
    `room: ${yamlString(meta.room)}`,
    `room_id: ${yamlString(meta.roomId)}`,
    `start: ${localIso(meta.start)}`,
    ...(meta.end ? [`end: ${localIso(meta.end)}`, `duration: ${durationMinutes(meta)}m`] : []),
    `participants: [${meta.participants.map(yamlString).join(", ")}]`,
    `language: ${meta.language}`,
    `transcribed_by: ${yamlString(meta.transcribedBy)}`,
    ...(meta.summaryBy ? [`summary_by: ${yamlString(meta.summaryBy)}`] : []),
    `status: ${meta.recording ? "recording" : meta.incomplete ? "incomplete" : "complete"}`,
    `keep: ${meta.keep}`,
    ...(meta.profile ? [`profile: ${yamlString(meta.profile)}`] : []),
    `storage: ${yamlString(plaintextNote)}`,
    `generator: ${transcriptGenerator}`,
    "tags: [anruf, mitschrift]",
    "---",
  ];
  return lines.join("\n");
}

function headingLine(meta: TranscriptMeta): string {
  const when = formatDateTime(meta.start, { dateStyle: "medium", timeStyle: "short" });
  const minutes = durationMinutes(meta);
  const title = meta.title || t("transcripts.headingDefault", { room: meta.room });
  return `# ${inline(title)}\n\n*${inline([when, minutes ? t("transcripts.minutes", { minutes }) : "", meta.room].filter(Boolean).join(" · "))}*`;
}

function bulletList(items: string[]): string[] {
  return items.length ? items.map((item) => `- ${inline(item)}`) : [`- ${t("transcripts.none")}`];
}

function headMarkdown(head: TranscriptHead, sections: HeadSections): string[] {
  const out: string[] = [];
  if (sections.summary) {
    out.push(`> [!summary] ${t("transcripts.sectionSummary")}`);
    for (const paragraph of (head.summary.trim() || t("transcripts.none")).split(/\n{2,}/u)) out.push(`> ${inline(paragraph)}`);
    out.push("");
  }
  if (sections.topics) {
    out.push(`## ${t("transcripts.sectionTopics")}`);
    if (!head.topics.length) out.push(`- ${t("transcripts.none")}`);
    head.topics.forEach((topic, index) => {
      out.push(`${index + 1}. **${inline(topic.heading)}** (${clock(topic.from, false)}–${clock(topic.to, false)})` +
        (topic.text ? ` — ${inline(topic.text)}` : ""));
    });
    out.push("");
  }
  if (sections.decisions) out.push(`## ${t("transcripts.sectionDecisions")}`, ...bulletList(head.decisions), "");
  if (sections.todos) {
    out.push(`## ${t("transcripts.sectionTodos")}`);
    if (!head.todos.length) out.push(`- ${t("transcripts.none")}`);
    else {
      out.push(`| ${t("transcripts.todoTask")} | ${t("transcripts.todoWho")} | ${t("transcripts.todoDue")} |`, "| --- | --- | --- |");
      for (const todo of head.todos) out.push(`| ${inline(todo.text, true)} | ${inline(todo.who, true) || "–"} | ${inline(todo.due, true) || "–"} |`);
    }
    out.push("");
  }
  if (sections.questions) out.push(`## ${t("transcripts.sectionQuestions")}`, ...bulletList(head.questions), "");
  if (sections.quotes) {
    out.push(`## ${t("transcripts.sectionQuotes")}`);
    if (!head.quotes.length) out.push(`- ${t("transcripts.none")}`);
    for (const quote of head.quotes) out.push(`> „${inline(quote.text)}" — ${inline(quote.speaker)}, ${clock(quote.at, false)}`, "");
    out.push("");
  }
  if (sections.cleaned && head.cleaned.length) {
    out.push(`> [!quote]- ${t("transcripts.sectionCleaned")}`);
    for (const line of head.cleaned) out.push(`> ${clock(line.at)} **${inline(speakerName(line.speaker))}:** ${inline(line.text)}`, ">");
    out.pop();
    out.push("");
  }
  return out;
}

function rawMarkdown(entries: TranscriptEntry[]): string[] {
  const out: string[] = [];
  let minute = "";
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    const heading = clock(entry.at, false);
    if (heading !== minute) {
      minute = heading;
      out.push("", `### ${heading}`);
    }
    out.push(isMarker(entry)
      ? `- ${clock(entry.at)} [!] ${t("transcripts.markerLine")}`
      : `- ${clock(entry.at)} **${inline(speakerName(entry.speaker))}:** ${inline(entry.text)}`);
  }
  if (!out.length) out.push("", `*${t("transcripts.noSpeechYet")}*`);
  return out;
}

function ranges(values: number[]): string {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let index = 0; index < sorted.length;) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++;
    out.push(end > index ? `${sorted[index]}-${sorted[end]}` : String(sorted[index]));
    index = end + 1;
  }
  return out.join(",");
}

function renderSegments(applied: AppliedSegments | undefined): string[] {
  const parts = Object.entries(applied ?? {}).filter(([, seqs]) => seqs.length).sort(([a], [b]) => a.localeCompare(b))
    .map(([session, seqs]) => `${session}:${ranges(seqs)}`);
  return parts.length ? ["", segmentsPrefix + parts.join(";") + " -->"] : [];
}

function parseSegments(text: string): AppliedSegments {
  const applied: AppliedSegments = {};
  const start = text.lastIndexOf(segmentsPrefix);
  if (start < 0) return applied;
  const end = text.indexOf("-->", start);
  for (const part of text.slice(start + segmentsPrefix.length, end < 0 ? undefined : end).trim().split(";")) {
    const match = /^([0-9a-f-]{36}):([\d,-]+)$/u.exec(part.trim());
    if (!match) continue;
    const seqs: number[] = [];
    for (const range of match[2].split(",")) {
      const [from, to] = range.split("-").map(Number);
      if (!Number.isInteger(from)) continue;
      const last = Number.isInteger(to) ? Math.min(to, from + 100_000) : from;
      for (let seq = from; seq <= last; seq++) seqs.push(seq);
    }
    applied[match[1]] = seqs;
  }
  return applied;
}

/** True when the file already holds this spooled section. */
export function segmentApplied(applied: AppliedSegments, session: string, seq: number): boolean {
  return Boolean(applied[session]?.includes(seq));
}

/** The whole file. The same input always gives the same text. */
export function renderTranscript(doc: {
  meta: TranscriptMeta; entries: TranscriptEntry[]; head?: TranscriptHead; headText?: string; applied?: AppliedSegments;
}, sections: HeadSections = defaultHeadSections): string {
  const out = [frontMatter(doc.meta, t("transcripts.storagePlaintext")), "", headingLine(doc.meta), "", headMarker];
  if (doc.head) out.push("", headMarkdown(doc.head, sections).join("\n").replace(/\n{3,}/gu, "\n\n").trim(), "");
  else if (doc.headText?.trim()) out.push("", doc.headText.trim(), "");
  else out.push("", `> [!info] ${t("transcripts.noSummaryTitle")}`, `> ${t("transcripts.noSummaryText")}`, "");
  out.push("---", "", transcriptMarker, `## ${t("transcripts.sectionRaw")}`, ...rawMarkdown(doc.entries), ...renderSegments(doc.applied));
  return out.join("\n") + "\n";
}

function parseYamlValue(raw: string): unknown {
  const value = raw.trim();
  if (!value) return "";
  if (value.startsWith('"') || value.startsWith("[")) {
    try { return JSON.parse(value); } catch { /* falls through to the plain forms below */ }
  }
  if (value.startsWith("[") && value.endsWith("]")) {
    return value.slice(1, -1).split(",").map((item) => item.trim().replace(/^["']|["']$/gu, "")).filter(Boolean);
  }
  if (value === "true" || value === "false") return value === "true";
  if (/^'.*'$/u.test(value)) return value.slice(1, -1).replace(/''/gu, "'");
  return value;
}

/** Front matter as written here, also after Obsidian rewrote lists into block form. */
export function parseFrontMatter(text: string): Record<string, unknown> | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text);
  if (!match) return undefined;
  const result: Record<string, unknown> = {};
  let listKey = "";
  for (const line of match[1].split(/\r?\n/u)) {
    const item = /^\s+-\s*(.*)$/u.exec(line);
    if (item && listKey) {
      (result[listKey] as unknown[]).push(parseYamlValue(item[1]));
      continue;
    }
    const pair = /^([A-Za-z_][\w-]*):\s*(.*)$/u.exec(line);
    if (!pair) continue;
    listKey = "";
    if (!pair[2].trim()) {
      result[pair[1]] = [];
      listKey = pair[1];
    } else result[pair[1]] = parseYamlValue(pair[2]);
  }
  return result;
}

export function isOwnTranscript(front: Record<string, unknown> | undefined): boolean {
  return front?.generator === transcriptGenerator && typeof front.call === "string";
}

/** Changes single front matter values and leaves the rest of the file as it is. */
export function updateFrontMatter(text: string, changes: Record<string, string | boolean | undefined>): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text);
  if (!match) return text;
  const lines = match[1].split(/\r?\n/u);
  for (const [key, value] of Object.entries(changes)) {
    const index = lines.findIndex((line) => line.startsWith(key + ":"));
    const rendered = value === undefined ? undefined : `${key}: ${typeof value === "boolean" ? value : yamlString(value)}`;
    if (index >= 0) {
      if (rendered === undefined) lines.splice(index, 1);
      else lines[index] = rendered;
    } else if (rendered !== undefined) {
      const before = lines.findIndex((line) => line.startsWith("generator:"));
      lines.splice(before >= 0 ? before : lines.length, 0, rendered);
    }
  }
  return `---\n${lines.join("\n")}\n---` + text.slice(match[0].length);
}

function parseIso(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : undefined;
}

/** Reads a file written by `renderTranscript` back into its parts; the head stays as text. */
export type ParsedTranscript = { meta: TranscriptMeta; entries: TranscriptEntry[]; headText: string; applied: AppliedSegments };

export function parseTranscript(text: string): ParsedTranscript | undefined {
  const front = parseFrontMatter(text);
  if (!isOwnTranscript(front) || !front) return undefined;
  const start = parseIso(front.start);
  if (start === undefined) return undefined;
  const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  const meta: TranscriptMeta = {
    id: String(front.call),
    title: typeof front.title === "string" && front.title ? front.title : undefined,
    room: typeof front.room === "string" ? front.room : "",
    roomId: typeof front.room_id === "string" ? front.room_id : "",
    start,
    end: parseIso(front.end),
    participants: list(front.participants),
    language: front.language === "de" || front.language === "en" ? front.language : "auto",
    transcribedBy: typeof front.transcribed_by === "string" ? front.transcribed_by : "",
    summaryBy: typeof front.summary_by === "string" && front.summary_by ? front.summary_by : undefined,
    recording: front.status === "recording",
    incomplete: front.status === "incomplete" || undefined,
    keep: front.keep === true,
    profile: typeof front.profile === "string" && /^[0-9a-f]{16}$/u.test(front.profile) ? front.profile : undefined,
  };
  const headStart = text.indexOf(headMarker);
  const rawStart = text.indexOf(transcriptMarker);
  let headText = "";
  if (headStart >= 0 && rawStart > headStart) {
    headText = text.slice(headStart + headMarker.length, rawStart).trim().replace(/\n---$/u, "").trim();
  }
  const entries: TranscriptEntry[] = [];
  if (rawStart >= 0) {
    const day = new Date(start);
    day.setHours(0, 0, 0, 0);
    let base = day.getTime();
    let previous = start - 60_000;
    for (const line of text.slice(rawStart).split(/\r?\n/u)) {
      const match = /^- (\d{2}):(\d{2}):(\d{2}) (?:\[!\]|\*\*(.+?):\*\* (.*))/u.exec(line);
      if (!match) continue;
      let at = base + ((+match[1] * 60 + +match[2]) * 60 + +match[3]) * 1000;
      // Lines are sorted; a smaller clock time means the call went past midnight.
      while (at < previous - 12 * 3600_000) { base += 86_400_000; at += 86_400_000; }
      previous = at;
      entries.push(match[4] === undefined ? { at, marker: true } : { at, speaker: unescapeInline(match[4]), text: unescapeInline(match[5]) });
    }
  }
  return { meta, entries, headText, applied: parseSegments(text) };
}

export type RetentionFile = { name: string; start: number; keep: boolean; recording: boolean };
export type TrashFile = { name: string; trashedAt: number };
export const retentionChoices = [7, 30, 90, 365, 0] as const;
export const trashGraceDays = 7;
/** M3: how long section audio may be kept; 0 = not at all (default). More than 7 days needs an explicit confirmation. */
export const audioRetentionChoices = [0, 7, 30, 90, 365] as const;

/**
 * Which files go to the trash and which leave it for good. `days` 0 keeps everything.
 * Kept files and running recordings are never touched; the trash waits `trashGraceDays` before deleting.
 */
export function retentionPlan(files: RetentionFile[], trash: TrashFile[], days: number, now: number) {
  const day = 86_400_000;
  const toTrash = days > 0
    ? files.filter((file) => !file.keep && !file.recording && file.start + days * day <= now).map((file) => file.name)
    : [];
  const expiringSoon = days > 0
    ? files.filter((file) => !file.keep && !file.recording && file.start + days * day > now && file.start + (days - 1) * day <= now)
      .map((file) => file.name)
    : [];
  const toPurge = trash.filter((file) => file.trashedAt + trashGraceDays * day <= now).map((file) => file.name);
  return { toTrash, toPurge, expiringSoon };
}
