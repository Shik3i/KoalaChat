// MatrixRTC calls (MSC4143) over a LiveKit SFU, compatible with Element Call and Element X.
// The SDK's MatrixRTCSession keeps the call membership and exchanges per-device media keys
// over encrypted to-device messages; this manager connects the media and maps those keys
// into LiveKit's end-to-end encryption.
import type {
  LocalTrackPublication, Participant, RemoteTrack, Room as LiveKitRoom, Track,
} from "livekit-client";
type LiveKitSdk = typeof import("livekit-client");
import { EventType, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import {
  MatrixRTCSessionEvent, MatrixRTCSessionManagerEvents, selectLivekitTransport,
  type CallMembership, type MatrixRTCSession, type Transport,
} from "matrix-js-sdk/lib/matrixrtc/index.js";
import type { ActiveCallState } from "./connector";
import { t } from "./i18n";
import { rtcOverride, type CallServer } from "./rtc-override";
import { webRtcReady } from "./webrtc-warmup";
import { withCallTimeout } from "./call-timeout";
import { captureScreen } from "./screen-share";
import { statEntries, type MediaSource, type StatEntry, type StatsSource } from "./call-stats";
import type { CallVoiceTrack } from "./koala/call-activity";

const notificationTypes = new Set(["org.matrix.msc4075.rtc.notification", "org.matrix.msc4075.call.notify", "m.call.notify"]);
const declineTypes = new Set(["org.matrix.msc4310.rtc.decline"]);
const maxRingMs = 2 * 60_000;
const outgoingRingMs = 60_000;

export type RtcTokenFetcher = (request: { roomId: string; memberId: string; transport: Record<string, unknown> }) =>
  Promise<{ url: string; jwt: string; release?: () => void }>;

type MatrixKeyProvider = {
  setKey(key: Uint8Array, index: number, identity: string): Promise<void>;
} & InstanceType<LiveKitSdk["BaseKeyProvider"]>;

/** LiveKit keys per participant, fed from MatrixRTC's to-device key exchange (as Element Call does). */
function createMatrixKeyProvider(sdk: LiveKitSdk): MatrixKeyProvider {
  class MatrixKeyProviderImpl extends sdk.BaseKeyProvider {
    constructor() { super({ ratchetWindowSize: 10, keyringSize: 256 }); }
    async setKey(key: Uint8Array, index: number, identity: string) {
      const raw = key.buffer.slice(key.byteOffset, key.byteOffset + key.byteLength) as ArrayBuffer;
      this.onSetEncryptionKey(await sdk.createKeyMaterialFromBuffer(raw), identity, index);
    }
  }
  return new MatrixKeyProviderImpl();
}

type RtcSession = {
  roomId: string;
  direction: "incoming" | "outgoing";
  kind: "audio" | "video";
  direct: boolean;
  rtc: MatrixRTCSession;
  livekit: LiveKitRoom;
  worker?: Worker;
  keys: MatrixKeyProvider;
  local: MediaStream;
  screen?: MediaStream;
  remote: Map<string, { userId: string; stream: MediaStream; screenStream?: MediaStream; joinedAt?: number }>;
  audio: MediaStream;
  phase: ActiveCallState["phase"];
  sawRemote: boolean;
  error?: string;
  timer?: ReturnType<typeof setTimeout>;
  cleanup: (() => void)[];
  /** Gives the SFU access back when the call ends (desktop network filter). */
  release?: () => void;
};

/** A join whose session does not exist yet; it is already shown as a call and can be hung up. */
type Opening = { state: ActiveCallState; step: string };

type Ringing = { state: ActiveCallState; sender: string; expiresAt: number; since: number; timer: ReturnType<typeof setTimeout> };

function intentKind(intent: unknown): "audio" | "video" {
  return intent === "m.video" || intent === "video" ? "video" : "audio";
}

/** Earliest join of each user in this LiveKit room; the call id of a room's MatrixRTC call does not change between calls. */
function joinTimes(items: Iterable<{ userId: string; joinedAt?: number }>): Record<string, number> {
  const result: Record<string, number> = {};
  for (const item of items) {
    if (item.joinedAt !== undefined) result[item.userId] = Math.min(result[item.userId] ?? Infinity, item.joinedAt);
  }
  return result;
}

export type RtcFailureCode =
  | "pc_connection_failed"
  | "signal_connection_failed"
  | "rtc_token_failed"
  | "foreign_declined"
  | "timeout"
  | "media_error"
  | "encryption_error"
  | "unknown";

export type RtcTransportSnapshot = {
  connectionState?: string;
  iceConnectionState?: string;
  signalingState?: string;
  localCandidates?: Record<string, number>;
  remoteCandidates?: Record<string, number>;
};

/** Privacy-safe snapshot of the latest failed MatrixRTC join (enums and counts only, no IDs/URLs/IPs). */
export type RtcFailureDiagnostic = {
  at: string;
  step: string;
  durationMs: number;
  errorCode: RtcFailureCode;
  errorName: string;
  errorStatus?: string;
  sfuScheme?: "wss:" | "ws:" | "https:" | "http:" | "other";
  livekitState?: string;
  publisher?: RtcTransportSnapshot;
  subscriber?: RtcTransportSnapshot;
  e2eeEnabled: boolean;
};

type TransportLike = {
  getConnectionState?(): string;
  getICEConnectionState?(): string;
  getSignallingState?(): string;
  getStats?(): Promise<RTCStatsReport> | undefined;
};

export function classifyRtcError(error: unknown, step: string): { code: RtcFailureCode; message?: string; status?: string } {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const lower = raw.toLowerCase();
  if (lower.includes("could not establish pc connection")) {
    return { code: "pc_connection_failed", message: t("calls.rtcPcConnectionFailed") };
  }
  if (lower.includes("could not establish signal connection")) {
    return { code: "signal_connection_failed", message: t("calls.rtcSignalConnectionFailed") };
  }
  const tokenMatch = /^RTC_TOKEN_FAILED(?::(\d{3}))?(?::([A-Z_.]{1,40}))?$/iu.exec(raw);
  if (tokenMatch) {
    return {
      code: "rtc_token_failed",
      status: [tokenMatch[1], tokenMatch[2]].filter(Boolean).join(":") || undefined,
    };
  }
  if (raw === "RTC_FOREIGN_DECLINED") return { code: "foreign_declined", message: t("calls.foreignDeclined") };
  if (step === "media") return { code: "media_error" };
  if (step === "encryption" || lower.includes("encrypt")) return { code: "encryption_error" };
  if (lower.includes("timeout") || lower.includes("timed out") || raw === t("calls.setupTimeout")) return { code: "timeout" };
  return { code: "unknown" };
}

function safeScheme(url: string | undefined): RtcFailureDiagnostic["sfuScheme"] {
  if (!url) return undefined;
  try {
    const scheme = new URL(url).protocol;
    if (scheme === "wss:" || scheme === "ws:" || scheme === "https:" || scheme === "http:") return scheme;
    return "other";
  } catch {
    return "other";
  }
}

async function readTransportSnapshot(transport: TransportLike | undefined): Promise<RtcTransportSnapshot | undefined> {
  if (!transport) return undefined;
  const snapshot: RtcTransportSnapshot = {
    connectionState: transport.getConnectionState?.(),
    iceConnectionState: transport.getICEConnectionState?.(),
    signalingState: transport.getSignallingState?.(),
  };
  try {
    const statsWork = transport.getStats?.();
    if (statsWork) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const report = await Promise.race([
        statsWork,
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), 500);
          timer.unref?.();
        }),
      ]).finally(() => clearTimeout(timer));
      if (report) {
        const localCandidates: Record<string, number> = {};
        const remoteCandidates: Record<string, number> = {};
        for (const stat of report.values()) {
          if (stat.type === "local-candidate" || stat.type === "remote-candidate") {
            const candidate = stat as { candidateType?: unknown; protocol?: unknown };
            const kind = typeof candidate.candidateType === "string" ? candidate.candidateType : "unknown";
            const proto = typeof candidate.protocol === "string" ? candidate.protocol : "";
            const key = proto ? `${kind}/${proto}` : kind;
            const target = stat.type === "local-candidate" ? localCandidates : remoteCandidates;
            target[key] = (target[key] ?? 0) + 1;
          }
        }
        if (Object.keys(localCandidates).length) snapshot.localCandidates = localCandidates;
        if (Object.keys(remoteCandidates).length) snapshot.remoteCandidates = remoteCandidates;
      }
    }
  } catch { /* Stats are best-effort diagnostics. */ }
  return snapshot;
}

