import type { InboxItem } from "./inbox";
import type { ChecklistSummary, ScratchpadState } from "./collab";
import type { PollInfo } from "./polls";

export type { ChecklistSummary, PollInfo, ScratchpadState };

export type ReactionSummary = {
  key: string;
  count: number;
  ownEventId?: string;
  senders: string[];
};

export type RoomMemberInfo = {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  powerLevel: number;
  role: "admin" | "mod" | "member";
};

export type SpaceChildInfo = {
  id: string;
  name: string;
  isSpace: boolean;
  membership: "join" | "invite" | "unavailable";
  order?: string;
  via?: string[];
  inaccessible?: boolean;
};

export type SpaceInfo = {
  id: string;
  name: string;
  avatarUrl?: string;
  childIds: string[];
  descendantRoomIds?: string[];
  parentIds?: string[];
  children?: SpaceChildInfo[];
  invited?: boolean;
  accountId?: string;
};

export type BannedMemberInfo = {
  userId: string;
  displayName: string;
  reason?: string;
};

export type PublicRoomSummary = {
  roomId: string;
  name: string;
  topic?: string;
  numJoinedMembers: number;
  alias?: string;
};

export type Message = {
  id: string;
  sender: string;
  senderName?: string;
  timestamp: number;
  body: string;
  html?: string;
  encrypted?: boolean;
  missingKeys?: boolean;
  /** false when the server's push rules say this event does not notify. */
  notify?: boolean;
  /** The push rules marked this event as a mention or keyword hit. */
  highlight?: boolean;
  trustIssue?: "recipient" | "sender" | "unknown-sender" | "identity";
  replyTo?: string;
  threadRootId?: string;
  threadCount?: number;
  /** m.notice, the msgtype bots use for status lines. */
  notice?: boolean;
  /** Model named by the sender (optional `im.koalachat.model` field) and time between first version and last edit. */
  model?: string;
  runMs?: number;
  canReply?: boolean;
  canEdit?: boolean;
  edited?: boolean;
  canRemove?: boolean;
  read?: boolean;
  readBy?: string[];
  reactions?: ReactionSummary[];
  poll?: PollInfo;
  checklist?: ChecklistSummary;
  geoUri?: string;
  expiresAt?: number;
  /** F-37: the sender asks for a yes or no, answered with one of two reactions. */
  confirm?: { token: string; prompt?: string; confirmKey: string; cancelKey: string };
  attachment?: {
    name: string; text: boolean; imageType?: string; previewType?: string;
    /** true when the message has no distinct thumbnail_file, so `preview:` already holds the full original image. */
    previewIsOriginal?: boolean;
    audioType?: string; videoType?: string; durationMs?: number; size?: number;
    /** Encrypted still frame of a video, when the sender provided one. */
    posterType?: string;
    /** MSC3245 voice message and its waveform (0–1), when the sender provided one. */
    voice?: boolean; waveform?: number[];
    width?: number; height?: number; previewWidth?: number; previewHeight?: number;
  };
};

export type Conversation = {
  inbox?: InboxItem[];
  id: string;
  name: string;
  topic?: string;
  accountId?: string;
  avatarUrl?: string;
  typingNames?: string[];
  pinnedEventIds?: string[];
  canManageMembers?: boolean;
  canEditRoom?: boolean;
  joinRule?: string;
  historyVisibility?: string;
  canPin?: boolean;
  members?: RoomMemberInfo[];
  bannedMembers?: BannedMemberInfo[];
  invited: boolean;
  direct?: string;
  directName?: string;
  directOrder?: number;
  createdAt?: number;
  directMembership?: "join" | "invite";
  favorite: boolean;
  memberCount: number;
  updatedAt: number;
  unread: number;
  markedUnread?: boolean;
  /** Muted by a server push rule (also from other clients). */
  pushMuted?: boolean;
  canSend: boolean;
  unencrypted?: boolean;
  unsupportedEncryption?: boolean;
  canLoadOlder: boolean;
  readTarget?: string;
  privateReadTarget?: string;
  readPosition?: string;
  readPositionTarget?: string;
  scratchpad?: ScratchpadState;
  messages: Message[];
  /** Replies inside threads, kept apart from the main timeline. */
  threadReplies?: Message[];
};

export type Contact = { id: string; name: string; avatarUrl?: string; accountId?: string };

export type ProviderCapabilities = {
  e2ee: boolean;
  reactions: boolean;
  typing: boolean;
  profileEdit: boolean;
  directorySearch: boolean;
  deviceVerification: boolean;
  keyBackup: boolean;
};

export interface ChatProvider extends Connector {
  readonly providerId: string;
  readonly homeserver?: string;
  readonly capabilities: ProviderCapabilities;
  stop?(): void;
}

/** Default in-memory media cache/preview threshold and fallback when a server reports no upload limit. */
export const attachmentLimit = 25 * 1024 * 1024;
/** Technical ceiling for in-memory encrypted uploads when a Matrix server allows very large files. */
export const maxUploadLimit = 256 * 1024 * 1024;
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const audioTypes = new Set(["audio/ogg", "audio/webm", "audio/mp4", "audio/mpeg", "audio/wav", "audio/aac"]);
const videoTypes = new Set(["video/mp4", "video/webm", "video/ogg"]);

