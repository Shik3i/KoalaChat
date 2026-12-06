/**
 * Pasted pictures often arrive without a type ("" or application/octet-stream). The first bytes tell
 * what they are; without this they went out as plain files and showed no preview.
 */
export function sniffImageType(bytes: Uint8Array): string | undefined {
  const at = (index: number, ...values: number[]) => values.every((value, offset) => bytes[index + offset] === value);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return undefined;
}

/** The declared type when it is a usable one, otherwise what the bytes say, otherwise the fallback. */
export function resolveMime(declared: string, bytes: Uint8Array, fallback = "application/octet-stream"): string {
  const type = declared.split(";")[0].trim().toLowerCase();
  if (type && type !== "application/octet-stream" && type !== "image/jpg" && type !== "image/x-png") return type;
  if (type === "image/jpg") return "image/jpeg";
  if (type === "image/x-png") return "image/png";
  return sniffImageType(bytes) ?? fallback;
}
