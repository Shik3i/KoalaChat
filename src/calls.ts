import { EventStatus, EventType, MatrixError, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import type { ActiveCallState, AudioDeviceInfo } from "./connector";
import { noteTranscriptionNotice, recordingField, transcribersOf, transcriptionField, type TranscriptionNotice } from "./call-transcription-notice";
import { t } from "./i18n";
import { defaultPreferences, type Preferences } from "./preferences";
import { GroupCallManager } from "./group-calls";
import { RtcCallManager, type RtcTokenFetcher } from "./rtc-calls";
import { webRtcReady } from "./webrtc-warmup";
import { withCallTimeout } from "./call-timeout";
import { captureScreen } from "./screen-share";
import { gateMicrophone, gainMicrophone, setMicInputGain, setNoiseGateThreshold } from "./noise-gate";
import { statEntries, type StatsSource } from "./call-stats";

const callTtlMs = 60_000;
const screenEventType = "im.koalachat.call.screen";
export { transcriptionField };

type CandidateInit = { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null };

/** Manages encrypted 1:1 calls and dispatches KoalaChat group calls. */
export class MatrixCallManager {
  private state?: ActiveCallState;
  private mediaRequest?: object;
  private screenRequest?: object;
  private peer?: RTCPeerConnection;
  /** Connection state of the peer when the call ended, for the stats panel's last view. */
  private endedPeerState?: RTCPeerConnectionState;
  private localStream?: MediaStream;
  private remoteStream?: MediaStream;
  private screenStream?: MediaStream;
  private cameraTrack?: MediaStreamTrack;
  private selectedAudioDeviceId?: string;
  private audioChange?: Promise<void>;
  private pendingAudioTrack?: MediaStreamTrack;
  private devicePreferences = defaultPreferences;
  private pendingOffer?: { sdp: string; lifetime: number };
  private publishedDescription?: string;
  private pendingCandidates: CandidateInit[] = [];
  private remoteCandidates: CandidateInit[] = [];
  private candidateTimer?: ReturnType<typeof setTimeout>;
  private candidateFlush?: Promise<void>;
  private candidateRetry?: number;
  private ringTimer?: ReturnType<typeof setTimeout>;
  private readonly endedIncoming = new Map<string, number>();
  private readonly earlyCandidates = new Map<string, CandidateInit[]>();
  private readonly handledEvents = new Set<string>();
  /** Latest transcription notice per room and sender. */
  private readonly transcribers = new Map<string, Map<string, TranscriptionNotice>>();
  private readonly recorders = new Map<string, Map<string, TranscriptionNotice>>();
  private readonly startedAt = Date.now();
  private readonly group: GroupCallManager;
  private readonly rtc: RtcCallManager;
  private startingCall = false;

  constructor(
    private readonly client: MatrixClient,
    private readonly account: string,
    private readonly onUpdate: () => void,
    rtcToken?: RtcTokenFetcher,
    rtcWellKnown?: () => Promise<{ type: "livekit"; livekit_service_url: string }[]>,
  ) {
    this.group = new GroupCallManager(client, account, onUpdate,
      (video) => this.acquireMediaWithTimeout(video), (constraints) => this.captureMicrophone(constraints),
      () => this.fetchIceServers(), () => this.devicePreferences.forceTurnRelay);
    this.rtc = new RtcCallManager(client, account, onUpdate, (video) => this.acquireMediaWithTimeout(video),
      (constraints) => this.captureMicrophone(constraints), rtcToken, rtcWellKnown);
  }

  activeCall(): ActiveCallState | undefined {
    const call = this.rtc.activeCall() ?? this.group.activeCall() ??
      (this.state ? { ...this.state, participants: [...this.state.participants] } : undefined);
    if (!call || call.phase === "ended") return call;
    const transcribedBy = transcribersOf(call, this.transcribers.get(call.roomId));
    const recordedBy = transcribersOf(call, this.recorders.get(call.roomId));
    return (transcribedBy.length || recordedBy.length)
      ? { ...call, ...(transcribedBy.length ? { transcribedBy } : {}), ...(recordedBy.length ? { recordedBy } : {}) }
      : call;
  }

  transcriptionMicrophones() { return this.rtc.transcriptionMicrophones(); }

  voiceTracks(includeMuted = false) {
    if (this.rtc.activeCall()) return this.rtc.voiceTracks(includeMuted);
    if (this.group.activeCall()) return this.group.voiceTracks();
    if (this.peer?.connectionState !== "connected") return [];
    return [
      ...(this.localStream?.getAudioTracks() ?? []).slice(0, 1).map((track) => ({ id: "self", track })),
      ...(this.remoteStream?.getAudioTracks() ?? []).slice(0, 1).map((track) => ({ id: "direct", track })),
    ];
  }

  /** F-46: tells the room that this device transcribes the running call (or stopped doing so). */
  async announceTranscription(roomId: string, callId: string, active: boolean, body: string): Promise<void> {
    await this.sendCallEvent(roomId, EventType.RoomMessage, {
      msgtype: "m.notice", body,
      [transcriptionField]: { version: 1, call_id: callId, active },
    });
  }

  /** Tells the room that this device records call audio locally (or stopped doing so). */
  async announceRecording(roomId: string, callId: string, active: boolean, body: string): Promise<void> {
    await this.sendCallEvent(roomId, EventType.RoomMessage, {
      msgtype: "m.notice", body,
      [recordingField]: { version: 1, call_id: callId, active },
    });
  }

  private noteNoticeField(map: Map<string, Map<string, TranscriptionNotice>>, field: string, event: MatrixEvent, roomId: string) {
    const content = event.getContent() as Record<string, unknown> | undefined;
    const marker = content?.[field] as { call_id?: unknown; active?: unknown } | undefined;
    if (!marker || typeof marker !== "object" || typeof marker.call_id !== "string" || !marker.call_id) return;
    const sender = event.getSender();
    if (!sender || sender === this.account || !event.isEncrypted() || event.isDecryptionFailure()) return;
    const room = map.get(roomId) ?? new Map<string, TranscriptionNotice>();
    map.set(roomId, room);
    if (!noteTranscriptionNotice(room, sender, { active: marker.active === true, ts: event.getTs(), callId: marker.call_id.slice(0, 255) })) return;
    if (map.size > 64) map.delete(map.keys().next().value!);
    this.onUpdate();
  }

  private noteTranscription(event: MatrixEvent, roomId: string) {
    this.noteNoticeField(this.transcribers, transcriptionField, event, roomId);
    this.noteNoticeField(this.recorders, recordingField, event, roomId);
  }

  streams(): {
    local?: MediaStream;
    localScreen?: MediaStream;
    remote?: MediaStream;
    remoteScreen?: MediaStream;
    remoteCameraActive?: boolean;
    remoteMicMuted?: boolean;
    group: { id: string; userId: string; stream: MediaStream; screenStream?: MediaStream; cameraActive?: boolean; micMuted?: boolean }[];
  } {
    if (this.rtc.activeCall()) return this.rtc.streams();
    return this.group.activeCall()
      ? this.group.streams()
      : { local: this.localStream, localScreen: this.screenStream, remote: this.remoteStream, remoteScreen: undefined, group: [] };
  }

  callServer() { return this.rtc.callServer(); }

  /** The setup step a call is waiting on, for the diagnostics export. */
  setupStep(): string | undefined {
    return this.rtc.setupStep() ?? (this.group.isOpening() ? "group" : this.mediaRequest ? "media" : undefined);
  }

  /** Privacy-safe snapshot of the latest failed MatrixRTC join, if any. */
  lastRtcFailure() {
    return this.rtc.lastFailure();
  }

  /** F-52: raw WebRTC statistics of every connection of the running call; only polled while the panel is open. */
  async stats(): Promise<StatsSource[]> {
    if (this.rtc.activeCall()) return this.rtc.stats();
    if (this.group.activeCall()) return this.group.stats();
    const state = this.state;
    if (!state) return [];
    const userId = state.participants.find((id) => id !== this.account);
    const peer = this.peer;
    if (!peer) return [{ id: "direct", userId, connectionState: state.phase === "ended" ? this.endedPeerState ?? "closed" : undefined }];
    const report = await peer.getStats().catch(() => undefined);
    return [{
      id: "direct", userId, connectionState: peer.connectionState, iceConnectionState: peer.iceConnectionState,
      entries: report ? statEntries(report) : undefined,
    }];
  }

  groupAvailable(roomId: string): boolean {
    return this.rtc.available(roomId) || this.group.available(roomId);
  }

  async joinGroup(roomId: string, kind: "audio" | "video"): Promise<void> {
    if (this.startingCall) return;
    if (this.mediaRequest || this.group.isOpening() || this.rtc.isOpening() || (this.state && this.state.phase !== "ended")) {
      throw new Error(t("calls.alreadyActive"));
    }
    this.startingCall = true;
    let useRtc: boolean;
    try {
      // MatrixRTC (Element Call, Element X) when a call runs there or our server has an SFU.
      useRtc = await this.rtc.usable(roomId);
    } finally {
      this.startingCall = false;
    }
    if (useRtc) {
      this.group.dismiss();
      await this.rtc.join(roomId, kind);
      return;
    }
    await this.group.join(roomId, kind);
  }

  private assertEncryptedRoom(roomId: string): Room {
    const room = this.client.getRoom(roomId);
    if (!room || room.getMyMembership() !== "join") throw new Error(t("calls.roomUnavailable"));
    if (!room.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      throw new Error(t("calls.encryptedOnly"));
    }
    return room;
  }

  private async fetchIceServers(): Promise<RTCIceServer[]> {
    try {
      const turn = await withCallTimeout("turn", this.client.turnServer(), 10_000);
      const uris = Array.isArray(turn?.uris) ? turn.uris.filter((u): u is string => typeof u === "string" && u.length > 0) : [];
      if (!uris.length) return [];
      return [{ urls: uris, username: turn.username, credential: turn.password }];
    } catch {
      return [];
    }
  }

  private async createPeer(roomId: string, callId: string): Promise<RTCPeerConnection> {
    const [iceServers] = await Promise.all([this.fetchIceServers(), webRtcReady()]);
    const pc = new RTCPeerConnection({
      iceServers,
      ...(this.devicePreferences.forceTurnRelay ? { iceTransportPolicy: "relay" as const } : {}),
    });
    pc.ontrack = (event) => {
      if (this.peer !== pc) return;
      if (!this.remoteStream) this.remoteStream = new MediaStream();
      for (const track of event.streams?.[0]?.getTracks() ?? [event.track]) {
        if (!this.remoteStream.getTracks().includes(track)) this.remoteStream.addTrack(track);
      }
      event.track.onunmute = this.onUpdate;
      event.track.onmute = this.onUpdate;
      this.onUpdate();
    };
    pc.onicecandidate = (event) => {
      if (this.peer !== pc || !event.candidate) return;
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
      if (this.peer !== pc || !this.state || this.state.roomId !== roomId || this.state.callId !== callId) return;
      if (pc.connectionState === "connected") {
        this.state.phase = "connected";
        this.onUpdate();
      } else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.cleanup(t("calls.connectionEnded"));
      } else {
        this.onUpdate();
      }
    };
    return pc;
  }

  private async flushCandidates(roomId: string, callId: string) {
    if (!this.pendingCandidates.length || !this.state || this.state.callId !== callId) return;
    if (this.publishedDescription !== callId || this.candidateFlush) return;
    const candidates = this.pendingCandidates.splice(0, this.pendingCandidates.length);
    const isCurrent = () => this.state?.callId === callId && this.publishedDescription === callId;
    const flush = this.sendCallEvent(roomId, "m.call.candidates",
      { call_id: callId, party_id: "koala", version: 1, candidates }, isCurrent)
      .then(() => { if (isCurrent()) this.candidateRetry = 0; }, () => {
        // Dropped candidates leave ICE without a route; requeue them while this call is still current.
        if (!isCurrent()) return;
        this.pendingCandidates = candidates.concat(this.pendingCandidates).slice(0, 256);
        this.candidateRetry = (this.candidateRetry ?? 0) + 1;
      });
    this.candidateFlush = flush;
    try { await flush; }
    finally { if (this.candidateFlush === flush) this.candidateFlush = undefined; }
    if (this.pendingCandidates.length && isCurrent() && !this.candidateTimer && (this.candidateRetry ?? 0) <= 5) {
      const delay = this.candidateRetry ? Math.min(1000 * 2 ** (this.candidateRetry - 1), 8000) : 80;
      this.candidateTimer = setTimeout(() => {
        this.candidateTimer = undefined;
        void this.flushCandidates(roomId, callId);
      }, delay);
    }
  }

  private async sendCallEvent(roomId: string, type: string, content: Record<string, unknown>, isCurrent?: () => boolean) {
    const room = this.assertEncryptedRoom(roomId);
    this.client.getCrypto()?.prepareToEncrypt(room);
    let pending: MatrixEvent | undefined;
    // Homeservers rate-limit room events (Synapse defaults to a burst of 10 and 0.2/s).
    // Call signalling must survive that budget instead of failing the second call in a row.
    const deadline = Date.now() + 30_000;
    for (let attempt = 0; ; attempt++) {
      try {
        if (pending) await this.client.resendEvent(pending, room);
        else await this.client.sendEvent(roomId, type as never, content as never);
        return;
      } catch (error) {
        pending = error instanceof MatrixError ? error.event : undefined;
        if (pending && error instanceof MatrixError && error.isRateLimitError() && attempt < 6) {
          let delay = 1000;
          try { delay = error.getRetryAfterMs() ?? delay; } catch {}
          delay = Math.min(Math.max(delay, 500), 10_000);
          if (Date.now() + delay <= deadline) {
            await new Promise<void>((resolve) => setTimeout(resolve, delay));
            if (!isCurrent || isCurrent()) continue;
          }
        }
        if (pending?.status === EventStatus.NOT_SENT) this.client.cancelPendingEvent(pending);
        throw error;
      }
    }
  }

  private async acquireMedia(video: boolean): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(t("calls.mediaUnsupported"));
    }
    try {
      return await this.captureMicrophone(this.audioInputConstraints(), video && this.devicePreferences.callCamera
        ? { deviceId: { exact: this.devicePreferences.callCamera } } : video);
    } catch (error) {
      const denied = error instanceof DOMException &&
        (error.name === "NotAllowedError" || error.name === "PermissionDeniedError" || error.name === "SecurityError");
      if (!denied && (this.selectedAudioDeviceId || (video && this.devicePreferences.callCamera))) {
        // Auto-recover when a saved/virtual audio or camera device fails (e.g. disconnected or stalled on macOS).
        return this.captureMicrophone(this.audioInputConstraints(false), video)
          .catch(() => { throw new Error(t("calls.permissionDenied")); });
      }
      throw new Error(t("calls.permissionDenied"));
    }
  }

  /** Every microphone of a call comes from here, at the start and after a change of device. */
  private readonly captureMicrophone = async (audio: MediaTrackConstraints, video: boolean | MediaTrackConstraints = false) => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio, video });
    const { callNoiseGate, callNoiseGateThreshold, callInputGain } = this.devicePreferences;
    if (callNoiseGate) return gateMicrophone(stream, callNoiseGateThreshold, undefined, callInputGain);
    return gainMicrophone(stream, callInputGain);
  };

  /** Applies changed microphone settings (device and processing) to the running call with at most one re-acquire. */
  async updateAudioProcessing(preferences: Preferences): Promise<void> {
    const previous = this.devicePreferences;
    this.devicePreferences = preferences;
    setNoiseGateThreshold(preferences.callNoiseGateThreshold);
    setMicInputGain(preferences.callInputGain);
    const deviceChanged = preferences.callAudioInput !== previous.callAudioInput;
    const gainEdge = (previous.callInputGain === 100) !== (preferences.callInputGain === 100);
    if (deviceChanged || (!preferences.callNoiseGate && gainEdge) || (["callNoiseGate", "callNoiseSuppression", "callEchoCancellation", "callAutomaticGain"] as const)
      .some((key) => previous[key] !== preferences[key])) {
      await this.selectAudioInput(deviceChanged ? preferences.callAudioInput : (this.selectedAudioDeviceId ?? ""));
    }
  }

  private audioInputConstraints(useSelected = true): MediaTrackConstraints {
    return {
      deviceId: useSelected && this.selectedAudioDeviceId ? { exact: this.selectedAudioDeviceId } : undefined,
      echoCancellation: this.devicePreferences.callEchoCancellation,
      noiseSuppression: this.devicePreferences.callNoiseSuppression,
      autoGainControl: this.devicePreferences.callAutomaticGain,
    };
  }

  private async setRemoteDescription(peer: RTCPeerConnection, description: RTCSessionDescriptionInit) {
    await peer.setRemoteDescription(description);
    if (this.peer !== peer) return;
    for (const candidate of this.remoteCandidates.splice(0)) {
      await peer.addIceCandidate(candidate).catch(() => {});
    }
  }

  configureDevices(preferences: Preferences): void {
    this.devicePreferences = preferences;
    this.selectedAudioDeviceId = preferences.callAudioInput || undefined;
  }

  private async acquireMediaWithTimeout(video: boolean): Promise<MediaStream> {
    let timedOut = false;
    const mediaPromise = this.acquireMedia(video).then((stream) => {
      if (timedOut) {
        for (const track of stream.getTracks()) track.stop();
      }
      return stream;
    });
    return withCallTimeout("media", mediaPromise, 20_000, t("calls.mediaTimeout"))
      .catch((error: unknown) => { timedOut = true; throw error; });
  }

  private async acquireCallMedia(video: boolean): Promise<MediaStream | undefined> {
    // A second click while the first request is still pending is ignored; the answer button waits meanwhile.
    if (this.mediaRequest) return undefined;
    const request = {};
    this.mediaRequest = request;
    try {
      // A system permission prompt that never gets an answer must not leave the buttons dead.
      const stream = await this.acquireMediaWithTimeout(video);
      if (this.mediaRequest === request) return stream;
      for (const track of stream.getTracks()) track.stop();
    } catch (error) {
      if (this.mediaRequest === request) throw error;
    } finally {
      if (this.mediaRequest === request) this.mediaRequest = undefined;
    }
  }

  async startCall(roomId: string, kind: "audio" | "video"): Promise<void> {
    if (this.startingCall) return;
    const active = this.activeCall();
    if (this.mediaRequest || this.group.isOpening() || this.rtc.isOpening() || (active && active.phase !== "ended")) {
      throw new Error(t("calls.alreadyActive"));
    }
    this.assertEncryptedRoom(roomId);
    this.startingCall = true;
    let useRtc: boolean;
    try {
      useRtc = await this.rtc.usable(roomId);
    } finally {
      this.startingCall = false;
    }
    if (useRtc) {
      await this.rtc.join(roomId, kind, { ring: !this.rtc.available(roomId) });
      return;
    }
    const callId = crypto.randomUUID();
    const stream = await this.acquireCallMedia(kind === "video");
    if (!stream) return;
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
      participants: [this.account],
    };
    const call = this.state;
    this.onUpdate();
    try {
      const pc = await this.createPeer(roomId, callId);
      if (this.state !== call) { pc.close(); return; }
      this.peer = pc;
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      if (kind === "audio") pc.addTransceiver("video", { direction: "sendrecv" });
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (this.state !== call) return;
      await this.sendCallEvent(roomId, "m.call.invite", {
        call_id: callId,
        party_id: "koala",
        version: 1,
        lifetime: callTtlMs,
        "im.koalachat.call.kind": kind,
        offer: { type: offer.type, sdp: offer.sdp ?? "" },
      }, () => this.state === call);
      if (this.state === call) {
        this.publishedDescription = callId;
        await this.flushCandidates(roomId, callId);
      }
    } catch (error) {
      if (this.state !== call) return;
      this.cleanup(error instanceof Error ? error.message : t("calls.callFailed"));
      throw error;
    }
  }

  async acceptCall(): Promise<void> {
    const rtcCall = this.rtc.activeCall();
    if (rtcCall?.phase === "ringing" && rtcCall.direction === "incoming") {
      await this.rtc.join(rtcCall.roomId, rtcCall.kind);
      return;
    }
    const groupCall = this.group.activeCall();
    if (groupCall?.phase === "ringing") {
      await this.joinGroup(groupCall.roomId, groupCall.kind);
      return;
    }
    if (!this.state || this.state.direction !== "incoming" || this.state.phase !== "ringing" || !this.pendingOffer) {
      return;
    }
    const ringingCall = this.state;
    const offer = this.pendingOffer;
    const { roomId, callId, kind } = ringingCall;
    this.assertEncryptedRoom(roomId);
    const stream = await this.acquireCallMedia(kind === "video");
    if (!stream) return;
    if (this.state !== ringingCall) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.localStream = stream;
    this.cameraTrack = stream.getVideoTracks()[0];
    clearTimeout(this.ringTimer);
    this.ringTimer = undefined;
    this.state.phase = "connecting";
    this.state.participants = [...this.state.participants, this.account];
    const call = this.state;
    this.onUpdate();
    try {
      const pc = await this.createPeer(roomId, callId);
      if (this.state !== call) { pc.close(); return; }
      this.peer = pc;
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      await this.setRemoteDescription(pc, { type: "offer", sdp: offer.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (this.state !== call) return;
      this.pendingOffer = undefined;
      await this.sendCallEvent(roomId, "m.call.answer", {
        call_id: callId,
        party_id: "koala",
        version: 1,
        answer: { type: answer.type, sdp: answer.sdp ?? "" },
      }, () => this.state === call);
      if (this.state === call) {
        this.publishedDescription = callId;
        await this.flushCandidates(roomId, callId);
      }
    } catch (error) {
      if (this.state !== call) return;
      this.cleanup(error instanceof Error ? error.message : t("calls.acceptFailed"));
      throw error;
    }
  }

  async rejectCall(): Promise<void> {
    this.mediaRequest = undefined;
    const rtcCall = this.rtc.activeCall();
    if (rtcCall?.direction === "incoming" && rtcCall.phase === "ringing") { this.rtc.dismiss(); return; }
    if (this.group.activeCall()) { this.group.dismiss(); return; }
    if (!this.state) { this.mediaRequest = undefined; return; }
    const { roomId, callId } = this.state;
    this.cleanup();
    await this.sendCallEvent(roomId, "m.call.reject", { call_id: callId, party_id: "koala", version: 1 }).catch(() => {});
  }

  async hangupCall(): Promise<void> {
    const rtcCall = this.rtc.activeCall();
    if (rtcCall?.direction === "incoming" && rtcCall.phase === "ringing") this.rtc.dismiss();
    await this.rtc.leave();
    this.group.leave();
    if (!this.state) { this.mediaRequest = undefined; return; }
    const { roomId, callId } = this.state;
    this.cleanup();
    await this.sendCallEvent(roomId, "m.call.hangup", {
      call_id: callId,
      party_id: "koala",
      version: 1,
      reason: "user_hangup",
    }).catch(() => {});
  }

  async toggleAudio(): Promise<boolean> {
    if (this.rtc.activeCall()) return this.rtc.toggleAudio();
    if (this.group.activeCall()) return this.group.toggleAudio();
    if (!this.state || !this.localStream) return false;
    this.state.mutedAudio = !this.state.mutedAudio;
    for (const track of this.localStream.getAudioTracks()) track.enabled = !this.state.mutedAudio;
    if (this.pendingAudioTrack) this.pendingAudioTrack.enabled = !this.state.mutedAudio;
    this.onUpdate();
    return this.state.mutedAudio;
  }

  async toggleVideo(): Promise<boolean> {
    if (this.rtc.activeCall()) return this.rtc.toggleVideo();
    if (this.group.activeCall()) return this.group.toggleVideo();
    if (!this.state || !this.localStream) return false;
    this.state.mutedVideo = !this.state.mutedVideo;
    for (const track of this.localStream.getVideoTracks()) track.enabled = !this.state.mutedVideo;
    this.onUpdate();
    return this.state.mutedVideo;
  }

  async toggleScreenShare(): Promise<boolean> {
    if (this.rtc.activeCall()) return this.rtc.toggleScreenShare();
    if (this.group.activeCall()) return this.group.toggleScreenShare();
    const call = this.state;
    const peer = this.peer;
    if (!call || !peer || this.screenRequest) return false;
    const sender = peer.getTransceivers().find((item) => item.receiver.track.kind === "video")?.sender;
    if (!sender) return false;
    const request = {};
    this.screenRequest = request;
    let display: MediaStream | undefined;
    try {
      if (call.screenSharing) {
        for (const track of this.screenStream?.getTracks() ?? []) track.stop();
        this.screenStream = undefined;
        call.screenSharing = false;
        this.onUpdate();
        await sender.replaceTrack(this.cameraTrack ?? null);
        void this.sendCallEvent(call.roomId, screenEventType, { call_id: call.callId, sharing: false }).catch(() => {});
        return false;
      }
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error(t("calls.screenShareUnsupported"));
      display = await captureScreen(true);
      const screenTrack = display.getVideoTracks()[0];
      if (!screenTrack || this.screenRequest !== request) return false;
      this.screenStream = display;
      await sender.replaceTrack(screenTrack);
      if (this.screenRequest !== request) return false;
      if (screenTrack.readyState === "ended") {
        await sender.replaceTrack(this.cameraTrack ?? null);
        return false;
      }
      const shared = display;
      screenTrack.onended = () => {
        if (this.screenStream === shared) void this.toggleScreenShare().catch(() => {});
      };
      call.screenSharing = true;
      display = undefined;
      this.onUpdate();
      void this.sendCallEvent(call.roomId, screenEventType, { call_id: call.callId, sharing: true }).catch(() => {});
      return true;
    } finally {
      if (display && this.screenStream === display) this.screenStream = undefined;
      for (const track of display?.getTracks() ?? []) track.stop();
      if (this.screenRequest === request) this.screenRequest = undefined;
    }
  }

  async listAudioInputs(): Promise<AudioDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    return devices
      .filter((d) => d.kind === "audioinput")
      .map((d, idx) => ({ deviceId: d.deviceId, label: d.label || t("calls.fallbackMic", { index: idx + 1 }) }));
  }

  async selectAudioInput(deviceId: string): Promise<void> {
    this.selectedAudioDeviceId = deviceId || undefined;
    if (this.rtc.activeCall()) return this.rtc.selectAudioInput(this.audioInputConstraints());
    if (this.group.activeCall()) return this.group.selectAudioInput(this.audioInputConstraints());
    const state = this.state;
    const peer = this.peer;
    const local = this.localStream;
    if (!state || !peer || !local) return;
    const constraints = this.audioInputConstraints();
    const previousChange = this.audioChange;
    const change = (async () => {
      await previousChange?.catch(() => {});
      if (this.state !== state || this.selectedAudioDeviceId !== (deviceId || undefined)) return;
      const sender = peer.getSenders().find((item) => item.track?.kind === "audio");
      if (!sender) return;
      const replacement = await this.captureMicrophone(constraints);
      const next = replacement.getAudioTracks()[0];
      if (!next || this.state !== state || this.selectedAudioDeviceId !== (deviceId || undefined)) {
        for (const track of replacement.getTracks()) track.stop();
        if (!next && this.state === state) throw new Error(t("calls.permissionDenied"));
        return;
      }
      this.pendingAudioTrack = next;
      next.enabled = !state.mutedAudio;
      const previous = sender.track;
      try {
        await sender.replaceTrack(next);
        if (this.state !== state) return;
        next.enabled = !state.mutedAudio;
        if (previous) { local.removeTrack(previous); previous.stop(); }
        local.addTrack(next);
      } finally {
        if (this.pendingAudioTrack === next) this.pendingAudioTrack = undefined;
        if (!local.getTracks().includes(next)) next.stop();
      }
    })();
    this.audioChange = change;
    try { await change; }
    finally { if (this.audioChange === change) this.audioChange = undefined; }
  }

  handleEvent(event: MatrixEvent, room?: Room) {
    const evId = event.getId();
    const type = event.getType();
    const roomId = event.getRoomId();
    const resolvedRoom = room ?? (roomId ? this.client.getRoom(roomId) : undefined);
    if (resolvedRoom) this.group.handle(event, resolvedRoom, Boolean(this.state && this.state.phase !== "ended"));
    if (resolvedRoom) this.rtc.handle(event, resolvedRoom, Boolean((this.state && this.state.phase !== "ended") || this.group.activeCall()));
    if (type === EventType.RoomMessage && roomId && resolvedRoom?.currentState.getStateEvents(EventType.RoomEncryption, "")) {
      this.noteTranscription(event, roomId);
      return;
    }
    if (!evId || (!type.startsWith("m.call.") && type !== screenEventType)) return;
    if (this.handledEvents.has(evId) || event.isDecryptionFailure() || event.getSender() === this.account) return;
    if (!roomId) return;
    if (!resolvedRoom?.currentState.getStateEvents(EventType.RoomEncryption, "")) return;
    if (!event.isEncrypted()) return;
    if (event.getTs() < this.startedAt - callTtlMs) return;
    const content = (event.getContent() ?? {}) as Record<string, unknown>;
    const callId = typeof content.call_id === "string" ? content.call_id : "";
    if (!callId) return;
    const sender = event.getSender() ?? "";
    const endKey = JSON.stringify([roomId, callId, sender]);
    if (type === "m.call.hangup") {
      this.endedIncoming.set(endKey, event.getTs());
      this.earlyCandidates.delete(endKey);
      if (this.endedIncoming.size > 256) this.endedIncoming.delete(this.endedIncoming.keys().next().value!);
    }
    this.handledEvents.add(evId);
    if (this.handledEvents.size > 4096) this.handledEvents.delete(this.handledEvents.values().next().value!);

    if (type === "m.call.invite") {
      const active = this.activeCall();
      if (this.mediaRequest || (active && active.phase !== "ended")) return;
      const offer = content.offer as { sdp?: string } | undefined;
      if (!offer?.sdp) return;
      const lifetime = typeof content.lifetime === "number" && Number.isFinite(content.lifetime)
        ? Math.min(content.lifetime, callTtlMs) : callTtlMs;
      const remaining = Math.min(lifetime, event.getTs() + lifetime - Date.now());
      if (remaining <= 0 || (this.endedIncoming.get(endKey) ?? -Infinity) >= event.getTs()) return;
      const hasVideo = content["im.koalachat.call.kind"] === "video" ||
        (content["im.koalachat.call.kind"] !== "audio" && /\nm=video\b/u.test(offer.sdp));
      this.pendingOffer = { sdp: offer.sdp, lifetime };
      this.remoteCandidates = this.earlyCandidates.get(endKey) ?? [];
      this.earlyCandidates.delete(endKey);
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
        participants: [sender],
      };
      const ringing = this.state;
      this.ringTimer = setTimeout(() => {
        if (this.state === ringing && ringing.phase === "ringing") this.cleanup();
      }, remaining);
      this.onUpdate();
      return;
    }

    if (!this.state || this.state.roomId !== roomId || this.state.callId !== callId) {
      if (type === "m.call.candidates" && Array.isArray(content.candidates) &&
          event.getTs() + callTtlMs > Date.now() && !this.endedIncoming.has(endKey)) {
        const buffered = this.earlyCandidates.get(endKey) ?? [];
        this.earlyCandidates.set(endKey, buffered.concat(content.candidates.slice(0, 64 - buffered.length) as CandidateInit[]));
        if (this.earlyCandidates.size > 16) this.earlyCandidates.delete(this.earlyCandidates.keys().next().value!);
      }
      return;
    }
    if (this.state.direction === "incoming" && !this.state.participants.includes(sender)) return;
    if (type === "m.call.answer") {
      const answer = content.answer as { sdp?: string } | undefined;
      if (answer?.sdp && this.peer && this.peer.signalingState === "have-local-offer") {
        const answering = this.state;
        this.state.phase = "connecting";
        this.onUpdate();
        void this.setRemoteDescription(this.peer, { type: "answer", sdp: answer.sdp }).then(() => {
          if (this.state !== answering || answering.direction !== "outgoing") return;
          answering.participants = [this.account, sender];
          answering.peerName = this.client.getRoom(roomId)?.getMember(sender)?.name || sender;
          this.onUpdate();
        }).catch(() => {
          if (this.state?.callId === callId) this.cleanup(t("calls.connectionEnded"));
        });
      }
    } else if (type === "m.call.candidates") {
      const candidates = Array.isArray(content.candidates) ? content.candidates.slice(0, 256) as CandidateInit[] : [];
      if (this.peer?.remoteDescription) {
        for (const c of candidates) void this.peer.addIceCandidate(c).catch(() => {});
      } else {
        this.remoteCandidates.push(...candidates.slice(0, Math.max(0, 256 - this.remoteCandidates.length)));
      }
    } else if (type === "m.call.reject" || type === "m.call.hangup") {
      this.cleanup();
    } else if (type === screenEventType) {
      this.state.remoteScreenSharing = content.sharing === true;
      this.onUpdate();
    }
  }

  stop() {
    this.rtc.stop();
    this.group.leave();
    this.earlyCandidates.clear();
    this.cleanup();
  }

  private cleanup(error?: string) {
    clearTimeout(this.ringTimer);
    this.ringTimer = undefined;
    this.mediaRequest = undefined;
    this.screenRequest = undefined;
    this.audioChange = undefined;
    this.pendingAudioTrack?.stop();
    this.pendingAudioTrack = undefined;
    if (this.candidateTimer) {
      clearTimeout(this.candidateTimer);
      this.candidateTimer = undefined;
    }
    this.pendingCandidates = [];
    this.candidateFlush = undefined;
    this.candidateRetry = undefined;
    this.publishedDescription = undefined;
    this.remoteCandidates = [];
    this.pendingOffer = undefined;
    for (const track of this.localStream?.getTracks() ?? []) track.stop();
    for (const track of this.screenStream?.getTracks() ?? []) track.stop();
    for (const track of this.remoteStream?.getTracks() ?? []) track.stop();
    this.localStream = undefined;
    this.screenStream = undefined;
    this.remoteStream = undefined;
    this.cameraTrack = undefined;
    const peer = this.peer;
    this.peer = undefined;
    this.endedPeerState = peer?.connectionState;
    try { peer?.close(); } catch {}
    this.state = error ? { ...(this.state ?? {
      roomId: "", callId: "", direction: "outgoing", kind: "audio",
      phase: "ended", mutedAudio: false, mutedVideo: false, screenSharing: false, participants: [],
    }), phase: "ended", error } : undefined;
    this.onUpdate();
    if (error) {
      const endedCall = this.state;
      setTimeout(() => {
        if (this.state === endedCall) {
          this.state = undefined;
          this.onUpdate();
        }
      }, 4000);
    }
  }
}
