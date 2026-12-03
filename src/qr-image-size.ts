import { t } from "./i18n";

export const qrFileLimit = 4 * 1024 * 1024;
const qrPixelLimit = 4_194_304;
const qrEdgeLimit = 4096;
const imagePixelLimit = 36_000_000;
const imageEdgeLimit = 12_000;

export function checkQrDimensions(width: number, height: number) {
  if (!width || !height || width > qrEdgeLimit || height > qrEdgeLimit || width * height > qrPixelLimit) {
    throw new Error(t("verification.qrTooLarge"));
  }
}

function jpegSize(bytes: DataView): [number, number] | undefined {
  let markerStart = 2;
  while (markerStart + 3 < bytes.byteLength && bytes.getUint8(markerStart++) === 0xff) {
    while (markerStart < bytes.byteLength && bytes.getUint8(markerStart) === 0xff) markerStart++;
    if (markerStart + 3 > bytes.byteLength) break;
    const marker = bytes.getUint8(markerStart++);
    if (marker === 0xd9 || marker === 0xda) break;
    const length = bytes.getUint16(markerStart);
    if (length < 2 || markerStart + length > bytes.byteLength) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 7) {
      return [bytes.getUint16(markerStart + 5), bytes.getUint16(markerStart + 3)];
    }
    markerStart += length;
  }
}

function webpSize(bytes: DataView): [number, number] | undefined {
  const chunkType = bytes.getUint32(12);
  if (chunkType === 0x56503858 && !(bytes.getUint8(20) & 0x02)) {
    const length = (index: number) => 1 + bytes.getUint8(index) + bytes.getUint16(index + 1, true) * 256;
    return [length(24), length(27)];
  }
  if (chunkType === 0x5650384c && bytes.getUint8(20) === 0x2f) {
    const packed = bytes.getUint32(21, true);
    return [1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff)];
  }
  if (chunkType === 0x56503820 && bytes.getUint8(23) === 0x9d && bytes.getUint16(24) === 0x012a) {
    return [bytes.getUint16(26, true) & 0x3fff, bytes.getUint16(28, true) & 0x3fff];
  }
}

function gifSize(bytes: DataView): [number, number] | undefined {
  if (bytes.byteLength < 10) return;
  const sig = bytes.getUint32(0);
  const ver = bytes.getUint16(4);
  if (sig === 0x47494638 && (ver === 0x3761 || ver === 0x3961)) {
    return [bytes.getUint16(6, true), bytes.getUint16(8, true)];
  }
}

export function parseImageDimensions(bytes: DataView): [number, number] | undefined {
  if (bytes.byteLength >= 24 && bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a &&
      bytes.getUint32(8) === 13 && bytes.getUint32(12) === 0x49484452) {
    return [bytes.getUint32(16), bytes.getUint32(20)];
  }
  if (bytes.byteLength >= 4 && bytes.getUint16(0) === 0xffd8) {
    return jpegSize(bytes);
  }
  if (bytes.byteLength >= 30 && bytes.getUint32(0) === 0x52494646 && bytes.getUint32(8) === 0x57454250) {
    return webpSize(bytes);
  }
  return gifSize(bytes);
}

/** Reject decompression-bomb or malformed image headers before passing bytes to image decoders. */
export function checkImageDimensions(bytes: Uint8Array, maxEdge = imageEdgeLimit, maxPixels = imagePixelLimit): [number, number] {
  const size = parseImageDimensions(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  if (!size) throw new Error(t("errors.invalidImageFormat"));
  const [width, height] = size;
  if (!width || !height || width > maxEdge || height > maxEdge || width * height > maxPixels) {
    throw new Error(t("errors.imageDimensionsExceeded"));
  }
  return size;
}

export function checkQrImage(bytes: DataView) {
  let size: [number, number] | undefined;
  if (bytes.byteLength >= 24 && bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a &&
      bytes.getUint32(8) === 13 && bytes.getUint32(12) === 0x49484452) {
    size = [bytes.getUint32(16), bytes.getUint32(20)];
  } else if (bytes.byteLength >= 4 && bytes.getUint16(0) === 0xffd8) {
    size = jpegSize(bytes);
  } else if (bytes.byteLength >= 30 && bytes.getUint32(0) === 0x52494646 && bytes.getUint32(8) === 0x57454250) {
    size = webpSize(bytes);
  }
  if (!size) throw new Error(t("verification.qrInvalidFormat"));
  checkQrDimensions(...size);
}
