import { expect, test } from "@playwright/test";
import { checkImageDimensions, checkQrImage } from "../src/qr-image-size";

function png(width: number, height: number): DataView {
  const bytes = new DataView(new ArrayBuffer(24));
  bytes.setUint32(0, 0x89504e47);
  bytes.setUint32(4, 0x0d0a1a0a);
  bytes.setUint32(8, 13);
  bytes.setUint32(12, 0x49484452);
  bytes.setUint32(16, width);
  bytes.setUint32(20, height);
  return bytes;
}

function gif(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(10);
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return bytes;
}

test("QR image limits reject oversized and malformed headers before decoding", () => {
  expect(() => checkQrImage(png(2048, 2048))).not.toThrow();
  expect(() => checkQrImage(png(2049, 2048))).toThrow("Das Bild ist zu groß.");
  expect(() => checkQrImage(png(1, 4097))).toThrow("Das Bild ist zu groß.");
  expect(() => checkQrImage(png(0, 5))).toThrow("Das Bild ist zu groß.");
  expect(() => checkQrImage(new DataView(new ArrayBuffer(16)))).toThrow("Ein PNG-, JPEG- oder statisches WebP-Bild wählen.");
});

test("General image dimension guard blocks decompression bombs while allowing normal photos and GIFs", () => {
  expect(checkImageDimensions(new Uint8Array(png(4000, 3000).buffer))).toEqual([4000, 3000]);
  expect(checkImageDimensions(gif(800, 600))).toEqual([800, 600]);
  expect(() => checkImageDimensions(new Uint8Array(png(30_000, 30_000).buffer)))
    .toThrow("Bildabmessungen überschreiten das Sicherheitslimit.");
  expect(() => checkImageDimensions(gif(15_000, 100)))
    .toThrow("Bildabmessungen überschreiten das Sicherheitslimit.");
  expect(() => checkImageDimensions(new Uint8Array([1, 2, 3, 4]))).toThrow("Ungültiges Bildformat.");
});
