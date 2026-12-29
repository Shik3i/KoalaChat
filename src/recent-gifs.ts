import type { Platform } from "./platform";

export type RecentGifEntry = {
  hash: string;
  name: string;
  size: number;
  count: number;
  lastUsed: number;
};

export const RECENT_GIF_MAX_ENTRIES = 48;
export const RECENT_GIF_MAX_TOTAL_BYTES = 24 * 1024 * 1024;
export const RECENT_GIF_MAX_ITEM_BYTES = 8 * 1024 * 1024;

const hashPattern = /^[0-9a-f]{64}$/u;
// Fixed valid UUID v4-shaped reference so both Desktop and Web attachment stores accept it.
const indexId = "00000000-0000-4000-8000-000000000001";
// Derive a deterministic UUID from the SHA-256 hex digest (first 32 hex chars formatted as 8-4-4-4-12).
const blobId = (hash: string) => {
  if (!hashPattern.test(hash)) throw new Error("Invalid GIF hash");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
};

export function sortRecentGifs(entries: readonly RecentGifEntry[]): RecentGifEntry[] {
  return [...entries].sort((a, b) => (b.count - a.count) || (b.lastUsed - a.lastUsed));
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class RecentGifStore {
  private items: RecentGifEntry[] = [];
  private loaded = false;

  constructor(
    private readonly platform: Pick<Platform, "storeAttachment" | "readAttachment" | "discardAttachment">,
    private readonly scope: string,
    private readonly limits = {
      maxEntries: RECENT_GIF_MAX_ENTRIES,
      maxTotalBytes: RECENT_GIF_MAX_TOTAL_BYTES,
      maxItemBytes: RECENT_GIF_MAX_ITEM_BYTES,
    },
  ) {}

  entries(): RecentGifEntry[] {
    return sortRecentGifs(this.items);
  }

  async load(): Promise<RecentGifEntry[]> {
    if (this.loaded) return this.entries();
    this.loaded = true;
    try {
      const raw = await this.platform.readAttachment(this.scope, indexId);
      const parsed = JSON.parse(new TextDecoder().decode(raw)) as unknown;
      if (Array.isArray(parsed)) {
        this.items = sortRecentGifs(parsed.filter((item): item is RecentGifEntry =>
          typeof item === "object" && item !== null &&
          typeof (item as RecentGifEntry).hash === "string" &&
          hashPattern.test((item as RecentGifEntry).hash) &&
          typeof (item as RecentGifEntry).name === "string" &&
          typeof (item as RecentGifEntry).size === "number" &&
          typeof (item as RecentGifEntry).count === "number" &&
          typeof (item as RecentGifEntry).lastUsed === "number"));
      }
    } catch {
      this.items = [];
    }
    return this.entries();
  }

  async record(bytes: Uint8Array, name: string, now = Date.now()): Promise<void> {
    if (!bytes.byteLength || bytes.byteLength > this.limits.maxItemBytes) return;
    await this.load();
    const hash = await sha256Hex(bytes);
    const existing = this.items.find((entry) => entry.hash === hash);
    if (existing) {
      existing.count += 1;
      existing.lastUsed = now;
      if (name) existing.name = name;
    } else {
      await this.platform.storeAttachment(this.scope, blobId(hash), bytes);
      this.items.push({ hash, name: name || "animation.gif", size: bytes.byteLength, count: 1, lastUsed: now });
    }
    this.items = sortRecentGifs(this.items);
    const evicted: string[] = [];
    let totalBytes = this.items.reduce((sum, entry) => sum + entry.size, 0);
    while (this.items.length > this.limits.maxEntries || totalBytes > this.limits.maxTotalBytes) {
      const dropped = this.items.pop();
      if (!dropped) break;
      totalBytes -= dropped.size;
      evicted.push(dropped.hash);
    }
    await this.persist();
    await Promise.all(evicted.map((oldHash) => this.platform.discardAttachment(this.scope, blobId(oldHash)).catch(() => {})));
  }

  async readBytes(hash: string): Promise<Uint8Array | undefined> {
    if (!hashPattern.test(hash)) return undefined;
    try {
      return await this.platform.readAttachment(this.scope, blobId(hash));
    } catch {
      return undefined;
    }
  }

  async remove(hash: string): Promise<void> {
    if (!hashPattern.test(hash)) return;
    await this.load();
    const before = this.items.length;
    this.items = this.items.filter((entry) => entry.hash !== hash);
    if (this.items.length !== before) await this.persist();
    await this.platform.discardAttachment(this.scope, blobId(hash)).catch(() => {});
  }

  private async persist(): Promise<void> {
    const encoded = new TextEncoder().encode(JSON.stringify(this.items));
    await this.platform.storeAttachment(this.scope, indexId, encoded);
  }
}
