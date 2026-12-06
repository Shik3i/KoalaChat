import type { Conversation } from "./connector";
import type { Platform } from "./platform";
import { t } from "./i18n";

export type IndexedDoc = {
  roomId: string;
  roomName: string;
  accountId?: string;
  eventId: string;
  sender: string;
  senderName: string;
  body: string;
  attachmentName?: string;
  timestamp: number;
  hasAttachment: boolean;
  /** Set for replies inside a thread, so a hit opens the thread. */
  threadRootId?: string;
  /** Unencrypted event injected into an encrypted room: searchable, but never AI context. */
  untrusted?: boolean;
};

export type SearchFilters = {
  roomId?: string;
  accountId?: string;
  sender?: string;
  mediaOnly?: boolean;
  dateFrom?: number;
  dateTo?: number;
};

export type SearchMatch = IndexedDoc & { snippet: string };

const maxDocs = 4_000;
const maxBytes = 3 * 1024 * 1024;
const encoder = new TextEncoder();

export class SearchIndex {
  private docs = new Map<string, IndexedDoc>();
  private readonly searchableText = new WeakMap<IndexedDoc, { combined: string; lower: string }>();
  private timer?: ReturnType<typeof setTimeout>;
  private writes = Promise.resolve();
  private lastSaved = "";
  private dirty = false;

  constructor(private readonly platform: Platform, private readonly key: string) {}

  get size(): number {
    return this.docs.size;
  }

