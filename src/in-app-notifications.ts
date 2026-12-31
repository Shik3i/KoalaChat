export type InAppNotificationOptions = {
  title: string;
  body: string;
  roomId?: string;
  mentioned?: boolean;
  onOpen?: () => void;
};

const maxVisible = 3;
const autoDismissMs = 6_000;

export function showInAppNotification(options: InAppNotificationOptions): void {
  const container = document.getElementById("in-app-notifications");
  if (!container) return;
  while (container.childElementCount >= maxVisible) {
    container.lastElementChild?.remove();
  }
  const card = document.createElement("div");
  card.className = "in-app-toast" + (options.mentioned ? " is-mention" : "");
  card.setAttribute("role", "status");

  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "in-app-toast-body";
  const title = document.createElement("strong");
  title.textContent = options.title;
  const text = document.createElement("span");
  text.textContent = options.body;
  openBtn.append(title, text);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "in-app-toast-close";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const dismiss = () => {
    clearTimeout(timer);
    card.remove();
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(dismiss, autoDismissMs);
  };
  card.addEventListener("mouseenter", () => clearTimeout(timer));
  card.addEventListener("mouseleave", schedule);
  openBtn.onclick = () => {
    dismiss();
    options.onOpen?.();
  };
  closeBtn.onclick = (event) => {
    event.stopPropagation();
    dismiss();
  };

  card.append(openBtn, closeBtn);
  // The newest card sits at the top edge; older ones move down.
  container.prepend(card);
  schedule();
}

export function clearInAppNotifications(): void {
  const container = document.getElementById("in-app-notifications");
  if (container) container.replaceChildren();
}