export function supportedImageType(mime: unknown): string | undefined {
  return typeof mime === "string" && imageTypes.has(mime) ? mime : undefined;
}

export function supportedAudioType(mime: unknown): string | undefined {
  if (typeof mime !== "string") return undefined;
  const base = mime.split(";")[0].trim().toLowerCase();
  return audioTypes.has(base) ? base : undefined;
}

export function supportedVideoType(mime: unknown): string | undefined {
  if (typeof mime !== "string") return undefined;
  const base = mime.split(";")[0].trim().toLowerCase();
  return videoTypes.has(base) ? base : undefined;
}

export type LinkPreview = { title: string; description?: string; site?: string; /** mxc address */ image?: string };
export type SelectedAttachment = { name: string; mime: string; size: number };
export type AttachmentTransfer = {
  bytes?: Uint8Array;
  progress(percent: number | undefined): void;
  abortController?: AbortController;
  committing?(): void;
};
export type MediaUpload = { url: string; encryption: string };

export type Operation = {
  accountId?: string;
  id: string;
  room: string;
  text: string;
  markdown: boolean;
  asFile: boolean;
  replyTo?: string;
  editOf?: string;
  attachment?: SelectedAttachment;
  caption?: string;
  durationMs?: number;
  isVoice?: boolean;
  /** MSC1767 waveform, integers 0–1024. */
  waveform?: number[];
  expiresAt?: number;
  uploaded?: MediaUpload;
  thumbnail?: {
    uploaded: MediaUpload; width: number; height: number; originalWidth: number; originalHeight: number; size: number;
    mime?: "image/png" | "image/jpeg";
  };
};

export type AudioDeviceInfo = { deviceId: string; label: string };

export type ActiveCallState = {
  roomId: string;
  callId: string;
  direction: "incoming" | "outgoing";
  kind: "audio" | "video";
  phase: "ringing" | "connecting" | "connected" | "ended";
  peerName?: string;
  mutedAudio: boolean;
  mutedVideo: boolean;
  screenSharing: boolean;
  remoteScreenSharing?: boolean;
  participants: string[];
  group?: boolean;
  /** MatrixRTC call: the camera can be switched on in an audio call. */
  rtc?: boolean;
  /** F-46: other participants who announced that they transcribe this call. */
  transcribedBy?: string[];
  /** Peers who announced local audio recording of this call. */
  recordedBy?: string[];
  /** MatrixRTC: when each remote user joined this call, to tell a notice of this call from one of an earlier call. */
  joinedAt?: Record<string, number>;
  error?: string;
};

export type StatsStreamEvent = {
  id: string;
  sender: string;
  timestamp: number;
  body: string;
  missingKeys?: boolean;
  replyTo?: string;
  threadRootId?: string;
  edited?: boolean;
  poll?: boolean;
  checklist?: boolean;
  geoUri?: string;
  attachment?: {
    name: string;
    imageType?: string;
    audioType?: string;
    videoType?: string;
    voice?: boolean;
    durationMs?: number;
    size?: number;
  };
  reactions?: { key: string; count: number; senders: string[] }[];
  reactionTarget?: string;
  reactionKey?: string;
  redacts?: string;
  replaces?: string;
  pollQuestion?: string;
};

export type StatsStreamBatch = {
  events: StatsStreamEvent[];
  oldestTimestamp: number;
};

