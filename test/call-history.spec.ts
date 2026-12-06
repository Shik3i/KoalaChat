import { expect, test } from "@playwright/test";
import { appendCall, createCallTracker, formatDuration, type CallLogEntry } from "../src/call-history";
import type { ActiveCallState } from "../src/connector";

const call = (over: Partial<ActiveCallState>): ActiveCallState => ({
  roomId: "!r:x", callId: "c1", direction: "incoming", kind: "audio", phase: "ringing",
  mutedAudio: false, mutedVideo: false, screenSharing: false, participants: [], ...over,
});

test("finished calls are logged with their outcome and length", () => {
  const log: CallLogEntry[] = [];
  const tracker = createCallTracker((entry) => log.push(entry));
  const name = () => "Justus";
  // Answered: 90 s connected.
  tracker.update(call({}), name, 0);
  tracker.update(call({ phase: "connected" }), name, 10_000);
  tracker.update(undefined, name, 100_000);
  // Missed: nobody picked up.
  tracker.update(call({ callId: "c2" }), name, 200_000);
  tracker.update(call({ callId: "c2", phase: "ended" }), name, 230_000);
  // Declined by the person.
  tracker.update(call({ callId: "c3" }), name, 300_000);
  tracker.declined("c3");
  tracker.update(undefined, name, 301_000);
  // Outgoing and never answered.
  tracker.update(call({ callId: "c4", direction: "outgoing", phase: "ringing" }), name, 400_000);
  tracker.update(undefined, name, 440_000);
  expect(log.map((entry) => [entry.id, entry.outcome, entry.durationMs])).toEqual([
    ["c1", "answered", 90_000], ["c2", "missed", 0], ["c3", "declined", 0], ["c4", "unanswered", 0],
  ]);
  expect(log[0].peer).toBe("Justus");
});

test("the log keeps the newest 200 entries without duplicates", () => {
  let log: CallLogEntry[] | undefined;
  for (let i = 0; i < 205; i++) {
    log = appendCall(log, { id: "c" + i, roomId: "r", peer: "p", direction: "incoming", kind: "audio", group: false, startedAt: i, durationMs: 0, outcome: "missed" });
  }
  log = appendCall(log, { ...log![0] });
  expect(log).toHaveLength(200);
  expect(log[0].id).toBe("c204");
  expect(formatDuration(3_725_000)).toBe("1:02:05");
  expect(formatDuration(65_000)).toBe("1:05");
});
