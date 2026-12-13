/**
 * Themed tooltips for every element with a `title` (or `data-tooltip`). One shared bubble, shown after
 * a short hover delay or immediately on keyboard focus, positioned above (or below) the target and kept
 * inside the window. While the pointer is over a target its `title` moves to `data-tooltip-title`, so
 * the slow native tooltip does not appear on top; it is restored on leave. Keyboard focus keeps the
 * `title`, so screen readers still get the accessible description.
 */

const hoverDelay = 420;
const warmWindow = 450;

export function bindTooltips(root: Document = document) {
  const bubble = root.createElement("div");
  bubble.id = "koala-tooltip";
  bubble.className = "koala-tooltip";
  bubble.setAttribute("role", "tooltip");
  bubble.hidden = true;
  if ("popover" in bubble) bubble.popover = "manual";
  root.body.append(bubble);

  let target: HTMLElement | undefined;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hiddenAt = 0;

  const textOf = (element: HTMLElement) =>
    element.dataset.tooltip || element.dataset.tooltipTitle || element.getAttribute("title") || "";

  const restoreTitle = (element: HTMLElement) => {
    const stashed = element.dataset.tooltipTitle;
    if (stashed === undefined) return;
    if (!element.hasAttribute("title")) element.setAttribute("title", stashed);
    delete element.dataset.tooltipTitle;
  };

  const place = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const box = bubble.getBoundingClientRect();
    const margin = 8;
    const above = rect.top - box.height - margin >= 4;
    const top = above ? rect.top - box.height - margin : rect.bottom + margin;
    const left = Math.min(window.innerWidth - box.width - 6, Math.max(6, rect.left + rect.width / 2 - box.width / 2));
    bubble.style.top = `${Math.round(top)}px`;
    bubble.style.left = `${Math.round(left)}px`;
    bubble.dataset.side = above ? "top" : "bottom";
  };

  const show = (element: HTMLElement) => {
    const text = textOf(element).trim();
    if (!text || !element.isConnected) return;
    bubble.textContent = text;
    bubble.hidden = false;
    if ("showPopover" in bubble) {
      try { if (!bubble.matches(":popover-open")) bubble.showPopover(); } catch { /* fallback if unsupported */ }
    }
    bubble.classList.remove("visible");
    place(element);
    requestAnimationFrame(() => { if (!bubble.hidden) bubble.classList.add("visible"); });
  };

  const hide = () => {
    if (showTimer !== undefined) clearTimeout(showTimer);
    showTimer = undefined;
    if (target) restoreTitle(target);
    if (!bubble.hidden) hiddenAt = performance.now();
    target = undefined;
    bubble.classList.remove("visible");
    if ("hidePopover" in bubble) {
      try { if (bubble.matches(":popover-open")) bubble.hidePopover(); } catch { /* ignore */ }
    }
    bubble.hidden = true;
  };

  const candidate = (node: EventTarget | null): HTMLElement | undefined => {
    if (!(node instanceof Element)) return undefined;
    const element = node.closest<HTMLElement>("[title], [data-tooltip], [data-tooltip-title]");
    if (!element || element === bubble || element.closest("dialog:not([open])")) return undefined;
    return element;
  };

  const arm = (element: HTMLElement, immediate: boolean) => {
    if (target === element) return;
    hide();
    target = element;
    const warm = performance.now() - hiddenAt < warmWindow;
    if (immediate || warm) show(element);
    else showTimer = setTimeout(() => { if (target === element) show(element); }, hoverDelay);
  };

  root.addEventListener("pointerover", (event) => {
    if ((event as PointerEvent).pointerType === "touch") return;
    const element = candidate(event.target);
    if (!element) return;
    if (element.hasAttribute("title")) {
      const title = element.getAttribute("title")!;
      // Keep the accessible name when the title was the only label (icon without aria-label or text).
      if (!element.hasAttribute("aria-label") && !element.hasAttribute("aria-labelledby") && !element.textContent?.trim()) {
        element.setAttribute("aria-label", title);
      }
      element.dataset.tooltipTitle = title;
      element.removeAttribute("title");
    }
    arm(element, false);
  }, true);
  root.addEventListener("pointerout", (event) => {
    if (!target) return;
    const next = (event as PointerEvent).relatedTarget;
    if (next instanceof Node && target.contains(next)) return;
    hide();
  }, true);
  root.addEventListener("focusin", (event) => {
    const element = candidate(event.target);
    if (element && element === event.target && element.matches(":focus-visible")) arm(element, true);
  });
  root.addEventListener("focusout", () => hide());
  root.addEventListener("pointerdown", () => hide(), true);
  root.addEventListener("keydown", (event) => { if ((event as KeyboardEvent).key === "Escape") hide(); }, true);
  root.addEventListener("scroll", () => hide(), true);
  window.addEventListener("blur", () => hide());
  return { hide };
}
