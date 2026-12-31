import type { Conversation, Message } from "./connector";
import { t } from "./i18n";
import { detectTextIntents, quickEmojiSuggestions, quickRuleReplies, type IntentCandidate } from "./intent-chips";
import {
  buildDigestSummaryMessages,
  buildGhostCompletionMessages,
  buildRewriteMessages,
  questionTerms,
  sanitizeQuickOutput,
  type RewriteMode,
  type RoomTranscriptLine,
  type SmartReplyResult,
} from "./llm";
import type { LlmController } from "./llm-ui";
import type { IndexedDoc, SearchIndex } from "./search-index";
import { clusterByRelativeSimilarity, cosineInt8, type SemanticIndex } from "./semantic-index";

/**
 * Local composer helpers around the open chat:
 * - Instant rules (0 ms): quick emoji reactions, common replies, and intent chips (/todo, /poll, .ics).
 * - "similar": how the owner answered very similar messages earlier (from semantic-index.ts).
 * - "suggest": up to 3 situational drafts (+ optional emoji) from a local fast model via llm:quick
 *   (independent of semantic search being enabled!).
 * - "answered": while typing a question, points to a matching earlier question and its answer.
 * - "digest": groups unread messages by topic + optional local TL;DR bullet summary on click.
 * - Quick-rewrite & opt-in ghost-text completion via llm:quick.
 *
 * Nothing is ever sent automatically: chips only fill the draft or trigger an explicit user action.
 */

export type SmartComposeDeps = {
  semantic: () => SemanticIndex | undefined;
  searchIndex: () => SearchIndex;
  llm: () => LlmController;
  selected: () => Conversation | undefined;
  /** The owner's Matrix ID for an account (undefined = primary account). */
  ownAccount: (accountId?: string) => string;
  ignoredUsers?: (accountId?: string) => ReadonlySet<string>;
  transcript: (room: Conversation) => RoomTranscriptLine[];
  insert: (text: string) => void;
  replaceDraft?: (text: string) => void;
  react?: (room: Conversation, eventId: string, emoji: string) => Promise<void>;
  runIntent?: (room: Conversation, intent: IntentCandidate, message: Message) => void;
  jump: (roomId: string, accountId: string | undefined, eventId: string) => void;
  formatTime: (timestamp: number) => string;
  draftText: () => string;
  ghostTextEnabled?: () => boolean;
  suggestEnabled?: (room: Conversation) => boolean;
  /** Returns true when on laptop battery to avoid background pre-fetching. */
  isOnBattery?: () => boolean;
};

const quickBudgetMs = 2_500;
const failureCooldownMs = 30_000;
const prepareDebounceMs = 450;
const requestPattern = /\?|\b(?:kannst|könntest|hast du|willst|magst|lust|kommst|bist du|machst du|wollen wir|sollen wir|treffen|morgen|heute|später|sag bescheid|wann|wo|wie|warum|can you|could you|do you|would you|are you|will you|shall we|let'?s|when|where)\b/iu;

/** The latest message from someone else that still invites an answer. */
export function latestIncoming(
  messages: readonly Message[],
  own: string,
  now = Date.now(),
  options?: { unencryptedRoom?: boolean; ignoredUsers?: ReadonlySet<string> },
): Message | undefined {
  const ignored = options?.ignoredUsers;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.sender === own) return undefined;
    if (ignored?.has(message.sender)) continue;
    if (message.expiresAt !== undefined) continue;
    if (message.encrypted === false && !options?.unencryptedRoom) continue;
    if (!message.missingKeys && message.body.trim() && now - message.timestamp < 7 * 86_400_000) return message;
  }
  return undefined;
}

/**
 * The owner's reply to `doc`: prefers explicit `replyTo` / matching thread, falling back to the
 * next chronological own message within six hours (only in smaller windows for non-direct chats).
 */
