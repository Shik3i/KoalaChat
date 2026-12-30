import type { Conversation } from "./connector";
import type { Platform } from "./platform";

/**
 * Local semantic search over chats the owner opted in, one chat at a time.
 *
 * Embeddings come from a local endpoint through the main process (`llmEmbed`), which refuses
 * remote endpoints. Vectors count as message plaintext: they live only in memory and in the
 * protected profile store under the device key, and switching a chat off deletes its vectors.
 * Each vector is L2-normalised and stored as int8 with one scale factor, so a cosine score is a
 * dot product and 4,000 vectors of 768 dimensions take about 3 MiB.
 */

export type SemanticHit = { roomId: string; accountId?: string; eventId: string; score: number };

type Entry = { roomId: string; accountId?: string; eventId: string; timestamp: number; scale: number; vector: Int8Array };

/** Local helpers that build on a chat's vectors; each can be switched per chat. */
export type SmartFeature = "similar" | "answered" | "suggest" | "digest";
export const defaultSmartFeatures: readonly SmartFeature[] = ["similar", "answered", "digest"];
export type MuteSensitivity = "low" | "medium" | "high";
/** z-score a message needs against a muted topic, by sensitivity (measured: see docs/desktop-features.md). */
export const muteThresholds: Record<MuteSensitivity, number> = { low: 1.5, medium: 1.2, high: 1.0 };

type MutedTopic = { label: string; scale: number; vector: Int8Array; mean: number; sd: number; basis: number };

export type NearHit = { roomId: string; accountId?: string; eventId: string; timestamp: number; score: number; z: number };

/** Mean and standard deviation; `sd` never drops below a small floor so z-scores stay finite. */
export function stats(values: readonly number[]): { mean: number; sd: number } {
  if (!values.length) return { mean: 0, sd: 1 };
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return { mean, sd: Math.max(0.01, Math.sqrt(variance)) };
}

/**
 * Groups items whose pairwise similarity stands out within the set (z >= `zMin`), as connected
 * components. Absolute cosine thresholds do not carry across embedding models or languages.
 */
export function clusterByRelativeSimilarity<T>(items: readonly T[], similarity: (a: T, b: T) => number, zMin = 1.5): T[][] {
  const pairs: Array<[number, number, number]> = [];
  for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) pairs.push([a, b, similarity(items[a], items[b])]);
  const { mean, sd } = stats(pairs.map(([, , value]) => value));
  const parent = items.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  for (const [a, b, value] of pairs) if ((value - mean) / sd >= zMin) parent[find(a)] = find(b);
  const groups = new Map<number, T[]>();
  items.forEach((item, index) => {
    const root = find(index);
    let bucket = groups.get(root);
    if (!bucket) groups.set(root, bucket = []);
    bucket.push(item);
  });
  return Array.from(groups.values()).sort((a, b) => b.length - a.length);
}

/** Combines keyword and semantic rankings with Reciprocal Rank Fusion (model-scale independent). */
export function hybridRrf<T>(lists: readonly (readonly T[])[], keyOf: (item: T) => string, k = 60, limit = 8): T[] {
  const scores = new Map<string, { item: T; score: number }>();
  for (const list of lists) {
    list.forEach((item, rank) => {
      const key = keyOf(item);
      const prev = scores.get(key);
      const add = 1 / (k + rank + 1);
      if (prev) prev.score += add;
      else scores.set(key, { item, score: add });
    });
  }
  return Array.from(scores.values()).sort((a, b) => b.score - a.score).slice(0, limit).map((entry) => entry.item);
}

type Stored = {
  /** 2: inputs carry model-specific task prefixes; version 1 vectors are dropped. */
  version: 2;
  profileId: string;
  model: string;
  dimension: number;
  rooms: string[];
  entries: Array<{ r: string; a?: string; e: string; u?: string; t: number; s: number; v: string }>;
  features?: Record<string, SmartFeature[]>;
  topics?: Array<{ label: string; s: number; v: string }>;
  sensitivity?: MuteSensitivity;
};

const maxEntries = 4_000;
const maxStoredBytes = 6 * 1024 * 1024;
const batchSize = 32;
const minTextLength = 3;

