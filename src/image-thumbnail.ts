import { checkImageDimensions } from "./qr-image-size";

export type ImageThumbnail = {
  bytes: Uint8Array;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  mime?: "image/png" | "image/jpeg";
};

export async function makeThumbnail(bytes: Uint8Array, mime: string): Promise<ImageThumbnail | undefined> {
  checkImageDimensions(bytes);
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: mime })); }
  catch { return; }
  try {
    const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(bitmap, 0, 0, width, height);
    const outMime: "image/png" | "image/jpeg" = mime === "image/jpeg" ? "image/jpeg" : "image/png";
    const encoded = await canvas.convertToBlob(outMime === "image/jpeg" ? { type: outMime, quality: 0.85 } : { type: outMime });
    return { bytes: new Uint8Array(await encoded.arrayBuffer()), width, height,
      originalWidth: bitmap.width, originalHeight: bitmap.height, mime: outMime };
  } catch {
    return;
  } finally {
    bitmap.close();
  }
}

/** First visible frame of a video as a PNG thumbnail; undefined when the codec cannot be decoded. */
export async function makeVideoThumbnail(bytes: Uint8Array, mime: string): Promise<ImageThumbnail | undefined> {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("video frame timeout")), 5_000);
      const done = () => { clearTimeout(timer); resolve(); };
      video.onerror = () => { clearTimeout(timer); reject(new Error("video not decodable")); };
      video.onloadeddata = () => {
        // Recorded files often start black; take a frame slightly in, if the length is known.
        const target = Number.isFinite(video.duration) ? Math.min(0.5, video.duration / 2) : 0;
        if (target <= 0) return done();
        video.onseeked = done;
        video.currentTime = target;
      };
      video.src = url;
    });
    const { videoWidth, videoHeight } = video;
    if (!videoWidth || !videoHeight) return;
    const scale = Math.min(1, 640 / Math.max(videoWidth, videoHeight));
    const width = Math.max(1, Math.round(videoWidth * scale));
    const height = Math.max(1, Math.round(videoHeight * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(video, 0, 0, width, height);
    const png = await canvas.convertToBlob({ type: "image/png" });
    return { bytes: new Uint8Array(await png.arrayBuffer()), width, height,
      originalWidth: videoWidth, originalHeight: videoHeight };
  } catch {
    return;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
