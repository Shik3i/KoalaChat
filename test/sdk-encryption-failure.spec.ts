import { expect, test } from "@playwright/test";
import { createClient, EventStatus, EventType, MatrixEvent, Room } from "matrix-js-sdk";
import type { Logger } from "matrix-js-sdk/lib/logger.js";
import { MatrixConnector, type Session } from "../src/matrix";
import type { Operation } from "../src/connector";

const quiet = () => {};
const logger: Logger = { trace: quiet, debug: quiet, info: quiet, warn: quiet, error: quiet, getChild: () => logger };

test("The connector retains a failed SDK encryption operation for retry without contacting the homeserver", async () => {
  const session: Session = {
    baseUrl: "https://matrix.invalid", userId: "@alice:matrix.invalid", deviceId: "AliceDevice",
    accessToken: "test-token", storagePassword: "test-storage-secret",
  };
  const requests: string[] = [];
  const client = createClient({ ...session, logger, fetchFn: async (input) => {
    requests.push(String(input));
    throw new Error("Unexpected Matrix transport");
  } });
  const room = new Room("!crypto:matrix.invalid", client, session.userId);
  room.updateMyMembership("join");
  room.currentState.setStateEvents([new MatrixEvent({
    event_id: "$encryption", room_id: room.roomId, sender: session.userId, state_key: "",
    type: EventType.RoomEncryption, content: { algorithm: "m.megolm.v1.aes-sha2" },
  })]);
  client.store.storeRoom(room);
  let attempts = 0;
  // Replace only the encryption backend. Send, local echo and resend are the actual SDK.
  Object.assign(client, { cryptoBackend: {
    isEncryptionEnabledInRoom: async () => true,
    encryptEvent: async () => { attempts++; throw new Error("Forced SDK encryption failure"); },
  } });
  const connector: MatrixConnector = Reflect.construct(MatrixConnector, [client, session]);
  Object.assign(connector, { synced: true });
  const operation: Operation = { id: "same-transaction", room: room.roomId, text: "Draft", markdown: false, asFile: false };
  const checkpoint = async () => {};

  await expect(connector.send(operation, checkpoint)).rejects.toThrow("Forced SDK encryption failure");
  const failed = room.getEventForTxnId(operation.id);
  expect(failed?.status).toBe(EventStatus.NOT_SENT);
  await expect(connector.send(operation, checkpoint)).rejects.toThrow("Forced SDK encryption failure");
  expect(attempts).toBe(2);
  expect(requests).toEqual([]);
  expect(room.getEventForTxnId(operation.id)).toBe(failed);
  expect(failed?.status).toBe(EventStatus.NOT_SENT);
  expect(operation.text).toBe("Draft");
});