async function captureRtcFailure(
  step: string,
  startedAt: number,
  error: unknown,
  sfuUrlValue: string | undefined,
  livekit: LiveKitRoom | undefined,
  e2eeEnabled: boolean,
): Promise<{ diagnostic: RtcFailureDiagnostic; localizedMessage?: string }> {
  const classified = classifyRtcError(error, step);
  const pcManager = (livekit as unknown as { engine?: { pcManager?: { publisher?: TransportLike; subscriber?: TransportLike } } } | undefined)
    ?.engine?.pcManager;
  const [publisher, subscriber] = await Promise.all([
    readTransportSnapshot(pcManager?.publisher),
    readTransportSnapshot(pcManager?.subscriber),
  ]);
  return {
    diagnostic: {
      at: new Date().toISOString(),
      step,
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      errorCode: classified.code,
      errorName: error instanceof Error && error.name ? error.name.slice(0, 60) : typeof error,
      ...(classified.status ? { errorStatus: classified.status } : {}),
      ...(sfuUrlValue ? { sfuScheme: safeScheme(sfuUrlValue) } : {}),
      ...(livekit ? { livekitState: String(livekit.state) } : {}),
      ...(publisher ? { publisher } : {}),
      ...(subscriber ? { subscriber } : {}),
      e2eeEnabled,
    },
    localizedMessage: classified.message,
  };
}

export class RtcCallManager {
  private livekitSdk?: LiveKitSdk;
  private livekitSdkPromise?: Promise<LiveKitSdk>;
  private session?: RtcSession;
  private opening?: Opening;
  private leaving?: Promise<unknown>;
  private generation = 0;
  private ringing?: Ringing;
  private transports?: Promise<{ source: CallServer["source"]; list: Transport[] }>;
  private readonly declined = new Set<string>();
  private readonly startedAt = Date.now();
  private lastJoinFailure?: RtcFailureDiagnostic;

