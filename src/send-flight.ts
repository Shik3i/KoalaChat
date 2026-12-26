import { prefersReducedMotion } from "./motion";

/**
 * Smooth textbox-to-timeline send flight animation:
 * 1. Immediately reserves a growing slot at the bottom of `#timeline` so the history scrolls up
 *    smoothly *before* the homeserver responds.
 * 2. Launches a `position: fixed` clone of the outgoing bubble straight out of `#draft` along a
 *    GPU-composited curve (`transform` + `opacity` via Web Animations API) into the reserved slot.
 * 3. Docks the bubble seamlessly into the slot until the real synced event arrives (suppressing the
 *    duplicate entrance animation) or cancels cleanly on send failure, room switch, or manual scroll.
 */

const flightDurationMs = 420;
const flightEasing = "cubic-bezier(0.22, 1, 0.36, 1)";
const slotGapPx = 10;

export type SendFlightHandle = {
  room: string;
  sender: string;
  body: string;
  id: string;
  cancel(): void;
  finish(): void;
};

type ActiveFlight = {
  id: string;
  room: string;
  sender: string;
  body: string;
  slot: HTMLElement;
  bubble: HTMLElement;
  slotAnim?: Animation;
  bubbleAnim?: Animation;
  scrollFrame?: number;
  timer?: ReturnType<typeof setTimeout>;
  docked: boolean;
  disposed: boolean;
  dispose(): void;
};

export class SendFlightController {
  private readonly active: ActiveFlight[] = [];
  private readonly listenerAbort = new AbortController();

  constructor(
    private readonly scroller: HTMLElement,
    private readonly draft: HTMLTextAreaElement,
    private readonly onActiveChange: (hasActive: boolean) => void = () => {},
  ) {
    const cancelAll = () => {
      for (const flight of [...this.active]) {
        if (!flight.docked) flight.dispose();
      }
    };
    for (const type of ["wheel", "pointerdown", "touchstart"]) {
      scroller.addEventListener(type, cancelAll, { passive: true, signal: this.listenerAbort.signal });
    }
  }

  get hasActive(): boolean {
    return this.active.length > 0;
  }

  hasForRoom(room: string): boolean {
    return this.active.some((flight) => flight.room === room);
  }

