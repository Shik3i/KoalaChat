import { matrixMentionIds } from "./mentions";
import { collectInbox } from "./inbox";
import {
  AuthType, ClientEvent, ConditionKind, createClient, Direction, EventStatus, EventType, HistoryVisibility, HttpApiEvent,
  MatrixError, MatrixEvent, MatrixEventEvent, Method, MsgType, Preset, PushRuleKind, RelationType, RoomEvent, RoomMemberEvent, RoomStateEvent, SyncState, Visibility,
  type ICreateRoomOpts, type MatrixClient, type Room,
} from "matrix-js-sdk";
import type { RoomMessageEventContent, RoomMessageTextEventContent } from "matrix-js-sdk/lib/@types/events.js";
import type { EncryptedFile } from "matrix-js-sdk/lib/@types/media.js";
import { ReceiptType } from "matrix-js-sdk/lib/@types/read_receipts.js";
import type { Logger } from "matrix-js-sdk/lib/logger.js";
import type { CryptoBackend } from "matrix-js-sdk/lib/common-crypto/CryptoBackend.js";
import {
  AllDevicesIsolationMode, CryptoEvent, DecryptionFailureCode, OnlySignedDevicesIsolationMode, type VerificationRequest,
} from "matrix-js-sdk/lib/crypto-api/index.js";
import type { KeyBackupInfo } from "matrix-js-sdk/lib/crypto-api/keybackup.js";
import { decodeRecoveryKey } from "matrix-js-sdk/lib/crypto-api/recovery-key.js";
import { SECRET_STORAGE_ALGORITHM_V1_AES } from "matrix-js-sdk/lib/secret-storage.js";
import { VerificationMethod } from "matrix-js-sdk/lib/types.js";
import { Attachment, EncryptedAttachment } from "@matrix-org/matrix-sdk-crypto-wasm";
import { AttachmentAccessError, attachmentLimit, InvalidRelation, maxUploadLimit, supportedAudioType, supportedImageType, supportedVideoType, TooLarge, type ActiveCallState, type AttachmentTransfer, type AudioDeviceInfo,
  type BannedMemberInfo, type ChatProvider, type Contact, type Conversation, type LinkPreview, type MediaUpload, type Message, type Operation, type ProviderCapabilities, type PublicRoomSummary, type ReactionSummary, type RoomMemberInfo, type SpaceChildInfo, type SpaceInfo, type StatsStreamBatch, type StatsStreamEvent } from "./connector";
import { parseConfirmRequest } from "./confirm-requests";
import { MatrixCallManager } from "./calls";
import { isTranscriptionNoticeContent } from "./call-transcription-notice";
import {
  aggregateChecklist, buildChecklistContent, buildChecklistToggleContent, buildScratchpadContent,
  checklistStartType, checklistToggleType, latestScratchpad, scratchpadEventType, type RawCollabEvent,
} from "./collab";
import { aggregatePoll, buildPollEndContent, buildPollResponseContent, buildPollStartContent, pollEndType, pollResponseType, pollStartType, type RawPollRelationEvent } from "./polls";
import { checkImageDimensions } from "./qr-image-size";
import { latestReplacement, replacementContent } from "./matrix-edits";
import { makeThumbnail, makeVideoThumbnail } from "./image-thumbnail";
import { format } from "./format";
import { directChats } from "./direct-chats";
import { encryptAndUpload } from "./encrypted-upload";
import { checkBackupRequest, checkMatrixSend } from "./matrix-wire";
import { compareText, t } from "./i18n";
import { fromMatrixWaveform } from "./voice-ui";
import type { Platform } from "./platform";

const silent = () => {};
const logger: Logger = {
  trace: silent, debug: silent, info: silent, warn: silent, error: silent, getChild: () => logger,
};
const encoder = new TextEncoder();
const algorithm = "m.megolm.v1.aes-sha2";
const matrixId = /^@[^\s:]+:[^\s]+$/u;
const favoriteTag = "m.favourite";
const replyFallback = /^(?:> <(?:\* )?@[^>]+>[^\n]*\n)(?:>[^\n]*\n)*\n/u;

export function normalizeMatrixId(value: string): string {
  return value.trim().toLowerCase();
}

export type Session = {
  baseUrl: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  storagePassword: string;
  /** Set for OAuth 2.0 (MAS) sessions; the main process holds the refresh token. */
  refreshable?: true;
  /** Account page of the OAuth 2.0 server, for device removal and password changes. */
  accountUrl?: string;
  expiresAt?: number;
};

/**
 * Back-off for repeated device-key queries. A homeserver that omits the queried users from
 * `/keys/query` keeps them "outdated" in the crypto store, which then re-sends the SAME query in
 * a tight loop (hundreds per second, with steadily growing renderer memory). Normal queries pass
 * straight through: delaying them would also hold up encryption, because the crypto layer sends
 * its outgoing requests one after another. Only an identical query repeated within `windowMs`
 * waits, from `baseDelay` doubling up to `maxDelay`.
 */
export function createKeyQueryGuard(
  { windowMs = 1_000, freeRepeats = 8, baseDelay = 250, maxDelay = 5_000, now = () => performance.now() } = {},
) {
  const recent = new Map<string, { last: number; repeats: number }>();
  return async (body: unknown, signal?: AbortSignal | null): Promise<void> => {
    signal?.throwIfAborted();
    const key = typeof body === "string" ? body : "";
    const current = now();
    const entry = recent.get(key);
    const repeats = entry && current - entry.last < windowMs ? entry.repeats + 1 : 0;
    recent.delete(key);
    recent.set(key, { last: current, repeats });
    if (recent.size > 64) recent.delete(recent.keys().next().value!);
    if (repeats <= freeRepeats) return;
    const wait = Math.min(baseDelay * 2 ** (repeats - freeRepeats - 1), maxDelay);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, wait);
      signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    });
    const latest = recent.get(key);
    if (latest) latest.last = now();
  };
}

// Enforce the wire invariant independently of the SDK's room-state decision.
/**
 * Access tokens of OAuth 2.0 sessions expire. The main process holds the refresh token and
 * refreshes on request; this keeps the current access token for the renderer.
 */
export class AccessTokenRefresher {
  private refreshing?: Promise<string | undefined>;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  onToken?: (token: string) => void;

  constructor(public current: string, private readonly refresh: () => Promise<{ accessToken: string; expiresAt?: number }>,
    expiresAt?: number) {
    this.schedule(expiresAt);
  }

  /** New token, or undefined when the server ended the session. Transient failures throw. */
  renew(stale: string): Promise<string | undefined> {
    if (this.stopped) return Promise.resolve(undefined);
    if (stale !== this.current) return Promise.resolve(this.current);
    this.refreshing ??= (async () => {
      for (let attempt = 0; ; attempt++) {
        if (this.stopped) return undefined;
        try {
          const { accessToken, expiresAt } = await this.refresh();
          if (this.stopped) return undefined;
          this.current = accessToken;
          this.schedule(expiresAt);
          this.onToken?.(accessToken);
          return accessToken;
        } catch (error) {
          if (this.stopped) return undefined;
          if (String(error instanceof Error ? error.message : error).includes("OAUTH_REFRESH_REVOKED")) return undefined;
          if (attempt >= 2) throw new TypeError("Token refresh failed");
          await new Promise((done) => setTimeout(done, 1000 * 2 ** attempt));
        }
      }
    })().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule(expiresAt?: number): void {
    clearTimeout(this.timer);
    if (this.stopped || !expiresAt) return;
    // Refresh a minute early so requests rarely meet an expired token.
    const delay = Math.max(5_000, expiresAt - Date.now() - 60_000);
    this.timer = setTimeout(() => { if (!this.stopped) void this.renew(this.current).catch(() => {}); }, Math.min(delay, 2 ** 31 - 1));
  }
}

function bearerOf(headers: HeadersInit | undefined): string | undefined {
  const value = new Headers(headers).get("authorization");
  return value?.startsWith("Bearer ") ? value.slice(7) : undefined;
}

export function createGuardedFetch(allowPlaintextRoom: (roomId: string) => boolean, tokens?: AccessTokenRefresher,
  origin?: string, fetchImpl: typeof fetch = fetch): typeof fetch {
  const keyQueryGuard = createKeyQueryGuard();
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    checkMatrixSend(url, init?.body, allowPlaintextRoom);
    checkBackupRequest(url, init?.method ?? (input instanceof Request ? input.method : "GET"));
    if (url.pathname.endsWith("/keys/query")) await keyQueryGuard(init?.body, init?.signal);
    const used = bearerOf(init?.headers);
    if (!tokens || !used || url.origin !== origin) return fetchImpl(input, { ...init, redirect: "error" });
    const send = (token: string) => {
      const headers = new Headers(init?.headers);
      headers.set("authorization", "Bearer " + token);
      return fetchImpl(input, { ...init, headers, redirect: "error" });
    };
    // Requests built before a refresh still carry the old token.
    const token = used === tokens.current ? used : tokens.current;
    const response = await send(token);
    if (response.status !== 401) return response;
    const error = await response.clone().json().catch(() => undefined) as { errcode?: unknown } | undefined;
    if (error?.errcode !== "M_UNKNOWN_TOKEN") return response;
    const fresh = await tokens.renew(token);
    return fresh ? send(fresh) : response;
  };
}

export async function sessionKey(session: Session): Promise<string> {
  return identityKey([session.baseUrl, session.userId, session.deviceId]);
}

export function sessionAccountKey(session: Session): Promise<string> {
  return identityKey([session.baseUrl, session.userId]);
}