export type EmbeddingTask = "chat" | "settings" | "emoji";

const qwenTaskInstruct: Record<EmbeddingTask, string> = {
  chat: "Retrieve relevant chat messages",
  settings: "Retrieve relevant app settings matching the user's intent",
  emoji: "Retrieve the best matching emojis for the described emotion, object, or situation",
};

/**
 * Retrieval embedding models are trained with task prefixes; without them query/document vectors drift
 * apart and recall drops. Applied by model family; unknown models get plain text.
 */
export function embeddingInput(
  model: string,
  kind: "query" | "document",
  text: string,
  task: EmbeddingTask = "chat",
): string {
  const name = model.toLowerCase();
  if (name.includes("nomic")) return `${kind === "query" ? "search_query" : "search_document"}: ${text}`;
  if (name.includes("embeddinggemma") || name.includes("embedding-gemma")) {
    return kind === "query" ? `task: search result | query: ${text}` : `title: none | text: ${text}`;
  }
  if (/(^|[^a-z])e5([^a-z]|$)/u.test(name)) return `${kind === "query" ? "query" : "passage"}: ${text}`;
  if (name.includes("qwen3-embedding") && kind === "query") return `Instruct: ${qwenTaskInstruct[task]}\nQuery: ${text}`;
  if (name.includes("snowflake-arctic-embed") && kind === "query") return `Represent this sentence for searching relevant passages: ${text}`;
  if (name.includes("granite-embedding") && kind === "query") return `query: ${text}`;
  if (name.includes("bge") && !name.includes("m3") && kind === "query") return `Represent this sentence for searching relevant passages: ${text}`;
  return text;
}

export function quantizeVector(values: readonly number[]): { scale: number; vector: Int8Array } {
  let norm = 0;
  for (const value of values) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  let max = 0;
  for (const value of values) max = Math.max(max, Math.abs(value / norm));
  const scale = max / 127 || 1;
  const vector = new Int8Array(values.length);
  for (let index = 0; index < values.length; index++) vector[index] = Math.round(values[index] / norm / scale);
  return { scale, vector };
}

export function cosineInt8(a: { scale: number; vector: Int8Array }, b: { scale: number; vector: Int8Array }): number {
  if (a.vector.length !== b.vector.length) return 0;
  let sum = 0;
  for (let index = 0; index < a.vector.length; index++) sum += a.vector[index] * b.vector[index];
  return sum * a.scale * b.scale;
}

function toBase64(bytes: Int8Array): string {
  let binary = "";
  const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < view.length; index += 0x8000) binary += String.fromCharCode(...view.subarray(index, index + 0x8000));
  return btoa(binary);
}

function fromBase64(text: string): Int8Array {
  const binary = atob(text);
  const bytes = new Int8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = (binary.charCodeAt(index) << 24) >> 24;
  return bytes;
}

export type SemanticEngine = { profileId: string; model: string };

/** F-46: vectors of call transcripts carry event ids `transcript:<file>#<part>`; only the search uses them. */
const transcriptPrefix = "transcript:";

export class SemanticIndex {
  private entries = new Map<string, Entry>();
  private rooms = new Set<string>();
  private engine?: SemanticEngine;
  private dimension = 0;
  private pending: Array<{ key: string; roomId: string; accountId?: string; eventId: string; timestamp: number; text: string }> = [];
  private queued = new Set<string>();
  private running = false;
  private generation = 0;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retryAttempts = 0;
  private lastError = "";
  private features = new Map<string, Set<SmartFeature>>();
  private topics: MutedTopic[] = [];
  private sensitivity: MuteSensitivity = "medium";
  private muteCache = new Map<string, string | null>();
  private ignoredUsers: (accountId?: string) => ReadonlySet<string> = () => new Set();
  private senders = new Map<string, string>();
  private ingestedSnapshots = new WeakSet<Conversation>();

  constructor(
    private readonly platform: Platform,
    private readonly key: string,
    private readonly onChange: () => void = () => {},
  ) {}

  setIgnoredUsersProvider(provider: (accountId?: string) => ReadonlySet<string>) {
    this.ignoredUsers = provider;
  }

