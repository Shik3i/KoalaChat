/** Bounded back/forward navigation stack for recently visited chats (Alt+ArrowLeft / Alt+ArrowRight). */
export type RoomVisit = { roomId: string; accountId?: string };

export class RoomHistory {
  private entries: RoomVisit[] = [];
  private index = -1;

  constructor(private readonly limit = 50) {}

  push(visit: RoomVisit) {
    const current = this.entries[this.index];
    if (current && current.roomId === visit.roomId && current.accountId === visit.accountId) return;
    if (this.index < this.entries.length - 1) this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(visit);
    if (this.entries.length > this.limit) this.entries.shift();
    this.index = this.entries.length - 1;
  }

  canBack(): boolean { return this.index > 0; }
  canForward(): boolean { return this.index >= 0 && this.index < this.entries.length - 1; }

  back(): RoomVisit | undefined {
    if (!this.canBack()) return undefined;
    return this.entries[--this.index];
  }

  forward(): RoomVisit | undefined {
    if (!this.canForward()) return undefined;
    return this.entries[++this.index];
  }

  clear() {
    this.entries = [];
    this.index = -1;
  }
}
