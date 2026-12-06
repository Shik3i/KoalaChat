import { t } from "./i18n";

export type ToastKind = "success" | "info" | "error";

const lifetime: Record<ToastKind, number> = { success: 4_000, info: 5_000, error: 0 };
const leaveMs = 220;
const timers = new WeakMap<HTMLElement, number>();

function clear(host: HTMLElement) {
  host.replaceChildren();
  host.classList.remove("toast-in", "toast-out");
  delete host.dataset.kind;
}

function leave(host: HTMLElement) {
  host.classList.remove("toast-in");
  host.classList.add("toast-out");
  timers.set(host, window.setTimeout(() => clear(host), leaveMs));
}

/** Short feedback floating over the app. Errors stay until closed, everything else leaves on its own. */
export type ToastAction = { label: string; run(): void };

export function showToast(host: HTMLElement, message: string, kind: ToastKind = "info", action?: ToastAction) {
  window.clearTimeout(timers.get(host));
  clear(host);
  if (!message) return;
  host.dataset.kind = kind;
  const text = document.createElement("span");
  text.textContent = message;
  host.append(text);
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toast-action";
    // The label is drawn by CSS: the toast's text stays exactly the message.
    button.dataset.label = action.label;
    button.setAttribute("aria-label", action.label);
    button.title = action.label;
    button.onclick = () => action.run();
    host.append(button);
  }
  if (kind === "error") {
    const close = document.createElement("button");
    close.type = "button";
    close.className = "toast-close";
    close.setAttribute("aria-label", t("common.close"));
    close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
    close.onclick = () => { window.clearTimeout(timers.get(host)); leave(host); };
    host.append(close);
  }
  // Reading the width restarts the entry animation when one toast replaces another.
  void host.offsetWidth;
  host.classList.add("toast-in");
  if (lifetime[kind]) timers.set(host, window.setTimeout(() => leave(host), lifetime[kind]));
}
