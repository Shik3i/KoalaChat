import { t } from "./i18n";

export const pollStartType = "org.matrix.msc3381.poll.start";
export const pollResponseType = "org.matrix.msc3381.poll.response";
export const pollEndType = "org.matrix.msc3381.poll.end";

export type PollOption = {
  id: string;
  text: string;
  votes: number;
  votedByMe: boolean;
};

export type PollInfo = {
  question: string;
  options: PollOption[];
  totalVotes: number;
  closed: boolean;
  canClose: boolean;
};

export function buildPollStartContent(question: string, rawOptions: readonly string[]): Record<string, unknown> {
  const cleanQuestion = question.trim();
  const options = rawOptions.map((o) => o.trim()).filter(Boolean).slice(0, 8);
  const answers = options.map((text, idx) => ({ id: `opt-${idx + 1}`, "m.text": text }));
  const fallback = `📊 ${cleanQuestion}\n` + options.map((opt, idx) => `${idx + 1}. ${opt}`).join("\n");
  return {
    "org.matrix.msc3381.poll.start": {
      question: { "m.text": cleanQuestion },
      kind: "org.matrix.msc3381.poll.disclosed",
      max_selections: 1,
      answers,
    },
    "org.matrix.msc1767.text": fallback,
    body: fallback,
  };
}

export function buildPollResponseContent(pollId: string, optionId: string): Record<string, unknown> {
  return {
    "m.relates_to": { rel_type: "m.reference", event_id: pollId },
    "org.matrix.msc3381.poll.response": { answers: [optionId] },
  };
}

export function buildPollEndContent(pollId: string): Record<string, unknown> {
  const text = t("timeline.pollEndedText");
  return {
    "m.relates_to": { rel_type: "m.reference", event_id: pollId },
    "org.matrix.msc3381.poll.end": {},
    "org.matrix.msc1767.text": text,
    body: text,
  };
}

export type RawPollRelationEvent = {
  type: string;
  sender: string;
  timestamp: number;
  content: Record<string, unknown>;
};

export function aggregatePoll(
  startContent: Record<string, unknown>,
  startSender: string,
  related: readonly RawPollRelationEvent[],
  selfId: string,
  canModerate: boolean | ((userId: string) => boolean),
): PollInfo | undefined {
  const mayModerate = typeof canModerate === "function" ? canModerate : () => canModerate;
  const startBlock = (startContent[pollStartType] ?? startContent["m.poll.start"]) as {
    question?: { "m.text"?: unknown; body?: unknown };
    answers?: Array<{ id?: unknown; "m.text"?: unknown }>;
  } | undefined;
  if (!startBlock || !Array.isArray(startBlock.answers)) return undefined;
  const qRaw = startBlock.question?.["m.text"] ?? startBlock.question?.body;
  const question = typeof qRaw === "string" && qRaw.trim() ? qRaw.trim() : t("timeline.pollFallback");
  const answers = startBlock.answers
    .filter((a) => typeof a?.id === "string" && typeof a?.["m.text"] === "string")
    .map((a) => ({ id: a.id as string, text: a["m.text"] as string }));
  if (!answers.length) return undefined;

  const validIds = new Set(answers.map((a) => a.id));
  const sorted = related.slice().sort((a, b) => a.timestamp - b.timestamp);
  let closed = false;
  const votesByUser = new Map<string, string>();
  for (const item of sorted) {
    if (item.type === pollEndType && (item.sender === startSender || mayModerate(item.sender))) {
      closed = true;
      continue;
    }
    if (!closed && item.type === pollResponseType) {
      const resp = item.content[pollResponseType] as { answers?: unknown } | undefined;
      const chosen = Array.isArray(resp?.answers)
        ? resp.answers.find((id): id is string => typeof id === "string" && validIds.has(id))
        : undefined;
      if (chosen) votesByUser.set(item.sender, chosen);
    }
  }
  const counts = new Map<string, number>();
  for (const choice of votesByUser.values()) counts.set(choice, (counts.get(choice) ?? 0) + 1);
  const myChoice = votesByUser.get(selfId);
  return {
    question,
    options: answers.map((a) => ({
      id: a.id,
      text: a.text,
      votes: counts.get(a.id) ?? 0,
      votedByMe: myChoice === a.id,
    })),
    totalVotes: votesByUser.size,
    closed,
    canClose: !closed && (startSender === selfId || mayModerate(selfId)),
  };
}