  /** Drops vectors belonging to a newly ignored user. */
  removeSender(sender: string, accountId?: string) {
    let removed = false;
    for (const [key, who] of this.senders) {
      if (who !== sender) continue;
      if (accountId !== undefined && !key.startsWith(`${accountId}\u0000`)) continue;
      this.entries.delete(key);
      this.senders.delete(key);
      this.muteCache.delete(key);
      removed = true;
    }
    if (removed) {
      this.scheduleSave();
      this.onChange();
    }
  }

  get available(): boolean {
    return Boolean(this.platform.llmEmbed && this.engine);
  }

  get error(): string {
    return this.lastError;
  }

  get busy(): boolean {
    return this.running || this.pending.length > 0;
  }

  async load(): Promise<void> {
    try {
      const raw = await this.platform.load(this.key);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Stored;
      if (!Array.isArray(parsed?.rooms)) return;
      this.rooms = new Set(parsed.rooms.filter((room) => typeof room === "string"));
      const known = new Set<SmartFeature>(["similar", "answered", "suggest", "digest"]);
      for (const [room, list] of Object.entries(parsed.features ?? {})) {
        if (Array.isArray(list)) this.features.set(room, new Set(list.filter((item): item is SmartFeature => known.has(item as SmartFeature))));
      }
      if (parsed.sensitivity === "low" || parsed.sensitivity === "medium" || parsed.sensitivity === "high") this.sensitivity = parsed.sensitivity;
      if (parsed.version !== 2 || !Array.isArray(parsed.entries)) {
        // Older vectors were made without task prefixes; keep the opt-ins and index again.
        this.scheduleSave();
        return;
      }
      this.engine = typeof parsed.profileId === "string" && typeof parsed.model === "string" && parsed.model
        ? { profileId: parsed.profileId, model: parsed.model } : undefined;
      this.dimension = Number.isInteger(parsed.dimension) ? parsed.dimension : 0;
      for (const item of parsed.entries) {
        if (typeof item?.r !== "string" || typeof item.e !== "string" || typeof item.v !== "string" || typeof item.s !== "number") continue;
        const vector = fromBase64(item.v);
        if (vector.length !== this.dimension) continue;
        const entry: Entry = { roomId: item.r, accountId: item.a, eventId: item.e, timestamp: item.t, scale: item.s, vector };
        const key = this.entryKey(entry.roomId, entry.eventId, entry.accountId);
        this.entries.set(key, entry);
        if (typeof item.u === "string" && item.u) this.senders.set(key, item.u);
      }
      for (const topic of Array.isArray(parsed.topics) ? parsed.topics.slice(0, 16) : []) {
        if (typeof topic?.label !== "string" || typeof topic.v !== "string" || typeof topic.s !== "number") continue;
        const vector = fromBase64(topic.v);
        if (vector.length === this.dimension) this.topics.push({ label: topic.label.slice(0, 120), scale: topic.s, vector, mean: 0, sd: 1, basis: -1 });
      }
    } catch {
      // An unreadable index starts empty; the owner can rebuild it by switching a chat on again.
    }
  }

  /** The local profile and embedding model used for indexing. A different model drops all vectors. */
  setEngine(engine: SemanticEngine | undefined) {
    if (!engine && !this.engine) return;
    if (engine && this.engine && engine.profileId === this.engine.profileId && engine.model === this.engine.model) return;
    const changed = Boolean(this.engine) || this.entries.size > 0;
    this.engine = engine;
    this.entries.clear();
    this.senders.clear();
    this.topics = [];
    this.muteCache.clear();
    this.ingestedSnapshots = new WeakSet();
    this.dimension = 0;
    this.pending = [];
    this.queued.clear();
    this.generation++;
    if (changed) this.scheduleSave();
  }

  roomKey(roomId: string, accountId?: string): string {
    return `${accountId ?? ""}\u0000${roomId}`;
  }

  isEnabled(roomId: string, accountId?: string): boolean {
    return this.rooms.has(this.roomKey(roomId, accountId));
  }

  enabledRoomCount(): number {
    return this.rooms.size;
  }

  count(roomId: string, accountId?: string): number {
    let count = 0;
    for (const entry of this.entries.values()) if (entry.roomId === roomId && entry.accountId === accountId) count++;
    return count;
  }

