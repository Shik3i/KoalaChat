/**
 * Restart-safe persistence helper for rapid-send queued operations (#94 / DATA-02 rest).
 * Pure, DOM-free module so crash recovery, txnId idempotency, account scoping and corrupt
 * JSON handling can be tested directly in Node without launching Electron.
 */

export type QueuedSendStatus = "queued" | "sending" | "failed";

export type PersistedOperation = {
  id: string;
  room: string;
  accountId?: string;
  text: string;
  markdown: boolean;
  asFile?: boolean;
  replyTo?: string;
  editOf?: string;
  expiresAt?: number;
};

export type PersistedQueuedSend = {
  operation: PersistedOperation;
  status: QueuedSendStatus;
  attempts: number;
  createdAt: number;
  lastError?: string;
};

const MAX_QUEUED_SENDS = 64;
const MAX_ATTEMPTS = 5;

function validOperation(raw: unknown): raw is PersistedOperation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const op = raw as Record<string, unknown>;
  return typeof op.id === "string" && op.id.length > 0 && op.id.length <= 128 &&
    typeof op.room === "string" && op.room.length > 0 && op.room.length <= 255 &&
    typeof op.text === "string" && op.text.length > 0 &&
    typeof op.markdown === "boolean" &&
    (op.accountId === undefined || (typeof op.accountId === "string" && op.accountId.length <= 255)) &&
    (op.replyTo === undefined || typeof op.replyTo === "string") &&
    (op.editOf === undefined || typeof op.editOf === "string") &&
    (op.expiresAt === undefined || (typeof op.expiresAt === "number" && Number.isFinite(op.expiresAt))) &&
    (op.asFile === undefined || typeof op.asFile === "boolean");
}

/** Sanitizes persisted JSON entries; corrupt or invalid entries are skipped safely. */
export function parseQueuedSends(raw: unknown): PersistedQueuedSend[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PersistedQueuedSend[] = [];
  for (const item of raw) {
    if (out.length >= MAX_QUEUED_SENDS) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (!validOperation(rec.operation)) continue;
    if (seen.has(rec.operation.id)) continue;
    seen.add(rec.operation.id);
    const status: QueuedSendStatus = rec.status === "sending" || rec.status === "failed" ? rec.status : "queued";
    const attempts = typeof rec.attempts === "number" && Number.isFinite(rec.attempts)
      ? Math.max(0, Math.min(100, Math.trunc(rec.attempts))) : 0;
    const createdAt = typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now();
    const lastError = typeof rec.lastError === "string" ? rec.lastError.slice(0, 240) : undefined;
    out.push({
      operation: { ...rec.operation },
      status,
      attempts,
      createdAt,
      ...(lastError ? { lastError } : {}),
    });
  }
  return out;
}

export class PendingSendStore {
  private entries: PersistedQueuedSend[] = [];

  constructor(initial?: unknown) {
    this.entries = parseQueuedSends(initial);
  }

  snapshot(): PersistedQueuedSend[] {
    return this.entries.map((e) => ({ ...e, operation: { ...e.operation } }));
  }

  get size(): number {
    return this.entries.length;
  }

  enqueue(operation: PersistedOperation, now = Date.now()): PersistedQueuedSend {
    const existing = this.entries.find((e) => e.operation.id === operation.id);
    if (existing) return existing;
    if (this.entries.length >= MAX_QUEUED_SENDS) {
      throw new Error("Send queue limit reached");
    }
    const entry: PersistedQueuedSend = {
      operation: { ...operation },
      status: "queued",
      attempts: 0,
      createdAt: now,
    };
    this.entries.push(entry);
    return entry;
  }

  markSending(id: string): PersistedQueuedSend | undefined {
    const entry = this.entries.find((e) => e.operation.id === id);
    if (!entry) return undefined;
    entry.status = "sending";
    entry.attempts += 1;
    return entry;
  }

  markFailed(id: string, reason: string): PersistedQueuedSend | undefined {
    const entry = this.entries.find((e) => e.operation.id === id);
    if (!entry) return undefined;
    entry.status = "failed";
    entry.lastError = reason.slice(0, 240);
    return entry;
  }

  remove(id: string): boolean {
    const idx = this.entries.findIndex((e) => e.operation.id === id);
    if (idx < 0) return false;
    this.entries.splice(idx, 1);
    return true;
  }

  removeAccount(accountId: string): number {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.operation.accountId !== accountId);
    return before - this.entries.length;
  }

  clear(): void {
    this.entries.length = 0;
  }

  /**
   * After a reload, lock/unlock, or crash: any entry stuck in `"sending"` is moved back to
   * `"queued"` with the exact same `operation.id` (used as Matrix `txnId` for deduplication).
   * Entries that already exhausted MAX_ATTEMPTS stay `"failed"` for visible draft recovery.
   */
  recover(): { replay: PersistedQueuedSend[]; failed: PersistedQueuedSend[] } {
    const replay: PersistedQueuedSend[] = [];
    const failed: PersistedQueuedSend[] = [];
    for (const entry of this.entries) {
      if (entry.status === "sending") {
        if (entry.attempts >= MAX_ATTEMPTS) {
          entry.status = "failed";
          entry.lastError = entry.lastError ?? "Max retry attempts reached";
        } else {
          entry.status = "queued";
        }
      }
      if (entry.status === "queued") replay.push({ ...entry, operation: { ...entry.operation } });
      else failed.push({ ...entry, operation: { ...entry.operation } });
    }
    return { replay, failed };
  }
}