  async load(): Promise<void> {
    try {
      const raw = await this.platform.load(this.key);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.version !== 1 || !Array.isArray(parsed.docs)) return;
      this.docs.clear();
      for (const item of parsed.docs as IndexedDoc[]) {
        if (!item || typeof item.roomId !== "string" || typeof item.eventId !== "string" || typeof item.body !== "string") continue;
        this.docs.set(this.docKey(item.roomId, item.eventId, item.accountId), item);
      }
      this.enforceBudget();
      this.lastSaved = raw;
    } catch {
      // Unreadable index falls back to an empty index without blocking login.
    }
  }

  ingest(rooms: readonly Conversation[], pruneSyncedRooms = false): boolean {
    let changed = false;
    for (const room of rooms) {
      const activeIds = new Set<string>();
      for (const message of room.threadReplies ? [...room.messages, ...room.threadReplies] : room.messages) {
        if (!message.id) continue;
        activeIds.add(message.id);
        if (message.missingKeys) continue;
        const key = this.docKey(room.id, message.id, room.accountId);
        const senderName = message.senderName || message.sender.replace(/^@/, "").split(":")[0] || "";
        const body = message.body ?? "";
        const attachmentName = message.attachment?.name;
        const hasAttachment = Boolean(message.attachment);
        const untrusted = message.encrypted === false && !room.unencrypted ? true : undefined;
        const prev = this.docs.get(key);
        if (prev && prev.body === body && prev.roomName === room.name &&
            prev.senderName === senderName && prev.attachmentName === attachmentName &&
            prev.timestamp === message.timestamp && prev.hasAttachment === hasAttachment &&
            prev.accountId === room.accountId && prev.untrusted === untrusted && prev.threadRootId === message.threadRootId) {
          continue;
        }
        this.docs.set(key, {
          roomId: room.id,
          roomName: room.name,
          accountId: room.accountId,
          eventId: message.id,
          sender: message.sender,
          senderName,
          body,
          attachmentName,
          timestamp: message.timestamp,
          hasAttachment,
          ...(message.threadRootId ? { threadRootId: message.threadRootId } : {}),
          ...(untrusted ? { untrusted } : {}),
        });
        changed = true;
      }
      if (pruneSyncedRooms) {
        // When full room history is loaded (!room.canLoadOlder), prune from t=0; otherwise only inside the loaded window.
        let windowFloor = 0;
        if (room.canLoadOlder) {
          windowFloor = Number.POSITIVE_INFINITY;
          for (const msg of room.messages) {
            if (msg.timestamp > 0 && msg.timestamp < windowFloor) windowFloor = msg.timestamp;
          }
        }
        if (Number.isFinite(windowFloor)) {
          for (const [key, doc] of this.docs) {
            if (doc.roomId === room.id && doc.accountId === room.accountId && doc.timestamp >= windowFloor && !activeIds.has(doc.eventId)) {
              this.docs.delete(key);
              changed = true;
            }
          }
        }
      }
    }
    if (changed) {
      this.enforceBudget();
      this.scheduleSave();
    }
    return changed;
  }

  rebuild(rooms: readonly Conversation[]) {
    this.docs.clear();
    this.ingest(rooms, false);
    this.dirty = true;
    this.scheduleSave();
  }

  removeRoom(roomId: string, accountId?: string) {
    let removed = false;
    for (const [key, doc] of this.docs) {
      if (doc.roomId === roomId && (!accountId || doc.accountId === accountId)) {
        this.docs.delete(key);
        removed = true;
      }
    }
    if (removed) this.scheduleSave();
  }

  removeAccount(accountId: string) {
    let removed = false;
    for (const [key, doc] of this.docs) {
      if (doc.accountId !== accountId) continue;
      this.docs.delete(key);
      removed = true;
    }
    if (removed) this.scheduleSave();
  }

  retainAccounts(accounts: ReadonlySet<string>) {
    let removed = false;
    for (const [key, doc] of this.docs) {
      if (!doc.accountId || accounts.has(doc.accountId)) continue;
      this.docs.delete(key);
      removed = true;
    }
    if (removed) this.scheduleSave();
  }

  query(rawTerm: string, filters: SearchFilters = {}, limit = 80): SearchMatch[] {
    const term = rawTerm.trim().toLocaleLowerCase("de");
    const senderFilter = filters.sender?.trim().toLocaleLowerCase("de") ?? "";
    const hasCriteria = Boolean(term || filters.roomId || senderFilter || filters.mediaOnly ||
      filters.dateFrom !== undefined || filters.dateTo !== undefined);
    if (!hasCriteria) return [];

    const matches: { doc: IndexedDoc; senderName: string; combined: string; hitIndex: number }[] = [];
    for (const doc of this.docs.values()) {
      const senderName = doc.senderName && (doc.sender || doc.senderName !== "Unbekannt")
        ? doc.senderName : t("common.unknown");
      if (filters.roomId && doc.roomId !== filters.roomId) continue;
      if (filters.accountId && doc.accountId !== filters.accountId) continue;
      if (filters.mediaOnly && !doc.hasAttachment) continue;
      if (filters.dateFrom !== undefined && doc.timestamp < filters.dateFrom) continue;
      if (filters.dateTo !== undefined && doc.timestamp > filters.dateTo) continue;
      if (senderFilter &&
          !senderName.toLocaleLowerCase("de").includes(senderFilter) &&
          !doc.sender.toLocaleLowerCase("de").includes(senderFilter)) {
        continue;
      }
      let prepared = this.searchableText.get(doc);
      if (!prepared) {
        const combined = (doc.attachmentName ? `${doc.body} ${doc.attachmentName}` : doc.body).replace(/\s+/gu, " ").trim();
        prepared = { combined, lower: combined.toLocaleLowerCase("de") };
        this.searchableText.set(doc, prepared);
      }
      const { combined, lower } = prepared;
      const hitIndex = term ? lower.indexOf(term) : 0;
      if (term && hitIndex < 0 &&
          !doc.roomName.toLocaleLowerCase("de").includes(term) &&
          !senderName.toLocaleLowerCase("de").includes(term)) {
        continue;
      }
      matches.push({ doc, senderName, combined, hitIndex });
    }
    matches.sort((a, b) => b.doc.timestamp - a.doc.timestamp);
    return matches.slice(0, limit).map(({ doc, senderName, combined, hitIndex }) => {
      const start = term && hitIndex >= 0 ? Math.max(0, hitIndex - 28) : 0;
      const end = term && hitIndex >= 0 ? Math.min(combined.length, hitIndex + term.length + 72) : Math.min(combined.length, 100);
      const snippet = (start ? "…" : "") + combined.slice(start, end) + (end < combined.length ? "…" : "");
      return { ...doc, senderName, snippet: snippet || doc.attachmentName || doc.roomName };
    });
  }

  /** Approximate stored size per chat, keyed like `roomUsageKey`. */
  usage(): Map<string, { messages: number; bytes: number }> {
    const result = new Map<string, { messages: number; bytes: number }>();
    for (const doc of this.docs.values()) {
      const key = `${doc.accountId ?? ""}|${doc.roomId}`;
      const entry = result.get(key) ?? { messages: 0, bytes: 0 };
      entry.messages++;
      entry.bytes += encoder.encode(JSON.stringify(doc)).byteLength;
      result.set(key, entry);
    }
    return result;
  }

  /** Indexed messages of one chat, including older ones that are no longer in the loaded timeline. */
  roomDocs(roomId: string, accountId?: string): IndexedDoc[] {
    const docs: IndexedDoc[] = [];
    for (const doc of this.docs.values()) if (doc.roomId === roomId && doc.accountId === accountId) docs.push(doc);
    return docs;
  }

  getDoc(roomId: string, eventId: string, accountId?: string): IndexedDoc | undefined {
    return this.docs.get(this.docKey(roomId, eventId, accountId));
  }

  async flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.dirty) {
      const serialized = JSON.stringify({ version: 1, docs: Array.from(this.docs.values()) });
      this.dirty = false;
      this.writes = this.writes.catch(() => {}).then(async () => {
        if (this.lastSaved === serialized) return;
        try {
          await this.platform.save(this.key, serialized);
          this.lastSaved = serialized;
        } catch (error) {
          this.dirty = true;
          throw error;
        }
      });
    }
    await this.writes;
  }

  private docKey(roomId: string, eventId: string, accountId?: string): string {
    return `${accountId ?? ""}\u0000${roomId}\u0000${eventId}`;
  }

  private enforceBudget() {
    if (this.docs.size <= maxDocs) {
      const approx = encoder.encode(JSON.stringify(Array.from(this.docs.values()))).byteLength;
      if (approx <= maxBytes) return;
    }
    const sorted = Array.from(this.docs.entries()).sort((a, b) => b[1].timestamp - a[1].timestamp);
    this.docs.clear();
    let bytes = 64;
    for (const [key, doc] of sorted) {
      if (this.docs.size >= maxDocs) break;
      const size = encoder.encode(JSON.stringify(doc)).byteLength + 1;
      if (bytes + size > maxBytes) break;
      bytes += size;
      this.docs.set(key, doc);
    }
  }

  private scheduleSave() {
    this.dirty = true;
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush().catch(() => {});
    }, 350);
  }
}
