import { EndGlide, scrollIntoNearest } from "./scroll";
import type { Message } from "./connector";
import { formatLongDay, getLocale, t } from "./i18n";

type Anchor = { id: string; offset: number } | "end";
type Row = { node: HTMLElement; message: Message; quoted?: Message; marked: boolean; unread: boolean; ready: boolean; dayKey: string; grouped: boolean; groupEnd: boolean; lastBySender: boolean };

const virtualThreshold = 80;
const estimatedHeight = 112;
const emptyMessages: Message[] = [];
/** Length of the CSS animation `message-arrive`. */
const arrivalMs = 320;
/** More new messages than this at once (catching up after a break) appear without the entrance. */
const maxArrivals = 6;

const dayKeyCache = new Map<number, string>();
function localDayKey(timestamp: number): string {
  const bucket = Math.floor(timestamp / 60_000);
  const cached = dayKeyCache.get(bucket);
  if (cached !== undefined) return cached;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  if (dayKeyCache.size > 4096) dayKeyCache.clear();
  dayKeyCache.set(bucket, key);
  return key;
}

function formatDayLabel(timestamp: number): string {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((today - target) / 86_400_000);
  if (diffDays === 0) return t("common.today");
  if (diffDays === 1) return t("common.yesterday");
  return formatLongDay(date);
}

export class VirtualTimeline {
  private readonly before = this.spacer();
  private readonly after = this.spacer();
  private readonly nodes = new Map<string, Row>();
  private readonly roomPositions = new Map<string, { anchor: Anchor; heights: Map<string, number> }>();
  private readonly observer: ResizeObserver;
  private heights = new Map<string, number>();
  private offsets = [0];
  private indices = new Map<string, number>();
  private lastBySender = new Map<string, string>();
  private messages = emptyMessages;
  private room?: string;
  private readPosition?: string;
  private unreadStart?: string;
  private ready = false;
  private scrollFrame?: number;
  private renderedLocale = getLocale();
  private readonly glide: EndGlide;
  /** Whether the user is pinned to the end; preserved across async row growth (images, link previews). */
  private atEnd = true;
  private lastScrollTop = 0;
  private cachedPadBottom?: number;
  /** When a message came in; a row that is rendered anew meanwhile continues its entrance. */
  private readonly arrivals = new Map<string, number>();
  private readonly animatedOutgoing = new Map<string, number>();
  invalidate() { this.renderedLocale = ""; }

  constructor(private readonly scroller: HTMLElement,
    private readonly renderMessage: (room: string, message: Message, quoted?: Message, grouped?: boolean) => HTMLElement,
    private readonly updated: () => void, private readonly loadEarlier: () => void,
    private readonly onOutgoingLanded?: (room: string, sender: string, body: string) => void) {
    scroller.append(this.before, this.after);
    this.glide = new EndGlide(scroller);
    this.observer = new ResizeObserver((entries) => {
      const anchor = this.capture();
      let firstChanged = this.messages.length;
      for (const { target, borderBoxSize } of entries) {
        const node = target as HTMLElement;
        const id = node.dataset.timelineEvent!;
        const height = borderBoxSize[0]?.blockSize ?? node.offsetHeight;
        const prev = this.heights.get(id);
        if (height > 0 && this.nodes.get(id)?.node === node && (prev === undefined || Math.abs(prev - height) > 0.5)) {
          this.heights.set(id, height);
          firstChanged = Math.min(firstChanged, this.indices.get(id) ?? 0);
        }
      }
      if (firstChanged < this.messages.length) {
        // A message that just came in and grows (picture, formula) keeps gliding; opening a chat does not.
        const arrived = this.arrivals.get(this.messages[firstChanged].id);
        const glide = anchor === "end" && !this.glide.active && arrived !== undefined && performance.now() - arrived < 3000;
        const before = scroller.scrollTop;
        this.measureOffsets(firstChanged);
        this.restore(anchor);
        const growth = scroller.scrollTop - before;
        if (glide && growth > 1) this.glide.start(growth);
      }
    });
    scroller.addEventListener("scroll", () => {
      // Update end-pinning synchronously so a resize in the same frame sees user scroll intent.
      this.syncAtEnd();
      if (this.scrollFrame !== undefined) return;
      this.scrollFrame = requestAnimationFrame(() => {
        this.scrollFrame = undefined;
        this.renderAt(scroller.scrollTop);
      });
    }, { passive: true });
    scroller.addEventListener("wheel", (event) => {
      if (event.deltaY < 0 && scroller.scrollTop < 64) this.loadEarlier();
    }, { passive: true });
    scroller.addEventListener("keydown", (event) => this.navigate(event));
  }

