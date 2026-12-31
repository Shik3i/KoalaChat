import type { Conversation, Message } from "./connector";
import type { InboxItem } from "./inbox";
import { formatClock, formatShortDay, t, tp } from "./i18n";
import { icon, setAvatar, type AvatarLoader } from "./workspace";

/**
 * Unread overview: every unread chat on one page, with its newest messages, the way Slack's
 * "All unreads" and Discord's inbox work. A chat can be opened or marked read without opening it,
 * and everything can be marked read at once. Mentions, thread replies and missed calls from the
 * inbox stay on top as "For you", because they ask something of you.
 */

export type UnreadChat = {
  room: Conversation;
  count: number;
  /** The newest unread messages, oldest first, at most `previewLimit`. */
  messages: Message[];
  mention: boolean;
  /** Heuristic triage: true when an unread message appears to ask a direct question or request an action. */
  needsReply: boolean;
  muted: boolean;
  latest: number;
};

const triageActionPattern = /\?|\b(?:kannst|könntest|hast du|bist du|wollen wir|sollen wir|bitte|antwort|rückmeldung|zeit\?|wann|wo|wie|can you|could you|please|let me know|reply|when|where)\b/iu;

export function looksLikeNeedsReply(messages: readonly Message[]): boolean {
  return messages.some((message) => Boolean(message.highlight) || triageActionPattern.test(message.body));
}

export type InboxRow = { room: Conversation; item: InboxItem; sender: string; key: string };

export const previewLimit = 3;

/** Chats with unread messages, mentions first and then newest first; muted chats go last. */
export function collectUnreadChats(
  rooms: readonly Conversation[],
  account: (room: Conversation) => string,
  muted: (room: Conversation) => boolean,
): UnreadChat[] {
  const chats = rooms.flatMap((room): UnreadChat[] => {
    if (room.invited || (room.unread < 1 && !room.markedUnread)) return [];
    const own = account(room);
    const messages: Message[] = [];
    const wanted = Math.max(1, Math.min(room.unread, previewLimit));
    for (let index = room.messages.length - 1; index >= 0 && messages.length < wanted; index--) {
      const message = room.messages[index];
      // Everything before an own message counts as seen, the same rule as the unread count.
      if (message.sender === own) break;
      if (message.threadRootId && message.threadRootId !== message.id) continue;
      if (room.unread < 1) break;
      messages.unshift(message);
    }
    const mentioned = new Set(room.inbox?.filter((item) => item.kind === "mention").map((item) => item.id));
    for (const [index, message] of messages.entries()) {
      if (mentioned.has(message.id) && !message.highlight) messages[index] = { ...message, highlight: true };
    }
    const mention = mentioned.size > 0 || messages.some((message) => message.highlight);
    const needsReply = mention || looksLikeNeedsReply(messages);
    const latest = messages.at(-1)?.timestamp ?? room.updatedAt;
    return [{ room, count: room.unread, messages, mention, needsReply, muted: muted(room), latest }];
  });
  return chats.sort((a, b) =>
    Number(a.muted) - Number(b.muted) ||
    Number(b.mention) - Number(a.mention) ||
    Number(b.needsReply) - Number(a.needsReply) ||
    b.latest - a.latest);
}

export type UnreadOverviewDeps = {
  rooms(): Conversation[];
  account(room: Conversation): string;
  muted(room: Conversation): boolean;
  inbox(): InboxRow[];
  openInboxItem(row: InboxRow): void;
  dismissInboxItem(key: string): void;
  select(roomId: string, accountId?: string): Promise<void>;
  /** Marks one chat read with the user's receipt choice. Rejects when nothing was sent. */
  markRead(room: Conversation): Promise<void>;
  loadAvatar: AvatarLoader;
  status(message: string, kind?: "success" | "error"): void;
  /** Called after the page opens or closes, so the sidebar can show its state. */
  toggled(open: boolean): void;
};

export function renderUnreadOverviewTemplate() {
  return `
    <section id="unread-overview" class="unread-overview" aria-labelledby="unread-overview-title" hidden>
      <header class="unread-overview-head">
        <div class="unread-overview-heading">
          <h2 id="unread-overview-title" data-i18n="unreadOverview.title">${t("unreadOverview.title")}</h2>
          <p id="unread-overview-summary" class="unread-overview-summary" aria-live="polite"></p>
        </div>
        <div class="unread-overview-actions">
          <button id="unread-overview-all" type="button" data-i18n="unreadOverview.markAll">${t("unreadOverview.markAll")}</button>
          <button id="unread-overview-close" type="button" class="icon-button" data-i18n-aria-label="common.close" aria-label="${t("common.close")}">${icon("close")}</button>
        </div>
      </header>
      <div class="unread-overview-body">
        <section id="unread-overview-for-you" class="unread-overview-section" hidden>
          <h3 data-i18n="unreadOverview.forYou">${t("unreadOverview.forYou")}</h3>
          <ul id="unread-overview-inbox" class="unread-overview-inbox"></ul>
        </section>
        <section id="unread-overview-chats-section" class="unread-overview-section" hidden>
          <h3 data-i18n="unreadOverview.chats">${t("unreadOverview.chats")}</h3>
          <ul id="unread-overview-chats" class="unread-overview-chats"></ul>
        </section>
        <details id="unread-overview-muted-section" class="unread-overview-section unread-overview-muted" hidden>
          <summary id="unread-overview-muted-title"></summary>
          <ul id="unread-overview-muted" class="unread-overview-chats"></ul>
        </details>
        <div id="unread-overview-empty" class="unread-overview-empty" hidden>
          <strong data-i18n="unreadOverview.emptyTitle">${t("unreadOverview.emptyTitle")}</strong>
          <span data-i18n="unreadOverview.emptyText">${t("unreadOverview.emptyText")}</span>
        </div>
      </div>
    </section>`;
}