  private audioChange: Promise<void> = Promise.resolve();
  private screenChanging = false;
  private readonly onSessionChanged: () => void;

  constructor(
    private readonly client: MatrixClient,
    private readonly account: string,
    private readonly update: () => void,
    private readonly acquire: (video: boolean) => Promise<MediaStream>,
    private readonly captureMicrophone: (constraints: MediaTrackConstraints) => Promise<MediaStream>,
    private readonly token: RtcTokenFetcher | undefined,
    private readonly wellKnown?: () => Promise<Transport[]>,
  ) {
    this.onSessionChanged = () => {
      this.checkRinging();
      this.update();
    };
    // Test doubles and very old SDK clients have no MatrixRTC manager: the RTC path then stays off.
    client.matrixRTC?.on(MatrixRTCSessionManagerEvents.SessionStarted, this.onSessionChanged);
    client.matrixRTC?.on(MatrixRTCSessionManagerEvents.SessionEnded, this.onSessionChanged);
  }

  isOpening(): boolean { return Boolean(this.opening); }

  setupStep(): string | undefined { return this.opening?.step; }

  lastFailure(): RtcFailureDiagnostic | undefined { return this.lastJoinFailure; }

  private roomSession(roomId: string): MatrixRTCSession | undefined {
    const room = this.client.getRoom(roomId);
    return room ? this.client.matrixRTC?.getRoomSession(room) : undefined;
  }

  private othersIn(rtc: MatrixRTCSession | undefined): CallMembership[] {
    const device = this.client.getDeviceId();
    return (rtc?.memberships ?? []).filter((member) => !(member.sender === this.account && member.deviceId === device));
  }

  /** Someone is in a MatrixRTC call in this room that we could join. */
  available(roomId: string): boolean {
    return this.session?.roomId !== roomId && this.othersIn(this.roomSession(roomId)).length > 0;
  }

  private announced() {
    return this.transports ??= (async () => {
      const own = await withCallTimeout("transports", this.client.getRTCTransports(), 10_000).catch(() => undefined);
      if (own?.length) return { source: "homeserver" as const, list: own };
      const published = await this.wellKnown?.().catch(() => []) ?? [];
      // A failed request is asked again next time; a homeserver that answers "none" is believed.
      if (!own && !published.length) this.transports = undefined;
      return { source: published.length ? "well-known" as const : "none" as const, list: published };
    })();
  }

  private async ownTransports(): Promise<Transport[]> {
    if (rtcOverride.serviceUrl) return [{ type: "livekit", livekit_service_url: rtcOverride.serviceUrl } as Transport];
    return (await this.announced()).list;
  }

  /** Where a new call of this account would take place, asked afresh for the settings. */
  async callServer(): Promise<CallServer> {
    this.transports = undefined;
    const found = rtcOverride.serviceUrl
      ? { source: "manual" as const, list: await this.ownTransports() } : await this.announced();
    const transport = selectLivekitTransport(found.list) as { livekit_service_url?: string; url?: string } | undefined;
    return transport ? { source: found.source, url: transport.livekit_service_url ?? transport.url } : { source: "none" };
  }

  private mayJoin(roomId: string): boolean {
    const room = this.client.getRoom(roomId);
    return Boolean(room?.currentState.maySendStateEvent(EventType.GroupCallMemberPrefix, this.account));
  }

  /** MatrixRTC is the call system for this room: a call is running, or our server offers an SFU we may use here. */
  async usable(roomId: string): Promise<boolean> {
    if (!this.token || !this.client.matrixRTC) return false;
    if (this.available(roomId)) return true;
    return this.mayJoin(roomId) && Boolean(selectLivekitTransport(await this.ownTransports()));
  }

  activeCall(): ActiveCallState | undefined {
    const session = this.session;
    const sdk = this.livekitSdk;
    if (!session || !sdk) {
      const waiting = this.opening ?? this.ringing;
      return waiting ? { ...waiting.state } : undefined;
    }
    const local = session.livekit.localParticipant;
    const mic = local.getTrackPublication(sdk.Track.Source.Microphone);
    const camera = local.getTrackPublication(sdk.Track.Source.Camera);
    const peerId = session.direct ? Array.from(session.remote.values())[0]?.userId : undefined;
    return {
      roomId: session.roomId, callId: "rtc:" + session.roomId, direction: session.direction, kind: session.kind,
      phase: session.phase, group: !session.direct, rtc: true,
      peerName: peerId ? this.client.getRoom(session.roomId)?.getMember(peerId)?.name || peerId : undefined,
      participants: [this.account, ...new Set(Array.from(session.remote.values(), (item) => item.userId))],
      joinedAt: joinTimes(session.remote.values()),
      mutedAudio: !mic || mic.isMuted,
      mutedVideo: !camera || camera.isMuted,
      screenSharing: Boolean(session.screen),
      remoteScreenSharing: Array.from(session.remote.values()).some((item) =>
        Boolean(item.screenStream?.getVideoTracks().some((t) => t.readyState === "live"))),
      error: session.error,
    };
  }

