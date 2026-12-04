import type { Conversation, Message } from "./connector";
import { t } from "./i18n";
import { questionTerms, type RoomTranscriptLine } from "./llm";
import type { LlmController } from "./llm-ui";
import type { IndexedDoc, SearchIndex } from "./search-index";
import { clusterByRelativeSimilarity, cosineInt8, type SemanticIndex } from "./semantic-index";

/**
 * Local helpers around the composer, all built on the chat's own vectors (see semantic-index.ts):
 *
 * - "similar": how the owner answered messages that were very similar to the latest incoming one,
 * - "suggest": two short drafts (accept / decline) from a local model within 1.5 s, otherwise nothing,
 * - "answered": while the owner types a question, points to a matching earlier question and its answer,
 * - "digest": groups unread messages by topic when a chat is opened.
 *
 * Every helper is off unless the owner enabled local meaning search for the chat; each can be switched
 * per chat in the AI panel. Nothing is sent: chips only fill the draft.
 */

export type SmartComposeDeps = {
  semantic: () => SemanticIndex | undefined;
  searchIndex: () => SearchIndex;
  llm: () => LlmController;
  selected: () => Conversation | undefined;
  /** The owner's Matrix ID for an account (undefined = primary account). */
  ownAccount: (accountId?: string) => string;
  transcript: (room: Conversation) => RoomTranscriptLine[];
  insert: (text: string) => void;
  jump: (roomId: string, accountId: string | undefined, eventId: string) => void;
  formatTime: (timestamp: number) => string;
  draftText: () => string;
};

const quickBudgetMs = 1_500;
const requestPattern = /\?|\b(?:kannst|könntest|hast du|willst|magst|lust|kommst|bist du|machst du|wollen wir|sollen wir|can you|could you|do you|would you|are you|will you|shall we)\b/iu;

/** The latest message from someone else that still invites an answer. */
export function latestIncoming(messages: readonly Message[], own: string, now = Date.now()): Message | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.sender === own) return undefined;
    if (!message.missingKeys && message.body.trim() && now - message.timestamp < 7 * 86_400_000) return message;
  }
  return undefined;
}

/** The owner's first reply after `doc` in the same chat, within six hours. */
export function ownReplyAfter(docs: readonly IndexedDoc[], doc: IndexedDoc, own: string): IndexedDoc | undefined {
  return docs
    .filter((item) => item.timestamp > doc.timestamp && item.timestamp - doc.timestamp < 6 * 3_600_000)
    .sort((a, b) => a.timestamp - b.timestamp)
    .find((item) => item.sender === own && item.body.trim() && !item.untrusted);
}

/** The first answer from someone other than the asker, within a day. */
export function answerAfter(docs: readonly IndexedDoc[], question: IndexedDoc): IndexedDoc | undefined {
  return docs
    .filter((item) => item.timestamp > question.timestamp && item.timestamp - question.timestamp < 86_400_000)
    .sort((a, b) => a.timestamp - b.timestamp)
    .find((item) => item.sender !== question.sender && item.body.trim() && !item.untrusted);
}

/** "release · freitag": the two most frequent content words of a group. */
export function topicLabel(texts: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const text of texts) for (const term of new Set(questionTerms(text))) counts.set(term, (counts.get(term) ?? 0) + 1);
  return Array.from(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([term]) => term).join(" · ");
}

