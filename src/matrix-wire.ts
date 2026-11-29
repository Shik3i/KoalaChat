import { TooLarge } from "./connector";

const encoder = new TextEncoder();

export function checkMatrixSend(url: URL, body: BodyInit | null | undefined) {
  const send = /\/_matrix\/client\/[^/]+\/rooms\/[^/]+\/send\/([^/]+)\//.exec(url.pathname);
  if (!send) return;
  if (send[1] !== "m.room.encrypted" || typeof body !== "string") {
    throw new Error("Unverschlüsseltes Nachrichten-Event blockiert.");
  }
  if (encoder.encode(body).byteLength > 60_000) throw new TooLarge();
  const content = JSON.parse(body);
  if (content?.algorithm !== "m.megolm.v1.aes-sha2" || typeof content.ciphertext !== "string" || !content.ciphertext) {
    throw new Error("Ungültiges verschlüsseltes Nachrichten-Event blockiert.");
  }
}
