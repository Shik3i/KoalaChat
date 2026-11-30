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
  if (eventType === "m.reaction") {
    if (typeof body !== "string") throw new Error("Ungültiges Reaktions-Event blockiert.");
    if (encoder.encode(body).byteLength > 4_096) throw new TooLarge();
    let content: Record<string, unknown>;
    try { content = JSON.parse(body) as Record<string, unknown>; }
    catch { throw new Error("Ungültiges Reaktions-Event blockiert."); }
    const keys = content && typeof content === "object" && !Array.isArray(content) ? Object.keys(content) : [];
    const rel = keys.length === 1 && keys[0] === "m.relates_to" && content["m.relates_to"] &&
      typeof content["m.relates_to"] === "object" && !Array.isArray(content["m.relates_to"])
      ? content["m.relates_to"] as Record<string, unknown> : null;
    const relKeys = rel ? Object.keys(rel).sort() : [];
    if (!rel || relKeys.length !== 3 || relKeys[0] !== "event_id" || relKeys[1] !== "key" || relKeys[2] !== "rel_type" ||
        rel.rel_type !== "m.annotation" || typeof rel.event_id !== "string" || !rel.event_id || rel.event_id.length > 256 ||
        typeof rel.key !== "string" || !rel.key || rel.key.length > 64) {
      throw new Error("Ungültiges Reaktions-Event blockiert.");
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
