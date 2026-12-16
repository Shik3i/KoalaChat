/**
 * Zoom steps for the window and for the wheel gesture inside the chat (Ctrl/Cmd + wheel).
 * Pure so the step grid can be tested without a renderer.
 */

export const zoomMin = 70;
export const zoomMax = 200;
export const zoomStep = 5;
export const zoomDefault = 100;

/** Any stored zoom as one of the steps between `zoomMin` and `zoomMax`. */
export function normalizeZoom(value: unknown): number {
  const number = typeof value === "number" && Number.isFinite(value) ? value : zoomDefault;
  const snapped = Math.round(number / zoomStep) * zoomStep;
  return Math.min(zoomMax, Math.max(zoomMin, snapped));
}

/** One wheel notch (or a keyboard press) from `current`; `direction` is -1, 0 or 1. */
export function stepZoom(current: unknown, direction: number, steps = 1): number {
  const base = normalizeZoom(current);
  const amount = Math.sign(direction) * Math.max(1, Math.round(steps));
  // Snap to the grid first, so a zoom set outside the grid still moves by whole steps.
  return Math.min(zoomMax, Math.max(zoomMin, base + amount * zoomStep));
}

/**
 * Turns a wheel delta into whole notches. A mouse reports multiples of ~100 px per notch, a
 * precision touchpad far smaller values; the remainder carries over to the next event.
 */
export function wheelZoom(current: unknown, deltaY: number, carry = 0): { zoom: number; carry: number } {
  const perNotch = 100;
  if (!Number.isFinite(deltaY) || deltaY === 0) return { zoom: normalizeZoom(current), carry };
  const total = carry + deltaY;
  const notches = Math.trunc(total / perNotch);
  if (notches === 0) return { zoom: normalizeZoom(current), carry: total };
  const zoom = stepZoom(current, -notches);
  // At the limits there is nothing left to collect, so the way back reacts immediately.
  return { zoom, carry: zoom === normalizeZoom(current) ? 0 : total - notches * perNotch };
}
