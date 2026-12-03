import initialize from "../extensions/ocr-runtime/ocr.mjs";
import wasmUrl from "../extensions/ocr-runtime/ocr.wasm?url";

self.onmessage = async ({ data }: MessageEvent<{ image: Blob; modelPath: string; german: boolean }>) => {
  try {
    const response = await fetch(data.modelPath, { redirect: "error", cache: "no-store" });
    if (!response.ok) throw new Error("OCR model unavailable");
    const model = new Uint8Array(await response.arrayBuffer());
    if (!model.length || model.length > 20_000_000) throw new Error("Invalid OCR model size");
    const bitmap = await createImageBitmap(data.image);
    const { width, height } = bitmap;
    try {
      if (!width || !height || width > 4096 || height > 4096 || width * height > 8_000_000) {
        throw new Error("Invalid OCR image dimensions");
      }
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      if (!context) throw new Error("OCR canvas unavailable");
      context.fillStyle = "white";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, width, height).data;
      const engine = await initialize({ locateFile: () => wasmUrl });
      if (engine.UTF8ToString(engine._TessVersion()) !== "5.5.5") throw new Error("Unexpected OCR engine version");
      const modelPtr = engine._malloc(model.length);
      const imagePtr = engine._malloc(pixels.length);
      try {
        if (!modelPtr || !imagePtr) throw new Error("OCR memory allocation failed");
        engine.HEAPU8.set(model, modelPtr);
        engine.HEAPU8.set(pixels, imagePtr);
        const text = engine._koala_ocr(modelPtr, model.length, imagePtr, width, height, Number(data.german));
        if (!text) throw new Error("OCR recognition failed");
        try {
          self.postMessage({ text: engine.UTF8ToString(text).trim() });
        } finally {
          engine._TessDeleteText(text);
        }
      } finally {
        engine._free(modelPtr);
        engine._free(imagePtr);
      }
    } finally {
      bitmap.close();
    }
  } catch {
    self.postMessage({ failed: true });
  }
};