export function createSmartCompose(deps: SmartComposeDeps) {
  const strip = () => document.getElementById("smart-strip")!;
  const digestHost = () => document.getElementById("topic-digest")!;
  const similarCache = new Map<string, string[]>();
  const quickCache = new Map<string, { yes: string; no: string } | null>();
  const quickPending = new Set<string>();
  let answered: { question: IndexedDoc; answer?: IndexedDoc } | undefined;
  let answeredTimer: ReturnType<typeof setTimeout> | undefined;
  let answeredFor = "";
  let focused = false;
  let generation = 0;

  const short = (text: string, max = 140) => {
    const clean = text.replace(/\s+/gu, " ").trim();
    return clean.length > max ? `${clean.slice(0, max)}…` : clean;
  };

  function chip(label: string, text: string, kind: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `smart-chip ${kind}`;
    button.textContent = label;
    button.title = text;
    // mousedown keeps the composer focused, so the strip does not vanish before the click lands.
    button.onmousedown = (event) => event.preventDefault();
    button.onclick = () => deps.insert(text);
    return button;
  }

  function render() {
    const room = deps.selected();
    const host = strip();
    const draft = deps.draftText().trim();
    const rows: HTMLElement[] = [];
    if (room && focused && !draft) {
      const own = deps.ownAccount(room.accountId);
      const incoming = latestIncoming(room.messages, own);
      const similar = incoming ? similarCache.get(incoming.id) ?? [] : [];
      const quick = incoming ? quickCache.get(incoming.id) : undefined;
      if (similar.length || quick) {
        const row = document.createElement("div");
        row.className = "smart-row";
        const label = document.createElement("span");
        label.className = "smart-label";
        label.textContent = quick ? t("smart.suggestLabel") : t("smart.similarLabel");
        row.append(label);
        if (quick) row.append(chip(`👍 ${quick.yes}`, quick.yes, "yes"), chip(`👎 ${quick.no}`, quick.no, "no"));
        for (const text of similar) row.append(chip(short(text, 60), text, "similar"));
        rows.push(row);
      }
    }
    if (room && answered && draft) {
      const row = document.createElement("div");
      row.className = "smart-row smart-answered";
      const text = document.createElement("span");
      text.textContent = answered.answer
        ? t("smart.answeredWith", { time: deps.formatTime(answered.question.timestamp), who: answered.answer.senderName || answered.answer.sender, answer: short(answered.answer.body, 90) })
        : t("smart.askedBefore", { time: deps.formatTime(answered.question.timestamp), who: answered.question.senderName || answered.question.sender });
      const target = answered.answer ?? answered.question;
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "smart-chip";
      jump.textContent = t("smart.jump");
      jump.onmousedown = (event) => event.preventDefault();
      jump.onclick = () => deps.jump(target.roomId, target.accountId, target.eventId);
      row.append(text, jump);
      rows.push(row);
    }
    host.replaceChildren(...rows);
    host.hidden = !rows.length;
  }

  async function prepare() {
    const room = deps.selected();
    const semantic = deps.semantic();
    if (!room || !semantic) return;
    const own = deps.ownAccount(room.accountId);
    const incoming = latestIncoming(room.messages, own);
    if (!incoming) return;
    const run = generation;
    if (semantic.featureEnabled(room.id, room.accountId, "similar") && !similarCache.has(incoming.id)) {
      const vector = semantic.vectorFor(room.id, incoming.id, room.accountId);
      if (vector) {
        const index = deps.searchIndex();
        const replies: string[] = [];
        for (const hit of semantic.nearest(vector, { exclude: new Set([incoming.id]), zMin: 2.5, limit: 6 })) {
          const doc = index.getDoc(hit.roomId, hit.eventId, hit.accountId);
          const hitOwner = deps.ownAccount(hit.accountId);
          if (!doc || doc.untrusted || doc.sender === hitOwner) continue;
          const reply = ownReplyAfter(index.roomDocs(hit.roomId, hit.accountId), doc, hitOwner);
          if (reply && !replies.includes(reply.body.trim())) replies.push(reply.body.trim());
          if (replies.length >= 2) break;
        }
        similarCache.set(incoming.id, replies);
      }
    }
    if (semantic.featureEnabled(room.id, room.accountId, "suggest") && requestPattern.test(incoming.body) &&
        !quickCache.has(incoming.id) && !quickPending.has(incoming.id)) {
      quickPending.add(incoming.id);
      const result = await deps.llm().quickReplies({ roomId: room.id, transcript: deps.transcript(room), budgetMs: quickBudgetMs }).catch(() => undefined);
      quickPending.delete(incoming.id);
      quickCache.set(incoming.id, result ?? null);
    }
    if (run === generation) render();
  }

  function checkAnswered() {
    clearTimeout(answeredTimer);
    const room = deps.selected();
    const semantic = deps.semantic();
    const draft = deps.draftText().trim();
    if (!room || !semantic?.featureEnabled(room.id, room.accountId, "answered") || draft.length < 12 || !draft.includes("?")) {
      if (answered) {
        answered = undefined;
        render();
      }
      return;
    }
    if (draft === answeredFor) return;
    answeredTimer = setTimeout(async () => {
      answeredFor = draft;
      const run = generation;
      const query = await semantic.embedQuery(draft).catch(() => undefined);
      if (run !== generation || deps.draftText().trim() !== draft) return;
      const index = deps.searchIndex();
      const top = query ? semantic.nearest(query, { roomId: room.id, accountId: room.accountId, zMin: 2.5, limit: 1 })[0] : undefined;
      const question = top && Date.now() - top.timestamp > 10 * 60_000 ? index.getDoc(top.roomId, top.eventId, top.accountId) : undefined;
      answered = question && !question.untrusted
        ? { question, answer: answerAfter(index.roomDocs(question.roomId, question.accountId), question) }
        : undefined;
      render();
    }, 600);
  }

  /** Shows a topic overview when a chat opens with at least six unread messages. */
  function showDigest(room: Conversation, unread: number) {
    const host = digestHost();
    const semantic = deps.semantic();
    host.hidden = true;
    if (!semantic?.featureEnabled(room.id, room.accountId, "digest") || unread < 6) return;
    const own = deps.ownAccount(room.accountId);
    const items = room.messages.slice(-Math.min(unread, 80))
      .filter((message) => message.sender !== own && !message.missingKeys && message.body.trim())
      .flatMap((message) => {
        const vector = semantic.vectorFor(room.id, message.id, room.accountId);
        return vector ? [{ message, vector }] : [];
      });
    if (items.length < 6) return;
    const groups = clusterByRelativeSimilarity(items, (a, b) => cosineInt8(a.vector, b.vector), 1.5);
    const topics = groups.filter((group) => group.length >= 2).slice(0, 4);
    const rest = items.length - topics.reduce((sum, group) => sum + group.length, 0);
    if (!topics.length) return;
    const title = document.createElement("span");
    title.className = "topic-digest-title";
    title.textContent = t("smart.digestTitle", { count: items.length });
    const chips = topics.map((group) => {
      const first = group.reduce((a, b) => (a.message.timestamp <= b.message.timestamp ? a : b)).message;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "smart-chip";
      button.textContent = `${topicLabel(group.map((item) => item.message.body)) || t("smart.digestUntitled")} (${group.length})`;
      button.onclick = () => deps.jump(room.id, room.accountId, first.id);
      return button;
    });
    const other = document.createElement("span");
    other.className = "smart-label";
    other.textContent = rest > 0 ? t("smart.digestOther", { count: rest }) : "";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "icon-button topic-digest-close";
    close.dataset.icon = "check";
    close.setAttribute("aria-label", t("smart.digestDismiss"));
    close.title = t("smart.digestDismiss");
    close.onclick = () => { host.hidden = true; };
    host.replaceChildren(title, ...chips, other, close);
    host.hidden = false;
  }

  return {
    focus(value: boolean) {
      focused = value;
      if (value) void prepare();
      render();
    },
    /** Call when the draft text changes. */
    draftChanged() {
      checkAnswered();
      render();
    },
    /** Call when messages of the open chat changed (new incoming message, vectors arrived). */
    messagesChanged() {
      if (focused) void prepare();
    },
    roomChanged(room: Conversation | undefined, unread: number) {
      generation++;
      answered = undefined;
      answeredFor = "";
      clearTimeout(answeredTimer);
      strip().hidden = true;
      digestHost().hidden = true;
      if (room) showDigest(room, unread);
    },
    reset() {
      generation++;
      similarCache.clear();
      quickCache.clear();
      answered = undefined;
      strip().hidden = true;
      digestHost().hidden = true;
    },
  };
}

export type SmartCompose = ReturnType<typeof createSmartCompose>;
