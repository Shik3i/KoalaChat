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
  /** Event id this message explicitly replies to (when present). */
  replyTo?: string;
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
/** F-46: search documents of call transcripts carry event ids `transcript:<file>#<part>`. */
const transcriptPrefix = "transcript:";
const maxBytes = 3 * 1024 * 1024;
const encoder = new TextEncoder();

function foldSearch(value: string): string {
  return value.toLocaleLowerCase("de")
    .normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/ß/gu, "ss");
}

function searchEditDistance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export class SearchIndex {
  private docs = new Map<string, IndexedDoc>();
  private roomKeys = new Map<string, Set<string>>();
  private ingestedSnapshots = new WeakSet<Conversation>();
  private approxBytes = 64;
  private readonly searchableText = new WeakMap<IndexedDoc, { combined: string; lower: string; folded: string; words: string[]; roomLower: string; senderLower: string }>();
  private timer?: ReturnType<typeof setTimeout>;
  private writes = Promise.resolve();
  private revision = 0;
  private savedRevision = 0;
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
      this.roomKeys.clear();
      this.approxBytes = 64;
      for (const item of parsed.docs as IndexedDoc[]) {
        if (!item || typeof item.roomId !== "string" || typeof item.eventId !== "string" || typeof item.body !== "string") continue;
        this.setDoc(this.docKey(item.roomId, item.eventId, item.accountId), item);
      }
      this.enforceBudget();
      this.revision++;
      this.savedRevision = this.revision;
    } catch {
      // Unreadable index falls back to an empty index without blocking login.
    }
  }

  ingest(rooms: readonly Conversation[], pruneSyncedRooms = false): boolean {
    let changed = false;
    for (const room of rooms) {
      if (this.ingestedSnapshots.has(room)) continue;
      this.ingestedSnapshots.add(room);
      const activeIds = new Set<string>();
      for (const message of room.threadReplies ? [...room.messages, ...room.threadReplies] : room.messages) {
        if (!message.id) continue;
        // Disappearing messages must never be stored in the local search index.
        if (message.expiresAt !== undefined) continue;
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
            prev.accountId === room.accountId && prev.untrusted === untrusted &&
            prev.threadRootId === message.threadRootId && prev.replyTo === message.replyTo) {
          continue;
        }
        this.setDoc(key, {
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
          ...(message.replyTo ? { replyTo: message.replyTo } : {}),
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
          const bucket = this.roomKeys.get(this.roomBucketKey(room.id, room.accountId));
          if (bucket) {
            for (const key of Array.from(bucket)) {
              const doc = this.docs.get(key);
              // Call transcripts share the room id but are not timeline events; only their own indexer removes them.
              if (doc && doc.timestamp >= windowFloor && !activeIds.has(doc.eventId) && !doc.eventId.startsWith(transcriptPrefix)) {
                this.deleteDoc(key);
                changed = true;
              }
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

  reset() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.docs.clear();
    this.roomKeys.clear();
    this.ingestedSnapshots = new WeakSet<Conversation>();
    this.approxBytes = 64;
    this.dirty = false;
  }

  rebuild(rooms: readonly Conversation[]) {
    this.docs.clear();
    this.roomKeys.clear();
    this.ingestedSnapshots = new WeakSet<Conversation>();
    this.approxBytes = 64;
    this.ingest(rooms, false);
    this.dirty = true;
    this.scheduleSave();
  }

  removeRoom(roomId: string, accountId?: string) {
    let removed = false;
    for (const [key, doc] of Array.from(this.docs)) {
      if (doc.roomId === roomId && (!accountId || doc.accountId === accountId)) {
        this.deleteDoc(key);
        removed = true;
      }
    }
    if (removed) this.scheduleSave();
  }

  removeAccount(accountId: string) {
    let removed = false;
    for (const [key, doc] of Array.from(this.docs)) {
      if (doc.accountId !== accountId) continue;
      this.deleteDoc(key);
      removed = true;
    }
    if (removed) this.scheduleSave();
  }

  retainAccounts(accounts: ReadonlySet<string>) {
    let removed = false;
    for (const [key, doc] of Array.from(this.docs)) {
      if (!doc.accountId || accounts.has(doc.accountId)) continue;
      this.deleteDoc(key);
      removed = true;
    }
    if (removed) { this.revision++; this.scheduleSave(); }
  }

  /** F-46: replaces all search documents of one call transcript of this profile. */
  setTranscript(file: string, docs: IndexedDoc[]) {
    this.removeTranscript(file, false);
    for (const doc of docs) {
      if (!doc.eventId.startsWith(`${transcriptPrefix}${file}#`)) continue;
      this.setDoc(this.docKey(doc.roomId, doc.eventId, doc.accountId), doc);
    }
    this.enforceBudget();
    this.revision++;
    this.scheduleSave();
  }

  /** F-46: removes a transcript (trash, delete, gone from the folder). */
  removeTranscript(file: string, save = true) {
    const prefix = `${transcriptPrefix}${file}#`;
    let removed = false;
    for (const [key, doc] of Array.from(this.docs)) {
      if (!doc.eventId.startsWith(prefix)) continue;
      this.deleteDoc(key);
      removed = true;
    }
    if (removed && save) { this.revision++; this.scheduleSave(); }
  }

  /** F-46: transcript files that have documents in this index. */
  transcriptFiles(): string[] {
    const files = new Set<string>();
    for (const doc of this.docs.values()) {
      if (!doc.eventId.startsWith(transcriptPrefix)) continue;
      const hash = doc.eventId.lastIndexOf("#");
      if (hash > transcriptPrefix.length) files.add(doc.eventId.slice(transcriptPrefix.length, hash));
    }
    return [...files];
  }

  query(rawTerm: string, filters: SearchFilters & { ignoredUsers?: ReadonlySet<string> } = {}, limit = 80): SearchMatch[] {
    const term = rawTerm.trim().toLocaleLowerCase("de");
    const foldedTerm = foldSearch(term);
    const tokens = foldedTerm.split(/\s+/u).filter((tok) => tok.length >= 2);
    const senderFilter = foldSearch(filters.sender?.trim() ?? "");
    const hasCriteria = Boolean(foldedTerm || filters.roomId || senderFilter || filters.mediaOnly ||
      filters.dateFrom !== undefined || filters.dateTo !== undefined);
    if (!hasCriteria) return [];

    const matches: { doc: IndexedDoc; senderName: string; combined: string; hitIndex: number; score: number }[] = [];
    for (const doc of this.docs.values()) {
      if (filters.ignoredUsers?.has(doc.sender)) continue;
      const senderName = doc.senderName && (doc.sender || doc.senderName !== "Unbekannt")
        ? doc.senderName : t("common.unknown");
      if (filters.roomId && doc.roomId !== filters.roomId) continue;
      if (filters.accountId && doc.accountId !== filters.accountId) continue;
      if (filters.mediaOnly && !doc.hasAttachment) continue;
      if (filters.dateFrom !== undefined && doc.timestamp < filters.dateFrom) continue;
      if (filters.dateTo !== undefined && doc.timestamp > filters.dateTo) continue;
      let prepared = this.searchableText.get(doc);
      if (!prepared) {
        const combined = (doc.attachmentName ? `${doc.body} ${doc.attachmentName}` : doc.body).replace(/\s+/gu, " ").trim();
        const lower = combined.toLocaleLowerCase("de");
        const folded = foldSearch(combined);
        const roomLower = foldSearch(doc.roomName);
        const senderLower = foldSearch(senderName);
        const words = `${folded} ${roomLower} ${senderLower}`.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
        prepared = { combined, lower, folded, words, roomLower, senderLower };
        this.searchableText.set(doc, prepared);
      }
      if (senderFilter && !prepared.senderLower.includes(senderFilter) && !foldSearch(doc.sender).includes(senderFilter)) {
        continue;
      }
      const { combined, lower, folded, words, roomLower, senderLower } = prepared;
      let score = 0;
      let hitIndex = 0;
      if (foldedTerm) {
        const exactIdx = lower.indexOf(term);
        const foldedIdx = exactIdx >= 0 ? exactIdx : folded.indexOf(foldedTerm);
        if (exactIdx >= 0) { score = 100; hitIndex = exactIdx; }
        else if (foldedIdx >= 0) { score = 85; hitIndex = foldedIdx; }
        else if (roomLower.includes(foldedTerm) || senderLower.includes(foldedTerm)) { score = 60; hitIndex = 0; }
        else if (tokens.length > 0) {
          let tokenHits = 0;
          let firstHit = -1;
          for (const tok of tokens) {
            const idx = folded.indexOf(tok);
            if (idx >= 0) {
              tokenHits++;
              score += 20;
              if (firstHit < 0) firstHit = idx;
              continue;
            }
            if (roomLower.includes(tok) || senderLower.includes(tok)) {
              tokenHits++;
              score += 12;
              continue;
            }
            if (tok.length >= 5) {
              const maxDist = tok.length >= 8 ? 2 : 1;
              if (words.some((w) => Math.abs(w.length - tok.length) <= maxDist && searchEditDistance(tok, w) <= maxDist)) {
                tokenHits++;
                score += 8;
              }
            }
          }
          if (tokenHits < tokens.length) continue;
          hitIndex = Math.max(0, firstHit);
        } else {
          continue;
        }
      }
      matches.push({ doc, senderName, combined, hitIndex, score });
    }
    matches.sort((a, b) => (b.score - a.score) || (b.doc.timestamp - a.doc.timestamp));
    return matches.slice(0, limit).map(({ doc, senderName, combined, hitIndex }) => {
      const span = tokens[0]?.length || term.length;
      const start = foldedTerm && hitIndex >= 0 ? Math.max(0, hitIndex - 28) : 0;
      const end = foldedTerm && hitIndex >= 0 ? Math.min(combined.length, hitIndex + span + 72) : Math.min(combined.length, 100);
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
      const targetRevision = this.revision;
      if (targetRevision === this.savedRevision) {
        this.dirty = false;
      } else {
        const serialized = JSON.stringify({ version: 1, docs: Array.from(this.docs.values()) });
        this.dirty = false;
        this.writes = this.writes.catch(() => {}).then(async () => {
          if (this.savedRevision === targetRevision) return;
          try {
            await this.platform.save(this.key, serialized);
            this.savedRevision = targetRevision;
          } catch (error) {
            this.dirty = true;
            throw error;
          }
        });
      }
    }
    await this.writes;
  }

  private docKey(roomId: string, eventId: string, accountId?: string): string {
    return `${accountId ?? ""}\u0000${roomId}\u0000${eventId}`;
  }

  private roomBucketKey(roomId: string, accountId?: string): string {
    return (accountId ?? "") + "\u0000" + roomId;
  }

  private estimateBytes(doc: IndexedDoc): number {
    return 140 + ((doc.body?.length ?? 0) + (doc.roomName?.length ?? 0) + (doc.senderName?.length ?? 0) + (doc.attachmentName?.length ?? 0)) * 2;
  }

  private setDoc(key: string, doc: IndexedDoc) {
    const prev = this.docs.get(key);
    if (prev) this.approxBytes -= this.estimateBytes(prev);
    this.docs.set(key, doc);
    this.approxBytes += this.estimateBytes(doc);
    const bucketKey = this.roomBucketKey(doc.roomId, doc.accountId);
    let bucket = this.roomKeys.get(bucketKey);
    if (!bucket) {
      bucket = new Set();
      this.roomKeys.set(bucketKey, bucket);
    }
    bucket.add(key);
  }

  private deleteDoc(key: string) {
    const prev = this.docs.get(key);
    if (!prev) return;
    this.approxBytes -= this.estimateBytes(prev);
    this.docs.delete(key);
    const bucketKey = this.roomBucketKey(prev.roomId, prev.accountId);
    const bucket = this.roomKeys.get(bucketKey);
    if (bucket) {
      bucket.delete(key);
      if (bucket.size === 0) this.roomKeys.delete(bucketKey);
    }
  }

  private enforceBudget() {
    if (this.docs.size <= maxDocs && this.approxBytes <= maxBytes) return;
    const sorted = Array.from(this.docs.entries()).sort((a, b) => b[1].timestamp - a[1].timestamp);
    this.docs.clear();
    this.roomKeys.clear();
    this.approxBytes = 64;
    let bytes = 64;
    for (const [key, doc] of sorted) {
      if (this.docs.size >= maxDocs) break;
      const size = encoder.encode(JSON.stringify(doc)).byteLength + 1;
      if (bytes + size > maxBytes) break;
      bytes += size;
      this.setDoc(key, doc);
    }
  }

  private scheduleSave() {
    this.revision++;
    this.dirty = true;
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush().catch(() => {});
    }, 3_000);
  }
}
