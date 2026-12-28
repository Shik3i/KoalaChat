import { prefersReducedMotion } from "./motion";

/**
 * Scrolls `node` into view inside its nearest scroll container only. Plain `scrollIntoView`
 * also scrolls every scrollable ancestor up to the document, which moved the whole window (F-36).
 */
export function scrollIntoNearest(node: Element, options: ScrollIntoViewOptions = {}): void {
  node.scrollIntoView({ ...options, container: "nearest" } as ScrollIntoViewOptions);
}

/** Time constant of the glide: about 95 % of the way is done after three of these. */
const glideTau = 85;

/**
 * Follows the end of a scroll container softly: instead of jumping there, the view glides after new
 * content. The target is read again on every frame, so content that grows on the way (images, a bot
 * that keeps writing) extends the same movement. Any scrolling by the user or other code ends it.
 */
export class EndGlide {
  private frame?: number;
  private position = 0;
  private written = 0;

  constructor(private readonly scroller: HTMLElement) {
    const cancel = () => this.cancel();
    for (const type of ["wheel", "pointerdown", "touchstart", "keydown"]) {
      scroller.addEventListener(type, cancel, { passive: true });
    }
  }

  get active(): boolean {
    return this.frame !== undefined;
  }

  cancel() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  /** Glides from `distance` pixels above the end; respects `data-anim-scroll` (smooth/spring/native/instant). */
  start(distance: number) {
    const end = this.end();
    const mode = document.documentElement.dataset.animScroll ?? "smooth";
    const from = Math.max(0, end - Math.min(distance, this.scroller.clientHeight));
    this.cancel();
    if (prefersReducedMotion() || mode === "instant" || document.hidden || end - from < 1) {
      this.scroller.scrollTop = this.scroller.scrollHeight;
      return;
    }
    if (mode === "native") {
      this.scroller.scrollTo({ top: this.scroller.scrollHeight, behavior: "smooth" });
      return;
    }
    const tau = mode === "spring" ? 55 : glideTau;
    let velocity = 0;
    this.move(from);
    let last = performance.now();
    const step = (now: number) => {
      this.frame = undefined;
      // Something else scrolled in between (a jump to a message, the scrollbar): that wins.
      if (Math.abs(this.scroller.scrollTop - this.written) > 2) return;
      const target = this.end();
      const elapsed = Math.min(50, Math.max(1, now - last));
      last = now;
      if (mode === "spring") {
        const dt = elapsed / 1000;
        const displacement = target - this.position;
        velocity += (displacement * 180 - velocity * 19) * dt;
        this.position += velocity * dt;
        if (Math.abs(target - this.position) < 0.6 && Math.abs(velocity) < 5) {
          this.scroller.scrollTop = this.scroller.scrollHeight;
          return;
        }
      } else {
        this.position += (target - this.position) * (1 - Math.exp(-elapsed / tau));
        if (Math.abs(target - this.position) < 0.6) {
          this.scroller.scrollTop = this.scroller.scrollHeight;
          return;
        }
      }
      this.move(Math.min(this.scroller.scrollHeight, Math.max(0, this.position)));
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  private end(): number {
    return this.scroller.scrollHeight - this.scroller.clientHeight;
  }

  private move(position: number) {
    this.position = position;
    this.scroller.scrollTop = position;
    this.written = this.scroller.scrollTop;
  }
}
