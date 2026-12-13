import type { Conversation } from "./connector";
import type { Platform } from "./platform";

const budget = 4 * 1024 * 1024;
const messagesPerRoom = 40;
const encoder = new TextEncoder();

function readOnly(room: Conversation): Conversation {
  return { ...room, canSend: false, canLoadOlder: false, inbox: room.inbox?.filter((item) => item.expiresAt === undefined),
    readTarget: undefined, privateReadTarget: undefined, readPositionTarget: undefined };
}

function estimateMessageSize(bodyLength: number): number {
  return 260 + bodyLength * 2;
}

function snapshot(rooms: Conversation[]): Conversation[] {
  let remaining = budget - 64;
  const serialized: Conversation[] = [];
  for (const room of rooms) {
    const cached: Conversation = { ...readOnly(room), messages: [] };
    const roomSize = 512 + room.name.length * 2 + (room.topic?.length ?? 0) * 2;
    if (roomSize > remaining) break;
    remaining -= roomSize;
    for (let index = room.messages.length - 1; index >= Math.max(0, room.messages.length - messagesPerRoom); index--) {
      const message = room.messages[index];
      const size = estimateMessageSize((message.body?.length ?? 0) + (message.html?.length ?? 0));
      if (size > remaining) break;
      cached.messages.unshift(message);
      remaining -= size;
    }
    serialized.push(cached);
  }
  return serialized;
}

export class TimelineCache {
  rooms: Conversation[] = [];
  private lastSignature = "";
  private observed: Conversation[] = [];
  private selected?: Conversation;
  private staged?: Conversation[];
  private timer?: number;
  private writes = Promise.resolve();
  private pendingSignature = "";

  private signatureOf(rooms: readonly Conversation[]): string {
    return rooms.length + ":" + rooms.map((r) => r.id + "=" + r.messages.length + "=" + (r.messages[r.messages.length - 1]?.id ?? "") + "=" + r.unread).join(",");
  }

  constructor(private readonly platform: Platform, private readonly key: string) {}

  async load() {
    try {
      const value = await this.platform.load(this.key);
      if (!value) return;
      const cache = JSON.parse(value);
      if (cache?.version !== 1 || !Array.isArray(cache.rooms)) return;
      this.rooms = snapshot(cache.rooms.filter((room: Conversation | null) =>
        room && typeof room.id === "string" && typeof room.name === "string" && Array.isArray(room.messages)));
      this.lastSignature = this.signatureOf(this.rooms);
      this.pendingSignature = this.lastSignature;
    } catch {
      // A missing or unreadable cache must not prevent opening the session.
    }
  }

  remember(rooms: Conversation[], selected?: string, accountId?: string) {
    const current = selected ? rooms.find((room) => room.id === selected &&
      (!accountId || room.accountId === accountId)) : undefined;
    if (this.selected === current && this.observed.length === rooms.length &&
        this.observed.every((room, index) => room === rooms[index])) return;
    if (this.observed.length !== rooms.length || this.observed.some((room, index) => room !== rooms[index])) {
      this.rooms = rooms.map(readOnly);
    }
    this.observed = rooms;
    this.selected = current;
    this.staged = current ? [current, ...rooms.filter((room) => room !== current)] : rooms;
    if (this.timer !== undefined) return;
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      this.refresh();
    }, 800);
  }

  async flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.refresh();
    await this.writes;
  }

  private refresh() {
    if (!this.staged) return;
    const rooms = snapshot(this.staged);
    this.staged = undefined;
    const signature = this.signatureOf(rooms);
    if (this.pendingSignature === signature) return;
    this.pendingSignature = signature;
    const value = JSON.stringify({ version: 1, rooms });
    this.writes = this.writes.then(async () => {
      await this.platform.save(this.key, value);
      this.lastSignature = signature;
    }).catch(() => {
      if (this.pendingSignature === signature) this.pendingSignature = this.lastSignature;
    });
  }
}