  setEnabled(roomId: string, accountId: string | undefined, enabled: boolean) {
    const key = this.roomKey(roomId, accountId);
    if (enabled) {
      this.rooms.add(key);
      if (!this.features.has(key)) this.features.set(key, new Set(defaultSmartFeatures));
    } else {
      this.features.delete(key);
      this.rooms.delete(key);
      this.ingestedSnapshots = new WeakSet();
      this.removeRoom(roomId, accountId);
    }
    this.scheduleSave();
    this.onChange();
  }

  /** True when the owner made this chat semantically searchable in any of the profile's accounts. */
  roomEnabledAnyAccount(roomId: string): boolean {
    for (const key of this.rooms) if (key.slice(key.indexOf("\u0000") + 1) === roomId) return true;
    return false;
  }

  /**
   * F-46: queues the parts of one call transcript, replacing earlier vectors of that file. Only for calls in chats
   * the owner made semantically searchable, so a transcript reaches the embedding profile no sooner than its chat.
   */
  setTranscript(file: string, items: { roomId: string; eventId: string; timestamp: number; text: string }[]) {
    this.removeTranscript(file);
    if (!this.available) return;
    for (const item of items) {
      const text = item.text.replace(/\s+/gu, " ").trim();
      if (!item.eventId.startsWith(`${transcriptPrefix}${file}#`) || text.length < minTextLength || !this.roomEnabledAnyAccount(item.roomId)) continue;
      const key = this.entryKey(item.roomId, item.eventId);
      this.queued.add(key);
      this.pending.push({ key, roomId: item.roomId, eventId: item.eventId, timestamp: item.timestamp, text });
    }
    void this.drain();
  }

  /** F-46: forgets the vectors of one transcript (trash, delete, changed). */
  removeTranscript(file: string) {
    const prefix = `${transcriptPrefix}${file}#`;
    let removed = false;
    for (const [key, entry] of this.entries) {
      if (entry.eventId.startsWith(prefix)) { this.entries.delete(key); removed = true; }
    }
    this.pending = this.pending.filter((item) => {
      const drop = item.eventId.startsWith(prefix);
      if (drop) this.queued.delete(item.key);
      return !drop;
    });
    if (removed) this.scheduleSave();
  }

  removeRoom(roomId: string, accountId?: string) {
    for (const [key, entry] of this.entries) {
      if (entry.roomId === roomId && (accountId === undefined || entry.accountId === accountId)) {
        this.entries.delete(key);
        this.senders.delete(key);
        this.muteCache.delete(key);
      }
    }
    this.pending = this.pending.filter((item) => {
      const drop = item.roomId === roomId && (accountId === undefined || item.accountId === accountId);
      if (drop) {
        this.queued.delete(item.key);
        this.senders.delete(item.key);
      }
      return !drop;
    });
    this.scheduleSave();
  }

  removeAccount(accountId: string) {
    this.retainAccountsWhere((account) => account !== accountId);
  }

  retainAccounts(accounts: ReadonlySet<string>) {
    this.retainAccountsWhere((account) => accounts.has(account));
  }

  private retainAccountsWhere(keep: (account: string) => boolean) {
    let removed = false;
    for (const [key, entry] of this.entries) {
      if (!entry.accountId || keep(entry.accountId)) continue;
      this.entries.delete(key);
      this.senders.delete(key);
      this.muteCache.delete(key);
      removed = true;
    }
    for (const room of Array.from(this.rooms)) {
      const account = room.split("\u0000")[0];
      if (account && !keep(account)) {
        this.rooms.delete(room);
        this.features.delete(room);
        removed = true;
      }
    }
    this.pending = this.pending.filter((item) => {
      const drop = Boolean(item.accountId && !keep(item.accountId));
      if (drop) this.queued.delete(item.key);
      return !drop;
    });
    if (removed) {
      this.muteCache.clear();
      this.scheduleSave();
    }
  }

  featureEnabled(roomId: string, accountId: string | undefined, feature: SmartFeature): boolean {
    return this.isEnabled(roomId, accountId) && Boolean(this.features.get(this.roomKey(roomId, accountId))?.has(feature));
  }