  set(room: string | undefined, messages: Message[] | undefined, readPosition: string | undefined, ready: boolean, unreadStart?: string) {
    const items = messages ?? emptyMessages;
    const sameRoom = this.room === room;
    const sameItems = this.messages === items;
    const locale = getLocale();
    const sameLocale = this.renderedLocale === locale;
    if (sameRoom && sameLocale && this.messages === items && this.readPosition === readPosition &&
        this.unreadStart === unreadStart && this.ready === ready) return;
    let anchor = this.capture();
    // The last message that stays: how far it moves up is how far the view glides.
    const follow = sameRoom && sameLocale && anchor === "end" ? this.followed(items) : undefined;
    const visibleBefore = follow ? this.positionOf(follow) : undefined;
    if (!sameRoom || !sameLocale) {
      this.glide.cancel();
      this.arrivals.clear();
      this.animatedOutgoing.clear();
      if (!sameRoom && this.room) {
        this.roomPositions.delete(this.room);
        this.roomPositions.set(this.room, { anchor, heights: this.heights });
        if (this.roomPositions.size > 8) this.roomPositions.delete(this.roomPositions.keys().next().value!);
      }
      if (!sameRoom) {
        const previous = room ? this.roomPositions.get(room) : undefined;
        anchor = previous?.anchor ?? "end";
        this.heights = previous?.heights ?? new Map();
      }
      for (const row of this.nodes.values()) this.remove(row.node);
      this.nodes.clear();
    }
    this.renderedLocale = locale;
    this.room = room;
    this.messages = items;
    this.readPosition = readPosition;
    this.unreadStart = unreadStart;
    this.ready = ready;
    if (!sameRoom || !sameItems) {
      const prevLen = this.messages.length;
      const canAppendTail = sameRoom && items.length > prevLen && prevLen > 0 &&
        this.offsets.length === prevLen + 1 &&
        items[prevLen - 1] === this.messages[prevLen - 1] &&
        items[0] === this.messages[0];
      if (canAppendTail) {
        let offset = this.offsets[prevLen];
        for (let i = prevLen; i < items.length; i++) {
          const msg = items[i];
          this.indices.set(msg.id, i);
          if (!msg.missingKeys) this.lastBySender.set(msg.sender, msg.id);
          offset += this.heights.get(msg.id) ?? estimatedHeight;
          this.offsets.push(offset);
        }
      } else {
        this.indices = new Map(items.map((message, index) => [message.id, index]));
        this.lastBySender = new Map();
        for (let i = items.length - 1; i >= 0; i--) {
          const msg = items[i];
          if (!msg.missingKeys && !this.lastBySender.has(msg.sender)) this.lastBySender.set(msg.sender, msg.id);
        }
        for (const id of this.heights.keys()) if (!this.indices.has(id)) this.heights.delete(id);
        this.measureOffsets();
      }
    }
    if (follow && !sameItems) {
      this.noteArrivals(follow);
    } else if (sameRoom && !sameItems && this.animatedOutgoing.size > 0) {
      this.matchExpectedOutgoing(items);
    }
    if (visibleBefore === undefined) {
      this.restore(anchor);
      return;
    }
    this.glide.cancel();
    this.restore(anchor);
    const visibleAfter = this.positionOf(follow!);
    const shift = visibleAfter === undefined ? 0 : visibleBefore - visibleAfter;
    if (shift > 0.5) this.glide.start(shift);
  }

  /** Back to the newest message: from far up the view starts one screen above it. */
  glideToEnd() {
    const { scrollHeight, scrollTop, clientHeight } = this.scroller;
    const distance = scrollHeight - scrollTop - clientHeight;
    this.restore("end");
    this.glide.start(distance);
  }

  /** Runs a layout change around the list; a view at the end stays there. */
  keepEnd(change: () => void) {
    const atEnd = this.capture() === "end";
    change();
    if (atEnd && !this.glide.active) {
      this.scroller.scrollTop = this.scroller.scrollHeight;
      this.lastScrollTop = this.scroller.scrollTop;
    }
  }

  /** True while the view glides after new messages: it counts as being at the end. */
  get following(): boolean {
    return this.glide.active;
  }

  private followed(items: Message[]): string | undefined {
    if (!this.messages.length || !items.length) return;
    const last = this.messages[this.messages.length - 1].id;
    if (items[items.length - 1].id === last) return last;
    const next = new Set(items.map((message) => message.id));
    return this.messages.findLast((message) => next.has(message.id))?.id;
  }

