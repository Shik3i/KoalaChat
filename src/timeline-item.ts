import { createVoicePlayer } from "./voice-ui";
import type { Connector, Message } from "./connector";
import { safeHtml } from "./format";
import { formatDateTime, t, tp } from "./i18n";
import { getCachedMediaUrl, loadCachedAudioUrl, loadCachedImageUrl } from "./media-cache";
import { formatAudioDuration } from "./voice-recorder";
import { clockLabel, setAvatar, type AvatarLoader } from "./workspace";

const audioPositions = new Map<string, number>();

export const quickEmojis = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🔥", "👀"];

export type TimelineItemContext = {
  account(): string;
  connectorFor(room: string): Connector;
  autoLoadImages(): boolean;
  formattedCache: WeakMap<Message, string>;
  senderName(message: Message): string;
  excerpt(message?: Message): string;
  decorateCode(parent: HTMLElement): void;
  showAttachment(room: string, message: Message, kind?: "original" | "preview"): Promise<void>;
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
  openExternalLink(url: string): void;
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
  sender.textContent = context.senderName(message);
  sender.title = message.sender;
  meta.append(sender);
  if (message.edited) {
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
  } else if (message.html) {
    body.classList.add("formatted");
    let clean = context.formattedCache.get(message);
    if (clean === undefined) {
      clean = safeHtml(message.html);
      context.formattedCache.set(message, clean);
    }
    body.innerHTML = clean;
    context.decorateCode(body);
  } else {
    body.textContent = message.body;
  }
  item.append(body);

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
      const card = document.createElement("div");
      card.className = "location-card";
      const label = document.createElement("span");
      label.textContent = `📍 ${match[1]}, ${match[2]}`;
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.textContent = t("timeline.openOsm");
      openBtn.onclick = () => context.openExternalLink(
        `https://www.openstreetmap.org/?mlat=${match[1]}&mlon=${match[2]}#map=15/${match[1]}/${match[2]}`,
      );
      card.append(label, openBtn);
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
      preview.onclick = () => void context.showAttachment(room, message);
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
    if (attachment.videoType) {
      const card = document.createElement("div");
      card.className = "video-player-card";
      const playVidBtn = document.createElement("button");
      playVidBtn.type = "button";
      playVidBtn.disabled = !connector.ready;
      playVidBtn.textContent = t("timeline.playVideo");
      const videoEl = document.createElement("video");
      videoEl.controls = true;
      videoEl.playsInline = true;
      const cachedVideo = getCachedMediaUrl(`video:${room}:${message.id}`);
      if (cachedVideo) {
        videoEl.src = cachedVideo;
        videoEl.hidden = false;
        playVidBtn.hidden = true;
      } else {
        videoEl.hidden = true;
      }
      playVidBtn.onclick = async () => {
        playVidBtn.disabled = true;
        const mime = attachment.videoType!;
        const url = await loadCachedAudioUrl(`video:${room}:${message.id}`, async () => {
          const bytes = await connector.download(room, message.id, "original");
          return { bytes, mime };
        });
        playVidBtn.disabled = !connector.ready;
        if (!url) return;
        videoEl.src = url;
        videoEl.hidden = false;
        playVidBtn.hidden = true;
        void videoEl.play().catch(() => {});
      };
      card.append(playVidBtn, videoEl);
      attachmentsRow.append(card);
    }
    if (!attachment.audioType && !attachment.previewType) {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "attachment-open";
      open.disabled = !connector.ready;
      open.textContent = t("timeline.openAttachmentPrefix", { name: attachment.name });
      open.onclick = () => void context.showAttachment(room, message);
      attachmentsRow.append(open);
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
  const read = Boolean(message.readBy?.length);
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
  // The foot sits inside the message text but adds none: copy, search and tests see only the message.
  foot.setAttribute("aria-hidden", "true");
  if (foot.childElementCount) {
    // Inline at the end of the last text line when the message is plain text, else its own row.
    const textOnly = body.parentElement === item && !message.attachment && !message.poll && !message.checklist;
    const last = body.lastElementChild;
    const host = !textOnly ? item : !last ? body : /^(P|LI)$/u.test(last.tagName) ? last : item;
    if (host === item) foot.classList.add("block");
    host.append(foot);
  }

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