function when(timestamp: number) {
  const date = new Date(timestamp);
  const today = new Date();
  return date.toDateString() === today.toDateString() ? formatClock(date) : `${formatShortDay(date)} ${formatClock(date)}`;
}

function preview(message: Message) {
  const text = (message.body || message.attachment?.name || "").replace(/\s+/gu, " ").trim();
  return text.length > 200 ? text.slice(0, 199) + "…" : text;
}

export function bindUnreadOverview(deps: UnreadOverviewDeps) {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const page = get("unread-overview");
  const marking = new Set<string>();
  let markingAll = false;
  let revision = "";
  let returnFocus: HTMLElement | null = null;

  const roomKey = (room: Conversation) => `${room.accountId ?? ""}\n${room.id}`;

  function current() {
    const chats = collectUnreadChats(deps.rooms(), deps.account, deps.muted);
    return { chats, inbox: deps.inbox() };
  }

  async function markRead(chats: UnreadChat[]) {
    const pending = chats.filter((chat) => !marking.has(roomKey(chat.room)));
    for (const chat of pending) marking.add(roomKey(chat.room));
    render();
    const results = await Promise.allSettled(pending.map((chat) => deps.markRead(chat.room)));
    for (const chat of pending) marking.delete(roomKey(chat.room));
    revision = "";
    render();
    return results.filter((result) => result.status === "rejected").length;
  }

  function chatItem(chat: UnreadChat) {
    const { room } = chat;
    const item = document.createElement("li");
    item.className = "unread-chat";
    item.dataset.roomId = room.id;
    if (chat.mention) item.dataset.mention = "true";

    const head = document.createElement("div");
    head.className = "unread-chat-head";
    const avatar = document.createElement("span");
    avatar.className = "avatar unread-chat-avatar";
    avatar.setAttribute("aria-hidden", "true");
    setAvatar(avatar, room.name, room.direct ?? room.id, room.avatarUrl, deps.loadAvatar);
    const name = document.createElement("strong");
    name.className = "unread-chat-name";
    name.textContent = room.name;
    const badge = document.createElement("span");
    badge.className = "unread-chat-count";
    badge.textContent = chat.count > 0 ? String(chat.count) : "•";
    badge.setAttribute("aria-label", chat.count > 0 ? tp("sidebar.unreadCountAria", chat.count) : t("unreadOverview.markedUnread"));
    if (chat.mention) badge.dataset.mention = "true";
    else if (chat.needsReply) badge.dataset.needsReply = "true";
    const actions = document.createElement("span");
    actions.className = "unread-chat-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = t("unreadOverview.open");
    open.setAttribute("aria-label", `${t("unreadOverview.open")} · ${room.name}`);
    open.onclick = () => { close(false); void deps.select(room.id, room.accountId); };
    const done = document.createElement("button");
    done.type = "button";
    done.className = "unread-chat-done";
    done.textContent = t("unreadOverview.markRead");
    done.setAttribute("aria-label", `${t("unreadOverview.markRead")} · ${room.name}`);
    done.disabled = markingAll || marking.has(roomKey(room));
    done.onclick = async () => {
      // Keep keyboard focus in the list when this card goes away.
      const next = item.nextElementSibling ?? item.previousElementSibling;
      const failed = await markRead([chat]);
      if (failed) deps.status(t("chat.readReceiptFailed"), "error");
      const target = next?.isConnected ? next.querySelector<HTMLButtonElement>(".unread-chat-done") : null;
      (target ?? get("unread-overview-all")).focus({ preventScroll: true });
    };
    actions.append(open, done);
    head.append(avatar, name);
    if (!chat.mention && chat.needsReply) {
      const replyTag = document.createElement("span");
      replyTag.className = "unread-needs-reply";
      replyTag.textContent = t("smart.needsReplyBadge");
      replyTag.setAttribute("aria-label", t("smart.needsReplyAria"));
      head.append(replyTag);
    }
    head.append(badge, actions);

    const list = document.createElement("ol");
    list.className = "unread-chat-messages";
    for (const message of chat.messages) {
      const line = document.createElement("li");
      if (message.highlight) line.dataset.mention = "true";
      const sender = document.createElement("span");
      sender.className = "unread-message-sender";
      sender.textContent = message.senderName ?? message.sender;
      const body = document.createElement("span");
      body.className = "unread-message-body";
      body.textContent = preview(message);
      const time = document.createElement("time");
      time.dateTime = new Date(message.timestamp).toISOString();
      time.textContent = when(message.timestamp);
      line.append(sender, body, time);
      list.append(line);
    }
    const more = chat.count - chat.messages.length;
    if (more > 0) {
      const line = document.createElement("li");
      line.className = "unread-message-more";
      line.textContent = tp("unreadOverview.more", more);
      list.append(line);
    }
    item.append(head);
    if (list.childElementCount) item.append(list);
    return item;
  }

  function inboxItem(row: InboxRow) {
    const item = document.createElement("li");
    item.className = "unread-inbox-row";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "unread-inbox-open";
    const title = document.createElement("strong");
    const kind = t(row.item.kind === "mention" ? "sidebar.inboxMention" : row.item.kind === "thread" ? "sidebar.inboxThread" : "sidebar.inboxMissedCall");
    title.textContent = `${kind} · ${row.room.name}`;
    const detail = document.createElement("span");
    detail.textContent = row.item.body ? `${row.sender} · ${row.item.body}` : row.sender;
    const time = document.createElement("time");
    time.dateTime = new Date(row.item.timestamp).toISOString();
    time.textContent = when(row.item.timestamp);
    open.append(title, detail, time);
    open.onclick = () => { close(false); deps.openInboxItem(row); };
    const done = document.createElement("button");
    done.type = "button";
    done.className = "unread-chat-done";
    done.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`;
    done.setAttribute("aria-label", `${t("sidebar.inboxDismiss")} · ${row.room.name}`);
    done.onclick = () => {
      const next = item.nextElementSibling ?? item.previousElementSibling;
      deps.dismissInboxItem(row.key);
      render();
      const target = next?.isConnected ? next.querySelector<HTMLButtonElement>(".unread-chat-done") : null;
      (target ?? get("unread-overview-close")).focus({ preventScroll: true });
    };
    item.append(open, done);
    return item;
  }

  /** Rebuilds only when something visible changed, so a sync tick keeps focus and scroll. */
  function render() {
    if (page.hidden) return;
    const { chats, inbox } = current();
    const active = chats.filter((chat) => !chat.muted);
    const quiet = chats.filter((chat) => chat.muted);
    const messages = chats.reduce((sum, chat) => sum + chat.count, 0);
    const key = JSON.stringify([t("unreadOverview.title"), markingAll, [...marking],
      chats.map((chat) => [chat.room.accountId, chat.room.id, chat.room.name, chat.room.avatarUrl, chat.count, chat.mention, chat.muted,
        chat.messages.map((message) => [message.id, message.body, message.senderName])]),
      inbox.map((row) => [row.key, row.room.name, row.sender, row.item.body])]);
    if (key === revision) return;
    revision = key;
    get("unread-overview-summary").textContent = chats.length
      ? `${tp("unreadOverview.messages", messages)} · ${tp("unreadOverview.inChats", chats.length)}` : "";
    get<HTMLButtonElement>("unread-overview-all").disabled = markingAll || !chats.length;
    get("unread-overview-for-you").hidden = !inbox.length;
    get("unread-overview-inbox").replaceChildren(...inbox.map(inboxItem));
    get("unread-overview-chats-section").hidden = !active.length;
    get("unread-overview-chats").replaceChildren(...active.map(chatItem));
    const mutedSection = get<HTMLDetailsElement>("unread-overview-muted-section");
    mutedSection.hidden = !quiet.length;
    get("unread-overview-muted-title").textContent = tp("unreadOverview.mutedChats", quiet.length);
    get("unread-overview-muted").replaceChildren(...quiet.map(chatItem));
    get("unread-overview-empty").hidden = chats.length > 0 || inbox.length > 0;
  }

  function open() {
    if (!page.hidden) { get("unread-overview-all").focus(); return; }
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    revision = "";
    page.hidden = false;
    render();
    const first = page.querySelector<HTMLButtonElement>(".unread-inbox-open, .unread-chat-actions button");
    (first ?? get("unread-overview-close")).focus();
    deps.toggled(true);
  }

  function close(restoreFocus = true) {
    if (page.hidden) return;
    page.hidden = true;
    revision = "";
    if (restoreFocus) returnFocus?.focus({ preventScroll: true });
    deps.toggled(false);
  }

  get("unread-overview-close").onclick = () => close();
  get("unread-overview-all").onclick = async () => {
    const { chats } = current();
    if (!chats.length || markingAll) return;
    markingAll = true;
    const failed = await markRead(chats).finally(() => { markingAll = false; revision = ""; render(); });
    if (failed) deps.status(t("unreadOverview.markAllPartial", { failed, total: chats.length }), "error");
    else deps.status(tp("unreadOverview.markAllDone", chats.length), "success");
    get("unread-overview-close").focus({ preventScroll: true });
  };
  page.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.stopPropagation(); close(); }
  });

  return {
    open,
    close,
    toggle() { if (page.hidden) open(); else close(); },
    isOpen: () => !page.hidden,
    /** Re-renders after a sync while the page is open. */
    refresh: render,
  };
}

export type UnreadOverview = ReturnType<typeof bindUnreadOverview>;