  setFeature(roomId: string, accountId: string | undefined, feature: SmartFeature, enabled: boolean) {
    const key = this.roomKey(roomId, accountId);
    const set = this.features.get(key) ?? new Set<SmartFeature>();
    if (enabled) set.add(feature);
    else set.delete(feature);
    this.features.set(key, set);
    this.scheduleSave();
    this.onChange();
  }

  vectorFor(roomId: string, eventId: string, accountId?: string): { scale: number; vector: Int8Array } | undefined {
    return this.entries.get(this.entryKey(roomId, eventId, accountId));
  }

  /**
   * Messages that stand out as similar to `query` within the pool (one chat or all indexed chats).
   * A hit needs z >= `zMin` against the pool and, for the best hit, a clear lead over the next one.
   */
  nearest(query: { scale: number; vector: Int8Array }, options: {
    roomId?: string; accountId?: string; exclude?: ReadonlySet<string>; zMin?: number; limit?: number; minPool?: number;
  } = {}): NearHit[] {
    const { zMin = 2.5, limit = 5, minPool = 12 } = options;
    const scored: NearHit[] = [];
    for (const [key, entry] of this.entries) {
      if (options.roomId && entry.roomId !== options.roomId) continue;
      if (options.accountId && entry.accountId !== options.accountId) continue;
      if (options.exclude?.has(entry.eventId) || entry.eventId.startsWith(transcriptPrefix)) continue;
      const who = this.senders.get(key);
      if (who && this.ignoredUsers(entry.accountId).has(who)) continue;
      scored.push({ roomId: entry.roomId, accountId: entry.accountId, eventId: entry.eventId, timestamp: entry.timestamp, score: cosineInt8(query, entry), z: 0 });
    }
    if (scored.length < minPool) return [];
    const { mean, sd } = stats(scored.map((hit) => hit.score));
    for (const hit of scored) hit.z = (hit.score - mean) / sd;
    return scored.filter((hit) => hit.z >= zMin).sort((a, b) => b.score - a.score).slice(0, limit);
  }

  mutedTopics(): string[] {
    return this.topics.map((topic) => topic.label);
  }

  muteSensitivity(): MuteSensitivity {
    return this.sensitivity;
  }

  setMuteSensitivity(value: MuteSensitivity) {
    this.sensitivity = value;
    this.muteCache.clear();
    this.scheduleSave();
    this.onChange();
  }

  /** Adds a topic to hide; several descriptive words work much better than one (measured). */
  async addMutedTopic(label: string): Promise<boolean> {
    const clean = label.replace(/\s+/gu, " ").trim().slice(0, 120);
    if (!clean || this.topics.some((topic) => topic.label.toLowerCase() === clean.toLowerCase()) || this.topics.length >= 16) return false;
    const vector = await this.embedQuery(clean, true);
    if (!vector) return false;
    this.topics.push({ label: clean, ...vector, mean: 0, sd: 1, basis: -1 });
    this.muteCache.clear();
    this.scheduleSave();
    this.onChange();
    return true;
  }

  removeMutedTopic(label: string) {
    this.topics = this.topics.filter((topic) => topic.label !== label);
    this.muteCache.clear();
    this.scheduleSave();
    this.onChange();
  }

  /** Label of a muted topic this message belongs to, compared against all indexed messages. */
  mutedTopicFor(roomId: string, eventId: string, accountId?: string): string | undefined {
    if (!this.topics.length || !this.isEnabled(roomId, accountId)) return undefined;
    const key = this.entryKey(roomId, eventId, accountId);
    const who = this.senders.get(key);
    if (who && this.ignoredUsers(accountId).has(who)) return undefined;
    const cached = this.muteCache.get(key);
    if (cached !== undefined) return cached ?? undefined;
    const entry = this.entries.get(key);
    if (!entry || this.entries.size < 12) return undefined;
    let chatCount = 0;
    for (const item of this.entries.values()) {
      if (!item.eventId.startsWith(transcriptPrefix)) chatCount++;
    }
    if (chatCount < 12) return undefined;
    const threshold = muteThresholds[this.sensitivity];
    let label: string | null = null;
    let chatEntries: Entry[] | undefined;
    for (const topic of this.topics) {
      // Pool statistics drift as messages are added; refresh them when the pool grew by a tenth.
      if (topic.basis < 0 || Math.abs(chatCount - topic.basis) > topic.basis * 0.1) {
        chatEntries ??= Array.from(this.entries.values()).filter((item) => !item.eventId.startsWith(transcriptPrefix));
        Object.assign(topic, stats(chatEntries.map((item) => cosineInt8(topic, item))), { basis: chatEntries.length });
      }
      if ((cosineInt8(topic, entry) - topic.mean) / topic.sd >= threshold) {
        label = topic.label;
        break;
      }
    }
    this.muteCache.set(key, label);
    return label ?? undefined;
  }

