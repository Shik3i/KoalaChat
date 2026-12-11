import { expect, test } from "@playwright/test";
import { createClient, EventType, MatrixEvent, Room } from "matrix-js-sdk";
import type { Logger } from "matrix-js-sdk/lib/logger.js";
import { MatrixConnector, type Session } from "../src/matrix";

const quiet = () => {};
const logger: Logger = { trace: quiet, debug: quiet, info: quiet, warn: quiet, error: quiet, getChild: () => logger };

test("a new message in a room with 5,000 members reuses the member list (P-05)", async () => {
  const session: Session = {
    baseUrl: "https://matrix.invalid", userId: "@me:matrix.invalid", deviceId: "DEV",
    accessToken: "test-token", storagePassword: "test-storage-secret",
  };
  const client = createClient({ ...session, logger, fetchFn: async () => { throw new Error("No network in this test"); } });
  const room = new Room("!large:matrix.invalid", client, session.userId);
  room.updateMyMembership("join");
  const state = (type: string, stateKey: string, content: Record<string, unknown>, sender = session.userId) =>
    new MatrixEvent({ event_id: `$${type}-${stateKey}`, room_id: room.roomId, sender, state_key: stateKey, type, content, origin_server_ts: 1 });
  room.currentState.setStateEvents([
    state(EventType.RoomCreate, "", { creator: session.userId, room_version: "10" }),
    state(EventType.RoomPowerLevels, "", { users: { [session.userId]: 100 }, users_default: 0 }),
    state(EventType.RoomMember, session.userId, { membership: "join", displayname: "Me" }),
    ...Array.from({ length: 5000 }, (_, index) =>
      state(EventType.RoomMember, `@member${index}:matrix.invalid`, { membership: "join", displayname: `Member ${index}` }, `@member${index}:matrix.invalid`)),
  ]);
  client.store.storeRoom(room);
  const connector: MatrixConnector = Reflect.construct(MatrixConnector, [client, session, new Set<string>(), () => {}]);
  Object.assign(connector, { synced: true });
  const snapshots = (connector as unknown as { roomSnapshots: Map<string, unknown> }).roomSnapshots;
  const memberLists = (connector as unknown as { memberLists: Map<string, unknown> }).memberLists;

  const first = connector.conversations().find((item) => item.id === room.roomId)!;
  expect(first.members).toHaveLength(5001);
  expect(first.members![0].userId).toBe(session.userId);

  // What a timeline event does: the snapshot is dropped, the member list stays.
  const timings: number[] = [];
  for (let index = 0; index < 20; index++) {
    room.addLiveEvents([new MatrixEvent({
      event_id: `$message-${index}`, room_id: room.roomId, sender: "@member1:matrix.invalid", type: EventType.RoomMessage,
      content: { msgtype: "m.text", body: `Message ${index}` }, origin_server_ts: 1000 + index,
    })], { addToState: false });
    snapshots.delete(room.roomId);
    const start = performance.now();
    const next = connector.conversations().find((item) => item.id === room.roomId)!;
    timings.push(performance.now() - start);
    expect(next.members).toBe(first.members);
  }
  timings.sort((a, b) => a - b);
  console.log(`Snapshot rebuild with 5,000 members: median ${timings[10].toFixed(2)} ms, max ${timings.at(-1)!.toFixed(2)} ms`);
  expect(timings[10]).toBeLessThan(25);

  // A membership change (what RoomStateEvent.Members does) rebuilds it.
  memberLists.delete(room.roomId);
  snapshots.delete(room.roomId);
  const start = performance.now();
  const rebuilt = connector.conversations().find((item) => item.id === room.roomId)!;
  console.log(`Snapshot rebuild including the member list (as before 0.7.0 on every event): ${(performance.now() - start).toFixed(2)} ms`);
  expect(rebuilt.members).not.toBe(first.members);
  expect(rebuilt.members).toHaveLength(5001);
});