  /** Top of a row relative to the visible area. */
  private positionOf(id: string): number | undefined {
    const node = this.nodes.get(id)?.node;
    return node ? node.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top : undefined;
  }

  /** Marks an outgoing message whose flight animation is already playing so sync handoff does not re-animate it. */
  expectOutgoing(sender: string, body: string) {
    const fp = `${sender}\u0000${body}`;
    this.animatedOutgoing.set(fp, performance.now());
  }

  private matchExpectedOutgoing(items: Message[]) {
    const now = performance.now();
    for (const [fp, at] of this.animatedOutgoing) if (now - at > 10_000) this.animatedOutgoing.delete(fp);
    for (let i = items.length - 1; i >= 0 && this.animatedOutgoing.size > 0; i--) {
      const message = items[i];
      if (message.id.startsWith("~")) continue;
      const fp = `${message.sender}\u0000${message.body}`;
      const seen = this.animatedOutgoing.get(fp);
      if (seen !== undefined && now - seen < 10_000) {
        this.animatedOutgoing.delete(fp);
        if (this.room) this.onOutgoingLanded?.(this.room, message.sender, message.body);
      }
    }
  }

  private noteArrivals(follow: string) {
    const now = performance.now();
    for (const [id, at] of this.arrivals) if (now - at > 3000) this.arrivals.delete(id);
    for (const [fp, at] of this.animatedOutgoing) if (now - at > 10_000) this.animatedOutgoing.delete(fp);
    const fresh = this.messages.slice((this.indices.get(follow) ?? this.messages.length) + 1);
    if (fresh.length > maxArrivals) return;
    for (const message of fresh) {
      if (this.arrivals.has(message.id)) continue;
      const fp = `${message.sender}\u0000${message.body}`;
      if (message.id.startsWith("~")) {
        this.animatedOutgoing.set(fp, now);
      } else {
        const seen = this.animatedOutgoing.get(fp);
        if (seen !== undefined && now - seen < 10_000) {
          this.animatedOutgoing.delete(fp);
          if (this.room) this.onOutgoingLanded?.(this.room, message.sender, message.body);
          continue;
        }
      }
      this.arrivals.set(message.id, now);
    }
  }

  focusMessage(id: string): boolean {
    const index = this.indices.get(id);
    if (index === undefined) return false;
    this.glide.cancel();
    if (!this.nodes.has(id)) {
      const offset = this.offsets[index];
      this.renderAt(offset);
      this.scroller.scrollTop = offset;
    }
    const article = this.nodes.get(id)?.node.querySelector("article");
    article?.focus({ preventScroll: true });
    if (article) scrollIntoNearest(article, { block: "nearest" });
    this.syncAtEnd();
    return Boolean(article);
  }

  private navigate(event: KeyboardEvent) {
    const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!direction || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (target !== this.scroller && !(target instanceof HTMLElement && target.tagName === "ARTICLE")) return;
    const current = target instanceof HTMLElement && target.dataset.eventId ? this.indices.get(target.dataset.eventId) : undefined;
    const fallback = this.indexAt(this.scroller.scrollTop);
    const next = this.messages[current === undefined ? fallback : current + direction];
    if (!next && direction < 0) this.loadEarlier();
    if (next && this.focusMessage(next.id)) event.preventDefault();
  }

  private spacer() {
    const node = document.createElement("div");
    node.className = "timeline-spacer";
    node.setAttribute("aria-hidden", "true");
    return node;
  }

  private measureOffsets(start = 0) {
    this.offsets.length = this.messages.length + 1;
    for (let index = start; index < this.messages.length; index++) {
      this.offsets[index + 1] = this.offsets[index] + (this.heights.get(this.messages[index].id) ?? estimatedHeight);
    }
  }

  private indexAt(offset: number): number {
    let first = 0;
    let last = Math.max(0, this.messages.length - 1);
    while (first < last) {
      const middle = Math.floor((first + last) / 2);
      if (this.offsets[middle + 1] <= offset) first = middle + 1;
      else last = middle;
    }
    return first;
  }

  private isNearEnd(): boolean {
    const { scrollTop, scrollHeight, clientHeight } = this.scroller;
    return !this.messages.length || this.glide.active || scrollHeight - scrollTop - clientHeight < 80;
  }

  private syncAtEnd() {
    this.atEnd = this.isNearEnd();
    this.lastScrollTop = this.scroller.scrollTop;
  }