  /** Queues decrypted messages of opted-in chats that have no vector yet. Runs in small batches. */
  ingest(rooms: readonly Conversation[]) {
    if (!this.available) return;
    for (const room of rooms) {
      if (!this.isEnabled(room.id, room.accountId)) continue;
      if (this.ingestedSnapshots.has(room)) continue;
      this.ingestedSnapshots.add(room);
      const ignored = this.ignoredUsers(room.accountId);
      for (const message of room.threadReplies ? [...room.messages, ...room.threadReplies] : room.messages) {
        const text = message.body?.replace(/\s+/gu, " ").trim() ?? "";
        if (!message.id || message.missingKeys || message.expiresAt !== undefined || text.length < minTextLength) continue;
        if (ignored.has(message.sender)) continue;
        // Unencrypted events injected into an encrypted room never become AI context.
        if (message.encrypted === false && !room.unencrypted) continue;
        const key = this.entryKey(room.id, message.id, room.accountId);
        if (this.entries.has(key) || this.queued.has(key)) continue;
        this.queued.add(key);
        this.senders.set(key, message.sender);
        this.pending.push({ key, roomId: room.id, accountId: room.accountId, eventId: message.id, timestamp: message.timestamp, text });
      }
    }
    void this.drain();
  }

  async embedQuery(text: string, anyRoom = false): Promise<{ scale: number; vector: Int8Array } | undefined> {
    const engine = this.engine;
    if (!engine || !this.platform.llmEmbed || !text.trim() || (!anyRoom && !this.rooms.size)) return undefined;
    const [vector] = await this.platform.llmEmbed({
      profileId: engine.profileId,
      inputs: [embeddingInput(engine.model, "query", text.trim().slice(0, 1_800))],
      priority: "high",
    });
    return vector && (!this.dimension || vector.length === this.dimension) ? quantizeVector(vector) : undefined;
  }

