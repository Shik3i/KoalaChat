import { resolveMime } from "./image-sniff";
import { attachmentLimit, maxUploadLimit, type Connector, type Conversation, type Operation, type SelectedAttachment } from "./connector";
import { getLocale, t } from "./i18n";
import { formatVoiceTime } from "./voice-ui";
import type { Platform } from "./platform";

type Item = {
  operation: Operation & { attachment: SelectedAttachment };
  state: "waiting" | "failed" | "sent";
};
export type AttachmentDrafts = Record<string, Item[]>;

const queueBytes = 32 * 1024 * 1024;
const queueFiles = 64;
const noticeTimeoutMs = 12_000;

function formatLimit(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mib = Math.floor(bytes / (1024 * 1024) * 10) / 10;
    return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MiB`;
  }
  return `${Math.max(1, Math.floor(bytes / 1024))} KiB`;
}

function stateLabel(state: Item["state"]): string {
  return state === "waiting" ? t("common.waiting") : state === "failed" ? t("common.failed") : t("common.accepted");
}

export class AttachmentQueue {
  private readonly input = document.querySelector<HTMLInputElement>("#attachment-picker")!;
  private readonly pick = document.querySelector<HTMLButtonElement>("#add-attachments")!;
  private readonly list = document.querySelector<HTMLElement>("#attachment-queue")!;
  private readonly sendAll = document.querySelector<HTMLButtonElement>("#send-attachments")!;
  private readonly status = document.querySelector<HTMLElement>("#attachment-queue-status")!;
  private room?: Conversation;
  private locked = false;
  private storing = false;
  private active?: { id: string; percent?: number; abortController: AbortController; committing: boolean };
  private transferInProgress = false;
  private pickingFor?: Conversation;
  private readonly notices = new Map<string, string>();
  private readonly noticeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private renderedNotice = "";
  /** Last rendered rows; `update()` runs on every app render, so unchanged rows keep their DOM and focus. */
  private rendered?: { signature: string; items: readonly Item[] };

  constructor(private readonly platform: Platform, private readonly connector: Connector,
    private readonly scope: string, private readonly drafts: AttachmentDrafts,
    private readonly persist: () => Promise<void>, private readonly changed: () => void,
    private readonly roomKey: (room: Conversation) => string,
    private readonly prepareFile?: (file: File) => Promise<File>,
    private readonly onEditImage?: (
      item: { name: string; mime: string; bytes: Uint8Array },
      saveEdited: (bytes: Uint8Array, mime: string) => Promise<void>,
    ) => Promise<void>,
    private readonly onSentAttachment?: (item: { name: string; mime: string; bytes: Uint8Array }) => void) {
    this.pick.onclick = () => {
      this.pickingFor = this.room;
      this.input.click();
    };
    this.input.addEventListener("cancel", () => {
      this.pickingFor = undefined;
    });
    this.input.onchange = () => {
      const room = this.pickingFor;
      this.pickingFor = undefined;
      const selection = Array.from(this.input.files ?? []);
      this.input.value = "";
      if (room && this.room && this.roomKey(this.room) === this.roomKey(room) && selection.length) {
        void this.addFiles(room, selection);
      }
    };
    this.sendAll.onclick = () => {
      const room = this.room;
      if (room) {
        const key = this.roomKey(room);
        void this.transmit(key, (this.drafts[key] ?? []).filter((item) => item.state === "waiting"));
      }
    };
  }

  get busy(): boolean { return this.storing || this.transferInProgress; }
  get storingFiles(): boolean { return this.storing || Boolean(this.pickingFor); }

  /** Resolves once files that are just being stored are in the queue; Enter right after a paste must not be lost. */
  async settled(timeoutMs = 10_000): Promise<void> {
    const pickUntil = Date.now() + 300;
    while (!this.storing && this.pickingFor && Date.now() < pickUntil) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    const until = Date.now() + timeoutMs;
    while (this.storing && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 40));
  }

  /** Files lying ready in the open chat; the composer sends them with Enter. */
  waitingCount(): number {
    const key = this.room ? this.roomKey(this.room) : undefined;
    return key ? (this.drafts[key] ?? []).filter((item) => item.state === "waiting" && !item.operation.isVoice).length : 0;
  }

  /** Sends every ready file of the open chat; the text goes along as the caption of the first one. */
  async sendWaiting(caption: string): Promise<boolean> {
    const key = this.room ? this.roomKey(this.room) : undefined;
    if (!key) return false;
    const items = (this.drafts[key] ?? []).filter((item) => item.state === "waiting" && !item.operation.isVoice);
    if (!items.length) return false;
    if (caption) items[0].operation.caption = caption;
    await this.transmit(key, items);
    return items[0].state === "sent" || !this.drafts[key]?.includes(items[0]);
  }

  private readonly previews = new Map<string, string>();
  private disposed = false;

  private preview(id: string, mime: string, image: HTMLImageElement) {
    const known = this.previews.get(id);
    if (known) { image.src = known; return; }
    void this.platform.readAttachment(this.scope, id).then((bytes) => {
      if (this.disposed || !image.isConnected) return;
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
      if (this.disposed || !image.isConnected || this.previews.has(id)) {
        URL.revokeObjectURL(url);
        return;
      }
      this.previews.set(id, url);
      image.src = url;
    }).catch(() => { image.remove(); });
  }

  private forget(id: string) {
    const url = this.previews.get(id);
    if (url) URL.revokeObjectURL(url);
    this.previews.delete(id);
  }

  dispose() {
    this.disposed = true;
    for (const url of this.previews.values()) URL.revokeObjectURL(url);
    this.previews.clear();
  }

  async ingestFiles(room: string, files: File[]): Promise<void> {
    if (!files.length || this.locked || this.room?.id !== room || !this.room.canSend) return;
    await this.addFiles(this.room, files);
  }

  /** Stores the recording and starts the upload; resolves once it is safely queued, not when it is sent. */
  async sendVoice(room: string, file: File, durationMs: number, waveform?: number[]): Promise<void> {
    if (this.busy || this.locked || this.room?.id !== room || !this.room.canSend) {
      throw new Error(t("composer.voiceNotReady"));
    }
    if (!file.size || file.size > attachmentLimit) throw new Error(t("composer.invalidSize"));
    const activeRoom = this.room;
    const key = this.roomKey(activeRoom);
    const queue = this.drafts[key] ??= [];
    const pending = Object.values(this.drafts).flat().filter((item) => item.state !== "sent");
    const reservedBytes = pending.reduce((total, item) => total + item.operation.attachment.size, 0);
    if (pending.length >= queueFiles || reservedBytes + file.size > queueBytes) {
      throw new Error(t("composer.queueFullVoice"));
    }
    const id = crypto.randomUUID();
    const attachment = { name: file.name, mime: file.type || "audio/webm", size: file.size };
    const item: Item = {
      operation: {
        id, room, accountId: activeRoom.accountId, text: "", asFile: true, markdown: false, attachment,
        durationMs: Math.max(0, Math.round(durationMs)), isVoice: true,
        ...(waveform?.length ? { waveform: waveform.slice(0, 256) } : {}),
      },
      state: "waiting",
    };
    this.storing = true;
    this.changed();
    try {
      await this.platform.storeAttachment(this.scope, id, new Uint8Array(await file.arrayBuffer()));
      queue.push(item);
      await this.persist();
    } catch (error) {
      const index = queue.indexOf(item);
      if (index >= 0) queue.splice(index, 1);
      await this.platform.discardAttachment(this.scope, id).catch(() => {});
      throw error;
    } finally {
      this.storing = false;
      this.changed();
    }
    // Upload continues in the background; failures show on the queued row with a retry button.
    void this.transmit(key, [item]).catch(() => {});
  }

  update(room: Conversation | undefined, locked: boolean) {
    this.room = room;
    this.locked = locked;
    this.render();
  }

  private render() {
    const room = this.room;
    const key = room ? this.roomKey(room) : undefined;
    const items = key ? this.drafts[key] ?? [] : [];
    const canSend = Boolean(room?.canSend && !this.locked && !this.busy);
    this.pick.disabled = !canSend;
    // Main #send button on the right already sends waiting files; hide the redundant lower button.
    this.sendAll.hidden = true;
    this.sendAll.disabled = !canSend;
    const notice = key ? this.notices.get(key) ?? "" : "";
    const noticeSignature = `${key ?? ""}\0${notice}`;
    if (this.renderedNotice !== noticeSignature) {
      this.renderedNotice = noticeSignature;
      if (!notice) {
        this.status.replaceChildren();
      } else {
        const textNode = document.createElement("span");
        textNode.className = "attachment-notice-text";
        textNode.textContent = notice;
        const close = document.createElement("button");
        close.type = "button";
        close.className = "attachment-notice-close";
        close.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`;
        close.setAttribute("aria-label", t("common.close"));
        close.title = t("common.close");
        close.onclick = () => { if (key) this.clearNotice(key); };
        this.status.replaceChildren(textNode, close);
      }
    }
    const active = this.active;
    const signature = JSON.stringify([
      key, canSend, this.busy, getLocale(), Boolean(this.onEditImage),
      items.map((item) => [item.operation.id, item.state, item.operation.attachment.name, item.operation.attachment.mime]),
      active ? [active.id, active.percent, active.committing, active.abortController.signal.aborted] : null,
    ]);
    if (this.rendered?.signature === signature && this.rendered.items.length === items.length &&
        this.rendered.items.every((item, index) => item === items[index])) {
      this.list.hidden = !items.length;
      return;
    }
    this.rendered = { signature, items: items.slice() };
    this.list.replaceChildren(...items.map((item) => {
      const id = item.operation.id;
      const active = this.active?.id === id ? this.active : undefined;
      const row = document.createElement("li");
      const name = document.createElement("strong");
      if (!item.operation.isVoice && /^image\/(png|jpe?g|webp|gif)$/iu.test(item.operation.attachment.mime)) {
        const image = document.createElement("img");
        image.className = "queue-thumb";
        image.alt = "";
        this.preview(id, item.operation.attachment.mime, image);
        row.append(image);
      }
      if (item.operation.isVoice) {
        row.classList.add("voice-queue-row");
        name.textContent = t("voice.queueLabel", { duration: formatVoiceTime((item.operation.durationMs ?? 0) / 1000) });
      } else {
        name.textContent = item.operation.attachment.name;
        name.title = name.textContent;
      }
      const state = document.createElement("span");
      state.className = "attachment-state";
      state.textContent = active
        ? active.percent === undefined ? t("composer.uploading") : t("composer.uploadPercent", { percent: active.percent })
        : stateLabel(item.state);
      row.append(name, state);
      if (active && !active.committing) {
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.disabled = active.abortController.signal.aborted;
        cancel.textContent = t("composer.cancelTransfer");
        cancel.onclick = () => { active.abortController.abort(); cancel.disabled = true; };
        row.append(cancel);
      }
      if (item.state !== "sent") {
        if (!active && this.onEditImage && /^image\/(png|jpeg|webp)$/i.test(item.operation.attachment.mime)) {
          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.disabled = this.busy;
          editBtn.textContent = t("composer.editImage");
          editBtn.onclick = async () => {
            try {
              const bytes = await this.platform.readAttachment(this.scope, id);
              await this.onEditImage!(
                { name: item.operation.attachment.name, mime: item.operation.attachment.mime, bytes },
                async (nextBytes, nextMime) => {
                  await this.platform.storeAttachment(this.scope, id, nextBytes);
                  this.forget(id);
                  item.operation.attachment = {
                    name: item.operation.attachment.name.replace(/\.[^.]+$/u, "") + ".png",
                    mime: nextMime,
                    size: nextBytes.byteLength,
                  };
                  item.operation.uploaded = undefined;
                  item.operation.thumbnail = undefined;
                  item.state = "waiting";
                  await this.persist();
                  this.render();
                },
              );
            } catch {
              this.setNotice(key ?? item.operation.room, t("composer.imageOpenEditFailed"));
              this.render();
            }
          };
          row.append(editBtn);
        }
        const send = document.createElement("button");
        send.type = "button";
        send.hidden = Boolean(item.operation.isVoice && item.state !== "failed");
        send.disabled = !canSend;
        send.textContent = item.state === "failed" ? t("composer.retryFile") : t("composer.sendFile");
        send.onclick = () => { if (key) void this.transmit(key, [item]); };
        row.append(send);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.disabled = this.busy;
      remove.textContent = t("composer.removeEntry");
      remove.onclick = () => { if (key) void this.remove(key, item); };
      row.append(remove);
      return row;
    }));
    this.list.hidden = !items.length;
  }

  async addFiles(conversation: Conversation, files: File[]) {
    if (this.busy) return;
    const room = this.roomKey(conversation);
    this.storing = true;
    this.changed();
    const queue = this.drafts[room] ??= [];
    const pending = Object.values(this.drafts).flat().filter((item) => item.state !== "sent");
    let reservedBytes = pending.reduce((total, item) => total + item.operation.attachment.size, 0);
    let reservedFiles = pending.length;
    let full = false;
    let rejected = 0;
    let rejectReason: "server" | "client" | "default" = "default";
    const serverLimit = this.connector.uploadLimit?.();
    const effectiveLimit = serverLimit && serverLimit > 0 ? Math.min(maxUploadLimit, serverLimit) : attachmentLimit;
    try {
      for (const rawFile of files) {
        let file: File;
        try {
          file = this.prepareFile ? await this.prepareFile(rawFile) : rawFile;
        } catch {
          rejected++;
          continue;
        }
        if (!file.size || file.size > effectiveLimit || !file.name || file.name.length > 255) {
          if (file.size > effectiveLimit && serverLimit && serverLimit > 0) {
            rejectReason = serverLimit <= maxUploadLimit ? "server" : "client";
          }
          rejected++;
          continue;
        }
        const queueLimit = reservedFiles === 0 ? Math.max(queueBytes, effectiveLimit) : queueBytes;
        if (reservedFiles >= queueFiles || reservedBytes + file.size > queueLimit) {
          full = true;
          rejected++;
          continue;
        }
        const id = crypto.randomUUID();
        const bytes = new Uint8Array(await file.arrayBuffer());
        const attachment = { name: file.name, mime: resolveMime(file.type, bytes), size: file.size };
        const item: Item = { operation: {
          id, room: conversation.id, accountId: conversation.accountId, text: "", asFile: true, markdown: false, attachment,
        }, state: "waiting" };
        try {
          await this.platform.storeAttachment(this.scope, id, bytes);
          queue.push(item);
          await this.persist();
          reservedFiles++;
          reservedBytes += file.size;
        } catch {
          const index = queue.indexOf(item);
          if (index >= 0) queue.splice(index, 1);
          await this.platform.discardAttachment(this.scope, id).catch(() => {});
          rejected++;
        }
      }
      if (full) this.setNotice(room, t("composer.queueFull"));
      else if (rejected) this.setNotice(room, rejectReason === "server"
        ? t("composer.rejectedFilesServer", { count: rejected, limit: formatLimit(serverLimit!) })
        : rejectReason === "client"
          ? t("composer.rejectedFilesClient", { count: rejected, limit: formatLimit(maxUploadLimit) })
          : t("composer.rejectedFiles", { count: rejected }));
      else this.clearNotice(room, false);
    } finally {
      this.storing = false;
      this.changed();
    }
  }

  private async transmit(room: string, items: Item[]) {
    if (this.busy || this.locked || !this.room || this.roomKey(this.room) !== room || !this.room.canSend || !items.length) return;
    this.transferInProgress = true;
    this.clearNotice(room, false);
    this.changed();
    try {
      for (const item of items) {
        const { operation } = item;
        const abortController = new AbortController();
        this.active = { id: operation.id, abortController, committing: false };
        this.render();
        try {
          const bytes = await this.platform.readAttachment(this.scope, operation.id);
          await this.connector.send(operation, this.persist, {
            bytes, abortController,
            committing: () => {
              if (this.active?.id === operation.id) {
                this.active.committing = true;
                this.render();
              }
            },
            progress: (percent) => {
              if (this.active?.id === operation.id && this.active.percent !== percent) {
                this.active.percent = percent;
                this.render();
              }
            },
          });
          item.state = "sent";
          this.onSentAttachment?.({ name: operation.attachment.name, mime: operation.attachment.mime, bytes });
          await this.persist();
        } catch {
          item.state = "failed";
          if (abortController.signal.aborted) this.setNotice(room, t("composer.transferCancelled"));
          await this.persist().catch(() => this.setNotice(room, t("composer.statusSaveFailed")));
        }
        if (item.state === "sent") {
          await this.platform.discardAttachment(this.scope, operation.id)
            .catch(() => this.setNotice(room, t("composer.localCopyDeleteFailed")));
          // Done: the message is in the chat, so the row goes instead of staying as "accepted".
          const queue = this.drafts[room];
          const index = queue?.indexOf(item) ?? -1;
          if (index >= 0) queue.splice(index, 1);
          this.forget(operation.id);
          await this.persist().catch(() => {});
        }
        this.active = undefined;
        this.render();
      }
    } finally {
      this.transferInProgress = false;
      this.changed();
    }
  }

  private async remove(key: string, item: Item) {
    if (this.busy) return;
    const { id } = item.operation;
    const queue = this.drafts[key];
    const index = queue?.indexOf(item) ?? -1;
    if (index < 0) return;
    this.forget(id);
    this.storing = true;
    queue.splice(index, 1);
    this.changed();
    try {
      await this.persist();
      await this.platform.discardAttachment(this.scope, id);
    } catch {
      queue.splice(index, 0, item);
      await this.persist().catch(() => {});
      this.setNotice(key, t("composer.entryRemoveFailed"));
    } finally {
      this.storing = false;
      this.changed();
    }
  }

  private setNotice(room: string, text: string) {
    this.notices.set(room, text);
    const previous = this.noticeTimers.get(room);
    if (previous) clearTimeout(previous);
    this.noticeTimers.set(room, setTimeout(() => this.clearNotice(room), noticeTimeoutMs));
  }

  private clearNotice(room: string, rerender = true) {
    this.notices.delete(room);
    const timer = this.noticeTimers.get(room);
    if (timer) {
      clearTimeout(timer);
      this.noticeTimers.delete(room);
    }
    if (rerender) this.render();
  }
}
