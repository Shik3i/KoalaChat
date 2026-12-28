/**
 * Small motion helpers. Everything respects "reduce motion" (system setting or the in-app switch):
 * then state changes happen at once. Animations use opacity, transform and filter, plus one height
 * collapse for removed timeline rows so the messages around them slide instead of jumping.
 */

export function prefersReducedMotion(): boolean {
  return document.documentElement.dataset.reduceMotion === "true" ||
    (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/** True when the animated pixel koala canvas should rest (reduce motion, power saving, or paused avatars). */
export function koalaMotionPaused(): boolean {
  const ds = document.documentElement.dataset;
  return prefersReducedMotion() || ds.powerSaving === "on" || ds.pauseAvatars === "true";
}

/** Resolves after the element's animation or transition ends, or after `fallbackMs` at the latest. */
export function settle(element: Element, fallbackMs: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (event?: Event) => {
      if (done || (event && event.target !== element)) return;
      done = true;
      element.removeEventListener("animationend", finish);
      element.removeEventListener("transitionend", finish);
      clearTimeout(timer);
      resolve();
    };
    element.addEventListener("animationend", finish);
    element.addEventListener("transitionend", finish);
    const timer = setTimeout(finish, fallbackMs);
  });
}

/**
 * Dissolves a message (blur, fade, slight shrink), then collapses its row. The article stays in the
 * DOM with `message-dissolved` (display: none) until the timeline drops it after the redaction.
 */
export async function dissolveMessage(article: HTMLElement): Promise<void> {
  const mode = document.documentElement.dataset.animDelete ?? "dissolve";
  if (prefersReducedMotion() || mode === "instant") {
    article.classList.add("message-dissolved");
    return;
  }
  article.classList.remove("message-enter");
  article.classList.add("message-dissolving");
  await settle(article, 560);
  const row = article.closest<HTMLElement>(".timeline-row");
  if (row && row.isConnected) {
    row.style.height = `${row.offsetHeight}px`;
    row.classList.add("row-collapsing");
    void row.offsetHeight;
    row.style.height = "0px";
    await settle(row, 340);
    row.classList.remove("row-collapsing");
    row.style.height = "";
  }
  article.classList.add("message-dissolved");
  article.classList.remove("message-dissolving");
}

/** Brings a message back after a failed removal. */
export function restoreMessage(article: HTMLElement) {
  const row = article.closest<HTMLElement>(".timeline-row");
  if (row) {
    row.classList.remove("row-collapsing");
    row.style.height = "";
  }
  article.classList.remove("message-dissolving", "message-dissolved", "message-removing");
  if (prefersReducedMotion()) return;
  article.classList.remove("message-enter");
  void article.offsetWidth;
  article.classList.add("message-enter");
}

/** Replays a one-shot CSS animation class, e.g. a soft pulse when a button becomes ready. */
export function replay(element: Element, className: string) {
  if (prefersReducedMotion()) return;
  element.classList.remove(className);
  void (element as HTMLElement).offsetWidth;
  element.classList.add(className);
  const cleanup = (event: Event) => {
    if (event.target !== element) return;
    element.classList.remove(className);
    element.removeEventListener("animationend", cleanup);
    element.removeEventListener("animationcancel", cleanup);
  };
  element.addEventListener("animationend", cleanup);
  element.addEventListener("animationcancel", cleanup);
}

let crossFade: ViewTransition | undefined;

/**
 * Runs `change` while the chat pane dissolves from the old into the new conversation. The new one is
 * there at once and usable, only its picture fades in; a second switch meanwhile cuts the first short.
 * Without motion (or in a hidden window) `change` simply runs. Resolves when `change` has run.
 */
export async function crossFadeChat(change: () => void): Promise<void> {
  const mode = document.documentElement.dataset.animChatSwitch ?? "crossfade";
  if (prefersReducedMotion() || mode === "none" || document.hidden || typeof document.startViewTransition !== "function") {
    change();
    return;
  }
  crossFade?.skipTransition();
  const root = document.documentElement;
  root.dataset.chatSwitch = "true";
  const transition = document.startViewTransition(change);
  crossFade = transition;
  // Skipping rejects `ready`; that is expected.
  transition.ready.catch(() => {});
  void transition.finished.catch(() => {}).then(() => {
    if (crossFade !== transition) return;
    crossFade = undefined;
    delete root.dataset.chatSwitch;
  });
  await transition.updateCallbackDone;
}
