import { createVoicePlayer } from "./voice-ui";
import type { BotSettings } from "./bots";
import type { Connector, Message } from "./connector";
import { linkifyText, richFragment, safeHtml } from "./format";
import { renderMaths } from "./maths";
import { formatDateTime, t, tp, getLocale } from "./i18n";
import { linkPreviewCard, previewTarget } from "./link-preview";
import { mapPreview } from "./map-preview";
import { getCachedMediaBlob, getCachedMediaUrl, loadCachedAudioUrl, loadCachedImageUrl } from "./media-cache";
import { formatAudioDuration } from "./voice-recorder";
import { clockLabel, setAvatar, type AvatarLoader } from "./workspace";

const audioPositions = new Map<string, number>();

export function clearAudioPositions(): void {
  audioPositions.clear();
}

export const quickEmojis = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🔥", "👀"];

export type TimelineItemContext = {
  account(): string;
  connectorFor(room: string): Connector;
  autoLoadImages(): boolean;
  formattedCache: Map<string, { raw: string; clean: string }>;
  senderName(message: Message): string;
  senderRole?(room: string, sender: string): "admin" | "mod" | undefined;
  excerpt(message?: Message): string;
  decorateCode(parent: HTMLElement): void;
  showAttachment(room: string, message: Message, kind?: "original" | "preview"): Promise<void>;
  /** Optional speculative prefetch (e.g. on pointerdown) so opening a lightbox feels instant. */
  prefetchAttachment?(room: string, message: Message): void;
  jumpToMessage(id: string): void;
  reply(room: string, message: Message): void;
  beginEdit(room: string, message: Message): void;
  removeMessage(room: string, message: Message): Promise<void>;
  toggleReaction(room: string, messageId: string, emoji: string): Promise<void>;
  openThread(room: string, message: Message): void;
  openEmojiPicker(anchor: HTMLElement, onSelect: (emoji: string) => void): void;
  openContextMenu(room: string, message: Message, event: MouseEvent): void;
  votePoll(room: string, pollId: string, optionId: string): Promise<void>;
  endPoll(room: string, pollId: string): Promise<void>;
  toggleChecklistItem(room: string, checklistId: string, itemId: string, checked: boolean): Promise<void>;
  transcriptionMode?: () => "local" | "external" | undefined;
  transcribeVoice?: (room: string, message: Message, container: HTMLElement, mode: "local" | "external") => Promise<void>;
  matchesKeyword?: (message: Message) => boolean;
  isRoomEncrypted?: (room: string) => boolean;
  /** Whether links in this chat get a website preview. */
  linkPreviews?: (room: string) => boolean;
  /** Tile loader for location maps; absent while maps are switched off. */
  mapTiles?: () => ((z: number, x: number, y: number) => Promise<Uint8Array>) | undefined;
  openExternalLink(url: string): void;
  /** Local bot mark of a sender, if any. */
  bot?: (sender: string) => BotSettings | undefined;
  /** Display name and avatar of a room member, for read markers. */
  member?: (room: string, userId: string) => { name: string; avatarUrl?: string } | undefined;
  loadAvatar?: AvatarLoader;
};

/** Send state icons: three stacked symbols in one 21 x 16 box (ring, first and second check). */
export function sendStateIcon(): HTMLElement {
  const box = document.createElement("span");
  box.className = "send-state-icon";
  box.setAttribute("aria-hidden", "true");
  box.innerHTML = '<svg class="ring" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="22 12" stroke-linecap="round"/></svg>' +
    '<svg class="tick tick-1" viewBox="0 0 16 16"><path d="m3 8.5 3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
    '<svg class="tick tick-2" viewBox="0 0 16 16"><path d="m3 8.5 3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return box;
}

