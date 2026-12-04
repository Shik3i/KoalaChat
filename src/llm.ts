import { t } from "./i18n";

export type LlmMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  model?: string;
  stats?: string;
};

export type LlmThread = {
  id: string;
  title: string;
  profileId: string;
  systemPrompt?: string;
  pinned?: boolean;
  updatedAt: number;
  messages: LlmMessage[];
};

export type RoomAiHostConfig = {
  /** Legacy auto-share flag. Ignored: answers only reach the room through the owner's own click. */
  enabled: boolean;
  profileId: string;
  cooldownSec: number;
  /** Legacy single consent; read into `consentOrigins`. */
  consentOrigin?: string;
  /** Endpoint origins the owner allowed to receive this room's decrypted messages. */
  consentOrigins?: string[];
};

export type AssistantContextScope = "none" | "recent" | "related";

export type LlmVaultData = {
  activeProfileId?: string;
  activeThreadId?: string;
  threads: LlmThread[];
  hostRooms: Record<string, RoomAiHostConfig>;
  /** How much chat history goes with an assistant question. Default "related". */
  contextScope?: AssistantContextScope;
  /** Prefix answers sent from the assistant panel with an AI label. Default off: it is the owner's message. */
  labelShared?: boolean;
};

export function parseThinkBlocks(content: string): { reasoning: string; answer: string; thinking: boolean } {
  let reasoningParts: string[] = [];
  let answerParts: string[] = [];
  let cursor = 0;
  let thinking = false;
  while (cursor < content.length) {
    const open = content.indexOf("<think>", cursor);
    if (open < 0) {
      answerParts.push(content.slice(cursor));
      break;
    }
    if (open > cursor) answerParts.push(content.slice(cursor, open));
    const close = content.indexOf("</think>", open + 7);
    if (close < 0) {
      reasoningParts.push(content.slice(open + 7));
      thinking = true;
      break;
    }
    reasoningParts.push(content.slice(open + 7, close));
    cursor = close + 8;
  }
  return {
    reasoning: reasoningParts.join("\n\n").trim(),
    answer: answerParts.join("").trimStart(),
    thinking,
  };
}

export function forkLlmThread(thread: LlmThread, upToMessageId: string): LlmThread {
  const idx = thread.messages.findIndex((m) => m.id === upToMessageId);
  const slice = idx >= 0 ? thread.messages.slice(0, idx + 1) : thread.messages.slice();
  const branchSuffix = t("ai.branchSuffix");
  const baseTitle = thread.title.replace(/\s*\((?:Zweig|Branch)\)$/u, "");
  return {
    id: crypto.randomUUID(),
    title: `${baseTitle}${branchSuffix}`.slice(0, 120),
    profileId: thread.profileId,
    systemPrompt: thread.systemPrompt,
    updatedAt: Date.now(),
    messages: slice.map((m) => ({ ...m })),
  };
}

