import { checkQrDimensions, checkQrImage, qrFileLimit } from "./qr-image-size";

export async function drawVerificationCode(canvas: HTMLCanvasElement, bytes: Uint8ClampedArray) {
  const { toCanvas } = await import("qrcode");
  await toCanvas(canvas, [{ data: new Uint8ClampedArray(bytes), mode: "byte" }], { scale: 6, margin: 4 });
}

export async function readVerificationCode(file: File): Promise<Uint8ClampedArray> {
  if (file.size > qrFileLimit) throw new Error("Das Bild ist zu groß.");
  checkQrImage(new DataView(await file.arrayBuffer()));
  const bitmap = await createImageBitmap(file);
  try {
    checkQrDimensions(bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const { default: readQr } = await import("jsqr");
    const result = readQr(pixels.data, pixels.width, pixels.height);
    if (!result?.binaryData.length) throw new Error("Kein QR-Code im Bild gefunden.");
    return new Uint8ClampedArray(result.binaryData);
  } finally {
    bitmap.close();
  }
}
