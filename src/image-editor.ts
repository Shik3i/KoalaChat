import { t } from "./i18n";
import { checkImageDimensions } from "./qr-image-size";

export type ImageEditorOptions = {
  name: string;
  bytes: Uint8Array;
  mime: string;
  onSave: (editedBytes: Uint8Array, mime: string) => Promise<void>;
  onError: (message: string) => void;
};

type Tool = "pixelate" | "draw" | "crop";

function pixelateRegion(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  const block = 14;
  const startX = Math.max(0, Math.floor((x - radius) / block) * block);
  const startY = Math.max(0, Math.floor((y - radius) / block) * block);
  const endX = Math.min(ctx.canvas.width, Math.ceil((x + radius) / block) * block);
  const endY = Math.min(ctx.canvas.height, Math.ceil((y + radius) / block) * block);
  const width = endX - startX;
  const height = endY - startY;
  if (width <= 0 || height <= 0) return;
  const region = ctx.getImageData(startX, startY, width, height);
  const data = region.data;
  for (let bx = startX; bx < endX; bx += block) {
    for (let by = startY; by < endY; by += block) {
      const w = Math.min(block, endX - bx);
      const h = Math.min(block, endY - by);
      const sx = bx - startX + Math.floor(w / 2);
      const sy = by - startY + Math.floor(h / 2);
      const offset = (sy * width + sx) * 4;
      ctx.fillStyle = "rgb(" + data[offset] + ", " + data[offset + 1] + ", " + data[offset + 2] + ")";
      ctx.fillRect(bx, by, w, h);
    }
  }
}

export async function openImageEditor(opts: ImageEditorOptions): Promise<void> {
  try {
    checkImageDimensions(opts.bytes);
  } catch {
    opts.onError(t("panels.imageLimitError"));
    return;
  }
  const dialog = document.getElementById("image-editor-dialog") as HTMLDialogElement | null;
  const canvas = document.getElementById("image-editor-canvas") as HTMLCanvasElement | null;
  if (!dialog || !canvas) return;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;

  const blob = new Blob([new Uint8Array(opts.bytes)], { type: opts.mime });
  const objectUrl = URL.createObjectURL(blob);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(t("panels.imageLoadError")));
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  canvas.width = img.naturalWidth || 640;
  canvas.height = img.naturalHeight || 480;
  ctx.drawImage(img, 0, 0);

  const maxHistoryBytes = 64 * 1024 * 1024;
  const maxHistorySteps = 12;
  const minHistorySteps = 2;
  let historyBytes = 0;
  let tool: Tool = "pixelate";
  const history: ImageData[] = [];
  const pushHistory = () => {
    const snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
    history.push(snapshot);
    historyBytes += snapshot.data.byteLength;
    while (history.length > maxHistorySteps || (history.length > minHistorySteps && historyBytes > maxHistoryBytes)) {
      const removed = history.shift();
      if (removed) historyBytes -= removed.data.byteLength;
    }
  };

  const titleEl = document.getElementById("image-editor-title");
  if (titleEl) titleEl.textContent = t("panels.imageEditorTitleFile", { name: opts.name });

  const toolButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>("[data-editor-tool]"));
  const syncTools = () => {
    for (const btn of toolButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.editorTool === tool));
    }
  };
  for (const btn of toolButtons) {
    btn.onclick = () => {
      tool = (btn.dataset.editorTool as Tool) || "pixelate";
      syncTools();
    };
  }
  syncTools();

  const undoBtn = document.getElementById("image-editor-undo") as HTMLButtonElement | null;
  if (undoBtn) {
    undoBtn.onclick = () => {
      const prev = history.pop();
      if (!prev) return;
      historyBytes = Math.max(0, historyBytes - prev.data.byteLength);
      canvas.width = prev.width;
      canvas.height = prev.height;
      ctx.putImageData(prev, 0, 0);
    };
  }

  const coords = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? canvas.width / rect.width : 1;
    const scaleY = rect.height ? canvas.height / rect.height : 1;
    return { x: (event.clientX - rect.left) * scaleX, y: (event.clientY - rect.top) * scaleY };
  };

  let active = false;
  let cropStart: { x: number; y: number } | undefined;
  let preCropSnapshot: ImageData | undefined;

  canvas.onpointerdown = (event) => {
    active = true;
    pushHistory();
    const pt = coords(event);
    if (tool === "pixelate") {
      pixelateRegion(ctx, pt.x, pt.y, Math.max(18, Math.round(canvas.width * 0.03)));
    } else if (tool === "draw") {
      ctx.strokeStyle = "#ff5b7f";
      ctx.lineWidth = Math.max(4, Math.round(canvas.width * 0.008));
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
    } else if (tool === "crop") {
      cropStart = pt;
      preCropSnapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
    }
  };

  canvas.onpointermove = (event) => {
    if (!active) return;
    const pt = coords(event);
    if (tool === "pixelate") {
      pixelateRegion(ctx, pt.x, pt.y, Math.max(18, Math.round(canvas.width * 0.03)));
    } else if (tool === "draw") {
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    } else if (tool === "crop" && cropStart && preCropSnapshot) {
      ctx.putImageData(preCropSnapshot, 0, 0);
      ctx.save();
      ctx.strokeStyle = "#bbacf9";
      ctx.lineWidth = Math.max(2, Math.round(canvas.width * 0.004));
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(
        Math.min(cropStart.x, pt.x), Math.min(cropStart.y, pt.y),
        Math.abs(pt.x - cropStart.x), Math.abs(pt.y - cropStart.y),
      );
      ctx.restore();
    }
  };

  const finishStroke = (event: PointerEvent) => {
    if (!active) return;
    active = false;
    if (tool === "crop" && cropStart && preCropSnapshot) {
      const pt = coords(event);
      ctx.putImageData(preCropSnapshot, 0, 0);
      const sx = Math.max(0, Math.round(Math.min(cropStart.x, pt.x)));
      const sy = Math.max(0, Math.round(Math.min(cropStart.y, pt.y)));
      const sw = Math.min(canvas.width - sx, Math.round(Math.abs(pt.x - cropStart.x)));
      const sh = Math.min(canvas.height - sy, Math.round(Math.abs(pt.y - cropStart.y)));
      cropStart = undefined;
      preCropSnapshot = undefined;
      if (sw >= 24 && sh >= 24) {
        const region = ctx.getImageData(sx, sy, sw, sh);
        canvas.width = sw;
        canvas.height = sh;
        ctx.putImageData(region, 0, 0);
      }
    }
  };
  canvas.onpointerup = finishStroke;
  canvas.onpointercancel = () => { active = false; cropStart = undefined; preCropSnapshot = undefined; };

  const saveBtn = document.getElementById("image-editor-save") as HTMLButtonElement | null;
  if (saveBtn) {
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      try {
        const outBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!outBlob) throw new Error(t("panels.imageExportError"));
        await opts.onSave(new Uint8Array(await outBlob.arrayBuffer()), "image/png");
        dialog.close();
      } catch (err) {
        opts.onError(err instanceof Error ? err.message : t("panels.imageSaveError"));
      } finally {
        saveBtn.disabled = false;
      }
    };
  }

  dialog.addEventListener("close", () => {
    history.length = 0;
    preCropSnapshot = undefined;
    canvas.onpointerdown = null;
    canvas.onpointermove = null;
    canvas.onpointerup = null;
    canvas.onpointercancel = null;
    if (saveBtn) saveBtn.onclick = null;
    if (undoBtn) undoBtn.onclick = null;
    canvas.width = 0;
    canvas.height = 0;
  }, { once: true });
  dialog.showModal();
}
