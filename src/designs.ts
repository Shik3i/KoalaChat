/**
 * Built-in designs (colours live in style.css under [data-palette]). A palette changes colours only;
 * a pack also sets accent, corner radius, density and font.
 */
import type { Appearance } from "./settings";
import type { Preferences } from "./preferences";

export const paletteIds = ["koala", "forest", "ocean", "sunset", "graphite", "sepia", "contrast", "plum"] as const;
export type PaletteId = typeof paletteIds[number];

type Pack = { id: string; palette: PaletteId; appearance: Partial<Appearance>; preferences: Partial<Preferences> };

const neutral = { customAccent: "", customBg: "", customOwnBubble: "", customOtherBubble: "" };

export const designPacks: Pack[] = [
  { id: "lounge", palette: "koala", appearance: { accent: "violet", density: "comfortable", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 0, chatStyle: "bubbles", ownSide: "right", fontFamily: "default" } },
  { id: "cabin", palette: "forest", appearance: { accent: "violet", density: "comfortable", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 18, chatStyle: "bubbles", ownSide: "right", fontFamily: "rounded" } },
  { id: "terminal", palette: "graphite", appearance: { accent: "violet", density: "compact", bubbles: "square" }, preferences: { ...neutral, bubbleRadius: 4, chatStyle: "irc", fontFamily: "mono" } },
  { id: "paper", palette: "sepia", appearance: { accent: "violet", density: "comfortable", bubbles: "square" }, preferences: { ...neutral, bubbleRadius: 6, chatStyle: "flat", ownSide: "left", fontFamily: "serif" } },
  { id: "focus", palette: "contrast", appearance: { accent: "violet", density: "compact", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 8, chatStyle: "bubbles", ownSide: "left", fontFamily: "default" } },
];

export const accentSwatches = ["#7c6ad6", "#2f7d5c", "#2f68b0", "#b0436e", "#a45c00", "#0f7d86", "#a8402f", "#5a6372"];

function luminance(hex: string): number {
  const channel = (at: number) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
