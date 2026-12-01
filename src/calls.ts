import { EventType, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import type { ActiveCallState, AudioDeviceInfo } from "./connector";

const callTtlMs = 60_000;
const rtcMemberEventType = "org.matrix.msc3401.call.member";

type CandidateInit = { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null };

/** Manages encrypted 1:1 WebRTC calls and MatrixRTC group call membership state. */
export class MatrixCallManager {
  private state?: ActiveCallState;
  private peer?: RTCPeerConnection;
  private localStream?: MediaStream;
  private remoteStream?: MediaStream;
  private screenStream?: MediaStream;
  private cameraTrack?: MediaStreamTrack;
  private selectedAudioDeviceId?: string;
  private pendingOffer?: { sdp: string; lifetime: number };
  private pendingCandidates: CandidateInit[] = [];
  private candidateTimer?: ReturnType<typeof setTimeout>;
  private readonly handledEvents = new Set<string>();
  private readonly startedAt = Date.now();

  constructor(
    private readonly client: MatrixClient,
    private readonly account: string,
    private readonly onUpdate: () => void,
  ) {}

  activeCall(): ActiveCallState | undefined {
    return this.state ? { ...this.state, participants: [...this.state.participants] } : undefined;
  }

  streams(): { local?: MediaStream; remote?: MediaStream } {
    return { local: this.localStream, remote: this.remoteStream };
  }

  private assertEncryptedRoom(roomId: string): Room {
    const room = this.client.getRoom(roomId);
    if (!room || room.getMyMembership() !== "join") throw new Error("Raum nicht verfügbar.");
    if (!room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error("Anrufe sind nur in Ende-zu-Ende-verschlüsselten Räumen verfügbar.");
    }
    return room;
  }

  private groupParticipants(room: Room): string[] {
    const active: string[] = [];
    for (const ev of room.currentState.getStateEvents(rtcMemberEventType)) {
      const memberships = (ev.getContent()?.memberships as Array<Record<string, unknown>> | undefined) ?? [];
      const sender = ev.getSender();
      if (sender && memberships.length > 0 && !active.includes(sender)) active.push(sender);
    }
    return active;
  }

  private async fetchIceServers(): Promise<RTCIceServer[]> {
    try {
      const turn = await this.client.turnServer();
      const uris = Array.isArray(turn?.uris) ? turn.uris.filter((u): u is string => typeof u === "string" && u.length > 0) : [];
      if (!uris.length) return [];
      return [{ urls: uris, username: turn.username, credential: turn.password }];
    } catch {
      return [];
    }
  }

  private async createPeer(roomId: string, callId: string): Promise<RTCPeerConnection> {
    const iceServers = await this.fetchIceServers();
    const pc = new RTCPeerConnection({ iceServers });
    this.remoteStream = new MediaStream();
    pc.ontrack = (event) => {
      if (!this.remoteStream) this.remoteStream = new MediaStream();
      for (const track of event.streams?.[0]?.getTracks() ?? [event.track]) {
        if (!this.remoteStream.getTracks().includes(track)) this.remoteStream.addTrack(track);
      }
      this.onUpdate();
    };
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      this.pendingCandidates.push({
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
      });
      if (!this.candidateTimer) {
        this.candidateTimer = setTimeout(() => {
          this.candidateTimer = undefined;
          void this.flushCandidates(roomId, callId);
        }, 80);
      }
    };
    pc.onconnectionstatechange = () => {
      if (!this.state || this.state.callId !== callId) return;
      if (pc.connectionState === "connected") {
        this.state.phase = "connected";
        this.onUpdate();
      } else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.cleanup("Verbindung beendet");
      }
    };
    return pc;
  }

  private async flushCandidates(roomId: string, callId: string) {
    if (!this.pendingCandidates.length || !this.state || this.state.callId !== callId) return;
    const candidates = this.pendingCandidates.splice(0, this.pendingCandidates.length);
    await this.sendCallEvent(roomId, "m.call.candidates", { call_id: callId, party_id: "koala", version: 1, candidates }).catch(() => {});
  }

  private async sendCallEvent(roomId: string, type: string, content: Record<string, unknown>) {
    const room = this.assertEncryptedRoom(roomId);
    this.client.getCrypto()?.prepareToEncrypt(room);
    await this.client.sendEvent(roomId, type as never, content as never);
  }

  private async publishGroupMembership(roomId: string, callId: string | undefined) {
    const room = this.client.getRoom(roomId);
    if (!room || room.getInvitedAndJoinedMemberCount() <= 2) return;
    const memberships = callId
      ? [{ call_id: callId, scope: "m.room", application: "m.call", device_id: this.client.getDeviceId() ?? "koala" }]
      : [];
    await this.client.sendStateEvent(roomId, rtcMemberEventType as never, { memberships } as never, `_${this.account}_${callId ?? "left"}`).catch(() => {});
  }

  private async acquireMedia(video: boolean): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Audio-/Videoaufnahme wird nicht unterstützt.");
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: this.selectedAudioDeviceId ? { deviceId: { exact: this.selectedAudioDeviceId } } : true,
        video,
      });
    } catch {
      throw new Error("Kamera- oder Mikrofonzugriff wurde verweigert.");
    }
  }

  async startCall(roomId: string, kind: "audio" | "video"): Promise<void> {
    if (this.state && this.state.phase !== "ended") throw new Error("Es läuft bereits ein Anruf.");
    const room = this.assertEncryptedRoom(roomId);
    const callId = crypto.randomUUID();
    const stream = await this.acquireMedia(kind === "video");
    this.localStream = stream;
    this.cameraTrack = stream.getVideoTracks()[0];
    this.state = {
      roomId,
      callId,
      direction: "outgoing",
      kind,
      phase: "ringing",
      mutedAudio: false,
      mutedVideo: kind !== "video",
      screenSharing: false,
      participants: Array.from(new Set([this.account, ...this.groupParticipants(room)])),
    };
    this.onUpdate();
    try {
      const pc = await this.createPeer(roomId, callId);
      this.peer = pc;
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.publishGroupMembership(roomId, callId);
      await this.sendCallEvent(roomId, "m.call.invite", {
        call_id: callId,
        party_id: "koala",
        version: 1,
        lifetime: callTtlMs,
        offer: { type: offer.type, sdp: offer.sdp ?? "" },
      });
    } catch (error) {
      this.cleanup(error instanceof Error ? error.message : "Anruf fehlgeschlagen.");
      throw error;
    }
  }

  async acceptCall(): Promise<void> {
    if (!this.state || this.state.direction !== "incoming" || this.state.phase !== "ringing" || !this.pendingOffer) {
      return;
    }
    const { roomId, callId, kind } = this.state;
    const room = this.assertEncryptedRoom(roomId);
    const stream = await this.acquireMedia(kind === "video");
    this.localStream = stream;
    this.cameraTrack = stream.getVideoTracks()[0];
    this.state.phase = "connecting";
    this.state.participants = Array.from(new Set([...this.state.participants, this.account, ...this.groupParticipants(room)]));
    this.onUpdate();
    try {
      const pc = await this.createPeer(roomId, callId);
      this.peer = pc;
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      await pc.setRemoteDescription({ type: "offer", sdp: this.pendingOffer.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.pendingOffer = undefined;
      await this.publishGroupMembership(roomId, callId);
      await this.sendCallEvent(roomId, "m.call.answer", {
        call_id: callId,
        party_id: "koala",
        version: 1,
        answer: { type: answer.type, sdp: answer.sdp ?? "" },
      });
      await this.flushCandidates(roomId, callId);
    } catch (error) {
      this.cleanup(error instanceof Error ? error.message : "Anruf konnte nicht angenommen werden.");
      throw error;
    }
  }

  async rejectCall(): Promise<void> {
    if (!this.state) return;
    const { roomId, callId } = this.state;
    await this.sendCallEvent(roomId, "m.call.reject", { call_id: callId, party_id: "koala", version: 1 }).catch(() => {});
    this.cleanup();
  }

  async hangupCall(): Promise<void> {
    if (!this.state) return;
    const { roomId, callId } = this.state;
    await this.publishGroupMembership(roomId, undefined);
    await this.sendCallEvent(roomId, "m.call.hangup", {
      call_id: callId,
      party_id: "koala",
      version: 1,
      reason: "user_hangup",
    }).catch(() => {});
    this.cleanup();
  }

  async toggleAudio(): Promise<boolean> {
    if (!this.state || !this.localStream) return false;
    this.state.mutedAudio = !this.state.mutedAudio;
    for (const track of this.localStream.getAudioTracks()) track.enabled = !this.state.mutedAudio;
    this.onUpdate();
    return this.state.mutedAudio;
  }

  async toggleVideo(): Promise<boolean> {
    if (!this.state || !this.localStream) return false;
    this.state.mutedVideo = !this.state.mutedVideo;
    for (const track of this.localStream.getVideoTracks()) track.enabled = !this.state.mutedVideo;
    this.onUpdate();
    return this.state.mutedVideo;
  }

  async toggleScreenShare(): Promise<boolean> {
    if (!this.state || !this.peer) return false;
    if (this.state.screenSharing) {
      for (const track of this.screenStream?.getTracks() ?? []) track.stop();
      this.screenStream = undefined;
      this.state.screenSharing = false;
      const sender = this.peer.getSenders().find((s) => s.track?.kind === "video");
      if (sender && this.cameraTrack) await sender.replaceTrack(this.cameraTrack).catch(() => {});
      this.onUpdate();
      return false;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Bildschirmfreigabe wird nicht unterstützt.");
    const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const screenTrack = display.getVideoTracks()[0];
    if (!screenTrack) {
      for (const t of display.getTracks()) t.stop();
      return false;
    }
    this.screenStream = display;
    this.state.screenSharing = true;
    const sender = this.peer.getSenders().find((s) => s.track?.kind === "video");
    if (sender) await sender.replaceTrack(screenTrack);
    else if (this.localStream) this.peer.addTrack(screenTrack, this.localStream);
    screenTrack.onended = () => {
      if (this.state?.screenSharing) void this.toggleScreenShare();
    };
    this.onUpdate();
    return true;
  }

  async listAudioInputs(): Promise<AudioDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    return devices
      .filter((d) => d.kind === "audioinput")
      .map((d, idx) => ({ deviceId: d.deviceId, label: d.label || `Mikrofon ${idx + 1}` }));
  }

  async selectAudioInput(deviceId: string): Promise<void> {
    this.selectedAudioDeviceId = deviceId || undefined;
    if (!this.state || !this.peer || !deviceId || !navigator.mediaDevices?.getUserMedia) return;
    const replacement = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: deviceId } } });
    const nextTrack = replacement.getAudioTracks()[0];
    if (!nextTrack) return;
    nextTrack.enabled = !this.state.mutedAudio;
    const oldTrack = this.localStream?.getAudioTracks()[0];
    if (oldTrack && this.localStream) {
      this.localStream.removeTrack(oldTrack);
      oldTrack.stop();
    }
    this.localStream?.addTrack(nextTrack);
    const sender = this.peer.getSenders().find((s) => s.track?.kind === "audio");
    if (sender) await sender.replaceTrack(nextTrack);
  }

  handleEvent(event: MatrixEvent, room?: Room) {
    const evId = event.getId();
    const type = event.getType();
    if (!evId || !type.startsWith("m.call.") && type !== rtcMemberEventType) return;
    if (type === rtcMemberEventType && room && this.state?.roomId === room.roomId) {
      this.state.participants = Array.from(new Set([this.account, ...this.groupParticipants(room)]));
      this.onUpdate();
      return;
    }
    if (this.handledEvents.has(evId) || event.isDecryptionFailure() || event.getSender() === this.account) return;
    const roomId = event.getRoomId();
    if (!roomId) return;
    const resolvedRoom = room ?? this.client.getRoom(roomId);
    if (!resolvedRoom?.currentState.getStateEvents(EventType.RoomEncryption, "")) return;
    if (event.getTs() < this.startedAt - callTtlMs) return;
    const content = (event.getContent() ?? {}) as Record<string, unknown>;
    const callId = typeof content.call_id === "string" ? content.call_id : "";
    if (!callId) return;
    this.handledEvents.add(evId);

    if (type === "m.call.invite") {
      if (this.state && this.state.phase !== "ended") return;
      const offer = content.offer as { sdp?: string } | undefined;
      if (!offer?.sdp) return;
      const lifetime = typeof content.lifetime === "number" ? content.lifetime : callTtlMs;
      if (Date.now() - event.getTs() > lifetime) return;
      const hasVideo = /\nm=video\b/u.test(offer.sdp);
      this.pendingOffer = { sdp: offer.sdp, lifetime };
      const sender = event.getSender() ?? "";
      this.state = {
        roomId,
        callId,
        direction: "incoming",
        kind: hasVideo ? "video" : "audio",
        phase: "ringing",
        peerName: resolvedRoom.getMember(sender)?.name || sender,
        mutedAudio: false,
        mutedVideo: !hasVideo,
        screenSharing: false,
        participants: Array.from(new Set([sender, ...this.groupParticipants(resolvedRoom)])),
      };
      this.onUpdate();
      return;
    }

    if (!this.state || this.state.callId !== callId) return;
    if (type === "m.call.answer") {
      const answer = content.answer as { sdp?: string } | undefined;
      if (answer?.sdp && this.peer && this.peer.signalingState === "have-local-offer") {
        this.state.phase = "connecting";
        void this.peer.setRemoteDescription({ type: "answer", sdp: answer.sdp }).then(() => {
          if (this.state?.callId === callId) {
            this.state.phase = "connected";
            this.onUpdate();
          }
        }).catch(() => {});
      }
    } else if (type === "m.call.candidates") {
      const candidates = Array.isArray(content.candidates) ? content.candidates as CandidateInit[] : [];
      if (this.peer?.remoteDescription) {
        for (const c of candidates) void this.peer.addIceCandidate(c).catch(() => {});
      }
    } else if (type === "m.call.reject" || type === "m.call.hangup") {
      this.cleanup();
    }
  }

  stop() {
    this.cleanup();
  }

  private cleanup(error?: string) {
    if (this.candidateTimer) {
      clearTimeout(this.candidateTimer);
      this.candidateTimer = undefined;
    }
    this.pendingCandidates = [];
    this.pendingOffer = undefined;
    for (const track of this.localStream?.getTracks() ?? []) track.stop();
    for (const track of this.screenStream?.getTracks() ?? []) track.stop();
    for (const track of this.remoteStream?.getTracks() ?? []) track.stop();
    this.localStream = undefined;
    this.screenStream = undefined;
    this.remoteStream = undefined;
    this.cameraTrack = undefined;
    try { this.peer?.close(); } catch {}
    this.peer = undefined;
    this.state = error ? { ...(this.state ?? {
      roomId: "", callId: "", direction: "outgoing", kind: "audio",
      phase: "ended", mutedAudio: false, mutedVideo: false, screenSharing: false, participants: [],
    }), phase: "ended", error } : undefined;
    this.onUpdate();
    if (error) {
      setTimeout(() => {
        if (this.state?.phase === "ended" && this.state.error === error) {
          this.state = undefined;
          this.onUpdate();
        }
      }, 4000);
    }
  }
}
