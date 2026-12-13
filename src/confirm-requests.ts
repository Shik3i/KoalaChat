// F-37 (#28): messages marked "confirmation needed" come up as an overlay above any chat. The two
// buttons are plain reactions on the message, so other clients and other own devices answer the
// same way, and the overlay closes as soon as any own device has reacted.
//
// Marker, carried inside an ordinary m.room.message so every other client shows the plain text:
//   "net.shik3i.koala.confirm": { "token": "<sender's id, 1–128 chars>", "prompt"?: "<short question>",
//                                  "confirm"?: "✅", "cancel"?: "❌" }
import type { Conversation, Message } from "./connector";
import { t } from "./i18n";
import { roomNotificationMode, type RoomNotificationRule } from "./notifications";

export const confirmField = "net.shik3i.koala.confirm";
export type ConfirmRequest = { token: string; prompt?: string; confirmKey: string; cancelKey: string };

const maxAge = 7 * 24 * 3_600_000;

export function parseConfirmRequest(content: unknown): ConfirmRequest | undefined {
  const raw = content && typeof content === "object" ? (content as Record<string, unknown>)[confirmField] : undefined;
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Record<string, unknown>;
  if (typeof value.token !== "string" || !value.token || value.token.length > 128) return undefined;
  const key = (field: unknown, fallback: string) =>
    typeof field === "string" && field.trim() && field.length <= 16 ? field.trim() : fallback;
  const confirmKey = key(value.confirm, "✅");
  const cancelKey = key(value.cancel, "❌");
  if (confirmKey === cancelKey) return undefined;
  const prompt = typeof value.prompt === "string" && value.prompt.trim() ? value.prompt.trim().slice(0, 500) : undefined;
  return { token: value.token, confirmKey, cancelKey, ...(prompt ? { prompt } : {}) };
}

/** An answer that cannot be sent for a reason the user can fix; its message is shown as is. */
export class ConfirmRequestError extends Error {}

export type PendingConfirmation = { key: string; room: Conversation; message: Message; request: ConfirmRequest };

/**
 * Open requests, oldest first: not from an own account, no own ✅/❌ yet, at most a week old, and
 * the room neither switched to "in the chat only" nor muted or off.
 */
export function pendingConfirmations(rooms: readonly Conversation[], ownAccounts: ReadonlySet<string>,
  rules: Readonly<Record<string, RoomNotificationRule>> = {}, now = Date.now()): PendingConfirmation[] {
  const pending: PendingConfirmation[] = [];
  for (const room of rooms) {
    if (room.invited || room.pushMuted) continue;
    const rule = rules[room.id];
    if (rule?.confirm === "inline" || roomNotificationMode("all", rule, now) === "off") continue;
    for (const message of room.messages) {
      const request = message.confirm;
      if (!request || ownAccounts.has(message.sender) || now - message.timestamp > maxAge) continue;
      const answered = message.reactions?.some((reaction) =>
        (reaction.key === request.confirmKey || reaction.key === request.cancelKey) &&
        (reaction.ownEventId || reaction.senders.some((sender) => ownAccounts.has(sender))));
      if (answered) continue;
      pending.push({ key: `${room.accountId ?? ""}\u0000${room.id}\u0000${message.id}`, room, message, request });
    }
  }
  return pending.sort((a, b) => a.message.timestamp - b.message.timestamp);
}

export type ConfirmOverlayDeps = {
  react(room: Conversation, message: Message, key: string): Promise<void>;
  open(room: Conversation, message: Message): void;
  /** Minutes "Later" waits before the request comes back. */
  snoozeMinutes?: number;
};

/** One request at a time; "Later" moves it back into the queue for a while instead of closing it. */
export class ConfirmOverlay {
  private current?: PendingConfirmation;
  private readonly snoozed = new Map<string, number>();
  private queue: PendingConfirmation[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;
  private last: { pending: PendingConfirmation[]; blocked: boolean } = { pending: [], blocked: false };

  constructor(private readonly deps: ConfirmOverlayDeps) {}

  /** Call after every update; `blocked` while the app is locked. */
  sync(pending: PendingConfirmation[], blocked = false) {
    this.last = { pending, blocked };
    const now = Date.now();
    for (const [key, until] of this.snoozed) if (until <= now || !pending.some((item) => item.key === key)) this.snoozed.delete(key);
    this.queue = pending.filter((item) => !this.snoozed.has(item.key));
    const dialog = this.dialog();
    const still = this.current && this.queue.find((item) => item.key === this.current!.key);
    if (blocked || !still) {
      // Answered here, on another device, or the app was locked.
      this.current = undefined;
      if (dialog.open) dialog.close();
    } else {
      this.current = still;
    }
    if (!blocked && !this.current && this.queue.length) this.show(this.queue[0]);
    else if (this.current) this.fill(this.current);
    this.schedule();
  }

  dispose() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.current = undefined;
    this.queue = [];
    this.snoozed.clear();
    const dialog = document.getElementById("confirm-request") as HTMLDialogElement | null;
    if (dialog) {
      if (dialog.open) dialog.close();
      dialog.remove();
    }
  }