  launch(input: {
    id: string;
    room: string;
    sender: string;
    body: string;
    renderIcon: () => HTMLElement;
  }): SendFlightHandle | undefined {
    if (prefersReducedMotion() || document.hidden || !input.body.trim()) return undefined;
    const fromRect = this.draft.getBoundingClientRect();
    const scrollerRect = this.scroller.getBoundingClientRect();
    if (!fromRect.width || !fromRect.height || !scrollerRect.width || !scrollerRect.height) return undefined;

    // Create the reserved slot inside `#timeline` (after VirtualTimeline's `after` spacer).
    const slot = document.createElement("div");
    slot.className = "send-flight-slot";
    slot.dataset.flightId = input.id;
    slot.setAttribute("aria-hidden", "true");
    slot.style.height = "0px";
    slot.style.overflow = "hidden";

    const bubble = document.createElement("article");
    bubble.className = "outgoing send-flight-bubble";
    bubble.dataset.flightId = input.id;
    bubble.setAttribute("aria-hidden", "true");
    const body = document.createElement("div");
    body.className = "pending-body";
    body.textContent = input.body;
    const foot = document.createElement("span");
    foot.className = "message-foot";
    foot.dataset.state = "sending";
    foot.append(input.renderIcon());
    body.append(foot);
    bubble.append(body);

    // Measure natural landing geometry inside the slot without leaving it visible yet.
    slot.append(bubble);
    this.scroller.append(slot);
    const bubbleRect = bubble.getBoundingClientRect();
    const slotRect = slot.getBoundingClientRect();
    const bubbleHeight = Math.max(40, Math.ceil(bubbleRect.height));
    const slotTargetHeight = bubbleHeight + slotGapPx;
    const targetWidth = Math.max(48, Math.ceil(bubbleRect.width));
    const alignLeft = document.documentElement.dataset.ownSide === "left" &&
      document.documentElement.dataset.chatStyle !== "irc";
    const scrollerStyle = getComputedStyle(this.scroller);
    const padBottom = parseFloat(scrollerStyle.paddingBottom) || 96;
    const targetLeft = alignLeft ? slotRect.left : slotRect.right - targetWidth;
    const targetTop = Math.max(scrollerRect.top + 8, scrollerRect.bottom - padBottom - bubbleHeight);

    // Detach bubble into fixed overlay layer during flight so clipping/overflow never cuts it off.
    bubble.remove();
    bubble.style.position = "fixed";
    bubble.style.left = `${targetLeft}px`;
    bubble.style.top = `${targetTop}px`;
    bubble.style.width = `${targetWidth}px`;
    bubble.style.margin = "0";
    bubble.style.pointerEvents = "none";
    bubble.style.zIndex = "45";
    bubble.style.transformOrigin = alignLeft ? "0% 100%" : "100% 100%";
    document.body.append(bubble);

    const dx = fromRect.left + (alignLeft ? 0 : Math.max(0, fromRect.width - targetWidth)) - targetLeft;
    const dy = fromRect.top - targetTop;

    const flight: ActiveFlight = {
      id: input.id,
      room: input.room,
      sender: input.sender,
      body: input.body,
      slot,
      bubble,
      docked: false,
      disposed: false,
      dispose: () => {
        if (flight.disposed) return;
        flight.disposed = true;
        if (flight.scrollFrame !== undefined) cancelAnimationFrame(flight.scrollFrame);
        if (flight.timer !== undefined) clearTimeout(flight.timer);
        flight.slotAnim?.cancel();
        flight.bubbleAnim?.cancel();
        flight.bubble.remove();
        flight.slot.remove();
        const index = this.active.indexOf(flight);
        if (index >= 0) this.active.splice(index, 1);
        this.onActiveChange(this.active.length > 0);
      },
    };
    this.active.push(flight);
    this.onActiveChange(true);

    // 1. Expand the reserved timeline slot smoothly and follow the growing bottom on every frame.
    const startTime = performance.now();
    const startScrollTop = this.scroller.scrollTop;
    const distanceFromBottom = Math.max(0, this.scroller.scrollHeight - startScrollTop - this.scroller.clientHeight);
    const slotAnim = typeof slot.animate === "function"
      ? slot.animate(
        [{ height: "0px" }, { height: `${slotTargetHeight}px` }],
        { duration: flightDurationMs, easing: flightEasing, fill: "forwards" },
      )
      : undefined;
    flight.slotAnim = slotAnim;

    const followScroll = (now: number) => {
      if (flight.disposed) return;
      const progress = Math.min(1, (now - startTime) / flightDurationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const maxScroll = Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
      this.scroller.scrollTop = distanceFromBottom <= 2
        ? maxScroll
        : startScrollTop + (maxScroll - startScrollTop) * eased;
      if (progress < 1) {
        flight.scrollFrame = requestAnimationFrame(followScroll);
      } else {
        this.scroller.scrollTop = maxScroll;
        flight.scrollFrame = undefined;
      }
    };
    flight.scrollFrame = requestAnimationFrame(followScroll);

    // 2. Fly the bubble cleanly out of the textbox into its exact right-aligned landing slot.
    const bubbleAnim = typeof bubble.animate === "function"
      ? bubble.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.94)`, opacity: 0.78 },
          { transform: `translate3d(${dx * 0.18}px, ${dy * 0.14 - 8}px, 0) scale(1.015)`, opacity: 1, offset: 0.65 },
          { transform: "translate3d(0px, 0px, 0) scale(1)", opacity: 1 },
        ],
        { duration: flightDurationMs, easing: flightEasing, fill: "forwards" },
      )
      : undefined;
    flight.bubbleAnim = bubbleAnim;

    const dock = () => {
      if (flight.disposed) return;
      flight.docked = true;
      flight.slotAnim?.cancel();
      flight.bubbleAnim?.cancel();
      flight.slot.style.height = "";
      flight.slot.style.overflow = "";
      flight.bubble.style.position = "";
      flight.bubble.style.left = "";
      flight.bubble.style.top = "";
      flight.bubble.style.width = "";
      flight.bubble.style.margin = "";
      flight.bubble.style.zIndex = "";
      flight.bubble.style.transformOrigin = "";
      flight.bubble.style.transform = "";
      flight.bubble.style.opacity = "";
      flight.slot.replaceChildren(flight.bubble);
      this.scroller.scrollTop = this.scroller.scrollHeight;
      // Safety net: never leave a docked ghost bubble orphaned forever if sync never matches.
      flight.timer = setTimeout(() => flight.dispose(), 8_000);
    };

    if (bubbleAnim) {
      bubbleAnim.onfinish = dock;
      bubbleAnim.oncancel = () => { if (!flight.disposed && !flight.docked) flight.dispose(); };
    } else {
      dock();
    }

    return {
      room: input.room,
      sender: input.sender,
      body: input.body,
      id: input.id,
      cancel: () => flight.dispose(),
      finish: () => flight.dispose(),
    };
  }

  /** Completes the matching flight when the real synced message lands in `#timeline`. */
  completeMatch(room: string, sender: string, body: string): boolean {
    const index = this.active.findIndex((flight) =>
      flight.room === room && flight.sender === sender && flight.body === body);
    if (index < 0) return false;
    this.active[index].dispose();
    return true;
  }

  cancelRoom(room?: string) {
    for (const flight of [...this.active]) {
      if (!room || flight.room === room) flight.dispose();
    }
  }

  dispose() {
    this.listenerAbort.abort();
    this.cancelRoom();
  }
}
