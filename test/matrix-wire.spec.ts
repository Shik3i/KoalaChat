import { expect, test } from "@playwright/test";
import { TooLarge } from "../src/connector";
import { checkBackupRequest, checkMatrixSend } from "../src/matrix-wire";

test("The client preserves existing key backup versions during setup", () => {
  const url = new URL("https://matrix.invalid/_matrix/client/v3/room_keys/version/42");
  expect(() => checkBackupRequest(url, "DELETE")).toThrow("Vorhandene Schlüsselsicherungen dürfen nicht gelöscht werden.");
  expect(() => checkBackupRequest(url, "GET")).not.toThrow();
});

test("Matrix transport rejects plaintext message fallback and oversized ciphertext", () => {
  const url = (type: string) => new URL("https://matrix.invalid/_matrix/client/v3/rooms/!example/send/" + type + "/txn");
  expect(() => checkMatrixSend(url("m.room.message"), "{}")).toThrow("Unverschlüsseltes Nachrichten-Event blockiert.");
  expect(() => checkMatrixSend(url("m.room.encrypted"), new Uint8Array([1]))).toThrow("Unverschlüsseltes Nachrichten-Event blockiert.");
  expect(() => checkMatrixSend(url("m.room.encrypted"), "ä".repeat(30_001))).toThrow(TooLarge);
  expect(() => checkMatrixSend(url("m.room.encrypted"), "{}")).toThrow("Ungültiges verschlüsseltes Nachrichten-Event blockiert.");
  const sealed = JSON.stringify({ algorithm: "m.megolm.v1.aes-sha2", ciphertext: "sealed" });
  expect(() => checkMatrixSend(url("m.room.encrypted"), sealed)).not.toThrow();
});
