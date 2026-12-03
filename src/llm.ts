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
  /** Share answers in the room automatically (otherwise they stay local until shared). */
  enabled: boolean;
  profileId: string;
  cooldownSec: number;
  /** Endpoint origin the owner allowed to receive this room's decrypted messages. */
  consentOrigin?: string;
};

export type LlmVaultData = {
  activeProfileId?: string;
  activeThreadId?: string;
  threads: LlmThread[];
  hostRooms: Record<string, RoomAiHostConfig>;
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
        hostRooms[roomId] = {
          enabled: c.enabled === true,
          profileId: c.profileId,
          cooldownSec: typeof c.cooldownSec === "number" && c.cooldownSec >= 2 ? Math.min(60, Math.round(c.cooldownSec)) : 5,
          ...(typeof c.consentOrigin === "string" && /^https?:\/\/[^/]+$/u.test(c.consentOrigin) ? { consentOrigin: c.consentOrigin } : {}),
        };
      }
    }
    return {
      activeProfileId: typeof parsed.activeProfileId === "string" ? parsed.activeProfileId : undefined,
      activeThreadId: typeof parsed.activeThreadId === "string" ? parsed.activeThreadId : undefined,
      threads,
      hostRooms,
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
  const match = /^(?:@(?:ki|ai)\b:?|\/(?:ki|ai)\b)\s*([\s\S]+)$/iu.exec(text.trim());
  const question = match?.[1].trim();
  return question ? question.slice(0, 4_000) : undefined;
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
  maxMessages?: number;
  maxChars?: number;
  totalChars?: number;
}): Array<{ role: "system" | "user"; content: string }> {
  const { maxMessages = 20, maxChars = 600, totalChars = 12_000 } = input;
  const escape = (value: string) => JSON.stringify(value).replace(/</gu, "\\u003c");
  const lines: string[] = [];
  let used = 0;
  for (const line of input.transcript.slice(-maxMessages).reverse()) {
    const text = line.text.replace(/\s+/gu, " ").trim().slice(0, maxChars);
    if (!text) continue;
    const encoded = `{"time":${escape(line.time)},"from":${escape(line.own ? t("ai.roomYou") : line.from.slice(0, 80))},"text":${escape(text)}}`;
    if (used + encoded.length > totalChars) break;
    used += encoded.length;
    lines.unshift(encoded);
  }
  const system = [input.systemPrompt?.trim(), t("ai.roomAssistantSystemPrompt")].filter(Boolean).join("\n\n");
  const user = [
    t("ai.roomAssistantRoom", { room: escape(input.roomName.slice(0, 120)) }),
    "<room_transcript>",
    ...lines,
    "</room_transcript>",
    "",
    t("ai.roomAssistantQuestion"),
    input.question.trim(),
  ].join("\n");
  return [{ role: "system", content: system }, { role: "user", content: user }];
}