  /** MatrixRTC reports server transports separately from the participants' subscribed media. */
  async stats(): Promise<StatsSource[]> {
    const session = this.session;
    const sdk = this.livekitSdk;
    if (!session || !sdk) return [];
    const { livekit } = session;
    const state = String(livekit.state);
    async function readTracks(publications: Participant["trackPublications"]): Promise<{ tracks: MediaSource[]; entries: StatEntry[] }> {
      const tracks: MediaSource[] = [];
      const reports = await Promise.all(Array.from(publications.values(), async ({ source, track }) => {
        if (!track || track.mediaStreamTrack.readyState !== "live") return [];
        const media = source === sdk!.Track.Source.Unknown ? undefined : source;
        if (media) tracks.push(media);
        const trackId = track.mediaStreamTrack.id;
        const report = await track.getRTCStatsReport().catch(() => undefined);
        return statEntries(report).map((entry) => entry.type.endsWith("-rtp") ? { ...entry, source: media, trackId } : entry);
      }));
      const entries = new Map(reports.flat().map((entry) => [entry.id, entry]));
      return { tracks, entries: [...entries.values()] };
    }
    const uplink: StatsSource = {
      id: "uplink", server: "upload", connectionState: state,
      ...await readTracks(livekit.localParticipant.trackPublications),
    };
    const remote: StatsSource[] = await Promise.all(Array.from(livekit.remoteParticipants.values(), async (participant) => ({
      id: participant.identity, userId: session.remote.get(participant.identity)?.userId, connectionState: state,
      ...await readTracks(participant.trackPublications),
    })));
    const downlink = new Map<string, StatEntry>();
    for (const { entries } of remote) {
      for (const entry of entries ?? []) {
        if (entry.type === "transport" || entry.type === "candidate-pair" ||
            entry.type === "local-candidate" || entry.type === "remote-candidate") downlink.set(entry.id, entry);
      }
    }
    return [uplink, { id: "downlink", server: "download", connectionState: state, entries: [...downlink.values()] }, ...remote];
  }

  streams() {
    const session = this.session;
    if (!session) {
      return {
        local: undefined, localScreen: undefined, remote: undefined, remoteScreen: undefined,
        remoteCameraActive: undefined, remoteMicMuted: undefined,
        group: [] as { id: string; userId: string; stream: MediaStream; screenStream?: MediaStream; cameraActive?: boolean; micMuted?: boolean }[],
      };
    }
    const remote = Array.from(session.remote, ([id, item]) => {
      const participant = session.livekit.remoteParticipants.get(id);
      const camera = participant?.getTrackPublication(this.livekitSdk!.Track.Source.Camera);
      const mic = participant?.getTrackPublication(this.livekitSdk!.Track.Source.Microphone);
      return { id, userId: item.userId, stream: item.stream, screenStream: item.screenStream,
        cameraActive: Boolean(camera?.track && !camera.isMuted),
        micMuted: !mic || mic.isMuted };
    });
    return {
      local: session.local,
      localScreen: session.screen,
      // 1:1 calls show the other side directly, group calls as tiles with one shared audio stream.
      remote: session.direct ? remote[0]?.stream ?? session.audio : session.audio,
      remoteScreen: session.direct ? remote[0]?.screenStream : undefined,
      remoteCameraActive: session.direct ? remote[0]?.cameraActive : undefined,
      remoteMicMuted: session.direct ? remote[0]?.micMuted : undefined,
      group: session.direct ? [] : remote,
    };
  }

  transcriptionMicrophones(): { track: MediaStreamTrack; userId: string; participantId: string }[] {
    const session = this.session;
    const sdk = this.livekitSdk;
    if (!session || !sdk) return [];
    return [...session.livekit.remoteParticipants.values()].flatMap((participant) => {
      const track = participant.getTrackPublication(sdk.Track.Source.Microphone)?.track?.mediaStreamTrack;
      const userId = session.remote.get(participant.identity)?.userId;
      return track?.readyState === "live" && userId
        ? [{ track, userId, participantId: participant.sid }]
        : [];
    });
  }

  voiceTracks(includeMuted = false): CallVoiceTrack[] {
    const session = this.session;
    const sdk = this.livekitSdk;
    if (!session || !sdk || (!includeMuted && session.livekit.state !== sdk.ConnectionState.Connected)) return [];
    const mic = (participant: Participant, id: string) => {
      const publication = participant.getTrackPublication(sdk.Track.Source.Microphone);
      const track = publication?.track?.mediaStreamTrack;
      return publication && (includeMuted || !publication.isMuted) && track ? [{ id, track }] : [];
    };
    return [
      ...mic(session.livekit.localParticipant, "self"),
      ...Array.from(session.livekit.remoteParticipants.values()).flatMap((peer) =>
        session.remote.has(peer.identity) ? mic(peer, session.direct ? "direct" : peer.identity) : []),
    ];
  }

