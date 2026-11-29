import { expect, test } from "@playwright/test";
import { checkQrImage } from "../src/qr-image-size";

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

test("QR image limits reject oversized and malformed headers before decoding", () => {
  expect(() => checkQrImage(png(2048, 2048))).not.toThrow();
  expect(() => checkQrImage(png(2049, 2048))).toThrow("Das Bild ist zu groß.");
  expect(() => checkQrImage(png(1, 4097))).toThrow("Das Bild ist zu groß.");
  expect(() => checkQrImage(png(0, 5))).toThrow("Das Bild ist zu groß.");
  expect(() => checkQrImage(new DataView(new ArrayBuffer(16)))).toThrow("Ein PNG-, JPEG- oder statisches WebP-Bild wählen.");
});
