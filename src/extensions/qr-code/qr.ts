import { checkQrDimensions, checkQrImage, qrFileLimit } from "../../qr-image-size";

/**
 * QR helpers without any UI, so they can be unit-tested and reused. Generation uses `qrcode`, reading
 * uses `jsqr`; both were already part of KoalaChat for device verification and run fully locally.
 */

/** Longest text we put into a code. Byte mode at error correction "M" holds 2,331 bytes; stay well below. */
export const qrMaxBytes = 1_800;

const linkPattern = /\b(?:https?:\/\/|matrix:)[^\s<>"']+|\bmailto:[^\s<>"']+/iu;

/** What a message turns into: its first link if it has one, otherwise its text. */
export function qrPayloadFor(body: string): string {
  const link = linkPattern.exec(body)?.[0]?.replace(/[),.;:!?]+$/u, "");
  return (link ?? body).trim();
}

export function qrFits(text: string): boolean {
  return text.length > 0 && new TextEncoder().encode(text).byteLength <= qrMaxBytes;
}

/** Draws the code dark-on-white with a quiet zone, so phones read it in light and dark themes alike. */
export async function drawQrCode(canvas: HTMLCanvasElement, text: string): Promise<void> {
  const { toCanvas } = await import("qrcode");
  await toCanvas(canvas, text, { errorCorrectionLevel: "M", margin: 4, scale: 8, color: { dark: "#000000", light: "#ffffff" } });
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (!blob) reject(new Error("PNG export failed"));
    else void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
  }, "image/png"));
}

export type QrReading = {
  /** Decoded text; for binary codes (Matrix verification) the raw bytes are in `bytes`. */
  text: string;
  bytes: Uint8Array;
  kind: "link" | "matrix-verification" | "text";
};

export function classifyQr(text: string, bytes: Uint8Array): QrReading["kind"] {
  // Matrix verification codes are binary and start with the ASCII prefix "MATRIX" (spec: QR code format).
  if (bytes.length >= 6 && String.fromCharCode(...bytes.subarray(0, 6)) === "MATRIX") return "matrix-verification";
  return /^(?:https?:\/\/|matrix:|mailto:)\S+$/iu.test(text.trim()) ? "link" : "text";
}

/**
 * Reads the first QR code in an image. Returns undefined when there is none; throws for images that are
 * too large or not PNG/JPEG/WebP (same limits as device verification).
 */
export async function readQrCode(image: Blob): Promise<QrReading | undefined> {
  if (image.size > qrFileLimit) throw new RangeError("image too large");
  checkQrImage(new DataView(await image.arrayBuffer()));
  const bitmap = await createImageBitmap(image);
  try {
    checkQrDimensions(bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const { default: jsQR } = await import("jsqr");
    const result = jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: "attemptBoth" });
    if (!result || (!result.data && !result.binaryData.length)) return undefined;
    const bytes = new Uint8Array(result.binaryData);
    return { text: result.data, bytes, kind: classifyQr(result.data, bytes) };
  } finally {
    bitmap.close();
  }
}

export const readableImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
