import type { Connector, Message } from "./connector";
import { safeHtml } from "./format";
import { formatDateTime, t, tp } from "./i18n";
import { getCachedMediaUrl, loadCachedAudioUrl, loadCachedImageUrl } from "./media-cache";
import { formatAudioDuration } from "./voice-recorder";
import { clockLabel } from "./workspace";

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
};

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
      preview.setAttribute("aria-label", t("timeline.previewPrefix", { name: attachment.name }));
      preview.disabled = !connector.ready;
      const box = document.createElement("span");
      box.className = "inline-preview-box";
      const img = document.createElement("img");
      img.className = "inline-preview-image";
      img.alt = "";
      const label = document.createElement("span");
      label.className = "inline-image-label";
      label.textContent = t("timeline.previewPrefix", { name: attachment.name });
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
            };
            img.onerror = () => {
              box.hidden = true;
            };
            img.src = objectUrl;
          });
        }
      }
      box.append(img);
      preview.append(box, label);
      preview.onclick = () => void context.showAttachment(room, message, "preview");
      attachmentsRow.append(preview);
    }
    if (attachment.audioType) {
      const player = document.createElement("div");
      player.className = "voice-player";
      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "voice-play";
      playBtn.disabled = !connector.ready;
      playBtn.textContent = t("timeline.playAudio");
      const audioEl = document.createElement("audio");
      audioEl.controls = true;
      audioEl.preload = "none";
      const cachedAudio = getCachedMediaUrl(`audio:${room}:${message.id}`);
      if (cachedAudio) {
        audioEl.src = cachedAudio;
        audioEl.hidden = false;
      } else {
        audioEl.hidden = true;
      }
      audioEl.ontimeupdate = () => {
        if (audioEl.currentTime > 0) {
          if (audioPositions.size >= 200 && !audioPositions.has(message.id)) {
            audioPositions.delete(audioPositions.keys().next().value!);
          }
          audioPositions.set(message.id, audioEl.currentTime);
        }
      };
      audioEl.onended = () => {
        audioPositions.delete(message.id);
        playBtn.textContent = t("timeline.playAudio");
      };
      audioEl.onpause = () => { if (!audioEl.ended) playBtn.textContent = t("timeline.playAudio"); };
      audioEl.onplay = () => { playBtn.textContent = t("timeline.pauseAudio"); };
      playBtn.onclick = async () => {
        if (audioEl.src && !audioEl.paused) {
          audioEl.pause();
          return;
        }
        if (!audioEl.src) {
          playBtn.disabled = true;
          const mime = attachment.audioType!;
          const url = await loadCachedAudioUrl(`audio:${room}:${message.id}`, async () => {
            const bytes = await connector.download(room, message.id, "original");
            return { bytes, mime };
          });
          playBtn.disabled = !connector.ready;
          if (!url) return;
          audioEl.src = url;
          audioEl.hidden = false;
          const savedTime = audioPositions.get(message.id);
          if (savedTime && Number.isFinite(savedTime)) audioEl.currentTime = savedTime;
        }
        void audioEl.play().catch(() => {});
      };
      const durationBadge = document.createElement("span");
      durationBadge.className = "voice-duration";
      durationBadge.textContent = attachment.durationMs ? formatAudioDuration(attachment.durationMs) : t("timeline.audioLabel");
      const speeds = [1, 1.5, 2];
      let speedIdx = 0;
      const speedBtn = document.createElement("button");
      speedBtn.type = "button";
      speedBtn.className = "voice-speed";
      speedBtn.textContent = "1×";
      speedBtn.title = t("timeline.playbackSpeed");
      speedBtn.onclick = () => {
        speedIdx = (speedIdx + 1) % speeds.length;
        const rate = speeds[speedIdx];
        audioEl.playbackRate = rate;
        speedBtn.textContent = `${rate}×`;
      };
      player.append(playBtn, durationBadge, speedBtn, audioEl);
      const transcriptionMode = context.transcriptionMode?.();
      if (transcriptionMode && context.transcribeVoice) {
        const transcript = document.createElement("div");
        transcript.className = "voice-transcript";
        transcript.hidden = true;
        const transBtn = document.createElement("button");
        transBtn.type = "button";
        transBtn.className = "voice-transcribe";
        transBtn.disabled = !connector.ready;
        transBtn.textContent = t(transcriptionMode === "local" ? "timeline.transcribeLocal" : "timeline.transcribeExternal");
        transBtn.onclick = () => void context.transcribeVoice!(room, message, transcript, transcriptionMode);
        player.append(transBtn, transcript);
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
    const open = document.createElement("button");
    open.type = "button";
    open.className = "attachment-open";
    open.disabled = !connector.ready;
    open.textContent = attachment.audioType
      ? t("timeline.saveAudioPrefix", { name: attachment.name })
      : t("timeline.openAttachmentPrefix", { name: attachment.name });
    open.onclick = () => void context.showAttachment(room, message);
    attachmentsRow.append(open);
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

  if (message.readBy?.length) {
    const seen = document.createElement("small");
    seen.className = "read-receipt";
    seen.title = t("timeline.readByTitle", { names: message.readBy.join(", ") });
    seen.setAttribute("aria-label", seen.title);
    seen.textContent = message.readBy.length === 1
      ? t("timeline.readBySingle")
      : t("timeline.readByMulti", { count: message.readBy.length });
    item.append(seen);
  } else if (mine && !message.missingKeys && connector.ready) {
    const sent = document.createElement("small");
    sent.className = "delivery-mark";
    sent.setAttribute("aria-hidden", "true");
    sent.textContent = "✓";
    item.append(sent);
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
