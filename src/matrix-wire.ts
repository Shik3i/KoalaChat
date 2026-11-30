import { TooLarge } from "./connector";

const encoder = new TextEncoder();

export function checkBackupRequest(url: URL, method: string) {
  if (method.toUpperCase() === "DELETE" && /\/_matrix\/client\/[^/]+\/room_keys\/version(?:\/|$)/.test(url.pathname)) {
    throw new Error("Vorhandene Schlüsselsicherungen dürfen nicht gelöscht werden.");
  }
}

export function checkMatrixSend(url: URL, body: BodyInit | null | undefined, allowPlaintextRoom?: (roomId: string) => boolean) {
  const send = /\/_matrix\/client\/[^/]+\/rooms\/([^/]+)\/send\/([^/]+)\//.exec(url.pathname);
  if (!send) return;
  const roomId = decodeURIComponent(send[1]);
  const eventType = send[2];
  if (eventType === "m.room.message" && allowPlaintextRoom?.(roomId)) {
    if (typeof body !== "string") throw new Error("Unverschlüsseltes Nachrichten-Event blockiert.");
    if (encoder.encode(body).byteLength > 60_000) throw new TooLarge();
    const content = JSON.parse(body);
    if (!content || typeof content.msgtype !== "string" || typeof content.body !== "string") {
      throw new Error("Ungültiges Nachrichten-Event blockiert.");
    }
    return;
  }
  if (eventType !== "m.room.encrypted" || typeof body !== "string") {
    throw new Error("Unverschlüsseltes Nachrichten-Event blockiert.");
  }
  if (encoder.encode(body).byteLength > 60_000) throw new TooLarge();
  const content = JSON.parse(body);
  if (content?.algorithm !== "m.megolm.v1.aes-sha2" || typeof content.ciphertext !== "string" || !content.ciphertext) {
    throw new Error("Ungültiges verschlüsseltes Nachrichten-Event blockiert.");
  }
}