export function createMessageArticle(
  context: TimelineItemContext,
  room: string,
  message: Message,
  quoted?: Message,
  grouped?: boolean,
): HTMLElement {
  const connector = context.connectorFor(room);
  const item = document.createElement("article");
  item.dataset.eventId = message.id;
  item.tabIndex = -1;
  const mine = message.sender === connector.account;
  item.classList.toggle("outgoing", mine);
  item.classList.toggle("grouped", Boolean(grouped));
  if (context.matchesKeyword?.(message)) item.classList.add("keyword-match");
  item.oncontextmenu = (event) => {
    event.preventDefault();
    context.openContextMenu(room, message, event);
  };

  const meta = document.createElement("div");
  meta.className = "message-meta";
  const sender = document.createElement("strong");
  sender.className = "message-author";
  const senderRole = context.senderRole?.(room, message.sender);
  if (senderRole === "admin" || senderRole === "mod") sender.dataset.role = senderRole;
  sender.textContent = context.senderName(message);
  sender.title = message.sender;
  meta.append(sender);
  const bot = context.bot?.(message.sender);
  if (bot) {
    item.classList.add("bot-message");
    item.classList.toggle("bot-subdued", bot.subdued);
    item.classList.toggle("bot-status", Boolean(bot.collapseStatus && message.notice));
    item.classList.toggle("bot-card", bot.card && !message.notice);
    meta.append(botBadge());
    if (bot.card) {
      const detail = document.createElement("span");
      detail.className = "bot-run";
      detail.textContent = [message.model, message.runMs ? t("bots.runTime", { seconds: Math.max(1, Math.round(message.runMs / 1000)) }) : ""]
        .filter(Boolean).join(" · ");
      meta.append(detail);
    }
  }
  // Streaming bots edit constantly; only their final state is of interest.
  if (message.edited && !bot) {
    const edited = document.createElement("span");
    edited.className = "message-edited";
    edited.textContent = t("timeline.edited");
    meta.append(edited);
  }
  if (message.expiresAt) {
    const exp = document.createElement("span");
    exp.className = "ephemeral-badge";
    exp.title = t("timeline.ephemeralUntil", { date: formatDateTime(message.expiresAt) });
    exp.textContent = "⏱";
    meta.append(exp);
  }
  if (context.isRoomEncrypted?.(room) && message.encrypted === false && !message.missingKeys) {
    const warn = document.createElement("span");
    warn.className = "unencrypted-event-badge";
    warn.title = t("timeline.unencryptedBadgeTitle");
    warn.textContent = t("timeline.unencryptedBadge");
    meta.append(warn);
  }
  const date = new Date(message.timestamp);
  if (Number.isFinite(date.getTime())) {
    const time = document.createElement("time");
    time.className = "meta-time";
    time.dateTime = date.toISOString();
    time.textContent = clockLabel.format(date);
    meta.append(time);
  }
  item.append(meta);

  if (message.replyTo) {
    const quote = document.createElement(quoted ? "button" : "div");
    quote.className = "reply-quote";
    if (quote instanceof HTMLButtonElement) {
      quote.type = "button";
      quote.onclick = () => context.jumpToMessage(message.replyTo!);
    }
    const name = document.createElement("b");
    name.textContent = quoted ? context.senderName(quoted) : t("timeline.replyLabel");
    const sample = document.createElement("span");
    sample.textContent = context.excerpt(quoted);
    quote.append(name, sample);
    item.append(quote);
  }

  const body = document.createElement("div");
  body.className = "message-body";
  if (message.missingKeys) {
    body.textContent = message.trustIssue === "recipient" ? t("timeline.decryptRecipient") :
      message.trustIssue === "sender" ? t("timeline.decryptSender") :
      message.trustIssue === "unknown-sender" ? t("timeline.decryptUnknownSender") :
      message.trustIssue === "identity" ? t("timeline.decryptIdentity") :
      t("timeline.decryptMissingKeys");
  } else if (bot?.format === "plain") {
    body.classList.add("plain-mono");
    body.textContent = message.body;
  } else if (bot?.format === "rich" && message.html) {
    body.classList.add("formatted");
    const cacheKey = "rich:" + message.id;
    const hit = context.formattedCache.get(cacheKey);
    let clean = hit?.raw === message.html ? hit.clean : undefined;
    if (clean === undefined) {
      const frag = richFragment(message.html);
      const tmp = document.createElement("div");
      tmp.append(frag);
      clean = tmp.innerHTML;
      if (context.formattedCache.size >= 500) {
        const oldest = context.formattedCache.keys().next().value;
        if (oldest !== undefined) context.formattedCache.delete(oldest);
      }
      context.formattedCache.set(cacheKey, { raw: message.html, clean });
    }
    body.innerHTML = clean;
    for (const node of body.querySelectorAll<HTMLElement>("[data-mx-color], font[color]")) {
      const value = node.getAttribute("data-mx-color") ?? node.getAttribute("color") ?? "";
      if (/^#[0-9a-f]{6}$/iu.test(value)) node.style.color = value;
    }
    for (const node of body.querySelectorAll<HTMLElement>("[data-mx-bg-color]")) {
      const value = node.getAttribute("data-mx-bg-color") ?? "";
      if (/^#[0-9a-f]{6}$/iu.test(value)) node.style.backgroundColor = value;
    }
    for (const image of body.querySelectorAll<HTMLImageElement>("img[data-mxc]")) {
      void context.loadAvatar?.(image.dataset.mxc!).then((url) => { if (url) image.src = url; });
    }
    context.decorateCode(body);
    void renderMaths(body);
  } else if (message.html) {
    body.classList.add("formatted");
    const cacheKey = "html:" + message.id;
    const hit = context.formattedCache.get(cacheKey);
    let clean = hit?.raw === message.html ? hit.clean : undefined;
    if (clean === undefined) {
      clean = safeHtml(message.html);
      if (context.formattedCache.size >= 500) {
        const oldest = context.formattedCache.keys().next().value;
        if (oldest !== undefined) context.formattedCache.delete(oldest);
      }
      context.formattedCache.set(cacheKey, { raw: message.html, clean });
    } else {
      context.formattedCache.delete(cacheKey);
      context.formattedCache.set(cacheKey, { raw: message.html, clean });
    }
    body.innerHTML = clean;
    context.decorateCode(body);
    void renderMaths(body);
  } else {
    body.replaceChildren(linkifyText(message.body));
  }
  // A file name that only repeats the attachment adds nothing; the attachment itself shows it where useful.
  // A checklist's text is the stand-in for other clients; the card below shows the same.
  body.hidden = Boolean(!message.missingKeys && (message.checklist || message.attachment && message.body === message.attachment.name));
  item.append(body);
  if (!message.missingKeys && !message.attachment && !message.geoUri && context.linkPreviews?.(room)) {
    const url = previewTarget(body);
    if (url) item.append(linkPreviewCard(connector, url, message.timestamp, context.openExternalLink));
  }

  if (message.poll) {
    const poll = message.poll;
    const card = document.createElement("div");
    card.className = "poll-card";
    const heading = document.createElement("strong");
    heading.textContent = poll.question;
    card.append(heading);
    for (const opt of poll.options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "poll-option";
      btn.setAttribute("aria-pressed", String(opt.votedByMe));
      btn.disabled = poll.closed || !connector.ready;
      const pct = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
      const text = document.createElement("span");
      text.textContent = opt.text;
      const count = document.createElement("small");
      count.textContent = `${opt.votes} (${pct}%)`;
      btn.append(text, count);
      btn.onclick = () => void context.votePoll(room, message.id, opt.id);
      card.append(btn);
    }
    const footer = document.createElement("div");
    footer.className = "poll-footer";
    const summary = document.createElement("span");
    summary.textContent = poll.closed
      ? tp("timeline.pollClosedVotes", poll.totalVotes)
      : tp("timeline.votesCount", poll.totalVotes);
    footer.append(summary);
    if (poll.canClose && !poll.closed) {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.textContent = t("timeline.pollEnd");
      closeBtn.onclick = () => void context.endPoll(room, message.id);
      footer.append(closeBtn);
    }
    card.append(footer);
    item.append(card);
  }

  if (message.checklist) {
    const checklist = message.checklist;
    const card = document.createElement("div");
    card.className = "checklist-card";
    const heading = document.createElement("strong");
    heading.textContent = checklist.title;
    const progress = document.createElement("div");
    progress.className = "checklist-progress";
    const bar = document.createElement("i");
    const pct = checklist.items.length ? Math.round((checklist.completedCount / checklist.items.length) * 100) : 0;
    bar.style.width = `${pct}%`;
    progress.append(bar);
    card.append(heading, progress);
    for (const entry of checklist.items) {
      const row = document.createElement("label");
      row.className = "checklist-item";
      row.dataset.checked = String(entry.checked);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = entry.checked;
      box.disabled = !connector.ready;
      box.onchange = () => void context.toggleChecklistItem(room, message.id, entry.id, box.checked);
      const text = document.createElement("span");
      text.textContent = entry.text;
      row.append(box, text);
      card.append(row);
    }
    const footer = document.createElement("div");
    footer.className = "checklist-footer";
    footer.textContent = t("timeline.checklistProgress", { done: checklist.completedCount, total: checklist.items.length });
    card.append(footer);
    item.append(card);
  }

  if (message.geoUri) {
    const match = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/u.exec(message.geoUri);
    if (match) {
      // The map is the message; a click opens it, like a picture.
      const card = document.createElement("button");
      card.type = "button";
      card.className = "location-card";
      card.title = t("timeline.openOsm");
      card.onclick = () => context.openExternalLink(
        `https://www.openstreetmap.org/?mlat=${match[1]}&mlon=${match[2]}#map=15/${match[1]}/${match[2]}`,
      );
      const tiles = context.mapTiles?.();
      if (tiles) card.append(mapPreview(Number(match[1]), Number(match[2]), tiles));
      const label = document.createElement("span");
      label.textContent = `📍 ${match[1]}, ${match[2]}`;
      card.append(label);
      item.append(card);
    }
  }

  if (message.attachment) {
    const attachment = message.attachment;
    const attachmentsRow = document.createElement("div");
    attachmentsRow.className = "message-attachments";
    if (attachment.previewType) {
      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "inline-image-card";
      // Like every chat app: the thumbnail is the message, a click opens the full image.
      preview.setAttribute("aria-label", t("timeline.openImage", { name: attachment.name }));
      preview.title = attachment.name;
      preview.disabled = !connector.ready;
      const box = document.createElement("span");
      box.className = "inline-preview-box";
      const img = document.createElement("img");
      img.className = "inline-preview-image";
      img.decoding = "async";
      img.alt = "";
      const label = document.createElement("span");
      label.className = "inline-image-label";
      // Only when no thumbnail is shown (not loaded yet, auto-load off, or failed).
      label.textContent = attachment.name;
      const cacheKey = `preview:${room}:${message.id}`;
      const cachedUrl = getCachedMediaUrl(cacheKey);
      const pw = attachment.previewWidth ?? attachment.width;
      const ph = attachment.previewHeight ?? attachment.height;
      const shouldAutoLoad = connector.ready && context.autoLoadImages();
      if ((cachedUrl || shouldAutoLoad) && pw && ph) {
        const scale = Math.min(1, 310 / pw, 256 / ph);
        box.style.width = `${Math.max(1, Math.round(pw * scale))}px`;
        box.style.aspectRatio = `${pw} / ${ph}`;
      }
      if (cachedUrl) {
        img.src = cachedUrl;
        img.hidden = false;
        box.hidden = false;
        label.hidden = true;
      } else {
        img.hidden = true;
        box.hidden = !(shouldAutoLoad && pw && ph);
        if (shouldAutoLoad) {
          const mime = attachment.previewType;
          void loadCachedImageUrl(cacheKey, async () => {
            const bytes = await connector.download(room, message.id, "preview");
            return { bytes, mime };
          }).then((objectUrl) => {
            if (!objectUrl || !img.isConnected) {
              if (box.isConnected) box.hidden = true;
              return;
            }
            img.onload = () => {
              img.hidden = false;
              box.hidden = false;
              label.hidden = true;
              preview.classList.add("has-thumbnail");
            };
            img.onerror = () => {
              box.hidden = true;
              label.hidden = false;
            };
            img.src = objectUrl;
          });
        }
      }
      if (cachedUrl) preview.classList.add("has-thumbnail");
      box.append(img);
      preview.append(box, label);
      let hoverPrefetch: number | undefined;
      const clearHoverPrefetch = () => {
        if (hoverPrefetch !== undefined) { window.clearTimeout(hoverPrefetch); hoverPrefetch = undefined; }
      };
      preview.onpointerenter = () => {
        if (!connector.ready || !context.autoLoadImages() || attachment.previewIsOriginal ||
            (attachment.size ?? 0) > 10 * 1024 * 1024 || getCachedMediaUrl(`orig:${room}:${message.id}`)) return;
        clearHoverPrefetch();
        hoverPrefetch = window.setTimeout(() => {
          hoverPrefetch = undefined;
          if (preview.isConnected) context.prefetchAttachment?.(room, message);
        }, 100);
      };
      preview.onpointerleave = clearHoverPrefetch;
      preview.onpointerdown = () => {
        clearHoverPrefetch();
        context.prefetchAttachment?.(room, message);
      };
      const isSpoiler = /^SPOILER_/iu.test(attachment.name);
      if (isSpoiler) {
        preview.classList.add("spoiler-media");
        preview.dataset.revealed = "false";
      }
      preview.onclick = () => {
        if (isSpoiler && preview.dataset.revealed !== "true") {
          preview.dataset.revealed = "true";
          return;
        }
        clearHoverPrefetch();
        void context.showAttachment(room, message);
      };
      attachmentsRow.append(preview);
    }
    if (attachment.audioType) {
      const mime = attachment.audioType;
      const cachedAudio = getCachedMediaUrl(`audio:${room}:${message.id}`);
      const voicePlayer = createVoicePlayer({
        key: `${room}:${message.id}`,
        durationMs: attachment.durationMs,
        waveform: attachment.waveform,
        disabled: !connector.ready,
        initialTime: audioPositions.get(message.id),
        load: async () => cachedAudio ?? await loadCachedAudioUrl(`audio:${room}:${message.id}`, async () => {
          const bytes = await connector.download(room, message.id, "original");
          return { bytes, mime };
        }),
        getBlob: () => getCachedMediaBlob(`audio:${room}:${message.id}`),
        onTime: (seconds) => {
          if (audioPositions.size >= 200 && !audioPositions.has(message.id)) {
            audioPositions.delete(audioPositions.keys().next().value!);
          }
          audioPositions.set(message.id, seconds);
        },
        onEnded: () => audioPositions.delete(message.id),
      });
      const player = voicePlayer.element;
      if (!attachment.voice) {
        const name = document.createElement("span");
        name.className = "voice-file-name";
        name.textContent = attachment.name;
        name.title = attachment.name;
        voicePlayer.tools.before(name);
      }
      const save = document.createElement("button");
      save.type = "button";
      save.className = "voice-tool";
      save.dataset.icon = "download";
      save.disabled = !connector.ready;
      save.title = t("timeline.saveAudioPrefix", { name: attachment.name });
      save.setAttribute("aria-label", save.title);
      save.onclick = () => void context.showAttachment(room, message);
      voicePlayer.tools.append(save);
      const transcriptionMode = context.transcriptionMode?.();
      if (transcriptionMode && context.transcribeVoice) {
        const transcript = document.createElement("div");
        transcript.className = "voice-transcript";
        transcript.hidden = true;
        const transBtn = document.createElement("button");
        transBtn.type = "button";
        transBtn.className = "voice-transcribe voice-tool";
        transBtn.disabled = !connector.ready;
        transBtn.textContent = t("timeline.transcribeShort");
        transBtn.title = t(transcriptionMode === "local" ? "timeline.transcribeLocal" : "timeline.transcribeExternal");
        transBtn.setAttribute("aria-label", transBtn.title);
        transBtn.onclick = () => void context.transcribeVoice!(room, message, transcript, transcriptionMode);
        voicePlayer.tools.prepend(transBtn);
        player.append(transcript);
      }
      attachmentsRow.append(player);
    }
    if (attachment.videoType) attachmentsRow.append(renderVideo(context, connector, room, message, attachment));
    if (!attachment.audioType && !attachment.previewType && !attachment.videoType) {
      attachmentsRow.append(renderFileCard(context, connector, room, message, attachment));
    }
    item.append(attachmentsRow);
  }

  if (message.reactions?.length) {
    const bar = document.createElement("div");
    bar.className = "reaction-bar";
    for (const reaction of message.reactions) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "reaction-chip";
      chip.setAttribute("aria-pressed", String(Boolean(reaction.ownEventId)));
      chip.title = reaction.senders.join(", ");
      chip.textContent = `${reaction.key} ${reaction.count}`;
      chip.disabled = !connector.ready || !connector.toggleReaction;
      chip.onclick = () => void context.toggleReaction(room, message.id, reaction.key);
      bar.append(chip);
    }
    item.append(bar);
  }

  if (message.threadCount && message.threadCount > 0) {
    const threadBtn = document.createElement("button");
    threadBtn.type = "button";
    threadBtn.className = "thread-chip";
    threadBtn.textContent = t("timeline.threadChip", { count: message.threadCount });
    threadBtn.onclick = () => context.openThread(room, message);
    item.append(threadBtn);
  }

  // Time and send state live in the bubble, bottom right. Visible on the newest message or on hover.
  const foot = document.createElement("span");
  foot.className = "message-foot";
  const read = Boolean(message.read || message.readBy?.length);
  const tracked = mine && !message.missingKeys && connector.ready;
  if (tracked) {
    const sentLabel = document.createElement("span");
    sentLabel.className = "foot-label";
    sentLabel.dataset.text = t("timeline.stateSent") + " ";
    foot.append(sentLabel);
  }
  if (Number.isFinite(date.getTime())) {
    const time = document.createElement("time");
    time.dateTime = date.toISOString();
    time.dataset.text = clockLabel.format(date);
    foot.append(time);
  }
  if (tracked) {
    foot.dataset.state = read ? "read" : "sent";
    if (read) {
      const readLabel = document.createElement("span");
      readLabel.className = "foot-label";
      readLabel.dataset.text = " · " + t("timeline.stateRead");
      foot.append(readLabel);
    }
    const icon = sendStateIcon();
    foot.append(icon);
    foot.title = read ? t("timeline.stateRead") : t("timeline.stateSent");
  }
  // The foot floats over the bubble and adds no text: copy, search and tests see only the message.
  foot.setAttribute("aria-hidden", "true");
  if (foot.childElementCount) item.append(foot);

  if (message.readBy?.length) {
    // Read marker as in Matrix clients: the readers' avatars under the newest message they read.
    // Up to three avatars plus a count; the full list is in the tooltip.
    const names = message.readBy.map((id) => context.member?.(room, id)?.name || id);
    const seen = document.createElement("div");
    seen.className = "read-receipt";
    seen.title = t("timeline.readByTitle", { names: message.readBy.join(", ") });
    seen.setAttribute("aria-label", seen.title);
    seen.setAttribute("role", "img");
    message.readBy.slice(0, 3).forEach((id, index) => {
      const avatar = document.createElement("span");
      avatar.className = "avatar read-avatar";
      setAvatar(avatar, names[index], id, context.member?.(room, id)?.avatarUrl, context.loadAvatar);
      seen.append(avatar);
    });
    if (message.readBy.length > 3) {
      const more = document.createElement("span");
      more.className = "read-more";
      more.textContent = "+" + (message.readBy.length - 3);
      seen.append(more);
    }
    seen.dataset.names = names.join(", ");
    item.append(seen);
  }

  const actions: HTMLButtonElement[] = [];
  if (message.canReply && connector.toggleReaction) {
    const react = document.createElement("button");
    react.type = "button";
    react.className = "message-action";
    react.setAttribute("aria-label", t("timeline.react"));
    react.dataset.icon = "smile";
    react.title = t("timeline.react");
    react.onclick = () => context.openEmojiPicker(react, (emoji) => void context.toggleReaction(room, message.id, emoji));
    actions.push(react);
  }
  if (message.canReply) {
    const action = document.createElement("button");
    action.type = "button";
    action.className = "message-action";
    action.dataset.icon = "reply";
    action.textContent = t("timeline.reply");
    action.onclick = () => context.reply(room, message);
    actions.push(action);
  }
  if (message.canEdit) {
    const action = document.createElement("button");
    action.type = "button";
    action.className = "message-action";
    action.dataset.icon = "edit";
    action.textContent = t("common.edit");
    action.onclick = () => context.beginEdit(room, message);
    actions.push(action);
  }
  if (message.canRemove) {
    const action = document.createElement("button");
    action.type = "button";
    action.className = "message-action danger";
    action.dataset.removal = JSON.stringify([room, message.id]);
    action.dataset.icon = "trash";
    action.textContent = t("common.remove");
    action.onclick = () => void context.removeMessage(room, message);
    actions.push(action);
  }
  if (actions.length) {
    const bar = document.createElement("div");
    bar.className = "message-actions";
    bar.append(...actions);
    item.append(bar);
  }
  return item;
}

/** The video itself is the message: still frame with a centred play button, playback in place. */
function renderVideo(context: TimelineItemContext, connector: Connector, room: string, message: Message,
  attachment: NonNullable<Message["attachment"]>): HTMLElement {
  const mime = attachment.videoType!;
  const key = `video:${room}:${message.id}`;
  const card = document.createElement("div");
  card.className = "video-player-card";
  card.title = attachment.name;
  const width = attachment.width ?? attachment.previewWidth;
  const height = attachment.height ?? attachment.previewHeight;
  const shape = (w: number, h: number) => {
    const scale = Math.min(1, 400 / w, 300 / h);
    card.style.width = `${Math.max(120, Math.round(w * scale))}px`;
    card.style.aspectRatio = `${w} / ${h}`;
  };
  if (width && height) shape(width, height);
  const video = document.createElement("video");
  video.playsInline = true;
  video.preload = "metadata";
  video.setAttribute("aria-label", attachment.name);
  video.onloadedmetadata = () => {
    if (!(width && height) && video.videoWidth && video.videoHeight) shape(video.videoWidth, video.videoHeight);
  };
  const play = document.createElement("button");
  play.type = "button";
  play.className = "video-play";
  play.disabled = !connector.ready;
  play.setAttribute("aria-label", `${t("timeline.playVideo")}: ${attachment.name}`);
  const load = async () => getCachedMediaUrl(key) ?? await loadCachedAudioUrl(key, async () => {
    const bytes = await connector.download(room, message.id, "original");
    return { bytes, mime };
  });
  const show = (url: string) => { if (video.getAttribute("src") !== url) video.src = url; };
  play.onclick = async () => {
    card.classList.add("loading");
    play.disabled = true;
    const url = await load();
    card.classList.remove("loading");
    play.disabled = !connector.ready;
    if (!url) return;
    show(url);
    video.controls = true;
    card.classList.add("playing");
    void video.play().catch(() => {});
  };
  const cached = getCachedMediaUrl(key);
  if (cached) show(cached);
  if (connector.ready && context.autoLoadImages()) {
    if (attachment.posterType) {
      const posterType = attachment.posterType;
      void loadCachedImageUrl(`poster:${room}:${message.id}`, async () => {
        const bytes = await connector.download(room, message.id, "preview");
        return { bytes, mime: posterType };
      }).then((url) => { if (url) video.poster = url; });
    }
  }
  const expand = document.createElement("button");
  expand.type = "button";
  expand.className = "video-expand";
  expand.disabled = !connector.ready;
  expand.title = t("timeline.openOrSaveAttachment");
  expand.setAttribute("aria-label", `${t("timeline.openOrSaveAttachment")}: ${attachment.name}`);
  expand.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  expand.onpointerdown = () => context.prefetchAttachment?.(room, message);
  expand.onclick = (event) => {
    event.stopPropagation();
    video.pause();
    void context.showAttachment(room, message);
  };
  card.append(video, play, expand);
  return card;
}

export function botBadge(): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "bot-badge";
  badge.textContent = t("bots.badge");
  return badge;
}

const fileIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5"/></svg>';

const fileSizeFormatters = new Map<string, Intl.NumberFormat>();
function fileSize(bytes: number): string {
  const [value, unit] = bytes >= 1024 * 1024 ? [bytes / 1024 / 1024, "megabyte"] :
    bytes >= 1024 ? [bytes / 1024, "kilobyte"] : [bytes, "byte"];
  const frac = value < 10 ? 1 : 0;
  const key = `${getLocale()}:${unit}:${frac}`;
  let fmt = fileSizeFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(getLocale(), { style: "unit", unit, maximumFractionDigits: frac });
    fileSizeFormatters.set(key, fmt);
  }
  return fmt.format(value);
}

/** A file is one quiet card that opens as a whole. */
function renderFileCard(context: TimelineItemContext, connector: Connector, room: string, message: Message,
  attachment: NonNullable<Message["attachment"]>): HTMLElement {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "file-card";
  card.disabled = !connector.ready;
  card.title = t("timeline.openAttachmentPrefix", { name: attachment.name });
  card.setAttribute("aria-label", card.title);
  card.innerHTML = fileIcon;
  const text = document.createElement("span");
  const name = document.createElement("strong");
  name.textContent = attachment.name;
  const detail = document.createElement("small");
  const extension = /\.([a-z0-9]{1,8})$/iu.exec(attachment.name)?.[1].toUpperCase();
  detail.textContent = [extension, attachment.size ? fileSize(attachment.size) : ""].filter(Boolean).join(" · ");
  detail.hidden = !detail.textContent;
  text.append(name, detail);
  card.append(text);
  card.onclick = () => void context.showAttachment(room, message);
  return card;
}