  async join(roomId: string, kind: "audio" | "video", options: { ring?: boolean } = {}) {
    if (this.session || this.opening) throw new Error(t("calls.alreadyActive"));
    if (!this.token) throw new Error(t("calls.rtcUnavailable"));
    const room = this.client.getRoom(roomId);
    if (room?.getMyMembership() !== "join") throw new Error(t("calls.roomUnavailable"));
    if (!room.currentState.getStateEvents(EventType.RoomEncryption, "")) throw new Error(t("calls.encryptedOnly"));
    if (!this.mayJoin(roomId)) throw new Error(t("calls.rtcNoPermission"));
    const gen = ++this.generation;
    const ringing = this.ringing;
    this.stopRinging();
    const opening: Opening = { step: "memberships", state: {
      roomId, callId: "rtc:" + roomId, direction: ringing ? "incoming" : "outgoing", kind, phase: "connecting", rtc: true,
      group: ringing?.state.group ?? room.getJoinedMemberCount() > 2, participants: [this.account],
      mutedAudio: false, mutedVideo: kind !== "video", screenSharing: false,
    } };
    this.opening = opening;
    this.update();
    const joinStartedAt = performance.now();
    let sfuUrlValue: string | undefined;
    let e2eeEnabled = false;
    let local: MediaStream | undefined;
    let livekit: LiveKitRoom | undefined;
    let worker: Worker | undefined;
    let release: (() => void) | undefined;
    let activeSession: RtcSession | undefined;
    try {
      const rtc = this.client.matrixRTC.getRoomSession(room);
      // The SDK ignores a join while it still leaves the previous call of this room.
      await this.leaving;
      if (this.generation !== gen) return;
      await withCallTimeout("memberships", rtc.initialMembershipCalculated, 15_000);
      if (this.generation !== gen) return;
      // Everyone meets on the SFU of the oldest membership; a new call uses our server's SFU.
      const oldest = this.othersIn(rtc)[0];
      const transport = (oldest ? selectLivekitTransport(oldest.transports) : undefined) ??
        selectLivekitTransport(await this.ownTransports());
      if (this.generation !== gen) return;
      if (!transport) throw new Error(t("calls.rtcUnavailable"));
      const deviceId = this.client.getDeviceId()!;
      const memberId = `${this.account}:${deviceId}`;
      opening.step = "token";
      // No hard timeout here because an interactive confirmation dialog for a foreign SFU may be open;
      // the call is already visible as "connecting" and can be cancelled by hanging up.
      const sfu = await this.token({ roomId, memberId, transport: transport as unknown as Record<string, unknown> });
      sfuUrlValue = sfu.url;
      release = sfu.release;
      if (this.generation !== gen) { release?.(); release = undefined; return; }
      opening.step = "media";
      local = await this.acquire(kind === "video");
      if (this.generation !== gen) {
        for (const track of local.getTracks()) track.stop();
        release?.();
        release = undefined;
        return;
      }
      opening.step = "encryption";
      const sdk = this.livekitSdk ?? await withCallTimeout("livekit",
        this.livekitSdkPromise ??= import("livekit-client"), 15_000);
      this.livekitSdk = sdk;
      if (this.generation !== gen) {
        for (const track of local.getTracks()) track.stop();
        release?.();
        release = undefined;
        return;
      }
      const keys = createMatrixKeyProvider(sdk);
      // Loaded on demand: the Vite worker import only resolves in the app bundle, not in plain Node test runs.
      const { default: E2EEWorker } = await withCallTimeout("worker",
        import("livekit-client/e2ee-worker?worker"), 15_000);
      if (this.generation !== gen) {
        for (const track of local.getTracks()) track.stop();
        release?.();
        release = undefined;
        return;
      }
      worker = new E2EEWorker();
      livekit = new sdk.Room({ adaptiveStream: false, dynacast: true, e2ee: { keyProvider: keys, worker } });
      await withCallTimeout("encryption", livekit.setE2EEEnabled(true), 15_000);
      e2eeEnabled = true;
      if (this.generation !== gen) {
        for (const track of local.getTracks()) track.stop();
        await livekit.disconnect().catch(() => {});
        worker.terminate();
        release?.();
        release = undefined;
        return;
      }
      const direct = ringing?.state.group === false || (!oldest && room.getJoinedMemberCount() <= 2);
      const direction: "incoming" | "outgoing" = ringing ? "incoming" : "outgoing";
      const session: RtcSession = {
        roomId, direction, kind, direct, rtc, livekit, worker, keys, local, audio: new MediaStream(), remote: new Map(),
        phase: "connecting", sawRemote: false, cleanup: [], release: sfu.release,
      };
      this.session = session;
      activeSession = session;
      opening.step = "connect";
      release = undefined;
      worker = undefined;
      livekit = undefined;
      local = undefined;
      this.wire(session);
      rtc.join({ userId: this.account, deviceId, memberId }, [transport], {
        manageMediaKeys: true,
        callIntent: kind === "video" ? "m.video" : "m.audio",
        notificationType: options.ring ? "ring" : "notification",
      });
      rtc.reemitEncryptionKeys();
      await webRtcReady();
      if (this.session !== session) return;
      await session.livekit.connect(sfu.url, sfu.jwt, { autoSubscribe: true });
      if (this.session !== session) return;
      for (const track of session.local.getTracks()) {
        await session.livekit.localParticipant.publishTrack(track, {
          source: track.kind === "audio" ? sdk.Track.Source.Microphone : sdk.Track.Source.Camera,
        });
      }
      // Never revert an accepted incoming call back to "ringing": otherwise the receiver keeps hearing the ringtone.
      session.phase = session.direction === "outgoing" && direct && !session.sawRemote ? "ringing" : "connected";
      if (session.direction === "outgoing" && direct && !session.sawRemote) {
        session.timer = setTimeout(() => {
          if (this.session === session && !session.sawRemote) void this.leave();
        }, outgoingRingMs);
      }
      this.update();
    } catch (error) {
      const cancelled = !activeSession && this.generation !== gen;
      let localizedMessage: string | undefined;
      if (!cancelled) {
        const captured = await captureRtcFailure(
          opening.step, joinStartedAt, error, sfuUrlValue, activeSession?.livekit ?? livekit, e2eeEnabled,
        );
        this.lastJoinFailure = captured.diagnostic;
        localizedMessage = captured.localizedMessage;
        console.warn("RTC join failed", { step: captured.diagnostic.step, code: captured.diagnostic.errorCode });
      }
      if (activeSession && this.session === activeSession) await this.leave();
      else {
        for (const track of local?.getTracks() ?? []) track.stop();
        await livekit?.disconnect().catch(() => {});
        worker?.terminate();
        release?.();
      }
      // Hung up before the call existed: whatever failed afterwards no longer concerns anyone.
      if (cancelled) return;
      throw localizedMessage ? new Error(localizedMessage, { cause: error }) : error;
    } finally {
      if (this.opening === opening) this.opening = undefined;
      this.update();
    }
  }