  get size() { return this.queue.length; }

  private schedule() {
    clearTimeout(this.timer);
    const next = Math.min(...this.snoozed.values());
    // The reminder: a snoozed request comes back when its time is up.
    if (Number.isFinite(next)) this.timer = setTimeout(() => this.sync(this.last.pending, this.last.blocked), Math.max(0, next - Date.now()) + 50);
  }

  private dialog(): HTMLDialogElement {
    let dialog = document.getElementById("confirm-request") as HTMLDialogElement | null;
    if (dialog) return dialog;
    dialog = document.createElement("dialog");
    dialog.id = "confirm-request";
    dialog.className = "confirm-dialog confirm-request";
    dialog.setAttribute("aria-labelledby", "confirm-request-title");
    dialog.setAttribute("aria-describedby", "confirm-request-text");
    dialog.innerHTML = `
      <div class="confirm-dialog-text">
        <p class="confirm-request-room" id="confirm-request-room"></p>
        <h2 id="confirm-request-title"></h2>
        <p id="confirm-request-text"></p>
        <p class="confirm-request-queue" id="confirm-request-queue"></p>
        <p class="confirm-request-error" id="confirm-request-error" role="alert"></p>
      </div>
      <div class="confirm-dialog-actions">
        <button type="button" data-request-open></button>
        <button type="button" data-request-later></button>
        <button type="button" data-request-cancel></button>
        <button type="button" class="primary" data-request-confirm></button>
      </div>`;
    // Escape means "Later", not an answer.
    dialog.oncancel = (event) => { event.preventDefault(); this.later(); };
    dialog.onkeydown = (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const focused = document.activeElement;
      if (focused instanceof HTMLButtonElement && !focused.hasAttribute("data-request-confirm")) return;
      const confirmBtn = dialog!.querySelector<HTMLButtonElement>("[data-request-confirm]");
      if (confirmBtn && !confirmBtn.disabled) {
        event.preventDefault();
        confirmBtn.click();
      }
    };
    document.body.append(dialog);
    return dialog;
  }

  private fill(item: PendingConfirmation) {
    const dialog = this.dialog();
    const text = (id: string, value: string) => { dialog.querySelector(`#${id}`)!.textContent = value; };
    text("confirm-request-room", t("confirmRequest.from", { name: item.message.senderName || item.message.sender, room: item.room.name }));
    text("confirm-request-title", t("confirmRequest.title"));
    text("confirm-request-text", item.request.prompt ?? item.message.body);
    text("confirm-request-queue", this.queue.length > 1 ? t("confirmRequest.queue", { count: this.queue.length - 1 }) : "");
    const button = (name: string, label: string, run: () => void) => {
      const element = dialog.querySelector<HTMLButtonElement>(`[data-request-${name}]`)!;
      element.textContent = label;
      element.disabled = this.busy;
      element.onclick = run;
    };
    button("confirm", `${item.request.confirmKey} ${t("confirmRequest.confirm")}`, () => void this.answer(item, item.request.confirmKey));
    button("cancel", `${item.request.cancelKey} ${t("confirmRequest.cancel")}`, () => void this.answer(item, item.request.cancelKey));
    button("later", t("confirmRequest.later"), () => this.later());
    button("open", t("confirmRequest.open"), () => { this.later(); this.deps.open(item.room, item.message); });
  }

  private show(item: PendingConfirmation) {
    this.current = item;
    const dialog = this.dialog();
    dialog.querySelector("#confirm-request-error")!.textContent = "";
    this.fill(item);
    if (!dialog.open) dialog.showModal();
  }

  private later() {
    const item = this.current;
    if (!item) return;
    this.snoozed.set(item.key, Date.now() + (this.deps.snoozeMinutes ?? 10) * 60_000);
    this.current = undefined;
    this.sync(this.last.pending, this.last.blocked);
  }

  private async answer(item: PendingConfirmation, key: string) {
    this.busy = true;
    this.fill(item);
    try {
      await this.deps.react(item.room, item.message, key);
      // The reaction comes back through sync and closes the overlay; until then nothing else opens.
    } catch (error) {
      this.dialog().querySelector("#confirm-request-error")!.textContent =
        error instanceof ConfirmRequestError ? error.message : t("confirmRequest.failed");
    } finally {
      this.busy = false;
      if (this.current?.key === item.key) this.fill(item);
    }
  }
}
