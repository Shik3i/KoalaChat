/**
 * Geometry and config for the custom desktop toasts. Pure so the placement can be checked without
 * a screen: the corner of a monitor's work area decides where a toast goes, and a slot stacks
 * further toasts away from the edge.
 */

export type ToastCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export type ToastRect = { x: number; y: number; width: number; height: number };

export type ToastSize = { width: number; height: number };

export type ToastConfig = {
  corner: ToastCorner;
  /** "primary", "cursor", "window", or the id of one display as a string. */
  display: string;
  durationMs: number;
};

export const toastCorners: readonly ToastCorner[] = ["top-right", "top-left", "bottom-right", "bottom-left"];
export const toastMargin = 16;
export const toastGap = 8;
export const toastMinDurationMs = 3_000;
export const toastMaxDurationMs = 30_000;

export const defaultToastConfig: ToastConfig = { corner: "bottom-right", display: "primary", durationMs: 6_000 };

export function toastPosition(
  workArea: ToastRect,
  size: ToastSize,
  corner: ToastCorner,
  slot = 0,
  margin = toastMargin,
  gap = toastGap,
): { x: number; y: number } {
  const fromLeft = corner.endsWith("left");
  const fromTop = corner.startsWith("top");
  const x = fromLeft ? workArea.x + margin : workArea.x + workArea.width - size.width - margin;
  const offset = slot * (size.height + gap);
  const y = fromTop
    ? workArea.y + margin + offset
    : workArea.y + workArea.height - size.height - margin - offset;
  return { x: Math.round(x), y: Math.round(y) };
}

/** Keeps a stored or reported configuration inside the values the toast window understands. */
export function parseToastConfig(value: unknown): ToastConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...defaultToastConfig };
  const raw = value as Record<string, unknown>;
  const corner = toastCorners.includes(raw.corner as ToastCorner)
    ? raw.corner as ToastCorner
    : defaultToastConfig.corner;
  const display = typeof raw.display === "string" && /^(?:primary|cursor|window|\d{1,20})$/u.test(raw.display.trim())
    ? raw.display.trim()
    : defaultToastConfig.display;
  const durationMs = typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs)
    ? Math.min(toastMaxDurationMs, Math.max(toastMinDurationMs, Math.round(raw.durationMs)))
    : defaultToastConfig.durationMs;
  return { corner, display, durationMs };
}