  private wire(session: RtcSession) {
    const sdk = this.livekitSdk!;
    const { RoomEvent, Track, ConnectionState } = sdk;
    const { rtc, livekit } = session;
    const onKey = (key: Uint8Array, index: number, _member: unknown, identity: string) => {
      void session.keys.setKey(key, index, identity).catch(() => {
        if (this.session !== session) return;
        session.error = t("calls.rtcEncryptionError");
        this.update();
      });
    };
    const onMembers = () => {
      if (this.session !== session) return;
      // A 1:1 call ends when the other side left the call.
      if (session.direct && session.sawRemote && this.othersIn(rtc).length === 0) void this.leave();
      this.update();
    };
    const onFailed = () => {
      if (this.session !== session) return;
      session.error = t("calls.callFailed");
      void this.leave();
    };
    rtc.on(MatrixRTCSessionEvent.MembershipManagerError, onFailed);
    session.cleanup.push(() => rtc.off(MatrixRTCSessionEvent.MembershipManagerError, onFailed));
    rtc.on(MatrixRTCSessionEvent.EncryptionKeyChanged, onKey);
    rtc.on(MatrixRTCSessionEvent.MembershipsChanged, onMembers);
    session.cleanup.push(() => {
      rtc.off(MatrixRTCSessionEvent.EncryptionKeyChanged, onKey);
      rtc.off(MatrixRTCSessionEvent.MembershipsChanged, onMembers);
    });
    const userOf = (participant: Participant) => {
      const member = rtc.memberships.find((item) =>
        item.backendIdentities.includes(participant.identity) || item.rtcBackendIdentity === participant.identity);
      return member?.sender ?? participant.identity.replace(/:[^:]+$/u, "");
    };
    const entry = (participant: Participant) => {
      let item = session.remote.get(participant.identity);
      if (!item) {
        item = { userId: userOf(participant), stream: new MediaStream(), joinedAt: participant.joinedAt?.getTime() };
        session.remote.set(participant.identity, item);
      }
      if (!session.sawRemote) {
        session.sawRemote = true;
        clearTimeout(session.timer);
        if (session.phase === "ringing") session.phase = "connected";
      }
      return item;
    };
    const trackEvents = new AbortController();
    session.cleanup.push(() => trackEvents.abort());
    const updateTrackState = () => { if (this.session === session) this.update(); };
    livekit.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, publication, participant) => {
      if (this.session !== session) return;
      const media = track.mediaStreamTrack;
      if (media.kind === "video" || media.kind === "audio") {
        media.addEventListener("mute", updateTrackState, { signal: trackEvents.signal });
        media.addEventListener("unmute", updateTrackState, { signal: trackEvents.signal });
      }
      const target = entry(participant);
      if (publication.source === Track.Source.ScreenShare) {
        if (!target.screenStream) target.screenStream = new MediaStream();
        target.screenStream.addTrack(media);
      } else {
        target.stream.addTrack(media);
        if (media.kind === "audio" && !session.audio.getTracks().includes(media)) {
          session.audio.addTrack(media);
        }
      }
      this.update();
    });
    livekit.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, publication, participant) => {
      const media = track.mediaStreamTrack;
      media.removeEventListener("mute", updateTrackState);
      media.removeEventListener("unmute", updateTrackState);
      const target = session.remote.get(participant.identity);
      if (publication.source === Track.Source.ScreenShare) {
        target?.screenStream?.removeTrack(media);
      } else {
        target?.stream.removeTrack(media);
        session.audio.removeTrack(media);
      }
      this.update();
    });
    // Participants already in the call do not raise ParticipantConnected.
    livekit.on(RoomEvent.Connected, () => {
      if (this.session !== session) return;
      for (const participant of livekit.remoteParticipants.values()) entry(participant);
      this.update();
    });
    livekit.on(RoomEvent.ParticipantConnected, (participant) => {
      if (this.session !== session) return;
      entry(participant);
      session.sawRemote = true;
      clearTimeout(session.timer);
      if (session.phase === "ringing" || session.phase === "connecting") session.phase = "connected";
      this.update();
    });
    livekit.on(RoomEvent.ParticipantDisconnected, (participant) => {
      const departed = session.remote.get(participant.identity);
      if (departed) {
        for (const track of departed.stream.getTracks()) session.audio.removeTrack(track);
      }
      session.remote.delete(participant.identity);
      if (this.session === session && session.direct && session.sawRemote && session.remote.size === 0) void this.leave();
      this.update();
    });
    livekit.on(RoomEvent.TrackMuted, () => this.update());
    livekit.on(RoomEvent.TrackUnmuted, () => this.update());
    livekit.on(RoomEvent.EncryptionError, () => {
      session.error = t("calls.rtcEncryptionError");
      this.update();
    });
    livekit.on(RoomEvent.Disconnected, () => {
      if (this.session === session) void this.leave();
    });
    livekit.on(RoomEvent.ConnectionStateChanged, (state) => {
      if (this.session !== session) return;
      if (state === ConnectionState.Reconnecting) session.phase = "connecting";
      else if (state === ConnectionState.Connected && session.phase === "connecting") {
        session.phase = session.direction === "outgoing" && session.direct && !session.sawRemote ? "ringing" : "connected";
      }
      this.update();
    });
  }

  async leave() {
    this.generation++;
    const session = this.session;
    if (this.opening) {
      this.opening = undefined;
      if (!session) this.update();
    }
    if (!session) return;
    this.session = undefined;
    clearTimeout(session.timer);
    for (const fn of session.cleanup) fn();
    for (const track of [...session.local.getTracks(), ...(session.screen?.getTracks() ?? [])]) track.stop();
    // The panel closes now, not once the server confirmed the departure.
    this.update();
    const left = session.rtc.leave(5000).catch(() => {});
    this.leaving = left;
    const disconnectTimeout = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 5_000);
      timer.unref?.();
    });
    try {
      await Promise.allSettled([left, Promise.race([session.livekit.disconnect(), disconnectTimeout])]);
    } finally {
      if (this.leaving === left) this.leaving = undefined;
      session.release?.();
      session.worker?.terminate();
      this.update();
    }
  }

  /** Declines a ringing call (MSC4310) without joining. */
  dismiss() {
    const ringing = this.ringing;
    if (!ringing) return;
    this.declined.add(ringing.state.callId);
    while (this.declined.size > 256) this.declined.delete(this.declined.values().next().value!);
    this.stopRinging();
    void this.client.sendEvent(ringing.state.roomId, "org.matrix.msc4310.rtc.decline" as never, {
      "m.relates_to": { rel_type: "m.reference", event_id: ringing.state.callId },
    } as never).catch(() => {});
    this.update();
  }

  private publication(source: Track.Source): LocalTrackPublication | undefined {
    return this.session?.livekit.localParticipant.getTrackPublication(source);
  }

  async toggleAudio(): Promise<boolean> {
    const sdk = this.livekitSdk;
    if (!sdk) return true;
    const mic = this.publication(sdk.Track.Source.Microphone);
    if (!mic?.track) return true;
    if (mic.isMuted) await mic.unmute(); else await mic.mute();
    this.update();
    return mic.isMuted;
  }

  async toggleVideo(): Promise<boolean> {
    const session = this.session;
    const sdk = this.livekitSdk;
    if (!session || !sdk) return true;
    const camera = this.publication(sdk.Track.Source.Camera);
    if (camera?.track) {
      if (camera.isMuted) await camera.unmute(); else await camera.mute();
      this.update();
      return camera.isMuted;
    }
    const stream = await this.acquire(true);
    for (const track of stream.getAudioTracks()) track.stop();
    const video = stream.getVideoTracks()[0];
    if (!video || this.session !== session) { video?.stop(); return true; }
    session.local.addTrack(video);
    try {
      await session.livekit.localParticipant.publishTrack(video, { source: sdk.Track.Source.Camera });
    } catch (error) {
      session.local.removeTrack(video);
      video.stop();
      throw error;
    }
    this.update();
    return false;
  }

  /** One change at a time: two quick ones would both replace the same track and leave a microphone open. */
  selectAudioInput(constraints: MediaTrackConstraints): Promise<void> {
    const change = this.audioChange.catch(() => {}).then(() => this.replaceMicrophone(constraints));
    this.audioChange = change;
    return change;
  }

  private async replaceMicrophone(constraints: MediaTrackConstraints) {
    const sdk = this.livekitSdk;
    if (!sdk) return;
    const mic = this.publication(sdk.Track.Source.Microphone);
    const session = this.session;
    if (!mic?.track || !session) return;
    const stream = await this.captureMicrophone(constraints);
    const next = stream.getAudioTracks()[0];
    if (!next || this.session !== session) { next?.stop(); return; }
    const previous = mic.track.mediaStreamTrack;
    try {
      await mic.track.replaceTrack(next, { userProvidedTrack: true });
    } catch (error) {
      next.stop();
      throw error;
    }
    if (this.session !== session) { next.stop(); return; }
    session.local.removeTrack(previous);
    session.local.addTrack(next);
    previous.stop();
    this.update();
  }

  async toggleScreenShare(): Promise<boolean> {
    const session = this.session;
    const sdk = this.livekitSdk;
    if (!session || !sdk || this.screenChanging) return Boolean(this.session?.screen);
    this.screenChanging = true;
    try {
      if (session.screen) {
        const existingScreen = session.screen;
        try {
          for (const source of [sdk.Track.Source.ScreenShare, sdk.Track.Source.ScreenShareAudio]) {
            const shared = this.publication(source);
            if (shared?.track) await session.livekit.localParticipant.unpublishTrack(shared.track).catch(() => {});
          }
        } finally {
          for (const track of existingScreen.getTracks()) track.stop();
          if (session.screen === existingScreen) session.screen = undefined;
          this.update();
        }
        return false;
      }
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error(t("calls.screenShareUnsupported"));
      const display = await captureScreen(true);
      const track = display.getVideoTracks()[0];
      if (!track || this.session !== session) { for (const item of display.getTracks()) item.stop(); return false; }
      session.screen = display;
      track.onended = () => { if (this.session === session && session.screen === display) void this.toggleScreenShare().catch(() => {}); };
      try {
        await session.livekit.localParticipant.publishTrack(track, { source: sdk.Track.Source.ScreenShare });
        const sound = display.getAudioTracks()[0];
        if (sound && sound.readyState === "live" && session.screen === display) {
          await session.livekit.localParticipant.publishTrack(sound, { source: sdk.Track.Source.ScreenShareAudio })
            .catch(() => sound.stop());
        }
      } catch (error) {
        if (session.screen === display) session.screen = undefined;
        for (const item of display.getTracks()) item.stop();
        throw error;
      }
      this.update();
      return true;
    } finally {
      this.screenChanging = false;
    }
  }

  /** Incoming ring (MSC4075) from Element X, Element Call or KoalaChat. */
  handle(event: MatrixEvent, room: Room, busy: boolean) {
    const type = event.getType();
    if (declineTypes.has(type)) return;
    if (!notificationTypes.has(type) || event.getSender() === this.account || event.isDecryptionFailure()) return;
    const id = event.getId();
    if (!id || this.declined.has(id) || this.session || this.opening || busy || this.ringing?.state.callId === id) return;
    const content = event.getContent() as Record<string, unknown>;
    const kindOfNotice = content.notification_type ?? content.notify_type;
    if (kindOfNotice !== "ring") return;
    const mentions = content["m.mentions"] as { user_ids?: unknown; room?: unknown } | undefined;
    const mentioned = mentions?.room === true ||
      (Array.isArray(mentions?.user_ids) && mentions.user_ids.includes(this.account));
    if (!mentioned) return;
    const senderTs = typeof content.sender_ts === "number" ? content.sender_ts : event.getTs();
    const basis = senderTs - event.getTs() > 20_000 ? event.getTs() : senderTs;
    const lifetime = typeof content.lifetime === "number" ? Math.min(content.lifetime, maxRingMs) : 30_000;
    const expiresAt = basis + lifetime;
    if (expiresAt <= Date.now() || event.getTs() < this.startedAt - maxRingMs) return;
    if (!room.currentState.getStateEvents(EventType.RoomEncryption, "")) return;
    if (!event.isEncrypted()) return;
    const intent = content["m.call.intent"] ?? (content as { intent?: unknown }).intent;
    const sender = event.getSender()!;
    this.stopRinging();
    const state: ActiveCallState = {
      roomId: room.roomId, callId: id, direction: "incoming", kind: intentKind(intent), phase: "ringing",
      peerName: room.getMember(sender)?.name ?? sender, mutedAudio: false, mutedVideo: intentKind(intent) !== "video",
      screenSharing: false, participants: [sender], group: room.getJoinedMemberCount() > 2,
    };
    this.ringing = {
      state, sender, expiresAt, since: Date.now(),
      timer: setTimeout(() => { if (this.ringing?.state === state) { this.stopRinging(); this.update(); } },
        Math.max(0, expiresAt - Date.now())),
    };
    this.update();
  }

  /** Stop ringing once the caller left the call (hung up before we answered). */
  private checkRinging() {
    const ringing = this.ringing;
    if (!ringing) return;
    const rtc = this.roomSession(ringing.state.roomId);
    if (Date.now() - ringing.since > 5_000 && !rtc?.memberships.some((member) => member.sender === ringing.sender)) {
      this.stopRinging();
      this.update();
    }
  }

  private stopRinging() {
    if (this.ringing) clearTimeout(this.ringing.timer);
    this.ringing = undefined;
  }

  stop() {
    this.generation++;
    this.stopRinging();
    this.client.matrixRTC?.off?.(MatrixRTCSessionManagerEvents.SessionStarted, this.onSessionChanged);
    this.client.matrixRTC?.off?.(MatrixRTCSessionManagerEvents.SessionEnded, this.onSessionChanged);
    void this.leave();
  }
}
