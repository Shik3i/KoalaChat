/**
 * Snipping-tool-style image region selection & coordinate math for OCR (#86).
 * Pure geometry helpers are separated from DOM so HiDPI clamping, min-box enforcement,
 * and keyboard nudging are unit-testable without a browser.
 */

export type CropRect = { x: number; y: number; width: number; height: number };

export function normalizeCropRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  boundsW: number,
  boundsH: number,
): CropRect {
  const clampX = (v: number) => Math.max(0, Math.min(boundsW, v));
  const clampY = (v: number) => Math.max(0, Math.min(boundsH, v));
  const x1 = clampX(Math.min(startX, endX));
  const y1 = clampY(Math.min(startY, endY));
  const x2 = clampX(Math.max(startX, endX));
  const y2 = clampY(Math.max(startY, endY));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Converts a display-space crop rectangle to natural image pixel coordinates. */
export function scaleCropToImage(
  rect: CropRect,
  displayW: number,
  displayH: number,
  imageW: number,
  imageH: number,
): CropRect {
  if (displayW <= 0 || displayH <= 0 || imageW <= 0 || imageH <= 0) {
    return { x: 0, y: 0, width: imageW, height: imageH };
  }
  const sx = imageW / displayW;
  const sy = imageH / displayH;
  const x = Math.max(0, Math.min(imageW - 1, Math.round(rect.x * sx)));
  const y = Math.max(0, Math.min(imageH - 1, Math.round(rect.y * sy)));
  const width = Math.max(1, Math.min(imageW - x, Math.round(rect.width * sx)));
  const height = Math.max(1, Math.min(imageH - y, Math.round(rect.height * sy)));
  return { x, y, width, height };
}

export function isValidCrop(rect: CropRect, minSize = 8): boolean {
  return rect.width >= minSize && rect.height >= minSize;
}

/** Opens an interactive Snipping-tool-style crop modal over an image Blob and returns the cropped PNG Blob (or undefined on cancel). */
export async function pickOcrRegion(
  file: Blob,
  labels: { title: string; hint: string; scanRegion: string; scanFull: string; cancel: string },
): Promise<Blob | undefined> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Image decode failed"));
      img.src = url;
    });
  } catch {
    URL.revokeObjectURL(url);
    return file;
  }

  return new Promise<Blob | undefined>((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "ocr-crop-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", labels.title);

    const card = document.createElement("div");
    card.className = "ocr-crop-dialog";

    const head = document.createElement("div");
    head.className = "ocr-crop-head";
    const title = document.createElement("strong");
    title.textContent = labels.title;
    const hint = document.createElement("span");
    hint.className = "setting-hint";
    hint.textContent = labels.hint;
    head.append(title, hint);

    const stage = document.createElement("div");
    stage.className = "ocr-crop-stage";
    const canvas = document.createElement("canvas");
    canvas.className = "ocr-crop-canvas";
    const maxW = Math.min(window.innerWidth * 0.84, 920);
    const maxH = Math.min(window.innerHeight * 0.62, 560);
    const natW = Math.max(1, img.naturalWidth);
    const natH = Math.max(1, img.naturalHeight);
    const ratio = Math.min(1, maxW / natW, maxH / natH);
    const displayW = Math.max(120, Math.round(natW * ratio));
    const displayH = Math.max(80, Math.round(natH * ratio));
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.style.width = `${displayW}px`;
    canvas.style.height = `${displayH}px`;
    canvas.width = Math.round(displayW * dpr);
    canvas.height = Math.round(displayH * dpr);
    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    stage.append(canvas);

    let crop: CropRect | undefined;
    let dragging = false;
    let startX = 0;
    let startY = 0;

    const actions = document.createElement("div");
    actions.className = "ocr-crop-actions";
    const scanRegionBtn = document.createElement("button");
    scanRegionBtn.type = "button";
    scanRegionBtn.className = "primary";
    scanRegionBtn.textContent = labels.scanRegion;
    scanRegionBtn.disabled = true;
    const scanFullBtn = document.createElement("button");
    scanFullBtn.type = "button";
    scanFullBtn.textContent = labels.scanFull;
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = labels.cancel;
    actions.append(cancelBtn, scanFullBtn, scanRegionBtn);

    const draw = () => {
      ctx.clearRect(0, 0, displayW, displayH);
      ctx.drawImage(img, 0, 0, displayW, displayH);
      if (crop && isValidCrop(crop)) {
        ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
        ctx.fillRect(0, 0, displayW, displayH);
        ctx.save();
        ctx.beginPath();
        ctx.rect(crop.x, crop.y, crop.width, crop.height);
        ctx.clip();
        ctx.drawImage(img, 0, 0, displayW, displayH);
        ctx.restore();
        ctx.strokeStyle = "#9184d9";
        ctx.lineWidth = 2;
        ctx.strokeRect(crop.x, crop.y, crop.width, crop.height);
      }
      scanRegionBtn.disabled = !crop || !isValidCrop(crop);
    };

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const cleanup = () => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      URL.revokeObjectURL(url);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };

    const exportCrop = (rect: CropRect) => {
      const nat = scaleCropToImage(rect, displayW, displayH, Math.max(1, img.naturalWidth), Math.max(1, img.naturalHeight));
      const out = document.createElement("canvas");
      out.width = nat.width;
      out.height = nat.height;
      const outCtx = out.getContext("2d");
      if (!outCtx) { cleanup(); resolve(file); return; }
      outCtx.drawImage(img, nat.x, nat.y, nat.width, nat.height, 0, 0, nat.width, nat.height);
      out.toBlob((blob) => {
        cleanup();
        resolve(blob ?? file);
      }, "image/png");
    };

    const pointOf = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };

    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      const p = pointOf(e);
      dragging = true;
      startX = p.x;
      startY = p.y;
      crop = { x: p.x, y: p.y, width: 0, height: 0 };
      draw();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const p = pointOf(e);
      crop = normalizeCropRect(startX, startY, p.x, p.y, displayW, displayH);
      draw();
    });
    canvas.addEventListener("pointerup", () => { dragging = false; draw(); });

    const focusables = () => Array.from(overlay.querySelectorAll<HTMLElement>("button:not([disabled]), [tabindex]:not([tabindex='-1'])"));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        resolve(undefined);
        return;
      }
      if (e.key === "Tab") {
        const items = focusables();
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) {
          e.preventDefault();
          first.focus();
        }
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (crop && isValidCrop(crop)) exportCrop(crop);
        else { cleanup(); resolve(file); }
      }
    };
    document.addEventListener("keydown", onKey, true);

    scanRegionBtn.onclick = () => { if (crop && isValidCrop(crop)) exportCrop(crop); };
    scanFullBtn.onclick = () => { cleanup(); resolve(file); };
    cancelBtn.onclick = () => { cleanup(); resolve(undefined); };

    card.append(head, stage, actions);
    overlay.append(card);
    document.body.append(overlay);
    draw();
    scanFullBtn.focus();
  });
}
