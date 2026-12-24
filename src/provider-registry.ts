import type { ChatProvider, Contact, Conversation, SpaceInfo } from "./connector";
import { MatrixConnector, sessionKey, type Session } from "./matrix";
import type { Platform } from "./platform";

export class ProviderRegistry {
  private readonly providers = new Map<string, MatrixConnector>();
  private readonly roomOwners = new Map<string, MatrixConnector>();
  private readonly accountSessions = new Map<string, Session>();
  private readonly roomViews = new WeakMap<Conversation, Conversation>();
  accountFilter = "all";

  constructor(readonly primary: MatrixConnector, primarySession: Session) {
    this.providers.set(primary.account, primary);
    this.accountSessions.set(primary.account, primarySession);
  }

  get activeCount(): number {
    return this.providers.size;
  }

  accounts(): Array<{ userId: string; baseUrl: string; primary: boolean; ready: boolean }> {
    return Array.from(this.providers.entries(), ([userId, connector]) => ({
      userId,
      baseUrl: this.accountSessions.get(userId)?.baseUrl ?? connector.homeserver,
      primary: connector === this.primary,
      ready: connector.ready,
    }));
  }

  anyReady(): boolean {
    for (const provider of this.providers.values()) if (provider.ready) return true;
    return false;
  }

  readyAccounts(): Set<string> {
    const set = new Set<string>();
    for (const [id, provider] of this.providers) if (provider.ready) set.add(id);
    if (!set.size) set.add(this.primary.account);
    return set;
  }

  hasAccount(accountId: string): boolean {
    return this.providers.has(accountId);
  }

  connectorForAccount(accountId?: string): MatrixConnector {
    return (accountId ? this.providers.get(accountId) : undefined) ?? this.primary;
  }

  getAccount(accountId: string): MatrixConnector | undefined {
    return this.providers.get(accountId);
  }

  connectorForRoom(roomId?: string, accountId?: string): MatrixConnector {
    if (accountId) {
      const owner = this.providers.get(accountId);
      if (!owner) throw new Error("Matrix account is disconnected");
      return owner;
    }
    if (roomId) {
      const owner = this.roomOwners.get(roomId);
      if (owner && this.providers.has(owner.account)) return owner;
      for (const provider of this.providers.values()) {
        if (provider.ready && provider.conversations().some((room) => room.id === roomId)) {
          this.roomOwners.set(roomId, provider);
          return provider;
        }
      }
    }
    return this.providers.get(this.accountFilter) ?? this.primary;
  }

  providerForCreate(): MatrixConnector {
    return (this.accountFilter !== "all" ? this.providers.get(this.accountFilter) : undefined) ?? this.primary;
  }

  providersForUi(): readonly ChatProvider[] {
    return Array.from(this.providers.values());
  }

  async addSession(
    session: Session,
    unlockedPlaintextRooms: readonly string[],
    allowUnverifiedDevices: boolean,
    onUpdate: () => void,
    onExpired: (userId: string) => void,
    platform?: Platform,
  ): Promise<MatrixConnector> {
    const existing = this.providers.get(session.userId);
    if (existing) return existing;
    const key = await sessionKey(session);
    const extra = await MatrixConnector.open(session, key, onUpdate, () => onExpired(session.userId), platform);
    extra.setUnlockedPlaintextRooms(unlockedPlaintextRooms);
    extra.setAllowUnverifiedDevices(allowUnverifiedDevices);
    this.providers.set(session.userId, extra);
    this.accountSessions.set(session.userId, session);
    return extra;
  }

  removeAccount(userId: string) {
    if (userId === this.primary.account) return;
    const provider = this.providers.get(userId);
    if (!provider) return;
    provider.stop();
    this.providers.delete(userId);
    this.accountSessions.delete(userId);
    for (const [roomId, owner] of this.roomOwners) {
      if (owner === provider) this.roomOwners.delete(roomId);
    }
    if (this.accountFilter === userId) this.accountFilter = "all";
  }

  setAllowUnverifiedDevices(allow: boolean) {
    for (const provider of this.providers.values()) provider.setAllowUnverifiedDevices(allow);
  }

  conversations(): Conversation[] {
    const all: Conversation[] = [];
    this.roomOwners.clear();
    for (const [userId, provider] of this.providers) {
      if (!provider.ready) continue;
      for (const room of provider.conversations()) {
        if (this.accountFilter === userId || (this.accountFilter === "all" && !this.roomOwners.has(room.id))) {
          this.roomOwners.set(room.id, provider);
        }
        let view = this.roomViews.get(room);
        if (!view) {
          view = { ...room, accountId: userId };
          this.roomViews.set(room, view);
        }
        all.push(view);
      }
    }
    if (this.accountFilter === "all") return all;
    return all.filter((room) => room.accountId === this.accountFilter);
  }

  /** Rooms of every ready account, regardless of the sidebar's account filter. */
  allConversations(): Conversation[] {
    const all: Conversation[] = [];
    for (const [userId, provider] of this.providers) {
      if (!provider.ready) continue;
      for (const room of provider.conversations()) {
        let view = this.roomViews.get(room);
        if (!view) {
          view = { ...room, accountId: userId };
          this.roomViews.set(room, view);
        }
        all.push(view);
      }
    }
    return all;
  }

  spaces(): SpaceInfo[] {
    const result: SpaceInfo[] = [];
    const seen = new Set<string>();
    for (const provider of this.providers.values()) {
      if (!provider.ready) continue;
      if (this.accountFilter !== "all" && provider.account !== this.accountFilter) continue;
      for (const space of provider.spaces()) {
        const key = `${space.accountId ?? provider.account}|${space.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(space);
      }
    }
    return result;
  }

  async searchContacts(term: string): Promise<Contact[]> {
    const targetProviders = this.accountFilter === "all"
      ? Array.from(this.providers.values()).filter((p) => p.ready)
      : [this.providerForCreate()].filter((p) => p.ready);
    const batches = await Promise.all(targetProviders.map(async (provider) => {
      const contacts = await provider.searchContacts(term).catch(() => []);
      return contacts.map((contact) => ({ ...contact, accountId: provider.account }));
    }));
    const merged = new Map<string, Contact>();
    for (const batch of batches) {
      for (const contact of batch) {
        if (!merged.has(contact.id)) merged.set(contact.id, contact);
      }
    }
    return Array.from(merged.values());
  }

  stopAll() {
    for (const provider of this.providers.values()) provider.stop();
  }

  endCalls() {
    for (const provider of this.providers.values()) void provider.hangupCall();
  }

  activeCallConnector(): MatrixConnector | undefined {
    for (const provider of this.providers.values()) {
      if (provider.activeCall()) return provider;
    }
    return undefined;
  }
}