export function ownReplyAfter(docs: readonly IndexedDoc[], doc: IndexedDoc, own: string): IndexedDoc | undefined {
  const candidates = docs
    .filter((item) => item.timestamp > doc.timestamp && item.sender === own && item.body.trim() && !item.untrusted)
    .sort((a, b) => a.timestamp - b.timestamp);
  const directReply = candidates.find((item) => item.replyTo === doc.eventId);
  if (directReply) return directReply;
  const threadRoot = doc.threadRootId ?? doc.eventId;
  const threadReply = candidates.find((item) => item.threadRootId === threadRoot);
  if (threadReply) return threadReply;
  return candidates.find((item) => item.timestamp - doc.timestamp < 6 * 3_600_000);
}

/** The first answer from someone other than the asker, preferring explicit replies/threads. */
export function answerAfter(docs: readonly IndexedDoc[], question: IndexedDoc): IndexedDoc | undefined {
  const candidates = docs
    .filter((item) => item.timestamp > question.timestamp && item.sender !== question.sender && item.body.trim() && !item.untrusted)
    .sort((a, b) => a.timestamp - b.timestamp);
  const directReply = candidates.find((item) => item.replyTo === question.eventId);
  if (directReply) return directReply;
  const threadRoot = question.threadRootId ?? question.eventId;
  const threadReply = candidates.find((item) => item.threadRootId === threadRoot);
  if (threadReply) return threadReply;
  return candidates.find((item) => item.timestamp - question.timestamp < 86_400_000);
}

/** "release · freitag": the two most frequent content words of a group. */
export function topicLabel(texts: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const text of texts) for (const term of new Set(questionTerms(text))) counts.set(term, (counts.get(term) ?? 0) + 1);
  return Array.from(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([term]) => term).join(" · ");
}

const aiStripOpenKey = "koalachat.composerAiOpen.v1";

function loadAiStripOpen(): boolean {
  try { return localStorage.getItem(aiStripOpenKey) === "1"; }
  catch { return false; }
}

function saveAiStripOpen(open: boolean): void {
  try {
    if (open) localStorage.setItem(aiStripOpenKey, "1");
    else localStorage.removeItem(aiStripOpenKey);
  } catch {}
}

