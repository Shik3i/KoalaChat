// The shared screen in a call: its own full screen (double-click), picture in picture, and zoom with
// Ctrl+scroll (also a trackpad pinch) plus dragging to move around a zoomed picture.
import { t } from "./i18n";

const maxScale = 5;
let scale = 1;
let x = 0;
let y = 0;
let shownStream: MediaStream | undefined;
let bound = false;

const tile = () => document.getElementById("call-screen-tile") as HTMLElement;
const video = () => document.getElementById("call-screen-video") as HTMLVideoElement;

function render() {
  const view = video();
  view.style.transform = scale === 1 ? "" : `translate(${x}px, ${y}px) scale(${scale})`;
  tile().dataset.zoomed = String(scale > 1);
  const reset = document.getElementById("call-screen-zoom-reset") as HTMLButtonElement;
  reset.hidden = scale === 1;
  reset.textContent = `${Math.round(scale * 100)} %`;
}

/** Keeps the zoomed picture covering the tile, so it cannot be pushed out of view. */
function clamp() {
  const { width, height } = tile().getBoundingClientRect();
  x = Math.min(0, Math.max(width - width * scale, x));
  y = Math.min(0, Math.max(height - height * scale, y));
}

function zoomTo(next: number, pointX: number, pointY: number) {
  next = Math.min(maxScale, Math.max(1, next));
  if (next === scale) return;
  // The point under the cursor stays where it is.
  x = pointX - (pointX - x) * (next / scale);
  y = pointY - (pointY - y) * (next / scale);
  scale = next;
  if (scale === 1) x = y = 0;
  clamp();
  render();
}

function resetZoom() {
  scale = 1;
  x = y = 0;
  render();
}

async function toggleFullscreen() {
  const target = tile();
  if (document.fullscreenElement === target) await document.exitFullscreen();
  else await target.requestFullscreen();
}

async function togglePictureInPicture() {
  const view = video();
  if (document.pictureInPictureElement === view) await document.exitPictureInPicture();
  else await view.requestPictureInPicture();
}

export function bindCallScreenView(actions: { stop: () => void }) {
  (document.getElementById("call-screen-own-stop") as HTMLButtonElement).onclick = () => actions.stop();
  const pip = document.getElementById("call-screen-pip") as HTMLButtonElement;
  pip.hidden = !document.pictureInPictureEnabled;
  pip.onclick = () => void togglePictureInPicture().catch(() => {});
  (document.getElementById("call-screen-fullscreen") as HTMLButtonElement).onclick = () => void toggleFullscreen().catch(() => {});
  (document.getElementById("call-screen-zoom-reset") as HTMLButtonElement).onclick = resetZoom;
  if (bound) return;
  bound = true;
  const target = tile();
  target.addEventListener("dblclick", (event) => {
    if ((event.target as Element).closest("button, .call-screen-own")) return;
    void toggleFullscreen().catch(() => {});
  });
  target.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const box = target.getBoundingClientRect();
    zoomTo(scale * Math.exp(-event.deltaY / 600), event.clientX - box.left, event.clientY - box.top);
  }, { passive: false });
  let drag: { id: number; startX: number; startY: number; fromX: number; fromY: number } | undefined;
  target.addEventListener("pointerdown", (event) => {
    if (scale === 1 || event.button !== 0 || (event.target as Element).closest("button, .call-screen-own")) return;
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, fromX: x, fromY: y };
    target.setPointerCapture(event.pointerId);
    target.dataset.dragging = "true";
  });
  target.addEventListener("pointermove", (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    x = drag.fromX + event.clientX - drag.startX;
    y = drag.fromY + event.clientY - drag.startY;
    clamp();
    render();
  });
  const end = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    delete target.dataset.dragging;
  };
  target.addEventListener("pointerup", end);
  target.addEventListener("pointercancel", end);
  document.addEventListener("fullscreenchange", () => {
    const button = document.getElementById("call-screen-fullscreen") as HTMLButtonElement | null;
    if (!button) return;
    const label = document.fullscreenElement === tile() ? t("calls.exitFullscreen") : t("calls.screenFullscreen");
    button.title = label;
    button.setAttribute("aria-label", label);
    if (scale > 1) { clamp(); render(); }
  });
}

/** Called on every call update with the screen being shown, or none. */
export function syncCallScreenView(stream: MediaStream | undefined) {
  if (stream === shownStream) return;
  shownStream = stream;
  resetZoom();
  if (stream) return;
  if (document.pictureInPictureElement === video()) void document.exitPictureInPicture().catch(() => {});
  if (document.fullscreenElement === tile()) void document.exitFullscreen().catch(() => {});
}
