import { expect, test } from "@playwright/test";
import { EventType, MatrixEvent, MsgType, RelationType } from "matrix-js-sdk";
import { latestReplacement } from "../src/matrix-edits.js";

const sender = "@alice:lab";
const room = "!room:lab";

function event(id: string, content: object, origin = 0, author = sender, roomId = room): MatrixEvent {
  return new MatrixEvent({
    type: EventType.RoomMessage, event_id: id, room_id: roomId, sender: author,
    origin_server_ts: origin, content,
  });
}

function replacement(body: string) {
  return {
    msgtype: MsgType.Text, body: "* " + body,
    "m.new_content": { msgtype: MsgType.Text, body },
    "m.relates_to": { rel_type: RelationType.Replace, event_id: "$original" },
  };
}

test("Matrix edits ignore invalid replacements and use event IDs to break timestamp ties", () => {
  const original = event("$original", { msgtype: MsgType.Text, body: "Original" });
  const first = event("$a", replacement("First"), 10);
  const latest = event("$b", replacement("Latest"), 10);
  const foreign = event("$foreign", replacement("Different sender"), 20, "@bob:lab");
  const crossRoom = event("$crossRoom", replacement("Different room"), 30, sender, "!other:lab");
  const malformed = event("$malformed", { ...replacement("Broken"), "m.new_content": {} }, 40);
  expect(latestReplacement(original, [latest, first, foreign, crossRoom, malformed])).toBe(latest);
});
