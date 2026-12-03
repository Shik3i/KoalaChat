export type InboxItem = {
  id: string;
  sender: string;
  timestamp: number;
  kind: "mention" | "thread" | "missedCall";
  body?: string;
  threadRootId?: string;
  expiresAt?: number;
};

type InboxEvent = {
  id: string;
  type: string;
  sender: string;
  timestamp: number;
  content: Record<string, unknown>;
  threadRootId?: string;
  encrypted: boolean;
};

export function collectInbox(
  events: readonly InboxEvent[],
  account: string,
  isRead: (event: InboxEvent) => boolean,
  now = Date.now(),
): InboxItem[] {
  const calls = new Map<string, { answered: boolean; declined: boolean; endedBy: Set<string> }>();
  for (const event of events) {
    const callId = event.content.call_id;
    if (!event.encrypted || typeof callId !== "string" ||
        !["m.call.answer", "m.call.reject", "m.call.hangup"].includes(event.type)) continue;
    const outcome = calls.get(callId) ?? { answered: false, declined: false, endedBy: new Set<string>() };
    if (event.sender === account && event.type === "m.call.answer") outcome.answered = true;
    if (event.sender === account && (event.type === "m.call.reject" || event.type === "m.call.hangup")) outcome.declined = true;
    if (event.type === "m.call.hangup") outcome.endedBy.add(event.sender);
    calls.set(callId, outcome);
  }

  const items = new Map<string, InboxItem>();
  for (const event of events.toReversed()) {
    if (event.sender === account || !event.sender) continue;
    const base = { id: event.id, sender: event.sender, timestamp: event.timestamp };
    if (event.type === "m.call.invite" && event.encrypted && typeof event.content.call_id === "string") {
      const outcome = calls.get(event.content.call_id);
      if (outcome?.endedBy.has(event.sender) && !outcome.answered && !outcome.declined) {
        const key = "call:" + event.content.call_id;
        if (!items.has(key)) items.set(key, { ...base, kind: "missedCall" });
      }
    } else if (event.type === "m.room.message") {
      const mentions = event.content["m.mentions"] as { user_ids?: unknown } | undefined;
      const mentioned = Array.isArray(mentions?.user_ids) && mentions.user_ids.includes(account);
      const expiry = event.content["im.koalachat.expires_at"];
      if ((!mentioned && !event.threadRootId) || (typeof expiry === "number" && expiry <= now) || isRead(event)) continue;
      const body = typeof event.content.body === "string" ? event.content.body.slice(0, 240) : undefined;
      const expiresAt = typeof expiry === "number" ? expiry : undefined;
      if (mentioned) items.set(event.id, { ...base, body, kind: "mention", threadRootId: event.threadRootId, expiresAt });
      else if (event.threadRootId && !items.has("thread:" + event.threadRootId)) {
        items.set("thread:" + event.threadRootId, { ...base, body, kind: "thread", threadRootId: event.threadRootId, expiresAt });
      }
    }
    if (items.size >= 100) break;
  }
  return [...items.values()];
}