  private capture(): Anchor {
    // Only re-check distance if scrollTop dropped before a scroll event fired (e.g. programmatic scroll up or shrink clamp).
    if (this.scroller.scrollTop < this.lastScrollTop - 2) this.atEnd = this.isNearEnd();
    this.lastScrollTop = this.scroller.scrollTop;
    if (!this.messages.length || this.glide.active || this.atEnd) return "end";
    const index = this.indexAt(this.scroller.scrollTop);
    return { id: this.messages[index].id, offset: this.scroller.scrollTop - this.offsets[index] };
  }

  private restore(anchor: Anchor) {
    // A running glide reads the new end on its next frame.
    if (anchor === "end" && this.glide.active) {
      this.renderAt(this.scroller.scrollTop);
      this.atEnd = true;
      this.lastScrollTop = this.scroller.scrollTop;
      return;
    }
    const index = anchor === "end" ? undefined : this.indices.get(anchor.id);
    if (this.cachedPadBottom === undefined) {
      this.cachedPadBottom = parseFloat(getComputedStyle(this.scroller).paddingBottom) || 0;
    }
    const padBottom = index === undefined ? this.cachedPadBottom : 0;
    const offset = index === undefined ? Math.max(0, this.offsets.at(-1)! + padBottom - this.scroller.clientHeight) :
      this.offsets[index] + (anchor === "end" ? 0 : anchor.offset);
    this.renderAt(offset);
    this.scroller.scrollTop = index === undefined ? this.scroller.scrollHeight : offset;
    this.atEnd = index === undefined;
    this.lastScrollTop = this.scroller.scrollTop;
  }

  private remove(node: HTMLElement) {
    for (const media of node.querySelectorAll<HTMLMediaElement>("audio, video")) media.pause();
    this.observer.unobserve(node);
    node.remove();
  }