  search(
    query: { scale: number; vector: Int8Array },
    filters: { roomId?: string; accountId?: string } = {},
    limit = 10,
    minScore = 0.3,
  ): SemanticHit[] {
    const hits: SemanticHit[] = [];
    for (const [key, entry] of this.entries) {
      if (filters.roomId && entry.roomId !== filters.roomId) continue;
      if (filters.accountId && entry.accountId !== filters.accountId) continue;
      const who = this.senders.get(key);
      if (who && this.ignoredUsers(entry.accountId).has(who)) continue;
      const score = cosineInt8(query, entry);
      if (score >= minScore) hits.push({ roomId: entry.roomId, accountId: entry.accountId, eventId: entry.eventId, score });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** Stops indexing and forgets everything in memory (lock, logout, account switch). */
  reset() {
    this.generation++;
    if (this.saveTimer !== undefined) clearTimeout(this.saveTimer);
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.saveTimer = undefined;
    this.retryTimer = undefined;
    this.retryAttempts = 0;
    this.entries.clear();
    this.senders.clear();
    this.rooms.clear();
    this.features.clear();
    this.topics = [];
    this.muteCache.clear();
    this.pending = [];
    this.queued.clear();
    this.engine = undefined;
    this.dimension = 0;
    this.running = false;
  }

  async flush(): Promise<void> {
    if (this.saveTimer !== undefined) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
      const value = this.serialize();
      this.saveWrites = this.saveWrites.then(() => this.platform.save(this.key, value)).catch(() => {});
    }
    await this.saveWrites;
  }

  private async drain() {
    if (this.running) return;
    const generation = this.generation;
    this.running = true;
    try {
      while (this.pending.length && generation === this.generation && this.engine && this.platform.llmEmbed) {
        const batch = this.pending.splice(0, batchSize);
        let vectors: number[][];
        try {
          const model = this.engine.model;
          vectors = await this.platform.llmEmbed({
            profileId: this.engine.profileId,
            inputs: batch.map((item) => embeddingInput(model, "document", item.text.slice(0, 1_800))),
            priority: "background",
          });
          this.lastError = "";
          this.retryAttempts = 0;
        } catch (error) {
          // Put the failed batch back at the front and retry with exponential backoff instead of dropping the queue.
          this.pending.unshift(...batch);
          this.lastError = error instanceof Error ? error.message : String(error);
          if (this.retryAttempts < 4 && generation === this.generation) {
            const delay = Math.min(60_000, 2_000 * 2 ** this.retryAttempts++);
            clearTimeout(this.retryTimer);
            this.retryTimer = setTimeout(() => {
              this.retryTimer = undefined;
              if (generation === this.generation) void this.drain();
            }, delay);
          }
          break;
        }
        if (generation !== this.generation) return;
        for (const [index, item] of batch.entries()) {
          this.queued.delete(item.key);
          const values = vectors[index];
          const enabled = item.eventId.startsWith(transcriptPrefix)
            ? this.roomEnabledAnyAccount(item.roomId) : this.isEnabled(item.roomId, item.accountId);
          if (!values || !enabled) continue;
          if (!this.dimension) this.dimension = values.length;
          if (values.length !== this.dimension) continue;
          this.entries.set(item.key, { roomId: item.roomId, accountId: item.accountId, eventId: item.eventId, timestamp: item.timestamp, ...quantizeVector(values) });
        }
        this.enforceBudget();
        if (this.topics.length) this.muteCache.clear();
        this.scheduleSave();
        this.onChange();
        if (this.pending.length && generation === this.generation) {
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }
    } finally {
      if (generation === this.generation) this.running = false;
      this.onChange();
    }
  }

  private enforceBudget() {
    const bytesPerEntry = Math.ceil((this.dimension * 4) / 3) + 96;
    const limit = Math.min(maxEntries, Math.floor(maxStoredBytes / Math.max(1, bytesPerEntry)));
    if (this.entries.size <= limit) return;
    const newest = Array.from(this.entries.entries()).sort((a, b) => b[1].timestamp - a[1].timestamp).slice(0, limit);
    this.entries = new Map(newest);
    for (const key of this.senders.keys()) if (!this.entries.has(key)) this.senders.delete(key);
    for (const key of this.muteCache.keys()) if (!this.entries.has(key)) this.muteCache.delete(key);
  }

  private serialize(): string {
    const stored: Stored = {
      version: 2,
      profileId: this.engine?.profileId ?? "",
      model: this.engine?.model ?? "",
      dimension: this.dimension,
      rooms: Array.from(this.rooms),
      entries: Array.from(this.entries.entries()).map(([key, entry]) => {
        const sender = this.senders.get(key);
        return {
          r: entry.roomId, ...(entry.accountId ? { a: entry.accountId } : {}), e: entry.eventId,
          ...(sender ? { u: sender } : {}), t: entry.timestamp, s: entry.scale, v: toBase64(entry.vector),
        };
      }),
      features: Object.fromEntries(Array.from(this.features, ([room, set]) => [room, Array.from(set)])),
      topics: this.topics.map((topic) => ({ label: topic.label, s: topic.scale, v: toBase64(topic.vector) })),
      sensitivity: this.sensitivity,
    };
    return JSON.stringify(stored);
  }

  private saveWrites: Promise<void> = Promise.resolve();

  private scheduleSave() {
    if (this.saveTimer !== undefined) return;
    const generation = this.generation;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      if (generation !== this.generation) return;
      const payload = this.serialize();
      this.saveWrites = this.saveWrites.catch(() => {}).then(() => this.platform.save(this.key, payload)).catch(() => {});
    }, 5_000);
  }

  private entryKey(roomId: string, eventId: string, accountId?: string): string {
    return `${accountId ?? ""}\u0000${roomId}\u0000${eventId}`;
  }
}
