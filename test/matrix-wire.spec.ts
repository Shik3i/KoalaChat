import { expect, test } from "@playwright/test";
import { TooLarge } from "../src/connector";
import { checkBackupRequest, checkMatrixSend } from "../src/matrix-wire";

test("The client preserves existing key backup versions during setup", () => {
  const url = new URL("https://matrix.invalid/_matrix/client/v3/room_keys/version/42");
  expect(() => checkBackupRequest(url, "DELETE")).toThrow("Vorhandene Schlüsselsicherungen dürfen nicht gelöscht werden.");
  expect(() => checkBackupRequest(url, "GET")).not.toThrow();
});

test("Matrix transport rejects plaintext message fallback and oversized ciphertext", () => {
  const url = (type: string, room = "!example") =>
    new URL(`https://matrix.invalid/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/${type}/txn`);
  expect(() => checkMatrixSend(url("m.room.message"), "{}")).toThrow("Unverschlüsseltes Nachrichten-Event blockiert.");
  expect(() => checkMatrixSend(url("m.room.encrypted"), new Uint8Array([1]))).toThrow("Unverschlüsseltes Nachrichten-Event blockiert.");
  expect(() => checkMatrixSend(url("m.room.encrypted"), "ä".repeat(30_001))).toThrow(TooLarge);
  expect(() => checkMatrixSend(url("m.room.encrypted"), "{}")).toThrow("Ungültiges verschlüsseltes Nachrichten-Event blockiert.");
  const sealed = JSON.stringify({ algorithm: "m.megolm.v1.aes-sha2", ciphertext: "sealed" });
  expect(() => checkMatrixSend(url("m.room.encrypted"), sealed)).not.toThrow();

  const plaintextPayload = JSON.stringify({ msgtype: "m.text", body: "Hallo Klartext" });
  const allowPlaintext = (roomId: string) => roomId === "!plaintext:matrix.invalid";
  expect(() => checkMatrixSend(url("m.room.message", "!encrypted:matrix.invalid"), plaintextPayload, allowPlaintext))
    .toThrow("Unverschlüsseltes Nachrichten-Event blockiert.");
  expect(() => checkMatrixSend(url("m.room.message", "!plaintext:matrix.invalid"), plaintextPayload, allowPlaintext))
    .not.toThrow();

  const validReaction = JSON.stringify({
    "m.relates_to": { rel_type: "m.annotation", event_id: "$event123", key: "👍" },
  });
  expect(() => checkMatrixSend(url("m.reaction"), validReaction)).not.toThrow();
  expect(() => checkMatrixSend(url("m.reaction"), JSON.stringify({
    body: "spoof", "m.relates_to": { rel_type: "m.annotation", event_id: "$event123", key: "👍" },
  }))).toThrow("Ungültiges Reaktions-Event blockiert.");
  expect(() => checkMatrixSend(url("m.reaction"), JSON.stringify({
    "m.relates_to": { rel_type: "m.annotation", event_id: "", key: "👍" },
  }))).toThrow("Ungültiges Reaktions-Event blockiert.");
});