  private renderAt(offset: number) {
    const height = this.scroller.clientHeight;
    const virtual = this.messages.length > virtualThreshold;
    const overscan = Math.max(height, 500);
    const start = virtual ? this.indexAt(Math.max(0, offset - overscan)) : 0;
    const end = virtual ? this.indexAt(offset + height + overscan) + 1 : this.messages.length;
    this.before.style.height = `${this.offsets[start]}px`;
    this.after.style.height = `${this.offsets.at(-1)! - this.offsets[end]}px`;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const activeRow = active?.closest<HTMLElement>("[data-timeline-event]");
    const activeId = activeRow?.dataset.timelineEvent;
    const activeIndex = activeId ? this.indices.get(activeId) : undefined;
    for (const [id, row] of this.nodes) {
      const index = this.indices.get(id);
      if (index !== undefined && index >= start && index < end) continue;
      if (id === activeId) this.scroller.focus({ preventScroll: true });
      this.remove(row.node);
      this.nodes.delete(id);
    }
    let insertBefore = this.before.nextElementSibling;
    for (let index = start; index < end; index++) {
      const message = this.messages[index];
      const previous = index > 0 ? this.messages[index - 1] : undefined;
      const dayKey = localDayKey(message.timestamp);
      const prevDayKey = previous ? localDayKey(previous.timestamp) : "";
      const showDay = Boolean(dayKey && dayKey !== prevDayKey);
      const grouped = Boolean(!showDay && previous && !previous.missingKeys && !message.missingKeys &&
        previous.sender === message.sender && message.timestamp >= previous.timestamp &&
        message.timestamp - previous.timestamp < 180_000);
      const next = index + 1 < this.messages.length ? this.messages[index + 1] : undefined;
      const nextMsgDayKey = next ? localDayKey(next.timestamp) : "";
      const nextGrouped = Boolean(next && nextMsgDayKey === dayKey && !message.missingKeys && !next.missingKeys &&
        next.sender === message.sender && next.timestamp >= message.timestamp &&
        next.timestamp - message.timestamp < 180_000);
      const groupEnd = !nextGrouped;
      const lastBySender = this.lastBySender.get(message.sender) === message.id;
      const quotedIndex = message.replyTo ? this.indices.get(message.replyTo) : undefined;
      const quoted = quotedIndex === undefined ? undefined : this.messages[quotedIndex];
      const marked = message.id === this.readPosition;
      const unread = message.id === this.unreadStart;
      const nextDayKey = showDay ? dayKey : "";
      let row = this.nodes.get(message.id);
      const sameContent = Boolean(row && row.message === message && row.quoted === quoted && row.ready === this.ready);
      if (sameContent && row) {
        if (row.dayKey !== nextDayKey) {
          const sep = row.node.querySelector<HTMLElement>(":scope > .date-separator");
          if (nextDayKey) {
            const label = formatDayLabel(message.timestamp);
            if (sep) sep.textContent = label;
            else {
              const separator = document.createElement("div");
              separator.className = "date-separator";
              separator.textContent = label;
              row.node.prepend(separator);
            }
          } else {
            sep?.remove();
          }
          row.dayKey = nextDayKey;
        }
        if (row.grouped !== grouped) {
          row.node.querySelector<HTMLElement>(":scope > article")?.classList.toggle("grouped", grouped);
          row.grouped = grouped;
        }
        if (row.groupEnd !== groupEnd) {
          row.node.querySelector<HTMLElement>(":scope > article")?.classList.toggle("group-end", groupEnd);
          row.groupEnd = groupEnd;
        }
        if (row.lastBySender !== lastBySender) {
          row.node.querySelector<HTMLElement>(":scope > article")?.classList.toggle("last-by-sender", lastBySender);
          row.lastBySender = lastBySender;
        }
        if (row.marked !== marked) {
          const marker = row.node.querySelector<HTMLElement>(":scope > .read-position");
          if (marked && !marker) {
            const nextMarker = document.createElement("div");
            nextMarker.className = "read-position";
            nextMarker.textContent = t("timeline.savedReadPosition");
            row.node.append(nextMarker);
          } else if (!marked && marker) {
            marker.remove();
          }
          row.marked = marked;
        }
        if (row.unread !== unread) {
          const divider = row.node.querySelector<HTMLElement>(":scope > .unread-divider");
          if (unread && !divider) {
            const nextDivider = document.createElement("div");
            nextDivider.className = "unread-divider";
            nextDivider.setAttribute("role", "separator");
            const label = document.createElement("span");
            label.textContent = t("timeline.unreadDivider");
            nextDivider.append(label);
            const art = row.node.querySelector(":scope > article");
            if (art) row.node.insertBefore(nextDivider, art);
            else row.node.prepend(nextDivider);
          } else if (!unread && divider) {
            divider.remove();
          }
          row.unread = unread;
        }
        if (row.node !== insertBefore) this.scroller.insertBefore(row.node, insertBefore);
        insertBefore = row.node.nextElementSibling;
      } else {
        const node = document.createElement("div");
        node.className = "timeline-row";
        node.dataset.timelineEvent = message.id;
        if (showDay) {
          const separator = document.createElement("div");
          separator.className = "date-separator";
          separator.textContent = formatDayLabel(message.timestamp);
          node.append(separator);
        }
        if (unread) {
          const divider = document.createElement("div");
          divider.className = "unread-divider";
          divider.setAttribute("role", "separator");
          const label = document.createElement("span");
          label.textContent = t("timeline.unreadDivider");
          divider.append(label);
          node.append(divider);
        }
        const article = this.renderMessage(this.room!, message, quoted, grouped);
        article.classList.toggle("group-end", groupEnd);
        article.classList.toggle("last-by-sender", lastBySender);
        const arrived = this.arrivals.get(message.id);
        const entering = arrived === undefined ? arrivalMs : performance.now() - arrived;
        if (entering < arrivalMs) {
          article.classList.add("message-arrive");
          article.style.animationDelay = `${-Math.round(entering)}ms`;
        }
        if (row && message.readBy?.length && message.readBy.join("\0") !== row.message.readBy?.join("\0")) {
          article.querySelector(".read-receipt")?.classList.add("read-receipt-enter");
        }
        node.append(article);
        if (marked) {
          const marker = document.createElement("div");
          marker.className = "read-position";
          marker.textContent = t("timeline.savedReadPosition");
          node.append(marker);
        }
        this.scroller.insertBefore(node, row?.node ?? insertBefore);
        if (row) {
          const controls = "button, a[href]";
          const focusIndex = activeIndex === index ? Array.from(row.node.querySelectorAll(controls)).indexOf(active!) : -1;
          this.remove(row.node);
          if (activeIndex === index) {
            const replacement = focusIndex < 0 ? article : article.querySelectorAll<HTMLElement>(controls)[focusIndex] ?? article;
            replacement.focus({ preventScroll: true });
          }
        }
        row = { node, message, quoted, marked, unread, ready: this.ready, dayKey: nextDayKey, grouped, groupEnd, lastBySender };
        this.nodes.set(message.id, row);
        this.observer.observe(node);
        insertBefore = node.nextElementSibling;
      }
    }
    const newest = this.messages.length ? this.nodes.get(this.messages[this.messages.length - 1].id)?.node : undefined;
    for (const node of this.scroller.querySelectorAll(":scope > .timeline-row.newest")) if (node !== newest) node.classList.remove("newest");
    newest?.classList.add("newest");
    this.updated();
  }
}
