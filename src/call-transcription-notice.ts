/** F-46: which participants of a call announced that they transcribe it. Pure, so it runs in tests. */
import type { ActiveCallState } from "./connector";

/** Field of an `m.notice` that tells KoalaChat peers a participant transcribes the call; other clients show the notice. */
export const transcriptionField = "im.koalachat.call.transcription";
/** Field of an `m.notice` that tells KoalaChat peers a participant records call audio locally. */
export const recordingField = "im.koalachat.call.recording";

export type TranscriptionNotice = { active: boolean; ts: number; callId: string };

/** True when an event content is KoalaChat's call transcription or audio recording status notice (`m.notice`). */
export function isTranscriptionNoticeContent(content: Record<string, unknown> | undefined): boolean {
  if (content?.msgtype !== "m.notice") return false;
  for (const field of [transcriptionField, recordingField]) {
    const marker = content[field];
    if (marker && typeof marker === "object" && typeof (marker as { call_id?: unknown }).call_id === "string" &&
        (marker as { call_id: string }).call_id) return true;
  }
  return false;
}

/** How far a notice's server time may lie before the LiveKit join time of its sender (clock skew). */
const joinSkewMs = 30_000;

/**
 * F-46: who transcribes this very call. A notice counts only for the call id it names. MatrixRTC calls of a room
 * share one id, so there a notice also needs its sender in the call and must be younger than the sender's join:
 * a start from an earlier call never lights the badge of the next one.
 */
export function transcribersOf(call: Pick<ActiveCallState, "callId" | "rtc" | "participants" | "joinedAt">,
  notices: Map<string, TranscriptionNotice> | undefined): string[] {
  if (!notices) return [];
  return [...notices].filter(([sender, notice]) => {
    if (!notice.active || notice.callId !== call.callId) return false;
    if (!call.rtc) return true;
    if (!call.participants.includes(sender)) return false;
    const joined = call.joinedAt?.[sender];
    return joined === undefined || notice.ts >= joined - joinSkewMs;
  }).map(([sender]) => sender);
}

/** Keeps the newest notice per sender; a late or doubled event changes nothing. True when it changed. */
export function noteTranscriptionNotice(room: Map<string, TranscriptionNotice>, sender: string, notice: TranscriptionNotice): boolean {
  const previous = room.get(sender);
  if (previous && (previous.ts > notice.ts || (previous.ts === notice.ts && previous.callId === notice.callId &&
      previous.active === notice.active))) return false;
  room.set(sender, notice);
  return true;
}
