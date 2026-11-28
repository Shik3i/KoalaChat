import { EventType, RelationType, type MatrixEvent } from "matrix-js-sdk";

export function replacementContent(edit: MatrixEvent): Record<string, unknown> | undefined {
  const value = edit.getOriginalContent()["m.new_content"];
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.body !== "string" || typeof value.msgtype !== "string") return;
  return value as Record<string, unknown>;
}

export function latestReplacement(original: MatrixEvent, related: MatrixEvent[]): MatrixEvent | undefined {
  const bundled = original.replacingEvent();
  const candidates = bundled ? [...related, bundled] : related;
  let latest: MatrixEvent | undefined;
  for (const event of candidates) {
    if (!event.getId() || event.getSender() !== original.getSender() || event.getType() !== EventType.RoomMessage ||
        (event.getRoomId() && event.getRoomId() !== original.getRoomId()) ||
        (original.isEncrypted() && !event.isEncrypted()) || event.status || event.isState() || event.isRedacted() ||
        event.isDecryptionFailure() || !event.isRelation(RelationType.Replace) ||
        event.relationEventId !== original.getId() || !replacementContent(event)) continue;
    if (!latest || event.getTs() > latest.getTs() ||
        (event.getTs() === latest.getTs() && event.getId()! > latest.getId()!)) latest = event;
  }
  return latest;
}
