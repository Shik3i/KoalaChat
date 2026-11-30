import { checkImageDimensions } from "./qr-image-size";

export type ImageThumbnail = {
  bytes: Uint8Array;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
};

export async function makeThumbnail(bytes: Uint8Array, mime: string): Promise<ImageThumbnail | undefined> {
  checkImageDimensions(bytes);
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: mime })); }
  catch { return; }
  try {
    const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(bitmap, 0, 0, width, height);
    const png = await canvas.convertToBlob({ type: "image/png" });
    return { bytes: new Uint8Array(await png.arrayBuffer()), width, height,
      originalWidth: bitmap.width, originalHeight: bitmap.height };
  } catch {
    return;
  } finally {
    bitmap.close();
  }
}