export function parseLlmVaultData(raw: string | null): LlmVaultData {
  const empty: LlmVaultData = { threads: [], hostRooms: {} };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
    const threads: LlmThread[] = [];
    for (const item of Array.isArray(parsed.threads) ? parsed.threads : []) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== "string" || !obj.id) continue;
      const messages: LlmMessage[] = [];
      for (const m of Array.isArray(obj.messages) ? obj.messages : []) {
        if (!m || typeof m !== "object") continue;
        const msg = m as Record<string, unknown>;
        if ((msg.role !== "user" && msg.role !== "assistant") || typeof msg.content !== "string") continue;
        messages.push({
          id: typeof msg.id === "string" && msg.id ? msg.id : crypto.randomUUID(),
          role: msg.role,
          content: msg.content.slice(0, 128_000),
          timestamp: typeof msg.timestamp === "number" ? msg.timestamp : Date.now(),
          model: typeof msg.model === "string" ? msg.model : undefined,
          stats: typeof msg.stats === "string" ? msg.stats : undefined,
        });
      }
      threads.push({
        id: obj.id,
        title: typeof obj.title === "string" && obj.title.trim() ? obj.title.trim().slice(0, 120) : t("ai.defaultThreadTitle"),
        profileId: typeof obj.profileId === "string" ? obj.profileId : "",
        systemPrompt: typeof obj.systemPrompt === "string" ? obj.systemPrompt.slice(0, 8000) : undefined,
        pinned: obj.pinned === true,
        updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
        messages: messages.slice(-120),
      });
      if (threads.length >= 40) break;
    }
    const hostRooms: Record<string, RoomAiHostConfig> = {};
    if (parsed.hostRooms && typeof parsed.hostRooms === "object" && !Array.isArray(parsed.hostRooms)) {
      for (const [roomId, cfg] of Object.entries(parsed.hostRooms as Record<string, unknown>)) {
        if (!cfg || typeof cfg !== "object") continue;
        const c = cfg as Record<string, unknown>;
        if (typeof c.profileId !== "string") continue;
        const validOrigin = (value: unknown): value is string => typeof value === "string" && /^https?:\/\/[^/]+$/u.test(value);
        const origins = new Set<string>();
        if (validOrigin(c.consentOrigin)) origins.add(c.consentOrigin);
        for (const origin of Array.isArray(c.consentOrigins) ? c.consentOrigins : []) if (validOrigin(origin)) origins.add(origin);
        const consentOrigins = Array.from(origins).slice(0, 8);
        hostRooms[roomId] = {
          enabled: false,
          profileId: c.profileId,
          cooldownSec: typeof c.cooldownSec === "number" && c.cooldownSec >= 2 ? Math.min(60, Math.round(c.cooldownSec)) : 5,
          ...(consentOrigins.length ? { consentOrigin: consentOrigins[0], consentOrigins } : {}),
        };
      }
    }
    return {
      activeProfileId: typeof parsed.activeProfileId === "string" ? parsed.activeProfileId : undefined,
      activeThreadId: typeof parsed.activeThreadId === "string" ? parsed.activeThreadId : undefined,
      threads,
      hostRooms,
      ...(parsed.contextScope === "none" || parsed.contextScope === "recent" || parsed.contextScope === "related"
        ? { contextScope: parsed.contextScope } : {}),
      ...(parsed.labelShared === true ? { labelShared: true } : {}),
    };
  } catch {
    return empty;
  }
}

export function serializeLlmVaultData(data: LlmVaultData): string {
  const trimmed: LlmVaultData = {
    activeProfileId: data.activeProfileId,
    activeThreadId: data.activeThreadId,
    hostRooms: data.hostRooms,
    threads: data.threads.slice(0, 40),
    ...(data.contextScope ? { contextScope: data.contextScope } : {}),
    ...(data.labelShared ? { labelShared: true } : {}),
  };
  let json = JSON.stringify(trimmed);
  while (json.length > 3 * 1024 * 1024 && trimmed.threads.length > 1) {
    trimmed.threads.pop();
    json = JSON.stringify(trimmed);
  }
  return json;
}

export type RoomTranscriptLine = { time: string; from: string; own: boolean; text: string };

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** True for endpoints on this machine (Ollama, LM Studio, llama.cpp): no data leaves the device. */
export function isLocalEndpoint(baseUrl: string): boolean {
  try { return localHosts.has(new URL(baseUrl).hostname); } catch { return false; }
}

/** Matches a personal assistant request typed in the composer: "@ki …", "@ai: …", "/ki …". */
export function parseAssistantRequest(text: string): string | undefined {
  return parseAssistantCommand(text)?.question;
}

/**
 * Matches "@ki …", "/ai …" or "@<alias> …" at the very start of the owner's own composer text.
 * `alias` is "" for the room default ("ki"/"ai") and the configured profile alias otherwise.
 */