export function createSmartCompose(deps: SmartComposeDeps) {
  const strip = () => document.getElementById("smart-strip")!;
  const digestHost = () => document.getElementById("topic-digest")!;
  const similarCache = new Map<string, string[]>();
  const smartCache = new Map<string, SmartReplyResult>();
  const failedAt = new Map<string, number>();
  const cacheLimit = 200;
  const setBounded = <V>(map: Map<string, V>, key: string, value: V) => {
    if (map.has(key)) map.delete(key);
    else if (map.size >= cacheLimit) map.delete(map.keys().next().value!);
    map.set(key, value);
  };
  const quickPending = new Set<string>();
  let answered: { question: IndexedDoc; answer?: IndexedDoc } | undefined;
  let answeredTimer: ReturnType<typeof setTimeout> | undefined;
  let prepareTimer: ReturnType<typeof setTimeout> | undefined;
  let ghostTimer: ReturnType<typeof setTimeout> | undefined;
  let answeredFor = "";
  let focused = false;
  let aiStripOpen = loadAiStripOpen();
  let generation = 0;

  const syncToggleButton = () => {
    const btn = document.getElementById("composer-ai-toggle");
    if (btn) btn.setAttribute("aria-expanded", String(aiStripOpen));
  };
  let rewriteResult: { text: string; mode: RewriteMode } | undefined;
  let rewriteBusy = false;
  let ghostSuffix = "";
  let ghostFor = "";
  let digestSummaryText = "";
  let digestSummaryBusy = false;

  const short = (text: string, max = 140) => {
    const clean = text.replace(/\s+/gu, " ").trim();
    return clean.length > max ? `${clean.slice(0, max)}…` : clean;
  };

  function chip(label: string, text: string, kind: string, onClick?: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `smart-chip ${kind}`;
    button.textContent = label;
    button.title = text;
    // mousedown keeps the composer focused, so the strip does not vanish before the click lands.
    button.onmousedown = (event) => event.preventDefault();
    button.onclick = onClick ?? (() => deps.insert(text));
    return button;
  }

  function suggestAllowed(room: Conversation): boolean {
    if (deps.suggestEnabled) return deps.suggestEnabled(room);
    const semantic = deps.semantic();
    if (semantic) {
      const explicit = semantic.featureEnabled(room.id, room.accountId, "suggest");
      if (semantic.isEnabled(room.id, room.accountId)) return explicit;
      if (!explicit && !deps.llm().fastProfile?.()) return false;
      return explicit;
    }
    // Independent of semantic search: allow when a dedicated local fast model is configured.
    return Boolean(deps.llm().fastProfile?.());
  }

  function canQuickRewrite(): boolean {
    return Boolean(deps.llm().fastProfile?.()) && deps.draftText().trim().length >= 8;
  }

  function runRewrite(mode: RewriteMode) {
    const draft = deps.draftText().trim();
    if (!draft || rewriteBusy) return;
    const run = generation;
    rewriteBusy = true;
    rewriteResult = undefined;
    render();
    void deps.llm().quickRun?.({
      channel: "rewrite",
      messages: buildRewriteMessages(draft, mode, "English"),
      maxTokens: Math.min(320, Math.max(80, Math.ceil(draft.length / 2))),
      temperature: mode === "fix" ? 0.1 : 0.35,
      timeoutMs: 6_000,
    }).then((text) => {
      if (run !== generation) return;
      const cleaned = sanitizeQuickOutput(text ?? "", Math.max(240, draft.length * 2));
      if (cleaned && cleaned !== draft) rewriteResult = { text: cleaned, mode };
    }).catch(() => {}).finally(() => {
      if (run === generation) {
        rewriteBusy = false;
        render();
      }
    });
  }

  function render() {
    const room = deps.selected();
    const host = strip();
    const draft = deps.draftText().trim();
    const rows: HTMLElement[] = [];
    syncToggleButton();
    if (room && aiStripOpen && !draft) {
      const own = deps.ownAccount(room.accountId);
      const incoming = latestIncoming(room.messages, own, Date.now(), {
        unencryptedRoom: room.unencrypted,
        ignoredUsers: deps.ignoredUsers?.(room.accountId),
      });
      if (incoming) {
        const similar = similarCache.get(incoming.id) ?? [];
        const smart = smartCache.get(incoming.id);
        const ruleReplies = smart?.replies.length ? [] : quickRuleReplies(incoming.body);
        const emojis = Array.from(new Set([...(smart?.emoji ? [smart.emoji] : []), ...quickEmojiSuggestions(incoming.body)])).slice(0, 3);
        const intents = deps.runIntent ? detectTextIntents(incoming.body, false, Date.now()).filter((item) => item.sure && item.kind !== "question").slice(0, 2) : [];
        const replies = smart?.replies.length ? smart.replies : ruleReplies;
        if (replies.length || similar.length || emojis.length || intents.length) {
          const bar = document.createElement("div");
          bar.className = "smart-row-bar";
          const row = document.createElement("div");
          row.className = "smart-row";
          row.addEventListener("wheel", (event) => {
            if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && row.scrollWidth > row.clientWidth) {
              event.preventDefault();
              row.scrollLeft += event.deltaY;
            }
          }, { passive: false });
          const label = document.createElement("span");
          label.className = "smart-label";
          const hasVisibleEmojis = Boolean(deps.react && emojis.length);
          const hasVisibleIntents = Boolean(deps.runIntent && intents.length);
          label.textContent = similar.length && !replies.length && !hasVisibleEmojis && !hasVisibleIntents
            ? t("smart.similarLabel")
            : t("smart.suggestLabel");
          row.append(label);
          if (deps.react) {
            for (const emoji of emojis) {
              row.append(chip(emoji, emoji, "emoji", () => { void deps.react!(room, incoming.id, emoji); }));
            }
          }
          for (const text of replies) row.append(chip(short(text, 64), text, "yes"));
          for (const text of similar) row.append(chip(short(text, 60), text, "similar"));
          if (deps.runIntent) {
            for (const intent of intents) {
              const title = intent.kind === "appointment" && intent.when ? `📅 ${intent.when.label}`
                : intent.kind === "todo" ? t("smart.intentTodo")
                : intent.kind === "poll" ? t("smart.intentPoll")
                : intent.kind === "party" ? t("smart.intentParty")
                : intent.kind === "sync" ? t("smart.intentSync") : intent.kind;
              row.append(chip(title, incoming.body.slice(0, 120), "intent", () => deps.runIntent!(room, intent, incoming)));
            }
          }
          const collapse = document.createElement("button");
          collapse.type = "button";
          collapse.className = "smart-toggle";
          collapse.setAttribute("aria-expanded", "true");
          collapse.setAttribute("aria-label", t("smart.suggestToggleCollapse"));
          collapse.title = t("smart.suggestToggleCollapse");
          collapse.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;
          collapse.onmousedown = (event) => event.preventDefault();
          collapse.onclick = () => {
            aiStripOpen = false;
            saveAiStripOpen(false);
            render();
          };
          bar.append(row, collapse);
          rows.push(bar);
        }
      }
    }
    if (room && ghostSuffix && draft && draft === ghostFor && deps.ghostTextEnabled?.()) {
      const row = document.createElement("div");
      row.className = "smart-row smart-ghost";
      const label = document.createElement("span");
      label.className = "smart-label";
      label.textContent = `Tab → ${short(ghostSuffix, 80)}`;
      const apply = chip(t("smart.ghostAccept"), ghostSuffix, "yes", () => {
        const current = deps.draftText();
        const joiner = current.endsWith(" ") || ghostSuffix.startsWith(" ") ? "" : " ";
        const next = `${current}${joiner}${ghostSuffix}`;
        ghostSuffix = "";
        ghostFor = "";
        if (deps.replaceDraft) deps.replaceDraft(next);
        else deps.insert(ghostSuffix);
        render();
      });
      row.append(label, apply);
      rows.push(row);
    }
    if (room && aiStripOpen && (canQuickRewrite() || rewriteBusy || rewriteResult)) {
      const bar = document.createElement("div");
      bar.className = "smart-row-bar smart-rewrite";
      const row = document.createElement("div");
      row.className = "smart-row";
      row.addEventListener("wheel", (event) => {
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && row.scrollWidth > row.clientWidth) {
          event.preventDefault();
          row.scrollLeft += event.deltaY;
        }
      }, { passive: false });
      if (rewriteResult) {
        const text = document.createElement("span");
        text.className = "smart-label";
        text.textContent = short(rewriteResult.text, 120);
        const apply = chip(t("smart.rewriteApply"), rewriteResult.text, "yes", () => {
          const next = rewriteResult!.text;
          rewriteResult = undefined;
          if (deps.replaceDraft) deps.replaceDraft(next);
          else deps.insert(next);
          render();
        });
        const dismiss = chip("×", t("smart.rewriteDismiss"), "no", () => {
          rewriteResult = undefined;
          render();
        });
        row.append(text, apply, dismiss);
      } else if (rewriteBusy) {
        const text = document.createElement("span");
        text.className = "smart-label";
        text.textContent = t("smart.rewriteWorking");
        row.append(text);
      } else {
        const label = document.createElement("span");
        label.className = "smart-label";
        label.textContent = t("smart.rewriteLabel");
        row.append(
          label,
          chip(t("smart.rewriteFix"), t("smart.rewriteFixTitle"), "similar", () => runRewrite("fix")),
          chip(t("smart.rewriteShorter"), t("smart.rewriteShorterTitle"), "similar", () => runRewrite("shorter")),
          chip(t("smart.rewriteFriendlier"), t("smart.rewriteFriendlierTitle"), "similar", () => runRewrite("friendlier")),
          chip(t("smart.rewriteFormal"), t("smart.rewriteFormalTitle"), "similar", () => runRewrite("formal")),
        );
      }
      const closeRewrite = document.createElement("button");
      closeRewrite.type = "button";
      closeRewrite.className = "smart-toggle";
      closeRewrite.setAttribute("aria-expanded", "true");
      closeRewrite.setAttribute("aria-label", t("smart.suggestToggleCollapse"));
      closeRewrite.title = t("smart.suggestToggleCollapse");
      closeRewrite.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;
      closeRewrite.onmousedown = (event) => event.preventDefault();
      closeRewrite.onclick = () => {
        aiStripOpen = false;
        saveAiStripOpen(false);
        render();
      };
      bar.append(row, closeRewrite);
      rows.push(bar);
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
    if (!rows.length) {
      if (!host.hidden) {
        host.hidden = true;
        const token = String(Number(host.dataset.hideGen ?? "0") + 1);
        host.dataset.hideGen = token;
        const clear = () => { if (host.hidden && host.dataset.hideGen === token) host.replaceChildren(); };
        host.addEventListener("transitionend", clear, { once: true });
        setTimeout(clear, 220);
      }
      return;
    }
    host.dataset.hideGen = String(Number(host.dataset.hideGen ?? "0") + 1);
    host.replaceChildren(...rows);
    host.hidden = false;
  }

  async function prepare() {
    const room = deps.selected();
    if (!room) return;
    const semantic = deps.semantic();
    const own = deps.ownAccount(room.accountId);
    const incoming = latestIncoming(room.messages, own, Date.now(), {
      unencryptedRoom: room.unencrypted,
      ignoredUsers: deps.ignoredUsers?.(room.accountId),
    });
    if (!incoming) return;
    const run = generation;
    if (semantic?.featureEnabled(room.id, room.accountId, "similar") && !similarCache.has(incoming.id)) {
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
        setBounded(similarCache, incoming.id, replies);
      }
    }
    const lastFailure = failedAt.get(incoming.id) ?? 0;
    const wantsModel = suggestAllowed(room) && !smartCache.has(incoming.id) && !quickPending.has(incoming.id) &&
      Date.now() - lastFailure >= failureCooldownMs &&
      (requestPattern.test(incoming.body) || (Boolean(deps.llm().fastProfile?.()) && incoming.body.trim().length >= 24));
    if (wantsModel) {
      quickPending.add(incoming.id);
      const llm = deps.llm();
      const result = llm.smartReplies
        ? await llm.smartReplies({ roomId: room.id, accountId: room.accountId, transcript: deps.transcript(room), budgetMs: quickBudgetMs }).catch(() => undefined)
        : await llm.quickReplies({ roomId: room.id, transcript: deps.transcript(room), budgetMs: quickBudgetMs })
          .then((legacy) => (legacy ? { replies: [legacy.yes, legacy.no] } : undefined)).catch(() => undefined);
      quickPending.delete(incoming.id);
      if (run !== generation) return;
      if (result?.replies.length) {
        setBounded(smartCache, incoming.id, result);
        failedAt.delete(incoming.id);
      } else {
        setBounded(failedAt, incoming.id, Date.now());
      }
    }
    if (run === generation) render();
  }

  function schedulePrepare(delayMs = prepareDebounceMs) {
    clearTimeout(prepareTimer);
    prepareTimer = setTimeout(() => { void prepare(); }, delayMs);
  }

  function checkAnswered() {
    clearTimeout(answeredTimer);
    const room = deps.selected();
    const semantic = deps.semantic();
    const draft = deps.draftText().trim();
    const looksLikeQuestion = draft.includes("?") || /^(?:wer|was|wann|wo|wie|warum|kannst|hast|weißt)\b/iu.test(draft);
    if (!room || !semantic?.featureEnabled(room.id, room.accountId, "answered") || draft.length < 12 || !looksLikeQuestion) {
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
    }, 550);
  }

  function checkGhost() {
    clearTimeout(ghostTimer);
    const room = deps.selected();
    const draft = deps.draftText();
    const trimmed = draft.trim();
    if (!room || !focused || !deps.ghostTextEnabled?.() || !deps.llm().fastProfile?.() || trimmed.length < 12 || trimmed.length > 200) {
      if (ghostSuffix) { ghostSuffix = ""; ghostFor = ""; }
      return;
    }
    if (trimmed === ghostFor) return;
    ghostTimer = setTimeout(() => {
      const run = generation;
      void deps.llm().quickRun?.({
        channel: "ghost",
        messages: buildGhostCompletionMessages(trimmed, deps.transcript(room)),
        maxTokens: 24,
        temperature: 0.25,
        timeoutMs: 900,
      }).then((raw) => {
        if (run !== generation || deps.draftText().trim() !== trimmed) return;
        const suffix = (raw ?? "").replace(/^["„']|["“']$/gu, "").replace(/\s+/gu, " ").trim().slice(0, 80);
        if (suffix && !trimmed.endsWith(suffix)) {
          ghostSuffix = suffix;
          ghostFor = trimmed;
          render();
        }
      }).catch(() => {});
    }, 650);
  }

  /** Shows a topic overview when a chat opens with at least six unread messages (+ local TL;DR button). */
  function showDigest(room: Conversation, unread: number) {
    const host = digestHost();
    const semantic = deps.semantic();
    host.hidden = true;
    digestSummaryText = "";
    digestSummaryBusy = false;
    const semanticDigest = Boolean(semantic?.featureEnabled(room.id, room.accountId, "digest"));
    const hasFast = Boolean(deps.llm().fastProfile?.());
    if ((!semanticDigest && !hasFast) || unread < 6) return;
    const own = deps.ownAccount(room.accountId);
    const unreadMessages = room.messages.slice(-Math.min(unread, 80))
      .filter((message) => message.sender !== own && !message.missingKeys && message.body.trim());
    if (unreadMessages.length < 6) return;
    const title = document.createElement("span");
    title.className = "topic-digest-title";
    title.textContent = t("smart.digestTitle", { count: unreadMessages.length });
    const parts: HTMLElement[] = [title];
    if (semanticDigest && semantic) {
      const items = unreadMessages.flatMap((message) => {
        const vector = semantic.vectorFor(room.id, message.id, room.accountId);
        return vector ? [{ message, vector }] : [];
      });
      if (items.length >= 6) {
        const groups = clusterByRelativeSimilarity(items, (a, b) => cosineInt8(a.vector, b.vector), 1.5);
        const topics = groups.filter((group) => group.length >= 2).slice(0, 4);
        const rest = items.length - topics.reduce((sum, group) => sum + group.length, 0);
        for (const group of topics) {
          const first = group.reduce((a, b) => (a.message.timestamp <= b.message.timestamp ? a : b)).message;
          const button = document.createElement("button");
          button.type = "button";
          button.className = "smart-chip";
          button.textContent = `${topicLabel(group.map((item) => item.message.body)) || t("smart.digestUntitled")} (${group.length})`;
          button.onclick = () => deps.jump(room.id, room.accountId, first.id);
          parts.push(button);
        }
        if (rest > 0) {
          const other = document.createElement("span");
          other.className = "smart-label";
          other.textContent = t("smart.digestOther", { count: rest });
          parts.push(other);
        }
      }
    }
    if (hasFast && deps.llm().quickRun) {
      const summarizeBtn = document.createElement("button");
      summarizeBtn.type = "button";
      summarizeBtn.className = "smart-chip";
      summarizeBtn.textContent = t("smart.digestSummarize");
      summarizeBtn.onclick = () => {
        if (digestSummaryBusy) return;
        const run = generation;
        digestSummaryBusy = true;
        summarizeBtn.disabled = true;
        summarizeBtn.textContent = t("smart.digestSummarizing");
        const lines: RoomTranscriptLine[] = unreadMessages.slice(-30).map((msg) => ({
          time: deps.formatTime(msg.timestamp),
          from: msg.senderName || msg.sender,
          own: false,
          text: msg.body,
        }));
        void deps.llm().quickRun!({
          channel: "digest",
          messages: buildDigestSummaryMessages(lines),
          maxTokens: 180,
          temperature: 0.2,
          timeoutMs: 8_000,
        }).then((text) => {
          if (run !== generation) return;
          digestSummaryText = sanitizeQuickOutput(text ?? "", 1_000);
          const summaryEl = document.createElement("div");
          summaryEl.className = "smart-label topic-digest-summary";
          summaryEl.textContent = digestSummaryText || t("smart.digestSummaryEmpty");
          host.append(summaryEl);
          summarizeBtn.remove();
        }).catch(() => {
          if (run === generation) {
            summarizeBtn.disabled = false;
            summarizeBtn.textContent = t("smart.digestSummarize");
          }
        }).finally(() => {
          if (run === generation) digestSummaryBusy = false;
        });
      };
      parts.push(summarizeBtn);
    }
    if (parts.length <= 1) return;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "icon-button topic-digest-close";
    close.dataset.icon = "check";
    close.setAttribute("aria-label", t("smart.digestDismiss"));
    close.title = t("smart.digestDismiss");
    close.onclick = () => { host.hidden = true; };
    parts.push(close);
    host.replaceChildren(...parts);
    host.hidden = false;
  }

  return {
    focus(value: boolean) {
      focused = value;
      if (value) schedulePrepare(120);
      render();
    },
    /** Call when the draft text changes. */
    draftChanged() {
      rewriteResult = undefined;
      if (ghostSuffix && deps.draftText().trim() !== ghostFor) {
        ghostSuffix = "";
        ghostFor = "";
      }
      checkAnswered();
      checkGhost();
      render();
    },
    toggleStrip(open?: boolean): boolean {
      aiStripOpen = open ?? !aiStripOpen;
      saveAiStripOpen(aiStripOpen);
      if (aiStripOpen) {
        focused = true;
        schedulePrepare(0);
      }
      render();
      return aiStripOpen;
    },
    isStripOpen: () => aiStripOpen,
    /** Handles Tab key to accept an active ghost-text completion. Returns true when handled. */
    acceptGhost(): boolean {
      if (!ghostSuffix || !focused || deps.draftText().trim() !== ghostFor) return false;
      const current = deps.draftText();
      const joiner = current.endsWith(" ") || ghostSuffix.startsWith(" ") ? "" : " ";
      const next = `${current}${joiner}${ghostSuffix}`;
      ghostSuffix = "";
      ghostFor = "";
      if (deps.replaceDraft) deps.replaceDraft(next);
      else deps.insert(ghostSuffix);
      render();
      return true;
    },
    /** Handles Escape to dismiss active ghost-text or rewrite preview. Returns true when handled. */
    dismissOverlay(): boolean {
      if (!ghostSuffix && !rewriteResult) return false;
      ghostSuffix = "";
      ghostFor = "";
      rewriteResult = undefined;
      render();
      return true;
    },
    /** Call when messages of the open chat changed (new incoming message, vectors arrived). */
    messagesChanged() {
      answeredFor = "";
      const room = deps.selected();
      const allowBackground = !deps.isOnBattery?.();
      if (focused || (allowBackground && room && deps.llm().fastProfile?.() && suggestAllowed(room))) {
        schedulePrepare(prepareDebounceMs);
      }
    },
    roomChanged(room: Conversation | undefined, unread: number) {
      generation++;
      answered = undefined;
      answeredFor = "";
      rewriteResult = undefined;
      rewriteBusy = false;
      ghostSuffix = "";
      ghostFor = "";
      clearTimeout(answeredTimer);
      clearTimeout(prepareTimer);
      clearTimeout(ghostTimer);
      deps.llm().abortQuick?.("smart-reply");
      deps.llm().abortQuick?.("ghost");
      strip().hidden = true;
      digestHost().hidden = true;
      if (room) {
        showDigest(room, unread);
        if (!deps.isOnBattery?.() && suggestAllowed(room) && deps.llm().fastProfile?.()) schedulePrepare(prepareDebounceMs);
      }
    },
    reset() {
      generation++;
      similarCache.clear();
      smartCache.clear();
      failedAt.clear();
      quickPending.clear();
      answered = undefined;
      rewriteResult = undefined;
      rewriteBusy = false;
      ghostSuffix = "";
      ghostFor = "";
      clearTimeout(answeredTimer);
      clearTimeout(prepareTimer);
      clearTimeout(ghostTimer);
      strip().hidden = true;
      digestHost().hidden = true;
    },
  };
}

export type SmartCompose = ReturnType<typeof createSmartCompose>;
