import { AnnotationMode, getDocument, GlobalWorkerOptions, PasswordException, TextLayer, type PDFDocumentProxy } from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker";

/**
 * Shows a decrypted PDF inside the attachment dialog with PDF.js. Pages are drawn as they come near
 * the visible area and dropped again when they leave it, so long documents stay cheap. Document
 * scripts, forms and annotations are not run or rendered.
 */

export type PdfView = {
  pages: number;
  zoom(factor: number): void;
  close(): void;
};

export const looksLikePdf = (bytes: Uint8Array) =>
  bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;

export const isPasswordProtected = (error: unknown) => error instanceof PasswordException;

// A very large page at a high zoom must not allocate an unbounded canvas.
const maxCanvasPixels = 16_000_000;

export async function openPdf(host: HTMLElement, bytes: Uint8Array, pageLabel: (page: number, total: number) => string): Promise<PdfView> {
  GlobalWorkerOptions.workerPort ??= new PdfWorker();
  const resources = new URL("pdfjs/", document.baseURI).href;
  const task = getDocument({
    // PDF.js hands the buffer to its worker; the caller keeps its own copy for saving.
    data: bytes.slice(),
    cMapUrl: resources + "cmaps/", cMapPacked: true,
    standardFontDataUrl: resources + "standard_fonts/",
    wasmUrl: resources + "wasm/",
    enableXfa: false,
  });
  let pdf: PDFDocumentProxy;
  let first;
  try {
    pdf = await task.promise;
    first = (await pdf.getPage(1)).getViewport({ scale: 1 });
  } catch (error) {
    void task.destroy();
    throw error;
  }

  let factor = 1;
  let closed = false;
  const sheets = Array.from({ length: pdf.numPages }, (_, index) => {
    const sheet = document.createElement("div");
    sheet.className = "pdf-page";
    sheet.dataset.page = String(index + 1);
    sheet.setAttribute("role", "group");
    sheet.setAttribute("aria-label", pageLabel(index + 1, pdf.numPages));
    return sheet;
  });
  const fit = (width: number) => Math.max(0.1, (host.clientWidth - 24) / width) * factor;
  const place = (sheet: HTMLElement, width: number, height: number) => {
    const scale = fit(width);
    sheet.style.width = `${Math.floor(width * scale)}px`;
    sheet.style.height = `${Math.floor(height * scale)}px`;
    sheet.style.setProperty("--total-scale-factor", String(scale));
    return scale;
  };
  host.replaceChildren(...sheets);
  for (const sheet of sheets) place(sheet, first.width, first.height);

  const visible = new Set<HTMLElement>();
  const drawn = new WeakMap<HTMLElement, { cancel(): void }>();
  const drawQueue: HTMLElement[] = [];
  let activeDraws = 0;

  function drop(sheet: HTMLElement) {
    drawn.get(sheet)?.cancel();
    drawn.delete(sheet);
    const queuedIdx = drawQueue.indexOf(sheet);
    if (queuedIdx >= 0) drawQueue.splice(queuedIdx, 1);
    const canvas = sheet.querySelector<HTMLCanvasElement>("canvas");
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    sheet.replaceChildren();
    delete sheet.dataset.rendered;
  }

  function enqueueDraw(sheet: HTMLElement) {
    if (closed || drawn.has(sheet) || drawQueue.includes(sheet)) return;
    if (activeDraws < 2) void draw(sheet);
    else drawQueue.push(sheet);
  }

  async function draw(sheet: HTMLElement) {
    if (closed || drawn.has(sheet)) return;
    activeDraws++;
    let cancelled = false;
    let stop = () => {};
    let loadedPage: Awaited<ReturnType<typeof pdf.getPage>> | undefined;
    const job = { cancel: () => { cancelled = true; stop(); loadedPage?.cleanup(); } };
    drawn.set(sheet, job);
    try {
      const page = await pdf.getPage(Number(sheet.dataset.page));
      loadedPage = page;
      if (cancelled || closed) return;
      const natural = page.getViewport({ scale: 1 });
      const scale = place(sheet, natural.width, natural.height);
      const viewport = page.getViewport({ scale });
      const density = Math.min(window.devicePixelRatio || 1, Math.sqrt(maxCanvasPixels / (viewport.width * viewport.height)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * density);
      canvas.height = Math.floor(viewport.height * density);
      const text = document.createElement("div");
      text.className = "textLayer";
      sheet.replaceChildren(canvas, text);
      const render = page.render({
        canvas, viewport, annotationMode: AnnotationMode.DISABLE,
        transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0],
      });
      const layer = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
      stop = () => { render.cancel(); layer.cancel(); };
      await Promise.all([render.promise, layer.render()]);
      if (!cancelled) sheet.dataset.rendered = "true";
    } catch (error) {
      if (!cancelled && !closed) console.warn("PDF page could not be drawn", error instanceof Error ? error.message : error);
    } finally {
      activeDraws--;
      const next = drawQueue.shift();
      if (next && !closed) void draw(next);
    }
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const sheet = entry.target as HTMLElement;
      if (entry.isIntersecting) { visible.add(sheet); enqueueDraw(sheet); }
      else { visible.delete(sheet); drop(sheet); }
    }
  }, { root: host, rootMargin: "600px 0px" });
  for (const sheet of sheets) observer.observe(sheet);

  return {
    pages: pdf.numPages,
    zoom(next) {
      if (next === factor || closed) return;
      factor = next;
      for (const sheet of sheets) {
        drop(sheet);
        place(sheet, first.width, first.height);
      }
      for (const sheet of visible) enqueueDraw(sheet);
    },
    close() {
      if (closed) return;
      closed = true;
      observer.disconnect();
      for (const sheet of sheets) drop(sheet);
      host.replaceChildren();
      void task.destroy();
    },
  };
}