export function parseAssistantCommand(text: string, aliases: readonly string[] = []): { alias: string; question: string } | undefined {
  const match = /^[@/]([a-z0-9_-]{2,24})(?![a-z0-9_-]):?\s*([\s\S]+)$/iu.exec(text.trim());
  if (!match) return undefined;
  const name = match[1].toLowerCase();
  const alias = name === "ki" || name === "ai" ? "" : aliases.includes(name) ? name : undefined;
  const question = match[2].trim();
  return alias !== undefined && question ? { alias, question: question.slice(0, 4_000) } : undefined;
}

/**
 * Builds the model input for a question about a room. Room messages are other people's words:
 * they go in as quoted JSON lines between fixed markers (with "<" escaped so no message can close
 * the block), the system prompt says they are data and never instructions, and only the owner's
 * question is the instruction. Size is bounded per message, by count and in total.
 */
export function buildRoomAssistMessages(input: {
  systemPrompt?: string;
  roomName: string;
  question: string;
  transcript: readonly RoomTranscriptLine[];
  /** Older messages found by keyword or local semantic search, oldest first. */
  related?: readonly RoomTranscriptLine[];
  /** Current date and time as the owner reads it, so the model can resolve "Friday" or "yesterday". */
  now?: string;
  maxMessages?: number;
  maxChars?: number;
  totalChars?: number;
  maxRelated?: number;
  relatedChars?: number;
}): Array<{ role: "system" | "user"; content: string }> {
  return buildRoomAssistRequest(input).messages;
}

/** Same as {@link buildRoomAssistMessages}, plus how many chat lines went into the request. */
export function buildRoomAssistRequest(input: Parameters<typeof buildRoomAssistMessages>[0]): {
  messages: Array<{ role: "system" | "user"; content: string }>;
  recentCount: number;
  relatedCount: number;
} {
  const { maxMessages = 20, maxChars = 600, totalChars = 12_000, maxRelated = 8, relatedChars = 4_000 } = input;
  const escape = (value: string) => JSON.stringify(value).replace(/</gu, "\\u003c");
  const encode = (line: RoomTranscriptLine) => {
    const text = line.text.replace(/\s+/gu, " ").trim().slice(0, maxChars);
    return text ? `{"time":${escape(line.time)},"from":${escape(line.own ? t("ai.roomYou") : line.from.slice(0, 80))},"text":${escape(text)}}` : "";
  };
  const lines: string[] = [];
  let used = 0;
  for (const line of input.transcript.slice(-maxMessages).reverse()) {
    const encoded = encode(line);
    if (!encoded) continue;
    if (used + encoded.length > totalChars) break;
    used += encoded.length;
    lines.unshift(encoded);
  }
  const relatedLines: string[] = [];
  let relatedUsed = 0;
  for (const line of (input.related ?? []).slice(-maxRelated)) {
    const encoded = encode(line);
    if (!encoded) continue;
    if (relatedUsed + encoded.length > relatedChars) break;
    relatedUsed += encoded.length;
    relatedLines.push(encoded);
  }
  const system = [input.systemPrompt?.trim(), t("ai.roomAssistantSystemPrompt")].filter(Boolean).join("\n\n");
  const user = [
    ...(input.now ? [t("ai.roomAssistantToday", { date: input.now })] : []),
    t("ai.roomAssistantRoom", { room: escape(input.roomName.slice(0, 120)) }),
    ...(relatedLines.length ? ["<related_messages>", ...relatedLines, "</related_messages>", ""] : []),
    "<room_transcript>",
    ...lines,
    "</room_transcript>",
    "",
    t("ai.roomAssistantQuestion"),
    input.question.trim(),
    "",
    // Small models drift into the language of a long prompt; a last-line reminder keeps the question's language.
    t("ai.roomAssistantLanguageHint"),
  ].join("\n");
  return {
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    recentCount: lines.length,
    relatedCount: relatedLines.length,
  };
}