async function identityKey(parts: string[]): Promise<string> {
  const key = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(key), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class MatrixConnector implements ChatProvider {
  readonly providerId = "matrix";
  tokens?: AccessTokenRefresher;
  readonly capabilities: ProviderCapabilities = {
    e2ee: true, reactions: true, typing: true, profileEdit: true,
    directorySearch: true, deviceVerification: true, keyBackup: true,
  };
  private synced = false;
  private readonly unreadListeners = new Map<Room, () => void>();
  private readonly roomSnapshots = new Map<string, Conversation>();
  private readonly messageSnapshots = new WeakMap<MatrixEvent, { inputs: unknown[]; message: Message }>();
  private readonly pushActionCache = new WeakMap<MatrixEvent, { revision: number; notify?: boolean; highlight?: boolean }>();
  private pushRulesRevision = 0;
  private readonly recentDirectRooms = new Map<string, string>();
  private readonly openingDirect = new Map<string, Promise<{ room: string; created: boolean }>>();
  private directWrites: Promise<void> = Promise.resolve();
  private recoveryBusy = false;
  private currentDeviceSigned?: boolean;
  private readonly changedIdentities = new Set<string>();
  private readonly loadingMembers = new Set<string>();
  private readonly contextEvents = new Map<string, Map<string, MatrixEvent>>();
  /** Thread history loaded on demand: room → thread root → events (P-06: no scan over all rooms). */
  private readonly threadExtra = new Map<string, Map<string, Map<string, MatrixEvent>>>();
  /**
   * Member lists per room, kept across snapshots (P-05): a new message or receipt no longer maps and
   * sorts every member again; only membership, display name and power level changes rebuild them.
   */
  private readonly memberLists = new Map<string, { members: RoomMemberInfo[]; banned: BannedMemberInfo[] }>();
  /** Who is typing per room, maintained by typing events instead of scanning all members. */
  private readonly typingByRoom = new Map<string, string[]>();
  private serverUploadLimit = attachmentLimit;
  /** `m.upload.size` as announced, without the client cap; 0 when unknown. Bounds saving (E-02). */
  private serverUploadSize = 0;
  private readonly calls: MatrixCallManager;
  private constructor(private readonly client: MatrixClient, private readonly session: Session,
    private readonly unlockedPlaintextRooms: Set<string>,
    private readonly onUpdate: () => void,
    private readonly platform?: Platform,
    private readonly recoveryKeys = new Map<string, Uint8Array<ArrayBuffer>>(),
    private readonly cryptoDatabasePrefix?: string) {
    this.calls = new MatrixCallManager(client, session.userId, onUpdate,
      platform?.rtcToken ? async (request) => {
        const token = await platform.rtcToken!(session.userId, request).catch((error: unknown) => {
          throw String(error).includes("RTC_FOREIGN_DECLINED") ? new Error(t("calls.foreignDeclined")) : error;
        });
        let released = false;
        return { ...token, release: () => {
          if (released) return;
          released = true;
          void platform.rtcRelease?.(token.url).catch(() => {});
        } };
      } : undefined,
      platform?.rtcWellKnown ? () => platform.rtcWellKnown!(session.userId) : undefined);
  }

  static async open(session: Session, key: string, update: () => void, expired: () => void,
    platform?: Platform): Promise<MatrixConnector> {
    const recoveryKeys = new Map<string, Uint8Array<ArrayBuffer>>();
    const unlockedPlaintextRooms = new Set<string>();
    const tokens = session.refreshable && platform?.refreshSession
      ? new AccessTokenRefresher(session.accessToken, () => platform.refreshSession!(session.userId), session.expiresAt)
      : undefined;
    const { baseUrl, userId, deviceId, accessToken } = session;
    const client = createClient({ baseUrl, userId, deviceId, accessToken,
      fetchFn: createGuardedFetch((roomId) => {
        const room = client.getRoom(roomId);
        return Boolean(room && unlockedPlaintextRooms.has(roomId) &&
          !room.currentState.getStateEvents(EventType.RoomEncryption, ""));
      },
      tokens, new URL(baseUrl).origin),
      logger, timelineSupport: true,
      verificationMethods: [
        VerificationMethod.Sas, VerificationMethod.ShowQrCode, VerificationMethod.ScanQrCode, VerificationMethod.Reciprocate,
      ],
      cryptoCallbacks: {
        getSecretStorageKey: async ({ keys }) => {
          for (const [id, bytes] of recoveryKeys) if (Object.hasOwn(keys, id)) return [id, bytes];
          return null;
        },
        cacheSecretStorageKey: (id, _info, bytes) => { recoveryKeys.set(id, new Uint8Array(bytes)); },
      },
    });
    const cryptoDatabasePrefix = "koala-" + key;
    const connector = new MatrixConnector(client, session, unlockedPlaintextRooms, update, platform, recoveryKeys, cryptoDatabasePrefix);
    if (tokens) {
      connector.tokens = tokens;
      tokens.onToken = (token) => { client.setAccessToken(token); };
    }
    await client.initRustCrypto({ cryptoDatabasePrefix, storagePassword: session.storagePassword });
    const crypto = client.getCrypto()!;
    let dirtyMarked = false;
    crypto.setDeviceIsolationMode(new OnlySignedDevicesIsolationMode());
    let deviceStatusRequest = 0;
    const refreshCurrentDevice = async () => {
      const request = ++deviceStatusRequest;
      const trust = await crypto.getDeviceVerificationStatus(session.userId, session.deviceId);
      const signed = trust?.signedByOwner ?? false;
      if (request !== deviceStatusRequest || connector.currentDeviceSigned === signed) return;
      connector.currentDeviceSigned = signed;
      update();
    };
    const refreshTrust = () => { void refreshCurrentDevice().catch(silent); };
    client.on(CryptoEvent.DevicesUpdated, (users) => {
      if (users.includes(session.userId)) refreshTrust();
    });
    client.on(CryptoEvent.UserTrustStatusChanged, (userId, trust) => {
      if (trust.needsUserApproval || (trust.wasCrossSigningVerified() && !trust.isCrossSigningVerified())) {
        connector.changedIdentities.add(userId);
      } else {
        connector.changedIdentities.delete(userId);
      }
      if (userId === session.userId) refreshTrust();
      update();
    });
    client.once(HttpApiEvent.SessionLoggedOut, () => {
      connector.synced = false;
      tokens?.stop();
      connector.calls.stop();
      for (const bytes of recoveryKeys.values()) bytes.fill(0);
      recoveryKeys.clear();
      client.stopClient();
      update();
      expired();
    });
    client.on(ClientEvent.Sync, (state) => {
      const wasSynced = connector.synced;
      connector.synced = state === SyncState.Prepared || state === SyncState.Syncing;
      if (wasSynced !== connector.synced) {
        connector.roomSnapshots.clear();
        connector.memberLists.clear();
        // Typing notices are not repeated after a gap; rebuild from the SDK's member state.
        connector.typingByRoom.clear();
        for (const room of client.getRooms()) {
          if (room.getMyMembership() !== "join") continue;
          const names = room.getMembers().filter((member) => member.typing && member.userId !== connector.account)
            .map((member) => member.name || member.userId);
          if (names.length) connector.typingByRoom.set(room.roomId, names);
        }
      }
      if (state === SyncState.Prepared) {
        connector.initialSyncMs ??= Math.round(performance.now() - connector.openedAt);
        if (!dirtyMarked) {
          dirtyMarked = true;
          void (crypto as unknown as CryptoBackend).markAllTrackedUsersAsDirty().catch(silent);
        }
        refreshTrust();
        void connector.fetchMediaConfig();
      }
      update();
    });
    const roomChanged = (room?: Room) => {
      if (room) connector.roomSnapshots.delete(room.roomId);
      update();
    };
    const updateVolatileRoomMeta = (room?: Room, kind?: "typing" | "unread") => {
      if (!room) { update(); return; }
      if (kind === "typing") {
        const names = room.getMyMembership() === "join" ? room.getMembers()
          .filter((member) => member.typing && member.userId !== connector.account)
          .map((member) => member.name || member.userId) : [];
        if (names.length) connector.typingByRoom.set(room.roomId, names);
        else connector.typingByRoom.delete(room.roomId);
      }
      const cached = connector.roomSnapshots.get(room.roomId);
      if (!cached) { update(); return; }
      if (kind === "typing") {
        const typingNames = connector.typingByRoom.get(room.roomId) ?? [];
        connector.roomSnapshots.set(room.roomId, { ...cached, typingNames: typingNames.length ? typingNames : undefined });
        update();
        return;
      }
      if (kind === "unread") {
        const unread = connector.unreadMessages(room);
        if (cached.unread !== unread) {
          connector.roomSnapshots.set(room.roomId, { ...cached, unread });
          update();
        }
        return;
      }
      roomChanged(room);
    };
    const eventChanged = (event: MatrixEvent, room?: Room) => {
      const id = room?.roomId ?? event.getRoomId();
      if (id) {
        if (event.getType() === EventType.RoomEncryption) connector.unlockedPlaintextRooms.delete(id);
        connector.roomSnapshots.delete(id);
      }
      connector.calls.handleEvent(event, room);
      update();
    };
    client.on(ClientEvent.Room, (room) => {
      if (!connector.unreadListeners.has(room)) {
        const listener = () => updateVolatileRoomMeta(room, "unread");
        connector.unreadListeners.set(room, listener);
        room.on(RoomEvent.UnreadNotifications, listener);
      }
      roomChanged(room);
    });
    client.on(ClientEvent.AccountData, (event) => {
      if (event.getType() === EventType.PushRules) connector.pushRulesRevision++;
      if (event.getType() === EventType.Direct || event.getType() === EventType.PushRules) connector.roomSnapshots.clear();
      update();
    });
    client.on(RoomEvent.Name, roomChanged);
    client.on(RoomEvent.Tags, eventChanged);
    client.on(RoomEvent.AccountData, eventChanged);
    client.on(RoomEvent.Timeline, eventChanged);
    client.on(RoomEvent.TimelineReset, roomChanged);
    client.on(RoomEvent.Redaction, eventChanged);
    client.on(RoomEvent.RedactionCancelled, eventChanged);
    client.on(RoomEvent.Receipt, eventChanged);
    client.on(RoomEvent.LocalEchoUpdated, eventChanged);
    client.on(RoomEvent.MyMembership, (room) => {
      connector.memberLists.delete(room.roomId);
      roomChanged(room);
    });
    client.on(RoomMemberEvent.Name, (event, member) => {
      connector.memberLists.delete(member.roomId);
      if (event) eventChanged(event);
    });
    client.on(RoomMemberEvent.Typing, (_event, member) => updateVolatileRoomMeta(client.getRoom(member.roomId) ?? undefined, "typing"));
    client.on(RoomStateEvent.Members, (_event, state) => {
      connector.memberLists.delete(state.roomId);
      connector.roomSnapshots.delete(state.roomId);
      update();
    });
    client.on(RoomStateEvent.Events, (event, state) => {
      if (event.getType() === EventType.RoomEncryption) {
        connector.unlockedPlaintextRooms.delete(state.roomId);
      }
      if (event.getType() === EventType.RoomPowerLevels || event.getType() === EventType.RoomMember) {
        connector.memberLists.delete(state.roomId);
      }
      connector.roomSnapshots.delete(state.roomId);
      connector.calls.handleEvent(event, client.getRoom(state.roomId) ?? undefined);
      update();
    });
    client.on(MatrixEventEvent.Decrypted, (event) => eventChanged(event));
    client.on(MatrixEventEvent.Replaced, (event) => eventChanged(event));
    void client.startClient({ initialSyncLimit: 50, lazyLoadMembers: true }).catch(update);
    return connector;
  }

  get account(): string { return this.session.userId; }
  get homeserver(): string { return this.session.baseUrl; }
  get ready(): boolean { return this.synced; }

  stop() {
    this.synced = false;
    this.tokens?.stop();
    this.calls.stop();
    this.client.removeAllListeners();
    for (const [room, listener] of this.unreadListeners) room.off(RoomEvent.UnreadNotifications, listener);
    this.unreadListeners.clear();
    this.client.stopClient();
    for (const bytes of this.recoveryKeys.values()) bytes.fill(0);
    this.recoveryKeys.clear();
    this.roomSnapshots.clear();
    this.contextEvents.clear();
    this.threadExtra.clear();
    this.memberLists.clear();
    this.typingByRoom.clear();
    this.recentDirectRooms.clear();
    this.changedIdentities.clear();
    this.loadingMembers.clear();
  }

  setUnlockedPlaintextRooms(rooms: Iterable<string>) {
    this.unlockedPlaintextRooms.clear();
    for (const room of rooms) this.unlockedPlaintextRooms.add(room);
    this.roomSnapshots.clear();
  }

  isPlaintextUnlocked(roomId: string): boolean {
    return this.unlockedPlaintextRooms.has(roomId);
  }

  setAllowUnverifiedDevices(allow: boolean) {
    const crypto = this.client.getCrypto();
    if (!crypto) return;
    crypto.setDeviceIsolationMode(allow ? new AllDevicesIsolationMode(false) : new OnlySignedDevicesIsolationMode());
  }

  ensureRoomMembers(roomId: string) {
    const room = this.client.getRoom(roomId);
    if (!this.synced || !room || room.getMyMembership() !== "join" || this.loadingMembers.has(roomId)) return;
    if (room.currentState.getMembers().length >= room.getInvitedAndJoinedMemberCount()) return;
    this.loadingMembers.add(roomId);
    void room.loadMembersIfNeeded().then((loaded) => {
      if (loaded) {
        this.roomSnapshots.delete(roomId);
        this.onUpdate();
      }
    }).catch(silent).finally(() => {
      this.loadingMembers.delete(roomId);
    });
  }

  get deviceNeedsVerification(): boolean { return this.currentDeviceSigned === false; }

  changedIdentityIn(roomId?: string): string | undefined {
    if (this.changedIdentities.has(this.account)) return this.account;
    return roomId ? this.client.getRoom(roomId)?.getJoinedMembers()
      .find(({ userId }) => this.changedIdentities.has(userId))?.userId : undefined;
  }

  async devices() {
    const crypto = this.client.getCrypto();
    const [{ devices }] = await Promise.all([
      this.client.getDevices(),
      crypto?.userHasCrossSigningKeys(this.account, true),
    ]);
    return Promise.all(devices.map(async (device) => {
      const trust = await crypto?.getDeviceVerificationStatus(this.account, device.device_id);
      return {
        id: device.device_id,
        name: device.display_name ?? "",
        seen: device.last_seen_ts,
        verified: trust ? trust.isVerified() : undefined,
        signedByOwner: trust?.signedByOwner ?? false,
      };
    }));
  }

  /** Trust state and devices of another user (person page). Only what the crypto store knows. */
  async personTrust(userId: string): Promise<{
    verified: boolean; changed: boolean; known: boolean;
    devices: Array<{ id: string; name: string; verified: boolean }>;
  }> {
    const crypto = this.client.getCrypto();
    if (!crypto) return { verified: false, changed: false, known: false, devices: [] };
    const [status, info] = await Promise.all([
      crypto.getUserVerificationStatus(userId),
      crypto.getUserDeviceInfo([userId], true),
    ]);
    const devices = await Promise.all(Array.from(info.get(userId)?.values() ?? []).map(async (device) => {
      const trust = await crypto.getDeviceVerificationStatus(userId, device.deviceId);
      return { id: device.deviceId, name: device.displayName ?? "", verified: Boolean(trust?.isVerified()) };
    }));
    return {
      verified: status.isCrossSigningVerified(),
      changed: status.needsUserApproval || (status.wasCrossSigningVerified() && !status.isCrossSigningVerified()),
      known: devices.length > 0 || status.isCrossSigningVerified(),
      devices,
    };
  }

  /** Accepts a changed identity of another user after the owner saw the warning. */
  async acceptIdentity(userId: string): Promise<void> {
    const crypto = this.client.getCrypto();
    if (!crypto) return;
    const status = await crypto.getUserVerificationStatus(userId);
    if (status.wasCrossSigningVerified() && !status.isCrossSigningVerified()) await crypto.withdrawVerificationRequirement(userId);
    else if (status.needsUserApproval) await crypto.pinCurrentUserIdentity(userId);
    this.changedIdentities.delete(userId);
  }

  async renameDevice(id: string, name: string): Promise<void> {
    const displayName = name.trim();
    if (!displayName || displayName.length > 128) throw new Error(t("errors.invalidDeviceName"));
    await this.client.setDeviceDetails(id, { display_name: displayName });
  }

  onDeviceVerification(receive: (request: VerificationRequest) => void) {
    this.client.on(CryptoEvent.VerificationRequestReceived, (request) => {
      if (request.isSelfVerification && !request.roomId) receive(request);
    });
    // A request that arrived before this listener (e.g. a new Element login waiting while this
    // app started and ran its first sync) would otherwise be lost until it times out.
    const offerPending = () => {
      for (const request of this.client.getCrypto()?.getVerificationRequestsToDeviceInProgress(this.account) ?? []) {
        if (request.isSelfVerification && !request.roomId && !request.initiatedByMe && request.pending) receive(request);
      }
    };
    offerPending();
    this.client.once(ClientEvent.Sync, () => offerPending());
  }

  async requestDeviceVerification(id: string): Promise<VerificationRequest> {
    const crypto = this.client.getCrypto();
    if (!this.ready || !crypto || !id || id === this.session.deviceId) throw new Error(t("errors.deviceUnavailable"));
    await crypto.getUserDeviceInfo([this.account], true);
    return crypto.requestDeviceVerification(this.account, id);
  }

  private async publishedIdentity(): Promise<string | undefined> {
    const result = await this.client.http.authedRequest<{
      master_keys?: Record<string, { keys?: Record<string, string> }>;
      failures?: Record<string, unknown>;
    }>(Method.Post, "/keys/query", undefined, { device_keys: { [this.account]: [] } });
    if (Object.keys(result.failures ?? {}).length) throw new Error(t("devices.identityCheckFailed"));
    const identity = result.master_keys?.[this.account];
    if (!identity) return;
    const [masterKey, ...extra] = Object.values(identity.keys ?? {});
    if (typeof masterKey !== "string" || !masterKey || extra.length) throw new Error(t("errors.invalidDeviceIdentity"));
    return masterKey;
  }

  async deviceIdentity(): Promise<"absent" | "remote" | "local"> {
    const published = await this.publishedIdentity();
    if (!published) return "absent";
    const crypto = this.client.getCrypto();
    return await crypto?.getCrossSigningKeyId() === published ? "local" : "remote";
  }

  private async recoveryStateFromServer() {
    const optional = <T>(path: string): Promise<T | null> =>
      this.client.http.authedRequest<T>(Method.Get, path).catch((error: unknown) => {
        if (error instanceof MatrixError && error.httpStatus === 404 && error.errcode === "M_NOT_FOUND") return null;
        throw error;
      });
    const accountData = "/user/" + encodeURIComponent(this.account) + "/account_data/";
    const [storage, backup, secret] = await Promise.all([
      optional<{ key: string }>(accountData + "m.secret_storage.default_key"),
      optional<KeyBackupInfo>("/room_keys/version"),
      optional<{ encrypted?: Record<string, unknown> }>(accountData + "m.megolm_backup.v1"),
    ]);
    if (storage && !storage.key || backup && !backup.version) throw new Error(t("errors.invalidBackupState"));
    const defaultKey = storage?.key;
    return { defaultKey, backup, backupReady: Boolean(defaultKey && backup && Object.hasOwn(secret?.encrypted ?? {}, defaultKey)) };
  }

  private async checkRecoveryState(defaultKey?: string, backupVersion?: string) {
    const current = await this.recoveryStateFromServer();
    if (current.defaultKey !== defaultKey || current.backup?.version !== backupVersion) {
      throw new Error(t("errors.backupChanged"));
    }
    return current;
  }

  async recoveryStatus() {
    const state = await this.recoveryStateFromServer();
    const crypto = this.client.getCrypto();
    const localIdentity = await this.deviceIdentity() === "local";
    const trust = state.backup && !state.backupReady ? await crypto?.isKeyBackupTrusted(state.backup) : undefined;
    const canResume = Boolean(state.defaultKey && !state.backupReady && localIdentity &&
      (!state.backup || (trust?.trusted && trust.matchesDecryptionKey)));
    return { defaultKey: state.defaultKey, backupVersion: state.backup?.version, backupReady: state.backupReady, localIdentity, canResume };
  }

  private readonly openedAt = performance.now();
  initialSyncMs?: number;

  /** State for bug reports: counts and flags only, no IDs, names or content. */
  async diagnostics(): Promise<Record<string, unknown>> {
    const crypto = this.client.getCrypto();
    const joined = this.client.getRooms().filter((room) => room.getMyMembership() === "join");
    const encrypted = joined.filter((room) => room.currentState.getStateEvents(EventType.RoomEncryption, ""));
    const undecryptable = joined.reduce((sum, room) =>
      sum + room.getLiveTimeline().getEvents().filter((event) => event.isDecryptionFailure()).length, 0);
    const settle = <T>(value: Promise<T> | undefined) => value?.catch(() => undefined);
    const [versions, crossSigning, secretStorage, backup] = await Promise.all([
      settle(this.client.getVersions()), settle(crypto?.isCrossSigningReady()), settle(crypto?.isSecretStorageReady()),
      settle(crypto?.getActiveSessionBackupVersion()),
    ]);
    return {
      sync: this.client.getSyncState(),
      initialSyncMs: this.initialSyncMs,
      login: this.session.refreshable ? "oauth2" : "matrix",
      serverSpecVersions: versions?.versions?.slice(-3),
      joinedRooms: joined.length,
      encryptedRooms: encrypted.length,
      invites: this.client.getRooms().filter((room) => room.getMyMembership() === "invite").length,
      undecryptableLoadedEvents: undecryptable,
      deviceSignedByOwner: this.currentDeviceSigned,
      crossSigningReady: crossSigning,
      secretStorageReady: secretStorage,
      keyBackupActive: Boolean(backup),
      cryptoVersion: crypto?.getVersion(),
      activeCall: Boolean(this.calls.activeCall()),
      callSetupStep: this.calls.setupStep(),
      ...(this.calls.lastRtcFailure() ? { lastCallFailure: this.calls.lastRtcFailure() } : {}),
    };
  }

  /**
   * True when signing out would leave room keys only on this device: no recoverable server backup,
   * or this device does not upload to it. Unknown (offline) counts as not at risk.
   */
  async keysAtRiskOnLogout(): Promise<boolean> {
    const crypto = this.client.getCrypto();
    if (!crypto) return false;
    try {
      const encryptedRooms = this.client.getRooms().some((room) => room.getMyMembership() === "join" &&
        room.currentState.getStateEvents(EventType.RoomEncryption, ""));
      if (!encryptedRooms) return false;
      const [state, active] = await Promise.all([this.recoveryStateFromServer(), crypto.getActiveSessionBackupVersion()]);
      return !state.backupReady || !active;
    } catch {
      return false;
    }
  }

  async generateRecoveryKey() {
    const crypto = this.client.getCrypto();
    if (!this.ready || !crypto) throw new Error(t("errors.keyStorageUnavailable"));
    const generated = await crypto.createRecoveryKeyFromPassphrase();
    generated.privateKey.fill(0);
    if (!generated.encodedPrivateKey) throw new Error(t("recovery.generateFailed"));
    return generated.encodedPrivateKey;
  }

  private async withRecoveryKey<T>(encoded: string, operation: (key: Uint8Array<ArrayBuffer>) => Promise<T>): Promise<T> {
    if (this.recoveryBusy) throw new Error(t("errors.recoveryBusy"));
    this.recoveryBusy = true;
    let key: Uint8Array<ArrayBuffer> | undefined;
    try {
      key = decodeRecoveryKey(encoded.trim());
      return await operation(key);
    } finally {
      key?.fill(0);
      for (const bytes of this.recoveryKeys.values()) bytes.fill(0);
      this.recoveryKeys.clear();
      this.recoveryBusy = false;
    }
  }

  private async unlockSecretStorage(id: string, key: Uint8Array<ArrayBuffer>) {
    const definition = await this.client.secretStorage.getKey(id);
    if (!definition || !await this.client.secretStorage.checkKey(key, definition[1])) {
      throw new Error(t("errors.backupKeyMismatch"));
    }
    this.recoveryKeys.set(id, key);
  }

  async setupRecovery(encoded: string, resume: boolean) {
    const crypto = this.client.getCrypto();
    if (!this.ready || !crypto || await this.deviceIdentity() !== "local") {
      throw new Error(t("errors.identityKeysRequiredLocally"));
    }
    return this.withRecoveryKey(encoded, async (key) => {
      const initial = await this.recoveryStateFromServer();
      if (initial.backupReady || Boolean(initial.defaultKey) !== resume || !initial.defaultKey && initial.backup) {
        throw new Error(t("errors.backupChanged"));
      }
      const version = initial.backup?.version;
      let defaultKey = initial.defaultKey;
      if (defaultKey) {
        await this.unlockSecretStorage(defaultKey, key);
        if (initial.backup) {
          const trust = await crypto.isKeyBackupTrusted(initial.backup);
          if (!trust.trusted || !trust.matchesDecryptionKey) throw new Error(t("errors.localBackupKeyMissing"));
        }
      } else {
        const storage = this.client.secretStorage;
        const pending = await storage.addKey(SECRET_STORAGE_ALGORITHM_V1_AES, { key });
        await this.checkRecoveryState();
        defaultKey = pending.keyId;
        this.recoveryKeys.set(defaultKey, key);
        await storage.setDefaultKeyId(defaultKey);
      }
      await this.checkRecoveryState(defaultKey, version);
      await crypto.bootstrapSecretStorage({});
      await this.checkRecoveryState(defaultKey, version);
      if (!version) await crypto.resetKeyBackup();
      const final = await this.recoveryStateFromServer();
      if (final.defaultKey !== defaultKey || !final.backupReady || !final.backup ||
          (version && final.backup.version !== version) ||
          !(await crypto.isKeyBackupTrusted(final.backup)).matchesDecryptionKey) {
        throw new Error(t("errors.backupUnconfirmed"));
      }
    });
  }

  async restoreRecovery(encoded: string) {
    const crypto = this.client.getCrypto();
    if (!this.ready || !crypto) throw new Error(t("errors.keyStorageUnavailable"));
    return this.withRecoveryKey(encoded, async (key) => {
      const state = await this.recoveryStateFromServer();
      if (!state.defaultKey || !state.backupReady) throw new Error(t("errors.backupNotFound"));
      await this.unlockSecretStorage(state.defaultKey, key);
      if (!await crypto.userHasCrossSigningKeys(this.account, true) ||
          !(await crypto.getCrossSigningStatus()).privateKeysInSecretStorage) {
        throw new Error(t("errors.backupIdentityKeysMissing"));
      }
      await crypto.bootstrapCrossSigning({ authUploadDeviceSigningKeys: async () => {
        throw new Error(t("errors.publishedIdentityRestoreBlocked"));
      } });
      await crypto.loadSessionBackupPrivateKeyFromSecretStorage();
      const result = await crypto.restoreKeyBackup();
      await this.retryUndecryptedEvents();
      return result;
    });
  }

  /**
   * After keys arrive from the backup, the SDK only retries events it had queued as waiting for that
   * session. Events whose failed attempt raced the import stay "undecryptable" until restart, so every
   * loaded event that still failed gets one explicit retry; success emits Decrypted and the UI updates.
   */
  private async retryUndecryptedEvents() {
    const backend = this.client.getCrypto() as CryptoBackend | undefined;
    if (!backend) return;
    const failed = this.client.getRooms().flatMap((room) => [
      ...room.getLiveTimeline().getEvents(),
      ...room.getThreads().flatMap((thread) => thread.liveTimeline.getEvents()),
    ]).filter((event) => event.isDecryptionFailure());
    for (let index = 0; index < failed.length; index += 20) {
      await Promise.all(failed.slice(index, index + 20).map((event) =>
        event.attemptDecryption(backend, { isRetry: true }).catch(() => {})));
    }
  }

  async setupDeviceIdentity(requestPassword: () => Promise<string>): Promise<void> {
    const crypto = this.client.getCrypto();
    if (!this.ready || !crypto || await this.publishedIdentity()) {
      throw new Error(t("errors.existingIdentityPreserved"));
    }
    await crypto.bootstrapCrossSigning({
      // The SDK may already have generated local keys during an interrupted first upload.
      setupNewCrossSigning: true,
      authUploadDeviceSigningKeys: async (submit) => {
        const checkPublishedIdentity = async () => {
          if (await this.publishedIdentity()) throw new Error(t("errors.existingIdentityPreserved"));
        };
        await checkPublishedIdentity();
        try {
          return await submit(null);
        } catch (error) {
          const session = this.passwordSession(error);
          if (!session) throw error;
          const password = await requestPassword();
          await checkPublishedIdentity();
          return submit({
            type: AuthType.Password, identifier: { type: "m.id.user", user: this.account }, password, session,
          });
        }
      },
    });
  }

  async revokeDevice(id: string, authentication?: { session: string; password: string }):
    Promise<{ revoked: true } | { revoked: false; session: string } | { revoked: false; external: true }> {
    if (!id || id === this.session.deviceId) throw new Error(t("errors.currentDeviceSignOutViaAccount"));
    if (this.session.accountUrl && this.platform?.openAccountPage) {
      // OAuth 2.0 servers (MAS) end other sessions only on their own account page.
      if (await this.platform.openAccountPage(this.session.userId, "org.matrix.session_end", id)) {
        return { revoked: false, external: true };
      }
    }
    try {
      await this.client.deleteDevice(id, authentication && {
        type: AuthType.Password,
        identifier: { type: "m.id.user", user: this.account },
        password: authentication.password,
        session: authentication.session,
      });
      return { revoked: true };
    } catch (error) {
      if (!(error instanceof MatrixError) || error.httpStatus !== 401) throw error;
      const session = this.passwordSession(error);
      if (session) return { revoked: false, session };
      throw new Error(t("errors.unsupportedAuthMethod"));
    }
  }

  private passwordSession(error: unknown): string | undefined {
    if (!(error instanceof MatrixError) || error.httpStatus !== 401) return;
    const { session, flows, completed } = error.data;
    const passwordSupported = Array.isArray(flows) && flows.some((flow) => {
      if (!Array.isArray(flow?.stages)) return false;
      const remaining = flow.stages.filter((stage: string) => !Array.isArray(completed) || !completed.includes(stage));
      return remaining.length === 1 && remaining[0] === AuthType.Password;
    });
    if (typeof session === "string" && session && passwordSupported) return session;
  }

  async logout(): Promise<void> {
    if (this.session.refreshable && this.platform?.revokeSession) {
      // OAuth 2.0 sessions end at the authorization server; revoking also removes the device.
      await this.platform.revokeSession(this.session.userId);
    } else {
      try {
        await this.client.logout();
      } catch (error) {
        if (!(error instanceof MatrixError) || error.errcode !== "M_UNKNOWN_TOKEN") throw error;
      }
    }
    this.synced = false;
    this.stop();
  }

  async clearProfileCrypto(): Promise<void> {
    await this.client.clearStores({ cryptoDatabasePrefix: this.cryptoDatabasePrefix });
  }

  private canSend(room: Room | null): boolean {
    if (!this.synced || room?.getMyMembership() !== "join") return false;
    const encryption = room.currentState.getStateEvents(EventType.RoomEncryption, "");
    if (!encryption) return this.unlockedPlaintextRooms.has(room.roomId);
    return Boolean(this.client.getCrypto() && encryption.getContent().algorithm === algorithm);
  }

  private directRoomOwners(): Map<string, string> {
    const direct = new Map(this.recentDirectRooms);
    const accountDirect = this.client.getAccountData(EventType.Direct)?.getContent() ?? {};
    for (const [user, roomIds] of Object.entries(accountDirect)) {
      if (!user.startsWith("@") || user === this.account || !Array.isArray(roomIds)) continue;
      for (const id of roomIds) if (typeof id === "string") direct.set(id, user);
    }
    return direct;
  }

  private directContact(room: Room, owners: Map<string, string>): string | undefined {
    const memberCount = room.getInvitedAndJoinedMemberCount();
    if (memberCount > 2) return undefined;
    const namedRoom = room.currentState.getStateEvents(EventType.RoomName, "")?.getContent().name;
    const candidate = owners.get(room.roomId) ?? room.getMember(this.account)?.getDMInviter() ??
      (!namedRoom && memberCount === 2 ? room.guessDMUserId() : undefined);
    if (!candidate || candidate === this.account) return undefined;
    const otherParticipant = [...room.getMembersWithMembership("join"), ...room.getMembersWithMembership("invite")]
      .some((member) => member.userId !== this.account && member.userId !== candidate);
    return otherParticipant ? undefined : candidate;
  }

  conversations(): Conversation[] {
    const direct = this.directRoomOwners();
    const preferred = this.client.getAccountData(EventType.Direct)?.getContent() ?? {};
    return this.client.getRooms().filter((room) => !room.isSpaceRoom() && ["join", "invite"].includes(room.getMyMembership()))
      .map((room) => {
        const cached = this.roomSnapshots.get(room.roomId);
        if (cached) return cached;
        const timeline = room.getLiveTimeline();
        const liveEvents = timeline.getEvents();
        const extraContext = this.contextEvents.get(room.roomId);
        let events = liveEvents;
        if (extraContext?.size) {
          const seen = new Set(liveEvents.map((ev) => ev.getId()).filter((id): id is string => Boolean(id)));
          const additions: MatrixEvent[] = [];
          for (const [id, ev] of extraContext) {
            if (!seen.has(id)) additions.push(ev);
          }
          if (additions.length) {
            events = [...liveEvents, ...additions].sort((a, b) => a.getTs() - b.getTs());
          }
        }
        const joined = room.getMyMembership() === "join";
        const timelineEdits = new Map<string, MatrixEvent[]>();
        for (const event of events) {
          const target = event.relationEventId;
          if (!target || !event.isRelation(RelationType.Replace)) continue;
          const related = timelineEdits.get(target) ?? [];
          related.push(event);
          timelineEdits.set(target, related);
        }
        // Looked up once; searching all events again for every message grows with the square of the history.
        const timelineReactions = new Map<string, MatrixEvent[]>();
        for (const event of events) {
          const target = event.relationEventId;
          if (!target || event.getType() !== EventType.Reaction || !event.isRelation(RelationType.Annotation)) continue;
          const list = timelineReactions.get(target) ?? [];
          list.push(event);
          timelineReactions.set(target, list);
        }
        const eventIndex = new Map<string, number>();
        events.forEach((ev, i) => {
          const eid = ev.getId();
          if (eid) eventIndex.set(eid, i);
        });
        const readers = new Map<string, string[]>();
        let maxReadIndex = -1;
        for (const { userId } of room.currentState.getMembersExcept([this.account])) {
          const receipt = room.getReadReceiptForUserId(userId, true, ReceiptType.Read);
          if (!receipt || (receipt.data.thread_id && receipt.data.thread_id !== "main")) continue;
          const list = readers.get(receipt.eventId) ?? [];
          list.push(userId);
          readers.set(receipt.eventId, list);
          const idx = eventIndex.get(receipt.eventId);
          if (idx !== undefined && idx > maxReadIndex) maxReadIndex = idx;
        }
        const threadCounts = new Map<string, number>();
        const pollRelations = new Map<string, RawPollRelationEvent[]>();
        const checklistRelations = new Map<string, RawCollabEvent[]>();
        const scratchpadEvents: RawCollabEvent[] = [];
        for (const event of events) {
          if (event.status || event.isRedacted()) continue;
          const evType = event.getType();
          if (evType === EventType.RoomMessage) {
            if (isTranscriptionNoticeContent(event.getOriginalContent())) continue;
            const evId = event.getId();
            const root = this.threadRootOf(event);
            if (root && evId && root !== evId) {
              threadCounts.set(root, (threadCounts.get(root) ?? 0) + 1);
            }
          } else if (evType === pollResponseType || evType === pollEndType) {
            const rel = event.getRelation() ?? event.getContent()?.["m.relates_to"];
            const pollId = typeof rel?.event_id === "string" ? rel.event_id : undefined;
            if (pollId) {
              const list = pollRelations.get(pollId) ?? [];
              list.push({
                type: evType,
                sender: event.getSender() ?? "",
                timestamp: event.getTs(),
                content: (event.getOriginalContent() ?? {}) as Record<string, unknown>,
              });
              pollRelations.set(pollId, list);
            }
          } else if (evType === checklistToggleType) {
            const rel = event.getRelation() ?? event.getContent()?.["m.relates_to"];
            const targetId = typeof rel?.event_id === "string" ? rel.event_id : undefined;
            const evId = event.getId();
            if (targetId && evId) {
              const list = checklistRelations.get(targetId) ?? [];
              list.push({
                id: evId,
                sender: event.getSender() ?? "",
                timestamp: event.getTs(),
                content: (event.getOriginalContent() ?? {}) as Record<string, unknown>,
              });
              checklistRelations.set(targetId, list);
            }
          } else if (evType === scratchpadEventType) {
            const evId = event.getId();
            if (evId) {
              scratchpadEvents.push({
                id: evId,
                sender: event.getSender() ?? "",
                timestamp: event.getTs(),
                content: (event.getOriginalContent() ?? {}) as Record<string, unknown>,
              });
            }
          }
        }
        const plForPoll = (room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {}) as {
          users?: Record<string, number>; users_default?: number; redact?: number;
        };
        const defLv = typeof plForPoll.users_default === "number" ? plForPoll.users_default : 0;
        const redactLv = typeof plForPoll.redact === "number" ? plForPoll.redact : 50;
        const canModPolls = (userId: string) => {
          const lv = typeof plForPoll.users?.[userId] === "number" ? plForPoll.users[userId] : defLv;
          return lv >= redactLv;
        };
        const mapRoomEvent = (event: MatrixEvent, includeThreadReplies: boolean): Message | undefined => {
          const evType = event.getType();
          if (event.status || event.isRelation(RelationType.Replace) || evType === EventType.Reaction ||
              evType === pollResponseType || evType === pollEndType || evType === checklistToggleType ||
              evType === scratchpadEventType || event.isRedacted() ||
              (evType === EventType.RoomMessage && isTranscriptionNoticeContent(event.getOriginalContent())) ||
              (!event.isDecryptionFailure() && evType !== EventType.RoomMessage && evType !== pollStartType && evType !== checklistStartType)) {
            return undefined;
          }
          const id = event.getId();
          if (!id) return undefined;
          const threadRoot = this.threadRootOf(event);
          if (!includeThreadReplies && threadRoot && threadRoot !== id) return undefined;
          const related = room.relations.getChildEventsForEvent(id, RelationType.Replace, EventType.RoomMessage)?.getRelations() ?? [];
          const replacement = latestReplacement(event, [...(timelineEdits.get(id) ?? []), ...related]);
          const content = (replacement && replacementContent(replacement)) ?? event.getOriginalContent() ?? {};
          const sender = event.getSender() ?? "";
          const replyTo = typeof event.replyEventId === "string" ? event.replyEventId : undefined;
          const failure = event.decryptionFailureReason;
          const senderName = room.getMember(sender)?.name;
          const missingKeys = event.isDecryptionFailure();
          // The server's push rules decide whether this event notifies (room mutes and keyword rules set in other clients).
          let cachedPush = this.pushActionCache.get(event);
          if (!cachedPush || cachedPush.revision !== this.pushRulesRevision) {
            const pushActions = sender && sender !== this.account ? this.client.getPushActionsForEvent(event) : null;
            cachedPush = {
              revision: this.pushRulesRevision,
              notify: pushActions ? pushActions.notify : undefined,
              highlight: pushActions?.tweaks?.highlight === true ? true : undefined,
            };
            this.pushActionCache.set(event, cachedPush);
          }
          const notify = cachedPush.notify;
          const highlight = cachedPush.highlight;
          const canReply = evType === EventType.RoomMessage ? this.canReplyTo(event) : false;
          const canEdit = evType === EventType.RoomMessage && content.msgtype === MsgType.Text && this.canEdit(event);
          const canRemove = evType === EventType.RoomMessage ? this.canRemove(event) : false;
          const readBy = sender === this.account ? readers.get(id)?.sort() : undefined;
          const idx = eventIndex.get(id);
          const read = sender === this.account
            ? Boolean(readBy?.length || (!includeThreadReplies && idx !== undefined && maxReadIndex >= 0 && idx <= maxReadIndex))
            : undefined;
          const threadCount = threadCounts.get(id) || undefined;
          const poll = evType === pollStartType
            ? aggregatePoll(content as Record<string, unknown>, sender, pollRelations.get(id) ?? [], this.account, canModPolls)
            : undefined;
          const pollSig = poll ? `${poll.closed}:${poll.options.map((o) => `${o.votes}:${o.votedByMe}`).join(",")}` : "";
          const checklist = evType === checklistStartType
            ? aggregateChecklist(content as Record<string, unknown>, checklistRelations.get(id) ?? [])
            : undefined;
          const checklistSig = checklist ? checklist.items.map((i) => `${i.id}:${i.checked}`).join(",") : "";
          const geoRaw = content.msgtype === MsgType.Location && typeof content.geo_uri === "string" ? content.geo_uri : undefined;
          const geoUri = geoRaw && /^geo:-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?/u.test(geoRaw) ? geoRaw : undefined;
          const expiresAt = typeof (content as Record<string, unknown>)["im.koalachat.expires_at"] === "number"
            ? (content as Record<string, unknown>)["im.koalachat.expires_at"] as number : undefined;
          const reactionEvents = new Map<string, MatrixEvent>();
          for (const candidate of timelineReactions.get(id) ?? []) {
            if (!candidate.isRedacted() && !candidate.status) {
              const rxId = candidate.getId();
              if (rxId) reactionEvents.set(rxId, candidate);
            }
          }
          for (const candidate of room.relations.getChildEventsForEvent(id, RelationType.Annotation, EventType.Reaction)?.getRelations() ?? []) {
            if (!candidate.isRedacted() && !candidate.status) {
              const rxId = candidate.getId();
              if (rxId) reactionEvents.set(rxId, candidate);
            }
          }
          const reactionBuckets = new Map<string, { senders: Map<string, string>; ownEventId?: string }>();
          for (const [rxId, candidate] of reactionEvents) {
            const rel = candidate.getRelation() ?? candidate.getContent()?.["m.relates_to"];
            const key = typeof rel?.key === "string" ? rel.key : "";
            const reactor = candidate.getSender() ?? "";
            if (rel?.rel_type !== RelationType.Annotation || !key || key.length > 64 || !reactor) continue;
            const bucket: { senders: Map<string, string>; ownEventId?: string } = reactionBuckets.get(key) ?? { senders: new Map() };
            bucket.senders.set(reactor, rxId);
            if (reactor === this.account) bucket.ownEventId = rxId;
            reactionBuckets.set(key, bucket);
          }
          const reactions: ReactionSummary[] | undefined = reactionBuckets.size
            ? Array.from(reactionBuckets, ([key, bucket]) => ({
              key, count: bucket.senders.size, ownEventId: bucket.ownEventId,
              senders: Array.from(bucket.senders.keys()).sort(),
            })) : undefined;
          const reactionSignature = reactions?.map((item) => `${item.key}:${item.count}:${item.ownEventId ?? ""}:${item.senders.join(",")}`).join("\u0001");
          const inputs = [id, content, sender, senderName, replyTo, event.isEncrypted(), missingKeys, failure, canReply, canEdit, canRemove,
            Boolean(replacement), read, readBy?.join("\u0000"), reactionSignature, threadCount, pollSig, checklistSig, geoUri, expiresAt, notify, highlight];
          const previous = this.messageSnapshots.get(event);
          if (previous && inputs.every((value, index) => value === previous.inputs[index])) return previous.message;
          const model = (content as Record<string, unknown>)["im.koalachat.model"];
          const message: Message = {
            id, sender, senderName, timestamp: event.getTs(),
            ...(content.msgtype === MsgType.Notice ? { notice: true } : {}),
            ...(typeof model === "string" && model ? { model: model.slice(0, 80) } : {}),
            ...(replacement && replacement.getTs() > event.getTs() ? { runMs: replacement.getTs() - event.getTs() } : {}),
            body: typeof content.body === "string" ? (replyTo ? content.body.replace(replyFallback, "") : content.body) : "",
            encrypted: event.isEncrypted(),
            missingKeys,
            trustIssue: failure === DecryptionFailureCode.MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE ? "recipient" :
              failure === DecryptionFailureCode.UNSIGNED_SENDER_DEVICE ? "sender" :
              failure === DecryptionFailureCode.UNKNOWN_SENDER_DEVICE ? "unknown-sender" :
              failure === DecryptionFailureCode.SENDER_IDENTITY_PREVIOUSLY_VERIFIED ? "identity" : undefined,
            replyTo, threadRootId: threadRoot && threadRoot !== id ? threadRoot : event.threadRootId || undefined, threadCount, canReply, canEdit, canRemove,
            edited: Boolean(replacement), ...(read ? { read: true } : {}), readBy, reactions, poll, checklist, geoUri, expiresAt,
            ...(notify === false ? { notify } : {}), ...(highlight ? { highlight } : {}),
          };
          const confirm = evType === EventType.RoomMessage ? parseConfirmRequest(content) : undefined;
          if (confirm) message.confirm = confirm;
          if (content.format === "org.matrix.custom.html" && typeof content.formatted_body === "string") {
            message.html = content.formatted_body;
          }
          if (event.isEncrypted() && content.file && typeof content.body === "string") {
            const info = content.info && typeof content.info === "object" ? content.info as Record<string, unknown> : {};
            const name = typeof content.filename === "string" ? content.filename : content.body;
            const thumbInfo = info.thumbnail_info && typeof info.thumbnail_info === "object"
              ? info.thumbnail_info as Record<string, unknown> : undefined;
            const thumbnail = thumbInfo && "mimetype" in thumbInfo ? thumbInfo.mimetype : undefined;
            const audioType = content.msgtype === MsgType.Audio
              ? (supportedAudioType(info.mimetype) ?? "audio/webm")
              : undefined;
            const videoType = content.msgtype === MsgType.Video
              ? (supportedVideoType(info.mimetype) ?? "video/mp4")
              : undefined;
            const durationMs = typeof info.duration === "number" && info.duration >= 0 ? Math.round(info.duration) : undefined;
            // MSC3245 marks voice messages; MSC1767 carries their waveform (integers 0–1024).
            const extensibleAudio = (content as Record<string, unknown>)["org.matrix.msc1767.audio"];
            const voice = audioType && (content as Record<string, unknown>)["org.matrix.msc3245.voice"] !== undefined ? true : undefined;
            const waveform = audioType && extensibleAudio && typeof extensibleAudio === "object"
              ? fromMatrixWaveform((extensibleAudio as Record<string, unknown>).waveform) : undefined;
            const imageType = content.msgtype === MsgType.Image ? supportedImageType(info.mimetype) : undefined;
            const previewType = content.msgtype === MsgType.Image
              ? (info.thumbnail_file ? supportedImageType(thumbnail)
                : typeof info.size === "number" && info.size > 12 * 1024 * 1024 ? undefined : supportedImageType(info.mimetype))
              : undefined;
            message.attachment = {
              name, text: info.mimetype === "text/plain" || info.mimetype === "text/markdown" || info.mimetype === "text/x-markdown" || /\.(?:txt|md|markdown)$/i.test(name),
              imageType,
              // Senders without a thumbnail (pasted pictures, other clients) still get a preview: the picture itself.
              previewType,
              ...(!info.thumbnail_file && previewType ? { previewIsOriginal: true } : {}),
              audioType,
              videoType,
              size: typeof info.size === "number" && info.size > 0 ? info.size : undefined,
              posterType: videoType && info.thumbnail_file ? supportedImageType(thumbnail) : undefined,
              durationMs,
              ...(voice ? { voice } : {}),
              ...(waveform ? { waveform } : {}),
              width: typeof info.w === "number" && info.w > 0 ? info.w : undefined,
              height: typeof info.h === "number" && info.h > 0 ? info.h : undefined,
              previewWidth: typeof thumbInfo?.w === "number" && thumbInfo.w > 0 ? thumbInfo.w :
                (typeof info.w === "number" && info.w > 0 ? info.w : undefined),
              previewHeight: typeof thumbInfo?.h === "number" && thumbInfo.h > 0 ? thumbInfo.h :
                (typeof info.h === "number" && info.h > 0 ? info.h : undefined),
            };
          }
          this.messageSnapshots.set(event, { inputs, message });
          return message;
        };
        const messages = events.flatMap((event): Message[] => {
          const mapped = mapRoomEvent(event, false);
          return mapped ? [mapped] : [];
        });
        const threadEvents = new Map<string, MatrixEvent>();
        for (const event of events) {
          const id = event.getId();
          const root = this.threadRootOf(event);
          if (id && root && root !== id) threadEvents.set(id, event);
        }
        for (const bucket of this.threadExtra.get(room.roomId)?.values() ?? []) {
          for (const [id, event] of bucket) if (!threadEvents.has(id)) threadEvents.set(id, event);
        }
        const threadReplies = [...threadEvents.values()].flatMap((event): Message[] => {
          const mapped = mapRoomEvent(event, true);
          return mapped ? [mapped] : [];
        }).sort((a, b) => a.timestamp - b.timestamp);
        const latest = joined && this.ready ? events.findLast((event) => this.canAcknowledge(event))?.getId() : undefined;
        const position = room.getAccountData(EventType.FullyRead)?.getContent().event_id;
        const readPosition = typeof position === "string" ? position : undefined;
        const latestMessage = joined && this.ready ? events.findLast((event) => this.canReplyTo(event))?.getId() : undefined;
        const unreadForPublic = latest && !this.hasAcknowledged(room, latest, ReceiptType.Read);
        const memberCount = room.getInvitedAndJoinedMemberCount();
        const directUser = this.directContact(room, direct);
        const savedHistory = directUser ? preferred[directUser] : undefined;
        const order = Array.isArray(savedHistory) ? savedHistory.indexOf(room.roomId) : -1;
        const directMembership = directUser ? room.getMember(directUser)?.membership : undefined;
        const encryption = room.currentState.getStateEvents(EventType.RoomEncryption, "");
        // Lazy-loaded members are fetched on demand when a room is opened (ensureRoomMembers).
        const typingNames = joined ? this.typingByRoom.get(room.roomId) ?? [] : [];
        const avatarUrl = (directUser ? room.getMember(directUser)?.getMxcAvatarUrl() : undefined) ||
          room.getMxcAvatarUrl() || undefined;
        const topicRaw = room.currentState.getStateEvents(EventType.RoomTopic, "")?.getContent().topic;
        const topic = typeof topicRaw === "string" && topicRaw.trim() ? topicRaw.trim() : undefined;
        const pinnedRaw = room.currentState.getStateEvents(EventType.RoomPinnedEvents, "")?.getContent().pinned;
        const pinnedEventIds = Array.isArray(pinnedRaw)
          ? pinnedRaw.filter((id): id is string => typeof id === "string" && id.length > 0) : undefined;
        const plContent = (room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {}) as {
          users?: Record<string, number>; users_default?: number; kick?: number; state_default?: number;
          events?: Record<string, number>;
        };
        const userLevels = plContent.users ?? {};
        const defaultLevel = typeof plContent.users_default === "number" ? plContent.users_default : 0;
        const myLevel = typeof userLevels[this.account] === "number" ? userLevels[this.account] : defaultLevel;
        const kickLevel = typeof plContent.kick === "number" ? plContent.kick : 50;
        const stateDefault = typeof plContent.state_default === "number" ? plContent.state_default : 50;
        const pinLevel = typeof plContent.events?.["m.room.pinned_events"] === "number"
          ? plContent.events["m.room.pinned_events"] : stateDefault;
        const joinRuleRaw = room.currentState.getStateEvents(EventType.RoomJoinRules, "")?.getContent().join_rule;
        const historyVisRaw = room.currentState.getStateEvents(EventType.RoomHistoryVisibility, "")?.getContent().history_visibility;
        let memberList = joined ? this.memberLists.get(room.roomId) : undefined;
        if (!memberList) {
          const bannedMembers: BannedMemberInfo[] = joined ? room.getMembersWithMembership("ban").map((m) => ({
            userId: m.userId,
            displayName: m.name || m.userId,
            reason: typeof m.events.member?.getContent().reason === "string" ? m.events.member.getContent().reason : undefined,
          })) : [];
          const members: RoomMemberInfo[] = joined ? room.getJoinedMembers().map((member) => {
            const level = typeof userLevels[member.userId] === "number" ? userLevels[member.userId] : defaultLevel;
            const role: RoomMemberInfo["role"] = level >= 100 ? "admin" : level >= 50 ? "mod" : "member";
            return {
              userId: member.userId,
              displayName: member.name || member.userId,
              avatarUrl: member.getMxcAvatarUrl() || undefined,
              powerLevel: level,
              role,
            };
          }).sort((a, b) => b.powerLevel - a.powerLevel || compareText(a.displayName, b.displayName)) : [];
          memberList = { members, banned: bannedMembers };
          if (joined) this.memberLists.set(room.roomId, memberList);
        }
        const { members, banned: bannedMembers } = memberList;
        const inbox = joined ? collectInbox(liveEvents.flatMap((event) => {
          const id = event.getId();
          const type = event.getType();
          if (!id || event.status || event.isRedacted() || event.isDecryptionFailure() ||
              (type !== EventType.RoomMessage && !type.startsWith("m.call.")) ||
              (type === EventType.RoomMessage && isTranscriptionNoticeContent(event.getOriginalContent())) ||
              event.isRelation(RelationType.Replace)) return [];
          return [{
            id, type, sender: event.getSender() ?? "", timestamp: event.getTs(),
            content: event.getOriginalContent(), threadRootId: this.threadRootOf(event),
            encrypted: event.isEncrypted(),
          }];
        }), this.account, (event) => room.hasUserReadEvent(this.account, event.id)) : [];
        const snapshot: Conversation = {
          inbox: inbox.length ? inbox : undefined,
          id: room.roomId, name: room.name, topic, avatarUrl,
          typingNames: typingNames.length ? typingNames : undefined,
          pinnedEventIds: pinnedEventIds?.length ? pinnedEventIds : undefined,
          canManageMembers: joined && myLevel >= kickLevel,
          canEditRoom: joined && myLevel >= stateDefault,
          joinRule: typeof joinRuleRaw === "string" ? joinRuleRaw : undefined,
          historyVisibility: typeof historyVisRaw === "string" ? historyVisRaw : undefined,
          canPin: joined && this.canSend(room) && myLevel >= pinLevel,
          members: members.length ? members : undefined,
          bannedMembers: bannedMembers.length ? bannedMembers : undefined,
          invited: !joined, canSend: this.canSend(room),
          unencrypted: joined ? !encryption : false,
          unsupportedEncryption: Boolean(encryption && encryption.getContent().algorithm !== algorithm),
          direct: directUser, directName: directUser ? room.getMember(directUser)?.name : undefined,
          directOrder: order < 0 ? undefined : order,
          createdAt: room.currentState.getStateEvents(EventType.RoomCreate, "")?.getTs(),
          directMembership: directMembership === "join" || directMembership === "invite" ? directMembership : undefined,
          favorite: Object.hasOwn(room.tags, favoriteTag),
          pushMuted: this.roomPushMuted(room.roomId) || undefined,
          memberCount, updatedAt: room.getLastActiveTimestamp(), unread: this.unreadMessages(room),
          markedUnread: room.getAccountData(EventType.MarkedUnread)?.getContent().unread === true,
          canLoadOlder: joined && this.ready && Boolean(timeline.getPaginationToken(Direction.Backward)),
          readTarget: unreadForPublic ? latest : undefined,
          privateReadTarget: latest && unreadForPublic && !this.hasAcknowledged(room, latest, ReceiptType.ReadPrivate)
            ? latest : undefined,
          readPosition,
          readPositionTarget: latestMessage !== readPosition ? latestMessage : undefined,
          scratchpad: latestScratchpad(scratchpadEvents),
          messages, threadReplies: threadReplies.length ? threadReplies : undefined,
        };
        this.roomSnapshots.set(room.roomId, snapshot);
        return snapshot;
      });
  }

  async searchContacts(term: string): Promise<Contact[]> {
    const { results } = await this.client.searchUserDirectory({ term, limit: 15 });
    return results.filter(({ user_id }) => user_id !== this.account)
      .map(({ user_id, display_name, avatar_url }) => ({
        id: user_id, name: display_name || user_id, avatarUrl: avatar_url || undefined,
      }));
  }

  async openPrivate(rawInvitee: string): Promise<{ room: string; created: boolean }> {
    const invitee = normalizeMatrixId(rawInvitee);
    if (invitee === this.account.toLowerCase() || !matrixId.test(invitee)) throw new Error(t("errors.validMxidRequired"));
    if (!this.ready) throw new Error(t("errors.directChatsAfterSync"));
    const pending = this.openingDirect.get(invitee);
    if (pending) return { room: (await pending).room, created: false };
    const opening = this.findOrCreateDirect(invitee);
    this.openingDirect.set(invitee, opening);
    try {
      return await opening;
    } finally {
      this.openingDirect.delete(invitee);
    }
  }

  private async findOrCreateDirect(invitee: string): Promise<{ room: string; created: boolean }> {
    const existing = directChats(this.conversations()).get(invitee)?.[0];
    if (existing) return { room: existing.id, created: false };
    for (const [room, user] of this.recentDirectRooms) {
      if (user === invitee && !this.client.getRoom(room)) return { room, created: false };
    }
    const room = await this.createEncrypted({ is_direct: true, invite: [invitee] });
    this.rememberDirect(room, invitee);
    return { room, created: true };
  }

  async createGroup(name: string, invitees: string[]): Promise<string> {
    const invite = [...new Set(invitees.map(normalizeMatrixId).filter(Boolean))];
    if (!name.trim() || !invite.length || invite.some((user) => user === this.account.toLowerCase() || !matrixId.test(user))) {
      throw new Error(t("errors.groupNameAndMxidsRequired"));
    }
    return this.createEncrypted({
      name: name.trim(), invite,
      // Every member may join MatrixRTC calls (Element Call, Element X), as Element sets it up.
      power_level_content_override: { events: { [EventType.GroupCallMemberPrefix]: 0 } },
      initial_state: [{
        type: EventType.RoomHistoryVisibility, state_key: "", content: { history_visibility: HistoryVisibility.Joined },
      }],
    });
  }

  private async createEncrypted(options: ICreateRoomOpts): Promise<string> {
    const { room_id } = await this.client.createRoom({
      ...options, preset: Preset.PrivateChat, visibility: Visibility.Private,
      initial_state: [
        { type: EventType.RoomEncryption, state_key: "", content: { algorithm } },
        ...(options.initial_state ?? []),
      ],
    });
    return room_id;
  }

  async accept(roomId: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    const inviter = room?.getMember(this.account)?.getDMInviter();
    await this.client.joinRoom(roomId);
    if (inviter) this.rememberDirect(roomId, inviter);
  }

  private rememberDirect(room: string, user: string) {
    this.recentDirectRooms.set(room, user);
    this.roomSnapshots.delete(room);
    this.directWrites = this.directWrites.catch(() => {}).then(async () => {
      const existing = this.client.getAccountData(EventType.Direct)?.getContent() ?? {};
      const roomIds = Array.isArray(existing[user]) ? existing[user] : [];
      if (!roomIds.includes(room)) {
        await this.client.setAccountData(EventType.Direct, { ...existing, [user]: [...roomIds, room] });
      }
    });
    void this.directWrites.catch(() => {});
  }

  async invite(roomId: string, rawUser: string): Promise<void> {
    const user = normalizeMatrixId(rawUser);
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || user === this.account.toLowerCase() || !matrixId.test(user)) {
      throw new Error(t("errors.encryptedRoomAndMxidRequired"));
    }
    const contact = this.directContact(room, this.directRoomOwners());
    if (contact && contact !== user) throw new Error(t("errors.openNewGroupForMorePeople"));
    await this.client.invite(roomId, user);
  }

  async leave(roomId: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || !room || !["join", "invite"].includes(room.getMyMembership())) {
      throw new Error(t("errors.roomCurrentlyUnavailable"));
    }
    await this.client.leave(roomId);
  }

  async setFavorite(roomId: string, favorite: boolean): Promise<void> {
    if (!this.ready || this.client.getRoom(roomId)?.getMyMembership() !== "join") {
      throw new Error(t("errors.roomCurrentlyUnavailable"));
    }
    if (favorite) await this.client.setRoomTag(roomId, favoriteTag, {});
    else await this.client.deleteRoomTag(roomId, favoriteTag);
  }

  async loadOlder(roomId: string, limit = 30): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || room?.getMyMembership() !== "join") return;
    const timeline = room.getLiveTimeline();
    if (timeline.getPaginationToken(Direction.Backward)) {
      const previousStart = timeline.getEvents()[0];
      await this.client.paginateEventTimeline(timeline, { backwards: true, limit });
      const events = timeline.getEvents();
      const index = previousStart ? events.indexOf(previousStart) : -1;
      const toDecrypt = (index < 0 ? events : events.slice(0, index)).flatMap((event) => {
        const replacement = event.replacingEvent();
        return replacement ? [event, replacement] : [event];
      });
      for (let i = 0; i < toDecrypt.length; i += 20) {
        await Promise.all(toDecrypt.slice(i, i + 20).map((event) => this.client.decryptEventIfNeeded(event)));
      }
      this.roomSnapshots.delete(roomId);
    }
  }

  /**
   * Streams historical room messages via `/messages` without mutating `room.getLiveTimeline()`
   * or triggering UI/index rebuilds, keeping memory O(1) across 500k+ messages.
   */
  async streamRoomHistory(roomId: string, options: {
    signal: AbortSignal;
    since?: number;
    pageSize?: number;
    onBatch: (batch: StatsStreamBatch) => Promise<void> | void;
  }): Promise<{ complete: boolean; totalScanned: number }> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || room?.getMyMembership() !== "join") {
      return { complete: false, totalScanned: 0 };
    }
    const pageSize = Math.max(50, Math.min(500, options.pageSize ?? 250));
    let totalScanned = 0;
    const liveConv = this.conversations().find((item) => item.id === roomId);
    if (liveConv) {
      const initial: StatsStreamEvent[] = [];
      let oldest = Infinity;
      for (const msg of [...liveConv.messages, ...(liveConv.threadReplies ?? [])]) {
        if (msg.timestamp < oldest) oldest = msg.timestamp;
        initial.push({
          id: msg.id,
          sender: msg.sender,
          timestamp: msg.timestamp,
          body: msg.body,
          missingKeys: msg.missingKeys,
          replyTo: msg.replyTo,
          threadRootId: msg.threadRootId,
          edited: msg.edited,
          poll: Boolean(msg.poll),
          pollQuestion: msg.poll?.question,
          checklist: Boolean(msg.checklist),
          geoUri: msg.geoUri,
          attachment: msg.attachment ? {
            name: msg.attachment.name,
            imageType: msg.attachment.imageType,
            audioType: msg.attachment.audioType,
            videoType: msg.attachment.videoType,
            voice: msg.attachment.voice,
            durationMs: msg.attachment.durationMs,
            size: msg.attachment.size,
          } : undefined,
          reactions: msg.reactions?.map((r) => ({ key: r.key, count: r.count, senders: r.senders })),
        });
      }
      totalScanned += initial.length;
      if (initial.length) await options.onBatch({ events: initial, oldestTimestamp: oldest });
    }

    let token: string | undefined = room.getLiveTimeline().getPaginationToken(Direction.Backward) ?? undefined;
    let complete = !token;
    const waitAbortable = (ms: number) => new Promise<void>((resolve) => {
      if (options.signal.aborted) { resolve(); return; }
      const timer = setTimeout(() => {
        options.signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => { clearTimeout(timer); resolve(); };
      options.signal.addEventListener("abort", onAbort, { once: true });
    });

    while (token && !options.signal.aborted) {
      let res;
      let attempt = 0;
      for (;;) {
        try {
          res = await this.client.createMessagesRequest(roomId, token, pageSize, Direction.Backward);
          break;
        } catch (error) {
          if (options.signal.aborted) return { complete: false, totalScanned };
          const matrixErr = error as MatrixError;
          if (matrixErr?.errcode === "M_LIMIT_EXCEEDED" && attempt < 5) {
            const retryMs = Number((matrixErr.data as { retry_after_ms?: number } | undefined)?.retry_after_ms) || 1500 * (attempt + 1);
            attempt++;
            await waitAbortable(Math.min(retryMs, 15_000));
            continue;
          }
          throw error;
        }
      }
      if (options.signal.aborted) return { complete: false, totalScanned };
      const chunk = res.chunk ?? [];
      if (!chunk.length) {
        complete = true;
        break;
      }

      // Instantiate short-lived MatrixEvents only for this page, decrypt in small chunks, then discard.
      const tempEvents = chunk.map((raw) => new MatrixEvent(raw));
      const encrypted = tempEvents.filter((ev) => ev.isEncrypted() || ev.getType() === EventType.RoomMessageEncrypted);
      for (let i = 0; i < encrypted.length; i += 25) {
        if (options.signal.aborted) return { complete: false, totalScanned };
        await Promise.all(encrypted.slice(i, i + 25).map((ev) => this.client.decryptEventIfNeeded(ev).catch(() => {})));
      }

      const mapped: StatsStreamEvent[] = [];
      let oldestTimestamp = Infinity;
      for (const ev of tempEvents) {
        const id = ev.getId();
        const ts = ev.getTs();
        if (Number.isFinite(ts) && ts < oldestTimestamp) oldestTimestamp = ts;
        if (!id || !Number.isFinite(ts)) continue;
        const sender = ev.getSender() ?? "";
        const evType = ev.getType();
        if (evType === EventType.RoomRedaction) {
          const redacts = ev.getAssociatedId();
          if (redacts) mapped.push({ id, sender, timestamp: ts, body: "", redacts });
          continue;
        }
        if (evType === EventType.Reaction) {
          const rel = ev.getRelation() ?? ev.getContent()?.["m.relates_to"];
          const target = typeof rel?.event_id === "string" ? rel.event_id : undefined;
          const key = typeof rel?.key === "string" ? rel.key : undefined;
          if (target && key && key.length <= 64) {
            mapped.push({ id, sender, timestamp: ts, body: "", reactionTarget: target, reactionKey: key });
          }
          continue;
        }
        if (ev.isRelation(RelationType.Replace)) {
          const target = ev.relationEventId;
          const content = replacementContent(ev);
          if (target && content && typeof content.body === "string") {
            mapped.push({ id, sender, timestamp: ts, body: content.body, replaces: target });
          }
          continue;
        }
        if (ev.isDecryptionFailure()) {
          mapped.push({ id, sender, timestamp: ts, body: "", missingKeys: true });
          continue;
        }
        if (evType !== EventType.RoomMessage && evType !== pollStartType && evType !== checklistStartType) continue;
        const content = ev.getContent() ?? {};
        if (evType === EventType.RoomMessage && isTranscriptionNoticeContent(content)) continue;
        const replyTo = typeof ev.replyEventId === "string" ? ev.replyEventId : undefined;
        const threadRoot = this.threadRootOf(ev);
        const geoRaw = content.msgtype === MsgType.Location && typeof content.geo_uri === "string" ? content.geo_uri : undefined;
        const geoUri = geoRaw && /^geo:-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?/u.test(geoRaw) ? geoRaw : undefined;
        const bodyRaw = typeof content.body === "string" ? (replyTo ? content.body.replace(replyFallback, "") : content.body) : "";
        let attachment: StatsStreamEvent["attachment"];
        if (ev.isEncrypted() && content.file && typeof content.body === "string") {
          const info = content.info && typeof content.info === "object" ? content.info as Record<string, unknown> : {};
          const name = typeof content.filename === "string" ? content.filename : content.body;
          const audioType = content.msgtype === MsgType.Audio ? (supportedAudioType(info.mimetype) ?? "audio/webm") : undefined;
          const videoType = content.msgtype === MsgType.Video ? (supportedVideoType(info.mimetype) ?? "video/mp4") : undefined;
          const imageType = content.msgtype === MsgType.Image ? supportedImageType(info.mimetype) : undefined;
          const voice = audioType && (content as Record<string, unknown>)["org.matrix.msc3245.voice"] !== undefined ? true : undefined;
          const durationMs = typeof info.duration === "number" && info.duration >= 0 ? Math.round(info.duration) : undefined;
          const size = typeof info.size === "number" && info.size > 0 ? info.size : undefined;
          attachment = { name, imageType, audioType, videoType, voice, durationMs, size };
        }
        const pollQuestion = evType === pollStartType
          ? String(((content["org.matrix.msc3381.poll.start"] ?? content["m.poll.start"]) as { question?: { body?: string; "m.text"?: string } } | undefined)?.question?.["m.text"]
            ?? ((content["org.matrix.msc3381.poll.start"] ?? content["m.poll.start"]) as { question?: { body?: string } } | undefined)?.question?.body ?? "")
          : undefined;
        mapped.push({
          id, sender, timestamp: ts, body: bodyRaw,
          replyTo, threadRootId: threadRoot && threadRoot !== id ? threadRoot : ev.threadRootId || undefined,
          poll: evType === pollStartType, pollQuestion, checklist: evType === checklistStartType, geoUri, attachment,
        });
      }

      totalScanned += mapped.length;
      if (mapped.length) await options.onBatch({ events: mapped, oldestTimestamp });

      const nextToken = res.end && res.end !== token ? res.end : undefined;
      if (!nextToken) {
        complete = true;
        break;
      }
      token = nextToken;
      if (options.since !== undefined && Number.isFinite(oldestTimestamp) && oldestTimestamp < options.since) {
        break;
      }
    }
    return { complete, totalScanned };
  }

  /**
   * Messages from others after the own read position (F-38): what "unread" means in the room list,
   * independent of push rules. Falls back to the server's notification count when the read position
   * lies before the loaded part of the timeline.
   */
  unreadMessages(room: Room): number {
    const fallback = room.getUnreadNotificationCount();
    if (!this.ready || room.getMyMembership() !== "join") return fallback;
    const events = room.getLiveTimeline().getEvents();
    let count = 0;
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index];
      const id = event.getId();
      const root = this.threadRootOf(event);
      const isOwnMainMessage = event.getSender() === this.account && !event.status &&
        (this.canReplyTo ? this.canReplyTo(event) : true) && (!root || root === id);
      if (isOwnMainMessage || (id && room.hasUserReadEvent(this.account, id))) return count;
      if (this.canAcknowledge(event) && (!root || root === id)) count++;
    }
    return Math.max(count, fallback);
  }

  private canAcknowledge(event: MatrixEvent): boolean {
    return Boolean(event.getSender() && event.getSender() !== this.account && this.canReplyTo(event));
  }

  /** A room override rule without notify actions is how Element and other clients mute a room. */
  private roomPushMuted(roomId: string): boolean {
    const rule = this.client.pushRules?.global?.override?.find((item) => item.rule_id === roomId);
    return Boolean(rule?.enabled && !rule.actions.some((action) => action === "notify"));
  }

  async setRoomMuted(roomId: string, muted: boolean): Promise<void> {
    if (!this.ready) throw new Error(t("errors.roomCurrentlyUnavailable"));
    if (muted) {
      await this.client.addPushRule("global", PushRuleKind.Override, roomId, {
        actions: [], conditions: [{ kind: ConditionKind.EventMatch, key: "room_id", pattern: roomId }],
      });
    } else if (this.client.pushRules?.global?.override?.some((item) => item.rule_id === roomId)) {
      await this.client.deletePushRule("global", PushRuleKind.Override, roomId);
    }
    this.client.pushRules = await this.client.getPushRules();
    this.pushRulesRevision++;
    this.roomSnapshots.delete(roomId);
  }

  async setMarkedUnread(roomId: string, unread: boolean): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || room?.getMyMembership() !== "join") throw new Error(t("errors.unreadUnavailable"));
    await this.client.setRoomAccountData(roomId, EventType.MarkedUnread, { unread });
  }

  accountSetting(type: string): Record<string, unknown> | undefined {
    return this.client.getAccountData(type as EventType.Direct)?.getContent();
  }

  async setAccountSetting(type: string, content: Record<string, unknown>): Promise<void> {
    if (!this.ready || !type.startsWith("net.shik3i.koala.")) throw new Error("Account setting unavailable");
    await this.client.setAccountData(type as EventType.Direct, content as never);
  }

  async saveReadPosition(roomId: string, id: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    const event = room?.findEventById(id);
    if (!this.ready || room?.getMyMembership() !== "join" || !event || !this.canReplyTo(event)) {
      throw new Error(t("errors.readPositionUnavailable"));
    }
    await this.client.setRoomReadMarkers(roomId, id);
  }

  private hasAcknowledged(room: Room, id: string, type: ReceiptType.Read | ReceiptType.ReadPrivate): boolean {
    const previous = room.getReadReceiptForUserId(this.account, true, type);
    const order = previous && room.getUnfilteredTimelineSet().compareEventOrdering(previous.eventId, id);
    return order !== null && order >= 0;
  }

  async markRead(roomId: string, id: string, visibility: "public" | "private"): Promise<void> {
    const room = this.client.getRoom(roomId);
    const event = room?.findEventById(id);
    if (!this.ready || !event || room?.getMyMembership() !== "join" || !this.canAcknowledge(event)) {
      throw new Error(t("errors.readReceiptUnavailable"));
    }
    const type = visibility === "private" ? ReceiptType.ReadPrivate : ReceiptType.Read;
    if (!this.hasAcknowledged(room, id, type)) await this.client.sendReadReceipt(event, type, true);
  }

  private acceptedInSync(room: Room, transaction: string): boolean {
    const encrypted = Boolean(room.currentState.getStateEvents(EventType.RoomEncryption, ""));
    return room.getLiveTimeline().getEvents().some((event) => !event.status && (!encrypted || event.isEncrypted()) &&
      event.getSender() === this.account && event.getUnsigned().transaction_id === transaction);
  }

  private canReplyTo(event: MatrixEvent): boolean {
    const id = event.getId();
    return Boolean(id && event.getType() === EventType.RoomMessage && !event.status &&
      !event.isState() && !event.isRedacted() && !event.isDecryptionFailure() && !event.isRelation(RelationType.Replace) &&
      !isTranscriptionNoticeContent(event.getOriginalContent()) &&
      (!event.threadRootId || event.threadRootId === id));
  }

  private canEdit(event: MatrixEvent): boolean {
    return this.canRemove(event) && event.getOriginalContent().msgtype === MsgType.Text;
  }

  private canRemove(event: MatrixEvent): boolean {
    const roomId = event.getRoomId();
    const room = roomId ? this.client.getRoom(roomId) : null;
    const plaintextAllowed = Boolean(roomId && this.unlockedPlaintextRooms.has(roomId) &&
      !room?.currentState.getStateEvents(EventType.RoomEncryption, ""));
    if (!this.canReplyTo(event) || (!event.isEncrypted() && !plaintextAllowed)) return false;
    if (event.getSender() === this.account) return true;
    const plContent = (room?.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {}) as {
      users?: Record<string, number>; users_default?: number; redact?: number;
    };
    const defaultLevel = typeof plContent.users_default === "number" ? plContent.users_default : 0;
    const myLevel = typeof plContent.users?.[this.account] === "number" ? plContent.users[this.account] : defaultLevel;
    const redactLevel = typeof plContent.redact === "number" ? plContent.redact : 50;
    return myLevel >= redactLevel;
  }

  private async relationTarget(room: Room, id: string): Promise<MatrixEvent> {
    const local = room.findEventById(id);
    if (local) {
      await this.client.decryptEventIfNeeded(local);
      return local;
    }
    if (!id.startsWith("$")) throw new InvalidRelation();
    const raw = await this.client.fetchRoomEvent(room.roomId, id).catch((error: unknown) => {
      if (error instanceof MatrixError && error.httpStatus === 404) throw new InvalidRelation();
      throw error;
    });
    const event = this.client.getEventMapper({ decrypt: false, preventReEmit: true })({ ...raw, room_id: room.roomId });
    await this.client.decryptEventIfNeeded(event);
    return event;
  }

  private abandonPending(room: Room, transaction: string) {
    const pending = room.getEventForTxnId(transaction);
    if (pending?.status === EventStatus.NOT_SENT) this.client.cancelPendingEvent(pending);
  }

  private async uploadEncrypted(room: Room, bytes: Uint8Array,
    progress: (loaded: number, total: number) => void, abortController?: AbortController): Promise<MediaUpload> {
    if (!this.canSend(room)) throw new Error(t("errors.encryptedRoomNotReady"));
    abortController?.signal.throwIfAborted();
    this.client.getCrypto()!.prepareToEncrypt(room);
    return encryptAndUpload(bytes, (input) => Attachment.encrypt(input), async (ciphertext) => {
      abortController?.signal.throwIfAborted();
      const { content_uri } = await this.client.uploadContent(ciphertext, {
        type: "application/octet-stream", includeFilename: false, abortController,
        progressHandler: ({ loaded, total }) => progress(loaded, total),
      });
      return content_uri;
    });
  }

  private mediaFile(value: MediaUpload): EncryptedFile {
    return { ...JSON.parse(value.encryption) as Omit<EncryptedFile, "url">, url: value.url };
  }

  async send(operation: Operation, checkpoint: () => Promise<void>, transfer?: AttachmentTransfer): Promise<void> {
    const room = this.client.getRoom(operation.room);
    if (!room || !this.canSend(room)) throw new Error(t("errors.encryptedRoomNotReady"));
    if (this.acceptedInSync(room, operation.id)) return;
    if (operation.editOf && (operation.asFile || operation.replyTo)) throw new InvalidRelation();
    const target = operation.editOf ?? operation.replyTo;
    if (target) {
      try {
        const event = await this.relationTarget(room, target);
        if (!(operation.editOf ? this.canEdit(event) : this.canReplyTo(event))) throw new InvalidRelation();
      } catch (error) {
        if (error instanceof InvalidRelation) this.abandonPending(room, operation.id);
        throw error;
      }
    }
    let content: RoomMessageEventContent;
    if (operation.asFile) {
      if (!room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
        throw new Error(t("errors.attachmentsBlockedInPlaintext"));
      }
      const bytes = operation.attachment ? transfer?.bytes : encoder.encode(operation.text);
      const metadata = operation.attachment ?? { name: t("errors.defaultTextFileName"), mime: "text/plain", size: bytes!.byteLength };
      const effectiveLimit = this.serverUploadLimit;
      if (!metadata.size || metadata.size > effectiveLimit) throw new Error(t("errors.invalidFileSizeOrLimit"));
      const image = supportedImageType(metadata.mime);
      const controller = transfer?.abortController;
      controller?.signal.throwIfAborted();
      const videoMime = supportedVideoType(metadata.mime);
      const prepared = !bytes || operation.thumbnail ? undefined
        : image ? await makeThumbnail(bytes, image)
        : videoMime ? await makeVideoThumbnail(bytes, videoMime) : undefined;
      if (!operation.uploaded) {
        if (!bytes || bytes.byteLength !== metadata.size) throw new Error(t("errors.localFileUnavailable"));
        operation.uploaded = await this.uploadEncrypted(room, bytes, (loaded, total) => transfer?.progress(
          total > 0 ? Math.min(99, Math.floor(loaded * (prepared ? 80 : 100) / total)) : undefined,
        ), controller);
        await checkpoint();
      }
      if (prepared) {
        const { bytes, ...dimensions } = prepared;
        const uploaded = await this.uploadEncrypted(room, bytes, (loaded, total) => transfer?.progress(
          total > 0 ? Math.min(99, 80 + Math.floor(loaded * 20 / total)) : undefined,
        ), controller);
        operation.thumbnail = { ...dimensions, uploaded, size: bytes.byteLength };
        await checkpoint();
      }
      transfer?.progress(undefined);
      const audio = supportedAudioType(metadata.mime);
      const video = supportedVideoType(metadata.mime);
      const thumbnail = operation.thumbnail;
      const info = {
        size: metadata.size, mimetype: metadata.mime,
        ...(typeof operation.durationMs === "number" && operation.durationMs > 0 ? { duration: Math.round(operation.durationMs) } : {}),
        ...(thumbnail ? {
          w: thumbnail.originalWidth, h: thumbnail.originalHeight,
          thumbnail_file: this.mediaFile(thumbnail.uploaded),
          thumbnail_info: { w: thumbnail.width, h: thumbnail.height, size: thumbnail.size, mimetype: thumbnail.mime ?? "image/png" },
        } : {}),
      };
      const media = {
        body: operation.caption?.trim() || metadata.name,
        filename: metadata.name, file: this.mediaFile(operation.uploaded), info,
      };
      if (image) {
        content = { ...media, msgtype: MsgType.Image };
      } else if (audio) {
        content = {
          ...media,
          msgtype: MsgType.Audio,
          ...(operation.isVoice ? {
            "org.matrix.msc3245.voice": {},
            ...(operation.waveform?.length ? {
              "org.matrix.msc1767.audio": {
                ...(typeof operation.durationMs === "number" && operation.durationMs > 0 ? { duration: Math.round(operation.durationMs) } : {}),
                waveform: operation.waveform.slice(0, 256).map((value) => Math.max(0, Math.min(1024, Math.round(value)))),
              },
            } : {}),
          } : {}),
        } as RoomMessageEventContent;
      } else if (video) {
        content = { ...media, msgtype: MsgType.Video };
      } else {
        content = { ...media, msgtype: MsgType.File };
      }
    } else {
      const mentions = this.messageMentionIds(room, operation.text);
      const text: RoomMessageTextEventContent = {
        msgtype: MsgType.Text, body: operation.text,
        ...(mentions.length ? { "m.mentions": { user_ids: mentions } } : {}),
      };
      if (operation.markdown) {
        text.format = "org.matrix.custom.html";
        text.formatted_body = format(operation.text);
      }
      content = operation.editOf ? {
        ...text, body: "* " + text.body,
        "m.mentions": { user_ids: [] },
        ...(text.formatted_body ? { formatted_body: "* " + text.formatted_body } : {}),
        "m.new_content": text,
        "m.relates_to": { rel_type: RelationType.Replace, event_id: operation.editOf },
      } : text;
    }
    if (operation.replyTo) content = {
      ...content, "m.new_content": undefined, "m.relates_to": { "m.in_reply_to": { event_id: operation.replyTo } },
    };
    if (typeof operation.expiresAt === "number" && Number.isFinite(operation.expiresAt)) {
      (content as unknown as Record<string, unknown>)["im.koalachat.expires_at"] = operation.expiresAt;
    }
    if (encoder.encode(JSON.stringify(content)).byteLength > 42_000) {
      this.abandonPending(room, operation.id);
      throw new TooLarge();
    }
    if (!this.canSend(room)) throw new Error(t("errors.encryptedRoomNotReady"));
    transfer?.abortController?.signal.throwIfAborted();
    transfer?.committing?.();
    try {
      const pending = room.getEventForTxnId(operation.id);
      const { event_id } = pending?.status === EventStatus.NOT_SENT ? await this.client.resendEvent(pending, room) :
        await this.client.sendEvent(room.roomId, EventType.RoomMessage, content, operation.id);
      if (!event_id && !this.acceptedInSync(room, operation.id)) {
        throw new Error(t("errors.matrixSendUnconfirmed"));
      }
    } catch (error) {
      const tooLarge = error instanceof TooLarge ||
        (error instanceof MatrixError && (error.errcode === "M_TOO_LARGE" || error.httpStatus === 413));
      if (tooLarge) {
        this.abandonPending(room, operation.id);
        throw new TooLarge();
      }
      throw error;
    }
  }

  async removeMessage(roomId: string, id: string, transaction: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room)) throw new InvalidRelation();
    const event = await this.relationTarget(room, id);
    if (event.isRedacted()) return;
    if (!this.canSend(room) || !this.canRemove(event)) throw new InvalidRelation();
    const path = `/rooms/${encodeURIComponent(roomId)}/redact/${encodeURIComponent(id)}/${encodeURIComponent(transaction)}`;
    const { event_id } = await this.client.http.authedRequest<{ event_id?: string }>(Method.Put, path, undefined, {});
    if (!event_id) throw new Error(t("errors.matrixRedactUnconfirmed"));
  }

  private encryptedSource(room: string, id: string, kind: "original" | "preview") {
    const conversation = this.client.getRoom(room);
    const event = conversation?.findEventById(id) ?? [...this.threadExtra.get(room)?.values() ?? []]
      .find((bucket) => bucket.has(id))?.get(id);
    if (!event?.isEncrypted()) throw new Error(t("errors.encryptedAttachmentUnavailable"));
    const related = conversation?.relations.getChildEventsForEvent(id, RelationType.Replace, EventType.RoomMessage)?.getRelations() ?? [];
    const replacement = latestReplacement(event, related);
    const content = (replacement && replacementContent(replacement)) ?? event.getOriginalContent();
    const info = content?.info;
    const thumbnailFile = info && typeof info === "object" && "thumbnail_file" in info ? info.thumbnail_file : undefined;
    // Without a thumbnail the preview is the picture itself.
    const file: unknown = kind === "original" || !thumbnailFile ? content?.file : thumbnailFile;
    if (!file || typeof file !== "object" || !("key" in file) || !file.key ||
        !("url" in file) || typeof file.url !== "string" || !file.url.startsWith("mxc://")) {
      throw new AttachmentAccessError("keys");
    }
    const url = this.client.mxcUrlToHttp(file.url, undefined, undefined, undefined, false, false, true);
    if (!url || new URL(url).origin !== new URL(this.session.baseUrl).origin) {
      throw new Error(t("errors.invalidMediaAddress"));
    }
    return { file: file as Record<string, unknown> & { url: string }, url };
  }

  async saveAttachment(room: string, id: string, name: string): Promise<boolean> {
    if (!this.platform?.saveMedia) throw new Error(t("panels.attachmentDownloadFailed"));
    const { file, url } = this.encryptedSource(room, id, "original");
    const key = file.key as { k?: unknown } | undefined;
    const hashes = file.hashes as { sha256?: unknown } | undefined;
    if (typeof key?.k !== "string" || typeof file.iv !== "string" || typeof hashes?.sha256 !== "string") {
      throw new AttachmentAccessError("keys");
    }
    return this.platform.saveMedia(url, this.session.userId, this.session.deviceId, name,
      { key: key.k, iv: file.iv, sha256: hashes.sha256 }, this.serverUploadSize);
  }

  async download(room: string, id: string, kind: "original" | "preview" = "original", priority?: "high"): Promise<Uint8Array> {
    const { file, url } = this.encryptedSource(room, id, kind);
    const bytes = this.platform?.downloadMedia
      ? await this.platform.downloadMedia(url, this.session.userId, this.session.deviceId, priority) : await this.fetchMedia(url);
    const { url: _url, ...metadata } = file;
    try {
      const encrypted = new EncryptedAttachment(bytes, JSON.stringify(metadata));
      try { return Attachment.decrypt(encrypted); }
      finally { encrypted.free(); }
    } catch {
      throw new AttachmentAccessError("integrity");
    }
  }

  async toggleReaction(roomId: string, targetEventId: string, key: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || !targetEventId || !key || key.length > 64) {
      throw new InvalidRelation();
    }
    const candidates = [
      ...room.getLiveTimeline().getEvents(),
      ...(room.relations.getChildEventsForEvent(targetEventId, RelationType.Annotation, EventType.Reaction)?.getRelations() ?? []),
    ];
    let ownEventId: string | undefined;
    for (const candidate of candidates) {
      if (candidate.getType() !== EventType.Reaction || candidate.isRedacted() || candidate.status) continue;
      const rel = candidate.getRelation() ?? candidate.getContent()?.["m.relates_to"];
      if (rel?.rel_type === RelationType.Annotation && rel.event_id === targetEventId && rel.key === key &&
          candidate.getSender() === this.account) {
        ownEventId = candidate.getId();
      }
    }
    if (ownEventId) {
      const path = `/rooms/${encodeURIComponent(roomId)}/redact/${encodeURIComponent(ownEventId)}/${encodeURIComponent(crypto.randomUUID())}`;
      await this.client.http.authedRequest<{ event_id?: string }>(Method.Put, path, undefined, {});
    } else {
      await this.client.sendEvent(roomId, EventType.Reaction, {
        "m.relates_to": { rel_type: RelationType.Annotation, event_id: targetEventId, key },
      });
    }
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  async sendTyping(roomId: string, isTyping: boolean): Promise<void> {
    if (!this.ready) return;
    await this.client.sendTyping(roomId, isTyping, isTyping ? 15_000 : 0).catch(silent);
  }

  async fetchAvatar(mxcUrl: string): Promise<{ bytes: Uint8Array; mime: string } | undefined> {
    if (!mxcUrl.startsWith("mxc://")) return undefined;
    const thumb = this.client.mxcUrlToHttp(mxcUrl, 96, 96, "crop", false, true, true);
    if (thumb) {
      try {
        const hit = await this.fetchImage(thumb);
        if (hit) return hit;
      } catch {}
    }
    const full = this.client.mxcUrlToHttp(mxcUrl, undefined, undefined, undefined, false, false, true);
    return full ? this.fetchImage(full) : undefined;
  }

  async urlPreview(url: string, timestamp: number): Promise<LinkPreview | undefined> {
    const data = await this.client.getUrlPreview(url, timestamp) as Record<string, unknown>;
    const field = (key: string, max: number) => typeof data[key] === "string" ? (data[key] as string).trim().slice(0, max) : "";
    const title = field("og:title", 200);
    if (!title) return;
    const image = field("og:image", 512);
    return {
      title, description: field("og:description", 300) || undefined, site: field("og:site_name", 80) || undefined,
      image: image.startsWith("mxc://") ? image : undefined,
    };
  }

  async previewImage(mxcUrl: string): Promise<{ bytes: Uint8Array; mime: string } | undefined> {
    if (!mxcUrl.startsWith("mxc://")) return undefined;
    const url = this.client.mxcUrlToHttp(mxcUrl, undefined, undefined, undefined, false, false, true);
    return url ? this.fetchImage(url) : undefined;
  }

  private async fetchImage(url: string): Promise<{ bytes: Uint8Array; mime: string } | undefined> {
    if (new URL(url).origin !== new URL(this.session.baseUrl).origin) return undefined;
    const bytes = this.platform?.downloadMedia
      ? await this.platform.downloadMedia(url, this.session.userId, this.session.deviceId) : await this.fetchMedia(url);
    checkImageDimensions(bytes);
    const mime = detectImageMime(bytes);
    return mime ? { bytes, mime } : undefined;
  }

  async profile(): Promise<{ displayName: string; avatarUrl?: string }> {
    const info = await this.client.getProfileInfo(this.account);
    return { displayName: info.displayname ?? "", avatarUrl: info.avatar_url || undefined };
  }

  async updateProfile(displayName: string, avatar?: { bytes: Uint8Array; mime: string; name: string }): Promise<void> {
    const trimmed = displayName.trim();
    if (!trimmed || trimmed.length > 128) throw new Error(t("errors.validDisplayNameRequired"));
    if (avatar) {
      if (!avatar.bytes.byteLength || avatar.bytes.byteLength > 5 * 1024 * 1024 || !supportedImageType(avatar.mime)) {
        throw new Error(t("errors.invalidProfileAvatar"));
      }
      checkImageDimensions(avatar.bytes);
      const { content_uri } = await this.client.uploadContent(new Blob([new Uint8Array(avatar.bytes)], { type: avatar.mime }), {
        includeFilename: false, type: avatar.mime,
      });
      await this.client.setAvatarUrl(content_uri);
    }
    await this.client.setDisplayName(trimmed);
  }

  spaces(): SpaceInfo[] {
    if (!this.ready) return [];
    const spaceRooms = this.client.getRooms()
      .filter((room) => room.isSpaceRoom() && ["join", "invite"].includes(room.getMyMembership()));
    const spaceMap = new Map(spaceRooms.map((room) => [room.roomId, room]));
    const parentSets = new Map<string, Set<string>>();
    const directChildren = new Map<string, SpaceChildInfo[]>();
    const ensureParentSet = (id: string) => {
      let set = parentSets.get(id);
      if (!set) {
        set = new Set();
        parentSets.set(id, set);
      }
      return set;
    };

    for (const space of spaceRooms) {
      const childEvents = space.currentState.getStateEvents(EventType.SpaceChild);
      const seenChildren = new Set<string>();
      const children: SpaceChildInfo[] = [];
      for (const event of childEvents) {
        const childId = (event.getStateKey() ?? "").trim();
        if (!childId || childId === space.roomId || seenChildren.has(childId)) continue;
        const content = event.getContent();
        const via = Array.isArray(content?.via)
          ? content.via.filter((server): server is string => typeof server === "string" && server.trim().length > 0)
          : [];
        if (via.length === 0) continue;
        seenChildren.add(childId);
        const order = typeof content?.order === "string" && content.order.length > 0 ? content.order : undefined;
        const childRoom = this.client.getRoom(childId);
        const membership = childRoom?.getMyMembership();
        if (childRoom && (membership === "join" || membership === "invite")) {
          const isSpace = childRoom.isSpaceRoom();
          children.push({
            id: childId,
            name: childRoom.name || childId,
            isSpace,
            membership,
            ...(order ? { order } : {}),
            via,
          });
          if (isSpace) ensureParentSet(childId).add(space.roomId);
        } else {
          children.push({
            id: childId,
            name: childId,
            isSpace: false,
            membership: "unavailable",
            ...(order ? { order } : {}),
            via,
            inaccessible: true,
          });
        }
      }
      children.sort((a, b) => {
        if (a.order !== undefined && b.order !== undefined && a.order !== b.order) {
          return a.order < b.order ? -1 : 1;
        }
        if (a.order !== undefined) return -1;
        if (b.order !== undefined) return 1;
        if (a.isSpace !== b.isSpace) return a.isSpace ? -1 : 1;
        return compareText(a.name, b.name);
      });
      directChildren.set(space.roomId, children);

      const parentEvents = space.currentState.getStateEvents(EventType.SpaceParent);
      for (const event of parentEvents) {
        const parentId = (event.getStateKey() ?? "").trim();
        if (!parentId || parentId === space.roomId || !spaceMap.has(parentId)) continue;
        const content = event.getContent();
        const via = Array.isArray(content?.via)
          ? content.via.filter((server): server is string => typeof server === "string" && server.trim().length > 0)
          : [];
        if (via.length === 0) continue;
        ensureParentSet(space.roomId).add(parentId);
      }
    }

    const collectDescendants = (spaceId: string, visited = new Set<string>(), rooms = new Set<string>()): string[] => {
      if (visited.has(spaceId)) return [];
      visited.add(spaceId);
      const children = directChildren.get(spaceId) ?? [];
      for (const child of children) {
        if (child.membership === "unavailable") continue;
        if (child.isSpace) {
          if (spaceMap.has(child.id)) collectDescendants(child.id, visited, rooms);
        } else {
          rooms.add(child.id);
        }
      }
      return Array.from(rooms);
    };

    return spaceRooms
      .map((space) => {
        const children = directChildren.get(space.roomId) ?? [];
        const childIds = children
          .filter((child) => child.membership !== "unavailable")
          .map((child) => child.id);
        const parentIds = Array.from(parentSets.get(space.roomId) ?? []).filter((id) => id !== space.roomId && spaceMap.has(id));
        const descendantRoomIds = collectDescendants(space.roomId);
        return {
          id: space.roomId,
          name: space.name || t("errors.spaceFallbackName"),
          avatarUrl: space.getMxcAvatarUrl() || undefined,
          childIds,
          descendantRoomIds,
          parentIds,
          children,
          invited: space.getMyMembership() === "invite",
          accountId: this.account,
        };
      })
      .sort((a, b) => Number(Boolean(a.invited)) - Number(Boolean(b.invited)) || compareText(a.name, b.name));
  }

  async togglePin(roomId: string, eventId: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || !room || !this.canSend(room)) throw new Error(t("errors.pinUnavailable"));
    const existing = room.currentState.getStateEvents(EventType.RoomPinnedEvents, "")?.getContent().pinned;
    const pinned = Array.isArray(existing) ? existing.filter((id): id is string => typeof id === "string") : [];
    const next = pinned.includes(eventId) ? pinned.filter((id) => id !== eventId) : [...pinned, eventId];
    await this.client.sendStateEvent(roomId, EventType.RoomPinnedEvents, { pinned: next }, "");
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  async kickMember(roomId: string, userId: string, reason = t("errors.kickReasonDefault")): Promise<void> {
    if (!this.ready) throw new Error(t("errors.notConnected"));
    await this.client.kick(roomId, userId, reason);
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  async setMemberPowerLevel(roomId: string, userId: string, level: number): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || !room) throw new Error(t("calls.roomUnavailable"));
    const current = (room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {}) as Record<string, unknown>;
    const users = { ...((current.users as Record<string, number> | undefined) ?? {}), [userId]: level };
    await this.client.sendStateEvent(roomId, EventType.RoomPowerLevels, { ...current, users }, "");
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  private messageMentionIds(room: Room, text: string): string[] {
    if (!text.includes("@")) return [];
    return matrixMentionIds(text, room.getJoinedMembers().map((member) => ({
      userId: member.userId,
      displayName: member.name,
    })), this.account);
  }

  async sendThreadReply(roomId: string, threadRootId: string, rawText: string, useMarkdown: boolean): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || !rawText.trim()) throw new Error(t("errors.threadReplyNotReady"));
    const mentions = this.messageMentionIds(room, rawText);
    const text: RoomMessageTextEventContent = {
      msgtype: MsgType.Text, body: rawText,
      ...(mentions.length ? { "m.mentions": { user_ids: mentions } } : {}),
    };
    if (useMarkdown) {
      text.format = "org.matrix.custom.html";
      text.formatted_body = format(rawText);
    }
    const content = {
      ...text,
      "m.relates_to": {
        rel_type: RelationType.Thread,
        event_id: threadRootId,
        is_falling_back: true,
        "m.in_reply_to": { event_id: threadRootId },
      },
    };
    if (room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      this.client.getCrypto()?.prepareToEncrypt(room);
    }
    await this.client.sendEvent(roomId, EventType.RoomMessage, content as RoomMessageEventContent);
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  private threadRootOf(event: MatrixEvent): string | undefined {
    if (typeof event.threadRootId === "string" && event.threadRootId) return event.threadRootId;
    const rel = event.getRelation() ?? event.getContent()?.["m.relates_to"];
    return rel?.rel_type === RelationType.Thread && typeof rel.event_id === "string" ? rel.event_id : undefined;
  }

  threadMessages(roomId: string, threadRootId: string): Message[] {
    const snapshot = this.conversations().find((room) => room.id === roomId);
    if (!snapshot) return [];
    const root = snapshot.messages.find((message) => message.id === threadRootId) ??
      snapshot.threadReplies?.find((message) => message.id === threadRootId);
    const replies = snapshot.threadReplies?.filter((message) =>
      message.id !== threadRootId && message.threadRootId === threadRootId) ?? [];
    return root ? [root, ...replies] : replies;
  }

  callServer() { return this.calls.callServer(); }
  activeCall(): ActiveCallState | undefined { return this.calls.activeCall(); }
  announceCallTranscription(roomId: string, callId: string, active: boolean, body: string): Promise<void> {
    return this.calls.announceTranscription(roomId, callId, active, body);
  }
  announceCallRecording(roomId: string, callId: string, active: boolean, body: string): Promise<void> {
    return this.calls.announceRecording(roomId, callId, active, body);
  }
  startCall(roomId: string, kind: "audio" | "video"): Promise<void> { return this.calls.startCall(roomId, kind); }
  acceptCall(): Promise<void> { return this.calls.acceptCall(); }
  rejectCall(): Promise<void> { return this.calls.rejectCall(); }
  hangupCall(): Promise<void> { return this.calls.hangupCall(); }
  toggleCallAudio(): Promise<boolean> { return this.calls.toggleAudio(); }
  toggleCallVideo(): Promise<boolean> { return this.calls.toggleVideo(); }
  toggleScreenShare(): Promise<boolean> { return this.calls.toggleScreenShare(); }
  listAudioInputs(): Promise<AudioDeviceInfo[]> { return this.calls.listAudioInputs(); }
  configureCallDevices(preferences: import("./preferences").Preferences): void { this.calls.configureDevices(preferences); }
  updateCallAudioProcessing(preferences: import("./preferences").Preferences): Promise<void> { return this.calls.updateAudioProcessing(preferences); }
  selectAudioInput(deviceId: string): Promise<void> { return this.calls.selectAudioInput(deviceId); }
  callStreams() { return this.calls.streams(); }
  transcriptionMicrophones() { return this.calls.transcriptionMicrophones(); }
  callVoiceTracks(includeMuted = false) { return this.calls.voiceTracks(includeMuted); }
  callStats() { return this.calls.stats(); }
  groupCallAvailable(roomId: string): boolean { return this.calls.groupAvailable(roomId); }
  joinGroupCall(roomId: string, kind: "audio" | "video"): Promise<void> { return this.calls.joinGroup(roomId, kind); }

  async startPoll(roomId: string, question: string, options: string[]): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || !room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("errors.pollsEncryptedOnly"));
    }
    this.client.getCrypto()?.prepareToEncrypt(room);
    await this.client.sendEvent(roomId, pollStartType as never, buildPollStartContent(question, options) as never);
  }

  async votePoll(roomId: string, pollEventId: string, optionId: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || !room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("errors.voteEncryptedOnly"));
    }
    this.client.getCrypto()?.prepareToEncrypt(room);
    await this.client.sendEvent(roomId, pollResponseType as never, buildPollResponseContent(pollEventId, optionId) as never);
  }

  async endPoll(roomId: string, pollEventId: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || !room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("errors.pollsEncryptedOnly"));
    }
    this.client.getCrypto()?.prepareToEncrypt(room);
    await this.client.sendEvent(roomId, pollEndType as never, buildPollEndContent(pollEventId) as never);
  }

  async startChecklist(roomId: string, title: string, items: string[]): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || !room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("errors.checklistsEncryptedOnly"));
    }
    this.client.getCrypto()?.prepareToEncrypt(room);
    await this.client.sendEvent(roomId, checklistStartType as never, buildChecklistContent(title, items) as never);
  }

  async toggleChecklistItem(roomId: string, checklistEventId: string, itemId: string, checked: boolean): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || !room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("errors.checklistsEncryptedOnly"));
    }
    this.client.getCrypto()?.prepareToEncrypt(room);
    await this.client.sendEvent(roomId, checklistToggleType as never, buildChecklistToggleContent(checklistEventId, itemId, checked) as never);
  }

  async saveScratchpad(roomId: string, title: string, content: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room) || !room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("panels.scratchpadRoomOnlyError"));
    }
    this.client.getCrypto()?.prepareToEncrypt(room);
    await this.client.sendEvent(roomId, scratchpadEventType as never, buildScratchpadContent(title, content) as never);
  }

  async sendLocation(roomId: string, lat: number, lon: number, label?: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!room || !this.canSend(room)) throw new Error(t("errors.roomNotReadyToSend"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new Error(t("errors.invalidCoordinates"));
    }
    const cleanLat = Number(lat.toFixed(6));
    const cleanLon = Number(lon.toFixed(6));
    const content = {
      msgtype: MsgType.Location,
      body: label?.trim() || t("errors.locationFallbackBody", { lat: cleanLat, lon: cleanLon }),
      geo_uri: `geo:${cleanLat},${cleanLon}`,
    };
    if (room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      this.client.getCrypto()?.prepareToEncrypt(room);
    }
    await this.client.sendEvent(roomId, EventType.RoomMessage, content as never);
  }

  async loadEventContext(roomId: string, eventId: string): Promise<boolean> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || !room || room.getMyMembership() !== "join" || !eventId.startsWith("$")) return false;
    try {
      const path = `/rooms/${encodeURIComponent(roomId)}/context/${encodeURIComponent(eventId)}`;
      const data = await this.client.http.authedRequest<{
        events_before?: Record<string, unknown>[];
        event?: Record<string, unknown>;
        events_after?: Record<string, unknown>[];
      }>(Method.Get, path, { limit: "20" });
      const rawEvents = [
        ...(Array.isArray(data.events_before) ? data.events_before : []),
        ...(data.event ? [data.event] : []),
        ...(Array.isArray(data.events_after) ? data.events_after : []),
      ];
      if (!rawEvents.length) return false;
      const mapper = this.client.getEventMapper({ decrypt: false, preventReEmit: true });
      const bucket = this.contextEvents.get(roomId) ?? new Map<string, MatrixEvent>();
      for (const raw of rawEvents) {
        const mapped = mapper({ ...raw, room_id: roomId } as never);
        await this.client.decryptEventIfNeeded(mapped).catch(() => {});
        const mappedId = mapped.getId();
        if (mappedId) bucket.set(mappedId, mapped);
      }
      this.contextEvents.set(roomId, bucket);
      while (this.contextEvents.size > 32) this.contextEvents.delete(this.contextEvents.keys().next().value!);
      this.roomSnapshots.delete(roomId);
      this.onUpdate();
      return Boolean(bucket.has(eventId));
    } catch {
      return false;
    }
  }

  uploadLimit(): number | undefined { return this.serverUploadSize > 0 ? this.serverUploadSize : undefined; }

  private async fetchMediaConfig(): Promise<void> {
    for (const path of ["/_matrix/client/v1/media/config", "/_matrix/media/v3/config"]) {
      try {
        const data = await this.client.http.authedRequest<{ "m.upload.size"?: unknown }>(
          Method.Get, path, undefined, undefined, { prefix: "" },
        );
        const size = typeof data?.["m.upload.size"] === "number" ? data["m.upload.size"] : 0;
        if (size > 0) {
          this.serverUploadSize = size;
          this.serverUploadLimit = Math.min(maxUploadLimit, size);
        }
        return;
      } catch {
        // Try next endpoint or fall back to default client cap.
      }
    }
  }

  async updateRoomProfile(
    roomId: string,
    name: string,
    topic: string,
    joinRule?: "invite" | "public",
    historyVisibility?: "shared" | "joined" | "invited",
  ): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || !room) throw new Error(t("calls.roomUnavailable"));
    const cleanName = name.trim();
    if (cleanName && cleanName !== room.name) {
      await this.client.sendStateEvent(roomId, EventType.RoomName, { name: cleanName }, "");
    }
    const currentTopic = room.currentState.getStateEvents(EventType.RoomTopic, "")?.getContent().topic ?? "";
    if (topic.trim() !== currentTopic) {
      await this.client.sendStateEvent(roomId, EventType.RoomTopic, { topic: topic.trim() }, "");
    }
    if (joinRule) {
      await this.client.sendStateEvent(roomId, EventType.RoomJoinRules, { join_rule: joinRule } as never, "");
    }
    if (historyVisibility) {
      await this.client.sendStateEvent(roomId, EventType.RoomHistoryVisibility, { history_visibility: historyVisibility } as never, "");
    }
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  async updateRoomAvatar(roomId: string, avatar: { bytes: Uint8Array; mime: string; name: string }): Promise<void> {
    if (!this.ready) throw new Error(t("errors.notConnected"));
    const { content_uri } = await this.client.uploadContent(new Blob([new Uint8Array(avatar.bytes)], { type: avatar.mime }), {
      name: avatar.name,
      type: avatar.mime,
    });
    await this.client.sendStateEvent(roomId, EventType.RoomAvatar, { url: content_uri }, "");
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  async banMember(roomId: string, userId: string, reason = t("errors.banReasonDefault")): Promise<void> {
    if (!this.ready) throw new Error(t("errors.notConnected"));
    await this.client.ban(roomId, userId, reason);
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  async unbanMember(roomId: string, userId: string): Promise<void> {
    if (!this.ready) throw new Error(t("errors.notConnected"));
    await this.client.unban(roomId, userId);
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  ignoredUsers(): string[] {
    return this.ready ? this.client.getIgnoredUsers() : [];
  }

  async setUserIgnored(userId: string, ignored: boolean): Promise<void> {
    if (!this.ready) throw new Error(t("errors.notConnected"));
    const list = new Set(this.client.getIgnoredUsers());
    if (ignored) list.add(userId);
    else list.delete(userId);
    await this.client.setIgnoredUsers(Array.from(list));
    this.onUpdate();
  }

  async reportMessage(roomId: string, eventId: string, reason: string): Promise<void> {
    if (!this.ready) throw new Error(t("errors.notConnected"));
    await this.client.reportEvent(roomId, eventId, -100, reason.trim() || t("chat.reportReason"));
  }

  async joinByAliasOrId(target: string): Promise<string> {
    const clean = target.trim();
    if (!this.ready || !clean) throw new Error(t("errors.roomAddressRequired"));
    const room = await this.client.joinRoom(clean);
    this.roomSnapshots.delete(room.roomId);
    this.onUpdate();
    return room.roomId;
  }

  async searchPublicRooms(term: string): Promise<PublicRoomSummary[]> {
    if (!this.ready) return [];
    const res = await this.client.publicRooms({
      limit: 20,
      ...(term.trim() ? { filter: { generic_search_term: term.trim() } } : {}),
    });
    return (res.chunk ?? []).map((item) => ({
      roomId: item.room_id,
      name: item.name || item.canonical_alias || item.room_id,
      topic: item.topic || undefined,
      numJoinedMembers: item.num_joined_members,
      alias: item.canonical_alias || undefined,
    }));
  }

  async openSelfChat(): Promise<string> {
    if (!this.ready) throw new Error(t("errors.selfChatAfterSync"));
    const directMap = this.client.getAccountData(EventType.Direct)?.getContent() as Record<string, unknown> | undefined;
    const saved = Array.isArray(directMap?.[this.account]) ? directMap[this.account] as unknown[] : [];
    for (const candidate of saved) {
      if (typeof candidate !== "string") continue;
      const existing = this.client.getRoom(candidate);
      if (existing?.getMyMembership() === "join" && existing.currentState.getStateEvents(EventType.RoomEncryption, "")) {
        return existing.roomId;
      }
    }
    const existingSelf = this.client.getRooms().find((room) =>
      !room.isSpaceRoom() && room.getMyMembership() === "join" &&
      room.getInvitedAndJoinedMemberCount() === 1 &&
      (room.name === "Notizen" || room.name === "Notes" || room.name === t("chat.selfChatRoomName")) &&
      room.currentState.getStateEvents(EventType.RoomEncryption, ""));
    if (existingSelf) return existingSelf.roomId;
    const roomId = await this.createEncrypted({ name: t("chat.selfChatRoomName"), is_direct: true });
    this.rememberDirect(roomId, this.account);
    return roomId;
  }

  async loadThreadHistory(roomId: string, threadRootId: string): Promise<void> {
    const room = this.client.getRoom(roomId);
    if (!this.ready || !room) return;
    const res = await this.client.relations(roomId, threadRootId, RelationType.Thread, null, { limit: 50 });
    const threads = this.threadExtra.get(roomId) ?? new Map<string, Map<string, MatrixEvent>>();
    const bucket = threads.get(threadRootId) ?? new Map<string, MatrixEvent>();
    for (const event of res.originalEvent ? [res.originalEvent, ...res.events] : res.events) {
      await this.client.decryptEventIfNeeded(event).catch(() => {});
      const id = event.getId();
      if (id) bucket.set(id, event);
    }
    threads.set(threadRootId, bucket);
    this.threadExtra.set(roomId, threads);
    while (this.threadExtra.size > 32) this.threadExtra.delete(this.threadExtra.keys().next().value!);
    this.roomSnapshots.delete(roomId);
    this.onUpdate();
  }

  private async fetchMedia(url: string): Promise<Uint8Array> {
    const requestWithToken = (token: string) => fetch(url, {
      headers: { Authorization: "Bearer " + token }, redirect: "error",
    });
    const stale = this.client.getAccessToken() ?? this.session.accessToken;
    let response = await requestWithToken(stale);
    if (response.status === 401 && this.tokens) {
      try {
        const payload = await response.clone().json() as { errcode?: unknown };
        if (payload?.errcode === "M_UNKNOWN_TOKEN") {
          const fresh = await this.tokens.renew(stale);
          if (fresh) {
            this.client.setAccessToken(fresh);
            response = await requestWithToken(fresh);
          }
        }
      } catch { /* Non-JSON 401 or refresh failure; handled by !response.ok below. */ }
    }
    if (!response.ok || !response.body) throw new Error(t("desktop.downloadFailed"));
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > attachmentLimit) {
        await reader.cancel();
        throw new Error(t("desktop.attachmentExceeds25Mib"));
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }
}

function detectImageMime(bytes: Uint8Array): string | undefined {
  if (bytes.byteLength >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.byteLength >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  if (bytes.byteLength >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  return undefined;
}
