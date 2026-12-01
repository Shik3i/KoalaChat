import type { Conversation } from "./connector";
import type { Platform } from "./platform";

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
};

export type SearchFilters = {
  roomId?: string;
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
        this.docs.set(this.docKey(item.roomId, item.eventId), item);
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
      for (const message of room.messages) {
        if (!message.id || message.missingKeys) continue;
        activeIds.add(message.id);
        const key = this.docKey(room.id, message.id);
        const senderName = message.senderName || message.sender.replace(/^@/, "").split(":")[0] || "Unbekannt";
        const body = message.body ?? "";
        const attachmentName = message.attachment?.name;
        const hasAttachment = Boolean(message.attachment);
        const prev = this.docs.get(key);
        if (prev && prev.body === body && prev.roomName === room.name &&
            prev.senderName === senderName && prev.attachmentName === attachmentName &&
            prev.timestamp === message.timestamp && prev.hasAttachment === hasAttachment &&
            prev.accountId === room.accountId) {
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
            if (doc.roomId === room.id && doc.timestamp >= windowFloor && !activeIds.has(doc.eventId)) {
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

  removeRoom(roomId: string) {
    let removed = false;
    for (const [key, doc] of this.docs) {
      if (doc.roomId === roomId) {
        this.docs.delete(key);
        removed = true;
      }
    }
    if (removed) this.scheduleSave();
  }

  query(rawTerm: string, filters: SearchFilters = {}, limit = 80): SearchMatch[] {
    const term = rawTerm.trim().toLocaleLowerCase("de");
    const senderFilter = filters.sender?.trim().toLocaleLowerCase("de") ?? "";
    const hasCriteria = Boolean(term || filters.roomId || senderFilter || filters.mediaOnly ||
      filters.dateFrom !== undefined || filters.dateTo !== undefined);
    if (!hasCriteria) return [];

    const matches: SearchMatch[] = [];
    for (const doc of this.docs.values()) {
      if (filters.roomId && doc.roomId !== filters.roomId) continue;
      if (filters.mediaOnly && !doc.hasAttachment) continue;
      if (filters.dateFrom !== undefined && doc.timestamp < filters.dateFrom) continue;
      if (filters.dateTo !== undefined && doc.timestamp > filters.dateTo) continue;
      if (senderFilter &&
          !doc.senderName.toLocaleLowerCase("de").includes(senderFilter) &&
          !doc.sender.toLocaleLowerCase("de").includes(senderFilter)) {
        continue;
      }
      const combined = (doc.attachmentName ? `${doc.body} ${doc.attachmentName}` : doc.body).replace(/\s+/gu, " ").trim();
      const lower = combined.toLocaleLowerCase("de");
      const hitIndex = term ? lower.indexOf(term) : 0;
      if (term && hitIndex < 0 &&
          !doc.roomName.toLocaleLowerCase("de").includes(term) &&
          !doc.senderName.toLocaleLowerCase("de").includes(term)) {
        continue;
      }
      const start = term && hitIndex >= 0 ? Math.max(0, hitIndex - 28) : 0;
      const end = term && hitIndex >= 0 ? Math.min(combined.length, hitIndex + term.length + 72) : Math.min(combined.length, 100);
      const snippet = (start ? "…" : "") + combined.slice(start, end) + (end < combined.length ? "…" : "");
      matches.push({ ...doc, snippet: snippet || doc.attachmentName || doc.roomName });
    }
    matches.sort((a, b) => b.timestamp - a.timestamp);
    return matches.slice(0, limit);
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
        await this.platform.save(this.key, serialized);
        this.lastSaved = serialized;
      });
    }
    await this.writes;
  }

  private docKey(roomId: string, eventId: string): string {
    return `${roomId}\u0000${eventId}`;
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
