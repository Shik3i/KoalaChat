import { EventStatus, EventType, MatrixError, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import type { ActiveCallState } from "./connector";
import { t } from "./i18n";
import { webRtcReady } from "./webrtc-warmup";
import { captureScreen } from "./screen-share";
import { statEntries, type StatsSource } from "./call-stats";

const eventType = "im.koalachat.group_call.v1";
const heartbeatMs = 12_000;
const leaseMs = 35_000;
const maxPeers = 7;

type Participant = { userId: string; memberId: string; seenAt: number };
type Announcement = { roomId: string; callId: string; kind: "audio" | "video"; expiresAt: number };
type Peer = {
  participant: Participant;
  connection: RTCPeerConnection;
  stream: MediaStream;
  offering?: boolean;
};
type GroupSession = {
  announcement: Announcement;
  memberId: string;
  local: MediaStream;
  audio: MediaStream;
  peers: Map<string, Peer>;
  kind: "audio" | "video";
  iceServers: RTCIceServer[];
  forceTurnRelay?: boolean;
  outbound: Promise<void>;
  audioChange?: Promise<void>;
  pendingAudioTrack?: MediaStreamTrack;
  screen?: MediaStream;
  screenChanging?: boolean;
  timer?: ReturnType<typeof setInterval>;
};

export class GroupCallManager {
  private readonly announcements = new Map<string, Announcement>();
  private readonly processed = new Set<string>();
  private session?: GroupSession;
  private ringing?: ActiveCallState;
  private ringTimer?: ReturnType<typeof setTimeout>;
  /** A join whose session does not exist yet; it is already shown as a call and can be hung up. */
  private opening?: ActiveCallState;
  private generation = 0;

  constructor(
    private readonly client: MatrixClient,
    private readonly account: string,
    private readonly update: () => void,
    private readonly acquire: (video: boolean) => Promise<MediaStream>,
    private readonly captureMicrophone: (constraints: MediaTrackConstraints) => Promise<MediaStream>,
    private readonly iceServers: () => Promise<RTCIceServer[]>,
    private readonly forceTurnRelay: () => boolean = () => false,
  ) {}

  isOpening(): boolean { return Boolean(this.opening); }

  activeCall(): ActiveCallState | undefined {
    const session = this.session;
    if (!session) return this.opening ?? this.ringing;
    return {
      roomId: session.announcement.roomId, callId: session.announcement.callId, direction: "outgoing",
      kind: session.kind, phase: [...session.peers.values()].some((peer) => peer.connection.connectionState === "connected")
        ? "connected" : "connecting",
      group: true,
      participants: [this.account, ...Array.from(session.peers.values(), (peer) => peer.participant.userId)],
      mutedAudio: !session.local.getAudioTracks().some((track) => track.enabled),
      mutedVideo: !session.local.getVideoTracks().some((track) => track.enabled),
      screenSharing: Boolean(session.screen),
    };
  }

  streams() {
    const session = this.session;
    return {
      local: session?.local,
      localScreen: session?.screen,
      remote: session?.audio,
      remoteScreen: undefined as MediaStream | undefined,
      group: Array.from(session?.peers.values() ?? [], ({ participant, stream }) => ({
        id: participant.memberId, userId: participant.userId, stream, screenStream: undefined as MediaStream | undefined,
      })),
    };
  }

  voiceTracks() {
    const session = this.session;
    const connected = [...(session?.peers.values() ?? [])].filter(({ connection }) => connection.connectionState === "connected");
    if (!session || !connected.length) return [];
    return [
      ...session.local.getAudioTracks().slice(0, 1).map((track) => ({ id: "self", track })),
      // The mesh shares video only. Audio on each peer connection is its microphone.
      ...connected.flatMap(({ participant, stream }) =>
        stream.getAudioTracks().slice(0, 1).map((track) => ({ id: participant.memberId, track }))),
    ];
  }

  /** F-52: one statistics source per peer connection of the mesh. */
  async stats(): Promise<StatsSource[]> {
    const peers = [...(this.session?.peers.values() ?? [])];
    return Promise.all(peers.map(async ({ participant, connection }) => {
      const report = await connection.getStats().catch(() => undefined);
      return {
        id: participant.memberId, userId: participant.userId,
        connectionState: connection.connectionState, iceConnectionState: connection.iceConnectionState,
        entries: report ? statEntries(report) : undefined,
      };
    }));
  }

  available(roomId: string): boolean {
    const call = this.announcements.get(roomId);
    return Boolean(call && call.expiresAt > Date.now());
  }

  private send(session: GroupSession, action: string, extra: Record<string, unknown> = {}) {
    const request = session.outbound.then(() => {
      if (this.session !== session && action !== "leave") return;
      return this.sendEvent(session, action, extra);
    });
    session.outbound = request.catch(() => {});
    return request;
  }

  private async sendEvent(session: GroupSession, action: string, extra: Record<string, unknown>) {
    const { roomId, callId, kind } = session.announcement;
    const room = this.client.getRoom(roomId);
    if (room?.getMyMembership() !== "join" || !room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("calls.encryptedOnly"));
    }
    let pending: MatrixEvent | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        if (pending) await this.client.resendEvent(pending, room);
        else await this.client.sendEvent(roomId, eventType as never, {
          action, callId, memberId: session.memberId, kind, ...extra,
        } as never);
        return;
      } catch (error) {
        pending = error instanceof MatrixError ? error.event : undefined;
        if (error instanceof MatrixError && pending && error.isRateLimitError() && attempt < 3) {
          let delay = 1000;
          try { delay = error.getRetryAfterMs() ?? delay; } catch {}
          if (delay <= 20_000) {
            await new Promise<void>((resolve) => setTimeout(resolve, Math.max(delay, 500)));
            if (this.session === session || action === "leave") continue;
          }
        }
        if (pending?.status === EventStatus.NOT_SENT) this.client.cancelPendingEvent(pending);
        throw error;
      }
    }
  }

  async join(roomId: string, kind: "audio" | "video") {
    if (this.session || this.opening) throw new Error(t("calls.alreadyActive"));
    const room = this.client.getRoom(roomId);
    if (room?.getMyMembership() !== "join" || !room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("calls.encryptedOnly"));
    }
    if (room.getInvitedAndJoinedMemberCount() > maxPeers + 1) {
      throw new Error(t("calls.groupSizeLimit", { count: maxPeers + 1 }));
    }
    const existing = this.available(roomId) ? this.announcements.get(roomId) : undefined;
    const announcement = existing ?? { roomId, callId: crypto.randomUUID(), kind, expiresAt: Date.now() + leaseMs };
    const opening: ActiveCallState = {
      roomId, callId: announcement.callId, direction: "outgoing", kind, phase: "connecting", group: true,
      participants: [this.account], mutedAudio: false, mutedVideo: kind !== "video", screenSharing: false,
    };
    this.opening = opening;
    const generation = ++this.generation;
    this.update();
    try {
      const [iceServers] = await Promise.all([this.iceServers(), webRtcReady()]);
      if (generation !== this.generation) return;
      const local = await this.acquire(kind === "video");
      if (generation !== this.generation) {
        local.getTracks().forEach((track) => track.stop());
        return;
      }
      const session: GroupSession = {
        announcement, memberId: crypto.randomUUID(), local, audio: new MediaStream(),
        peers: new Map(), kind, iceServers, forceTurnRelay: this.forceTurnRelay(), outbound: Promise.resolve(),
      };
      this.session = session;
      this.dismiss();
      this.remember(announcement);
      this.update();
      await this.send(session, existing ? "join" : "invite");
      if (this.session !== session) return;
      session.timer = setInterval(() => {
        const now = Date.now();
        for (const [memberId, peer] of session.peers) {
          if (peer.participant.seenAt + leaseMs <= now || room.getMember(peer.participant.userId)?.membership !== "join") {
            this.removePeer(session, memberId);
          }
        }
        this.remember({ ...announcement, expiresAt: now + leaseMs });
        void this.send(session, "presence").catch(() => {});
        this.update();
      }, heartbeatMs);
    } catch (error) {
      if (generation !== this.generation) return;
      this.leave();
      throw error;
    } finally {
      if (this.opening === opening) this.opening = undefined;
      this.update();
    }
  }

  private remember(announcement: Announcement) {
    this.announcements.delete(announcement.roomId);
    this.announcements.set(announcement.roomId, announcement);
    if (this.announcements.size > 64) this.announcements.delete(this.announcements.keys().next().value!);
  }

  dismiss() {
    clearTimeout(this.ringTimer);
    this.ringTimer = undefined;
    this.ringing = undefined;
    this.update();
  }

  leave() {
    this.generation++;
    this.opening = undefined;
    const session = this.session;
    if (session) {
      this.session = undefined;
      clearInterval(session.timer);
      session.local.getTracks().forEach((track) => track.stop());
      session.pendingAudioTrack?.stop();
      session.screen?.getTracks().forEach((track) => track.stop());
      if (session.peers.size === 0) this.announcements.delete(session.announcement.roomId);
      for (const memberId of session.peers.keys()) this.removePeer(session, memberId);
      void this.send(session, "leave").catch(() => {});
    }
    this.dismiss();
  }

  private removePeer(session: GroupSession, memberId: string) {
    const peer = session.peers.get(memberId);
    if (!peer) return;
    session.peers.delete(memberId);
    for (const track of peer.stream.getTracks()) {
      session.audio.removeTrack(track);
      track.stop();
    }
    peer.connection.close();
  }

  async toggleAudio(): Promise<boolean> {
    const tracks = this.session?.local.getAudioTracks() ?? [];
    const mute = tracks.some((track) => track.enabled);
    tracks.forEach((track) => { track.enabled = !mute; });
    if (this.session?.pendingAudioTrack) this.session.pendingAudioTrack.enabled = !mute;
    this.update();
    return mute;
  }

  async toggleVideo(): Promise<boolean> {
    const tracks = this.session?.local.getVideoTracks() ?? [];
    const mute = tracks.some((track) => track.enabled);
    tracks.forEach((track) => { track.enabled = !mute; });
    this.update();
    return mute;
  }

  async selectAudioInput(constraints: MediaTrackConstraints) {
    const session = this.session;
    if (!session) return;
    const previousChange = session.audioChange;
    const change = (async () => {
      await previousChange?.catch(() => {});
      if (this.session !== session) return;
      const stream = await this.captureMicrophone(constraints);
      const track = stream.getAudioTracks()[0];
      if (!track || this.session !== session) {
        stream.getTracks().forEach((item) => item.stop());
        return;
      }
      const previous = session.local.getAudioTracks()[0];
      track.enabled = previous?.enabled ?? true;
      session.pendingAudioTrack = track;
      const audioSenders = () => [...session.peers.values()].flatMap(({ connection }) =>
        connection.getSenders().filter((sender) => sender.track?.kind === "audio"));
      try {
        const results = await Promise.allSettled(audioSenders().map((sender) => sender.replaceTrack(track)));
        if (this.session !== session) return;
        const failure = results.find((result) => result.status === "rejected");
        if (failure) {
          track.stop();
          session.pendingAudioTrack = undefined;
          await Promise.allSettled(audioSenders().map((sender) => sender.replaceTrack(previous ?? null)));
          throw failure.reason;
        }
        track.enabled = previous?.enabled ?? true;
        if (previous) { session.local.removeTrack(previous); previous.stop(); }
        session.local.addTrack(track);
        this.update();
      } finally {
        session.pendingAudioTrack = undefined;
        if (!session.local.getTracks().includes(track)) track.stop();
      }
    })();
    session.audioChange = change;
    try { await change; }
    finally { if (session.audioChange === change) session.audioChange = undefined; }
  }

  async toggleScreenShare(): Promise<boolean> {
    const session = this.session;
    if (!session || session.screenChanging) return false;
    session.screenChanging = true;
    const replaceVideo = (track: MediaStreamTrack | null) => [...session.peers.values()].map(({ connection }) =>
      connection.getTransceivers().find((item) => item.receiver.track.kind === "video")?.sender.replaceTrack(track));
    const camera = session.local.getVideoTracks()[0] ?? null;
    let display: MediaStream | undefined;
    try {
      if (session.screen) {
        for (const track of session.screen.getTracks()) track.stop();
        session.screen = undefined;
        this.update();
        await Promise.all(replaceVideo(camera));
        return false;
      }
      display = await captureScreen(true);
      const track = display.getVideoTracks()[0];
      if (this.session !== session || !track) return false;
      session.screen = display;
      const replacements = await Promise.allSettled(replaceVideo(track));
      if (this.session !== session) return false;
      const failure = replacements.find((result) => result.status === "rejected");
      if (failure || track.readyState === "ended") {
        for (const capture of display.getTracks()) capture.stop();
        session.screen = undefined;
        await Promise.allSettled(replaceVideo(camera));
        if (failure) throw failure.reason;
        return false;
      }
      const shared = display;
      track.onended = () => {
        if (this.session === session && session.screen === shared) void this.toggleScreenShare().catch(() => {});
      };
      display = undefined;
      this.update();
      return true;
    } finally {
      if (display && session.screen === display) session.screen = undefined;
      for (const track of display?.getTracks() ?? []) track.stop();
      session.screenChanging = false;
    }
  }

  private ensurePeer(session: GroupSession, participant: Participant): Peer | undefined {
    const existing = session.peers.get(participant.memberId);
    if (existing) {
      if (existing.participant.userId !== participant.userId) return;
      existing.participant.seenAt = participant.seenAt;
      return existing;
    }
    for (const [id, peer] of session.peers) {
      if (peer.participant.userId === participant.userId) this.removePeer(session, id);
    }
    if (session.peers.size >= maxPeers) return;
    const connection = new RTCPeerConnection({
      iceServers: session.iceServers,
      ...(session.forceTurnRelay ? { iceTransportPolicy: "relay" as const } : {}),
    });
    const peer: Peer = { participant, connection, stream: new MediaStream() };
    session.peers.set(participant.memberId, peer);
    connection.ontrack = ({ track }) => {
      peer.stream.addTrack(track);
      if (track.kind === "audio") session.audio.addTrack(track);
      track.onunmute = this.update;
      track.onmute = this.update;
      track.onended = this.update;
      this.update();
    };
    connection.onconnectionstatechange = this.update;
    this.update();
    return peer;
  }

  private async attachMedia(session: GroupSession, connection: RTCPeerConnection) {
    const tracks = {
      audio: session.pendingAudioTrack ?? session.local.getAudioTracks()[0],
      video: (session.screen ?? session.local).getVideoTracks()[0],
    };
    for (const kind of ["audio", "video"] as const) {
      const transceiver = connection.getTransceivers().find((item) => item.receiver.track.kind === kind);
      if (transceiver) {
        transceiver.direction = "sendrecv";
        await transceiver.sender.replaceTrack(tracks[kind] ?? null);
      } else {
        connection.addTransceiver(tracks[kind] ?? kind, { direction: "sendrecv" });
      }
    }
  }

  private async offer(session: GroupSession, peer: Peer) {
    const { connection, participant } = peer;
    if (peer.offering || connection.localDescription || this.account >= participant.userId) return;
    peer.offering = true;
    try {
      const isStale = () => this.session !== session || connection.connectionState === "closed";
      await this.attachMedia(session, connection);
      if (isStale()) return;
      const sdp = await this.localDescription(connection, await connection.createOffer());
      if (isStale()) return;
      await this.send(session, "offer", { target: participant.memberId, sdp });
    } finally {
      peer.offering = false;
    }
  }

  private async localDescription(connection: RTCPeerConnection, description: RTCSessionDescriptionInit) {
    await connection.setLocalDescription(description);
    if (connection.iceGatheringState !== "complete") {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timeout);
          connection.removeEventListener("icegatheringstatechange", changed);
          resolve();
        };
        const changed = () => { if (connection.iceGatheringState === "complete") done(); };
        const timeout = setTimeout(done, 4500);
        connection.addEventListener("icegatheringstatechange", changed);
      });
    }
    return connection.localDescription?.sdp ?? description.sdp;
  }

  handle(event: MatrixEvent, room: Room, anotherCallActive: boolean) {
    if (event.getType() !== eventType || event.isDecryptionFailure() || !event.isEncrypted() ||
        !room.currentState.getStateEvents(EventType.RoomEncryption, "")) return;
    const id = event.getId();
    const userId = event.getSender();
    if (!id || !userId || userId === this.account || this.processed.has(id) ||
        Date.now() - event.getTs() > leaseMs || room.getMember(userId)?.membership !== "join") return;
    const { action, callId, memberId, kind, target, sdp } = event.getContent();
    if (typeof action !== "string" || typeof callId !== "string" || typeof memberId !== "string" ||
        callId.length > 64 || memberId.length > 64 || (kind !== "audio" && kind !== "video")) return;
    this.processed.add(id);
    if (this.processed.size > 1024) this.processed.delete(this.processed.values().next().value!);
    const announcement: Announcement = { roomId: room.roomId, callId, kind, expiresAt: Date.now() + leaseMs };
    const session = this.session;
    if (action === "invite" || action === "presence" || action === "join") {
      this.remember(announcement);
      if (action === "invite" && !session && !this.opening && !this.ringing && !anotherCallActive) {
        this.ringing = {
          roomId: room.roomId, callId, direction: "incoming", kind, phase: "ringing", group: true,
          peerName: room.getMember(userId)?.name || userId, participants: [userId],
          mutedAudio: false, mutedVideo: kind === "audio", screenSharing: false,
        };
        this.ringTimer = setTimeout(() => this.dismiss(), leaseMs);
      }
      this.update();
    }
    if (!session || session.announcement.callId !== callId || session.announcement.roomId !== room.roomId ||
        (target !== undefined && target !== session.memberId)) return;
    if (action === "leave") {
      if (session.peers.get(memberId)?.participant.userId === userId) this.removePeer(session, memberId);
      this.update();
      return;
    }
    const participant = { userId, memberId, seenAt: Date.now() };
    if (action === "offer" || action === "answer") {
      if (target !== session.memberId) return;
      const peer = this.ensurePeer(session, participant);
      if (peer) void this.signal(session, peer, action, sdp).catch((error) => this.reportSignalFailure(error));
    } else if (action === "join" || action === "presence" || action === "present") {
      const existing = session.peers.has(memberId);
      const peer = this.ensurePeer(session, participant);
      if (!peer || existing) return;
      const acknowledge = action === "present" ? Promise.resolve() :
        this.send(session, "present", { target: memberId });
      void acknowledge.then(() => this.offer(session, peer)).catch((error) => this.reportSignalFailure(error));
    }
  }

  private async signal(session: GroupSession, peer: Peer, action: string, sdp: unknown) {
    const { connection } = peer;
    if (typeof sdp !== "string" || sdp.length > 32_000) return;
    await connection.setRemoteDescription({ type: action === "offer" ? "offer" : "answer", sdp });
    if (this.session !== session || session.peers.get(peer.participant.memberId) !== peer) return;
    if (action === "offer") {
      await this.attachMedia(session, connection);
      if (this.session !== session || session.peers.get(peer.participant.memberId) !== peer) return;
      const answer = await this.localDescription(connection, await connection.createAnswer());
      if (this.session !== session || session.peers.get(peer.participant.memberId) !== peer) return;
      await this.send(session, "answer", { target: peer.participant.memberId, sdp: answer });
    }
  }

  private reportSignalFailure(error: unknown) {
    console.debug("Group call signaling error:", error instanceof Error ? error.name : "Unknown");
  }
}