export interface Connector {
  readonly account: string;
  readonly ready: boolean;
  conversations(): Conversation[];
  searchContacts(term: string): Promise<Contact[]>;
  openPrivate(invitee: string): Promise<{ room: string; created: boolean }>;
  createGroup(name: string, invitees: string[]): Promise<string>;
  accept(room: string): Promise<void>;
  invite(room: string, user: string): Promise<void>;
  leave(room: string): Promise<void>;
  setFavorite(room: string, favorite: boolean): Promise<void>;
  setMarkedUnread(room: string, unread: boolean): Promise<void>;
  /** Own account data of KoalaChat, shared between the devices of the account. */
  accountSetting?(type: string): Record<string, unknown> | undefined;
  setAccountSetting?(type: string, content: Record<string, unknown>): Promise<void>;
  setRoomMuted?(room: string, muted: boolean): Promise<void>;
  loadOlder(room: string, limit?: number): Promise<void>;
  markRead(room: string, event: string, visibility: "public" | "private"): Promise<void>;
  saveReadPosition(room: string, event: string): Promise<void>;
  send(operation: Operation, checkpoint: () => Promise<void>, transfer?: AttachmentTransfer): Promise<void>;
  removeMessage(room: string, event: string, transaction: string): Promise<void>;
  download(room: string, event: string, kind?: "original" | "preview", priority?: "high"): Promise<Uint8Array>;
  /**
   * Saves an attachment straight to a file chosen in a save dialog, without loading it into the
   * window (E-02). Only offered where the platform can stream; resolves false when cancelled.
   */
  saveAttachment?(room: string, event: string, name: string): Promise<boolean>;
  toggleReaction?(room: string, eventId: string, key: string): Promise<void>;
  sendTyping?(room: string, isTyping: boolean): Promise<void>;
  /** Website preview the homeserver builds for a link in a message. */
  urlPreview?(url: string, timestamp: number): Promise<LinkPreview | undefined>;
  previewImage?(mxcUrl: string): Promise<{ bytes: Uint8Array; mime: string } | undefined>;
  fetchAvatar?(mxcUrl: string): Promise<{ bytes: Uint8Array; mime: string } | undefined>;
  profile?(): Promise<{ displayName: string; avatarUrl?: string }>;
  updateProfile?(displayName: string, avatar?: { bytes: Uint8Array; mime: string; name: string }): Promise<void>;
  spaces?(): SpaceInfo[];
  togglePin?(roomId: string, eventId: string): Promise<void>;
  kickMember?(roomId: string, userId: string, reason?: string): Promise<void>;
  setMemberPowerLevel?(roomId: string, userId: string, level: number): Promise<void>;
  sendThreadReply?(roomId: string, threadRootId: string, text: string, markdown: boolean): Promise<void>;
  threadMessages?(roomId: string, threadRootId: string): Message[];
  activeCall?(): ActiveCallState | undefined;
  startCall?(roomId: string, kind: "audio" | "video"): Promise<void>;
  acceptCall?(): Promise<void>;
  rejectCall?(): Promise<void>;
  hangupCall?(): Promise<void>;
  toggleCallAudio?(): Promise<boolean>;
  toggleCallVideo?(): Promise<boolean>;
  toggleScreenShare?(): Promise<boolean>;
  listAudioInputs?(): Promise<AudioDeviceInfo[]>;
  selectAudioInput?(deviceId: string): Promise<void>;
  /** F-46: posts the notice that this device starts or stops transcribing the running call. */
  announceCallTranscription?(roomId: string, callId: string, active: boolean, body: string): Promise<void>;
  /** Posts the notice that this device starts or stops recording call audio locally. */
  announceCallRecording?(roomId: string, callId: string, active: boolean, body: string): Promise<void>;
  callStreams?(): {
    local?: MediaStream;
    localScreen?: MediaStream;
    remote?: MediaStream;
    remoteScreen?: MediaStream;
    remoteMicMuted?: boolean;
    group?: { id: string; userId: string; stream: MediaStream; screenStream?: MediaStream; micMuted?: boolean }[];
  };
  /** Maximum upload size reported by the Matrix server (`m.upload.size`), if known. */
  uploadLimit?(): number | undefined;
  /** F-52: raw WebRTC statistics of the running call's connections, for the "Stats for Nerds" panel. */
  callStats?(): Promise<import("./call-stats").StatsSource[]>;
  loadEventContext?(roomId: string, eventId: string): Promise<boolean>;
  startPoll?(roomId: string, question: string, options: string[]): Promise<void>;
  votePoll?(roomId: string, pollEventId: string, optionId: string): Promise<void>;
  endPoll?(roomId: string, pollEventId: string): Promise<void>;
  sendLocation?(roomId: string, lat: number, lon: number, label?: string): Promise<void>;
  updateRoomProfile?(roomId: string, name: string, topic: string, joinRule?: "invite" | "public", historyVisibility?: "shared" | "joined" | "invited"): Promise<void>;
  updateRoomAvatar?(roomId: string, avatar: { bytes: Uint8Array; mime: string; name: string }): Promise<void>;
  banMember?(roomId: string, userId: string, reason?: string): Promise<void>;
  unbanMember?(roomId: string, userId: string): Promise<void>;
  ignoredUsers?(): string[];
  setUserIgnored?(userId: string, ignored: boolean): Promise<void>;
  reportMessage?(roomId: string, eventId: string, reason: string): Promise<void>;
  joinByAliasOrId?(target: string): Promise<string>;
  searchPublicRooms?(term: string): Promise<PublicRoomSummary[]>;
  openSelfChat?(): Promise<string>;
  loadThreadHistory?(roomId: string, threadRootId: string): Promise<void>;
  startChecklist?(roomId: string, title: string, items: string[]): Promise<void>;
  toggleChecklistItem?(roomId: string, checklistEventId: string, itemId: string, checked: boolean): Promise<void>;
  saveScratchpad?(roomId: string, title: string, content: string): Promise<void>;
  streamRoomHistory?(roomId: string, options: {
    signal: AbortSignal;
    since?: number;
    pageSize?: number;
    onBatch: (batch: StatsStreamBatch) => Promise<void> | void;
  }): Promise<{ complete: boolean; totalScanned: number }>;
  ensureRoomMembers?(roomId: string): void;
}

export class TooLarge extends Error {}
export class InvalidRelation extends Error {}
export class AttachmentAccessError extends Error {
  constructor(readonly reason: "keys" | "integrity") { super(reason); }
}
