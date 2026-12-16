import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { join } from "node:path";
import { normalizeZoom, stepZoom, wheelZoom, zoomMax, zoomMin } from "../src/zoom";

// The toast geometry lives in the main process; its compiled module is what actually places windows.
const requireCjs = createRequire(join(process.cwd(), "package.json"));
const { toastPosition, parseToastConfig } = requireCjs("./dist-main/toast-placement.cjs") as {
  toastPosition(
    workArea: { x: number; y: number; width: number; height: number },
    size: { width: number; height: number },
    corner: "top-left" | "top-right" | "bottom-left" | "bottom-right",
    slot?: number,
  ): { x: number; y: number };
  parseToastConfig(value: unknown): { corner: string; display: string; durationMs: number };
};

const size = { width: 360, height: 92 };
const primary = { x: 0, y: 0, width: 1920, height: 1040 };

test("desktop toasts sit in the chosen corner of the chosen monitor", () => {
  expect(toastPosition(primary, size, "bottom-right")).toEqual({ x: 1920 - 360 - 16, y: 1040 - 92 - 16 });
  expect(toastPosition(primary, size, "bottom-left")).toEqual({ x: 16, y: 1040 - 92 - 16 });
  expect(toastPosition(primary, size, "top-left")).toEqual({ x: 16, y: 16 });
  expect(toastPosition(primary, size, "top-right")).toEqual({ x: 1920 - 360 - 16, y: 16 });

  // A second monitor to the left starts at a negative x and keeps its own work area.
  const left = { x: -1920, y: -200, width: 1920, height: 1080 };
  expect(toastPosition(left, size, "bottom-right")).toEqual({ x: -1920 + 1920 - 360 - 16, y: -200 + 1080 - 92 - 16 });
  expect(toastPosition(left, size, "top-left")).toEqual({ x: -1920 + 16, y: -200 + 16 });

  // Further toasts stack away from the edge instead of covering the first one.
  expect(toastPosition(primary, size, "bottom-right", 1)).toEqual({
    x: 1920 - 360 - 16, y: 1040 - 92 - 16 - (92 + 8),
  });
  expect(toastPosition(primary, size, "top-left", 2)).toEqual({ x: 16, y: 16 + 2 * (92 + 8) });
});

test("stored toast settings are validated before they reach a window", () => {
  expect(parseToastConfig(undefined)).toEqual({ corner: "bottom-right", display: "primary", durationMs: 6_000 });
  expect(parseToastConfig("nonsense")).toEqual({ corner: "bottom-right", display: "primary", durationMs: 6_000 });
  expect(parseToastConfig({ corner: "top-left", display: "cursor", durationMs: 9_000 }))
    .toEqual({ corner: "top-left", display: "cursor", durationMs: 9_000 });
  expect(parseToastConfig({ corner: "middle", display: "window", durationMs: 500 }))
    .toEqual({ corner: "bottom-right", display: "window", durationMs: 3_000 });
  expect(parseToastConfig({ display: "2507254187", durationMs: 900_000 }))
    .toEqual({ corner: "bottom-right", display: "2507254187", durationMs: 30_000 });
  expect(parseToastConfig({ display: "second-monitor" }))
    .toEqual({ corner: "bottom-right", display: "primary", durationMs: 6_000 });
});

test("Ctrl + wheel moves the zoom through whole steps and stops at the limits", () => {
  expect(normalizeZoom(undefined)).toBe(100);
  expect(normalizeZoom(17)).toBe(zoomMin);
  expect(normalizeZoom(9_999)).toBe(zoomMax);
  expect(normalizeZoom(103)).toBe(105);

  expect(stepZoom(100, 1)).toBe(105);
  expect(stepZoom(100, -1)).toBe(95);
  expect(stepZoom(zoomMin, -1)).toBe(zoomMin);
  expect(stepZoom(zoomMax, 1)).toBe(zoomMax);

  // One mouse notch is 100 px; wheel up zooms in.
  expect(wheelZoom(100, -100)).toEqual({ zoom: 105, carry: 0 });
  expect(wheelZoom(100, 100)).toEqual({ zoom: 95, carry: 0 });

  // A touchpad sends small deltas: the remainder carries over to the next event.
  const first = wheelZoom(100, -40);
  expect(first).toEqual({ zoom: 100, carry: -40 });
  const second = wheelZoom(100, -60, first.carry);
  expect(second.zoom).toBe(105);
  expect(second.carry).toBe(0);

  // Scrolling further at the limit collects nothing, so the way back reacts at once.
  expect(wheelZoom(zoomMax, -300)).toEqual({ zoom: zoomMax, carry: 0 });
});
