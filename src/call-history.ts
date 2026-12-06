import type { ActiveCallState } from "./connector";

export type CallOutcome = "answered" | "missed" | "declined" | "unanswered";

export type CallLogEntry = {
  id: string;
  roomId: string;
  peer: string;
  direction: "incoming" | "outgoing";
  kind: "audio" | "video";
  group: boolean;
  startedAt: number;
  durationMs: number;
  outcome: CallOutcome;
};

const limit = 200;

type Track = { entry: Omit<CallLogEntry, "durationMs" | "outcome">; connectedAt?: number; declined?: boolean };

/** Watches the active call and turns every finished one into a log entry; nothing leaves the device. */
export function createCallTracker(add: (entry: CallLogEntry) => void) {
  const tracks = new Map<string, Track>();
  const finish = (id: string, track: Track, now: number) => {
    tracks.delete(id);
    const outcome: CallOutcome = track.connectedAt ? "answered"
      : track.entry.direction === "outgoing" ? "unanswered"
      : track.declined ? "declined" : "missed";
    add({ ...track.entry, durationMs: track.connectedAt ? Math.max(0, now - track.connectedAt) : 0, outcome });
  };
  return {
    update(call: ActiveCallState | undefined, roomName: (roomId: string) => string, now = Date.now()) {
      if (!call) {
        for (const [id, track] of [...tracks]) finish(id, track, now);
        return;
      }
      let track = tracks.get(call.callId);
      if (!track) {
        track = { entry: {
          id: call.callId, roomId: call.roomId, peer: call.peerName || roomName(call.roomId), direction: call.direction,
          kind: call.kind, group: Boolean(call.group), startedAt: now,
        } };
        // Answering a MatrixRTC call starts a new session in the same room: it is the same call, still incoming.
        for (const [id, older] of tracks) {
          if (older.entry.roomId !== call.roomId || older.connectedAt) continue;
          track.entry.direction = older.entry.direction;
          track.entry.startedAt = older.entry.startedAt;
          track.declined = older.declined;
          tracks.delete(id);
        }
        tracks.set(call.callId, track);
      }
      if (call.phase === "connected" && !track.connectedAt) track.connectedAt = now;
      if (call.phase === "ended") finish(call.callId, track, now);
    },
    /** The person pressed "decline" on an incoming call. */
    declined(callId: string | undefined) {
      const track = callId ? tracks.get(callId) : undefined;
      if (track) track.declined = true;
    },
  };
}

export function appendCall(log: CallLogEntry[] | undefined, entry: CallLogEntry): CallLogEntry[] {
  const rest = (log ?? []).filter((item) => item.id !== entry.id);
  return [entry, ...rest].slice(0, limit);
}

export function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