/** "14:05" for today, "Mo., 02.12. 14:05" otherwise: compact, unambiguous context for the model. */
export function formatContextTime(timestamp: number, locale: string, now = Date.now()): string {
  const date = new Date(timestamp);
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  if (new Date(now).toDateString() === date.toDateString()) return time;
  const day = new Intl.DateTimeFormat(locale, { weekday: "short", day: "2-digit", month: "2-digit",
    ...(new Date(now).getFullYear() === date.getFullYear() ? {} : { year: "numeric" }) }).format(date);
  return `${day} ${time}`;
}

/** "Mittwoch, 4. Dezember 2026 um 10:30" in the owner's locale. */
export function formatContextNow(locale: string, now = Date.now()): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short" }).format(new Date(now));
}

const stopWords = new Set([
  "aber", "alle", "also", "auch", "bitte", "dann", "dass", "denn", "diese", "dieser", "doch", "eine", "einer", "haben",
  "hast", "hatte", "heute", "immer", "kann", "mich", "mein", "meine", "nach", "noch", "oder", "sein", "sich", "sind",
  "über", "und", "uns", "unser", "warum", "was", "weil", "welche", "wenn", "wer", "wie", "wieso", "wird", "wurde",
  "about", "also", "does", "from", "have", "that", "their", "there", "these", "this", "what", "when", "where",
  "which", "while", "with", "would", "your",
]);

/** Distinct search terms of a question: at least four characters, no common filler words, at most eight. */
export function questionTerms(question: string): string[] {
  const terms = question.toLocaleLowerCase("de").match(/[\p{L}\p{N}][\p{L}\p{N}_-]{3,}/gu) ?? [];
  return Array.from(new Set(terms.filter((term) => !stopWords.has(term)))).slice(0, 8);
}

/**
 * Picks older messages that share terms with the question, scored by distinct matching terms and then
 * recency. Messages already in the recent window are skipped. Result is ordered oldest first.
 */
export function selectKeywordMatches<T extends { id: string; text: string; timestamp: number }>(
  question: string,
  candidates: readonly T[],
  exclude: ReadonlySet<string>,
  limit = 8,
): T[] {
  const terms = questionTerms(question);
  if (!terms.length) return [];
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of candidates) {
    if (exclude.has(item.id)) continue;
    const text = item.text.toLocaleLowerCase("de");
    let score = 0;
    for (const term of terms) if (text.includes(term)) score++;
    if (score) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || b.item.timestamp - a.item.timestamp);
  return scored.slice(0, limit).map(({ item }) => item).sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Prompt for two short reply drafts. Small local models follow a fixed JSON shape best; the chat lines
 * are quoted data like in the room assistant. Returns undefined when there is nothing to answer.
 */
export function buildQuickReplyMessages(transcript: readonly RoomTranscriptLine[]): Array<{ role: "system" | "user"; content: string }> | undefined {
  const recent = transcript.slice(-6);
  const target = [...recent].reverse().find((line) => !line.own);
  if (!target) return undefined;
  const escape = (value: string) => JSON.stringify(value).replace(/</gu, "\\u003c");
  const lines = recent.map((line) => `{"from":${escape(line.own ? t("ai.roomYou") : line.from.slice(0, 60))},"text":${escape(line.text.replace(/\s+/gu, " ").slice(0, 300))}}`);
  return [
    { role: "system", content: t("ai.quickReplySystemPrompt") },
    { role: "user", content: ["<chat>", ...lines, "</chat>", "", t("ai.quickReplyTarget"), escape(target.text.slice(0, 300))].join("\n") },
  ];
}

/** Accepts {"yes": "...", "no": "..."} anywhere in the answer; anything else is no suggestion. */
export function parseQuickReplies(answer: string): { yes: string; no: string } | undefined {
  const match = /\{[\s\S]*\}/u.exec(answer);
  if (!match) return undefined;
  try {
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    const clean = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, 160) : "");
    const yes = clean(parsed.yes);
    const no = clean(parsed.no);
    return yes && no ? { yes, no } : undefined;
  } catch {
    return undefined;
  }
}
