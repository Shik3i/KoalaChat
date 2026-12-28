/**
 * Built-in designs (colours live in style.css under [data-palette]). A palette changes colours only;
 * a pack also sets accent, corner radius, density and font.
 */
import type { Appearance } from "./settings";
import type { Preferences } from "./preferences";

export const paletteIds = [
  "koala", "forest", "ocean", "sunset", "graphite", "sepia", "contrast", "plum",
  "oled", "nord", "tokyo", "catppuccin", "gruvbox", "rosepine", "dracula", "sakura",
  "deuteranopia", "protanopia", "tritanopia",
] as const;
export type PaletteId = typeof paletteIds[number];

export const accentGradientIds = ["none", "indigo-cyan", "mint-teal", "sunset-rose", "violet-pink"] as const;
export type AccentGradientId = typeof accentGradientIds[number];

export const avatarShapeIds = ["circle", "squircle", "rounded", "square"] as const;
export type AvatarShapeId = typeof avatarShapeIds[number];

export const motionScaleIds = ["fast", "normal", "relaxed"] as const;
export type MotionScaleId = typeof motionScaleIds[number];

export const animMessageEnterIds = ["glide", "pop", "slide", "fade"] as const;
export const animMessageSendIds = ["flight", "snap", "pulse", "wave"] as const;
export const animMessageDeleteIds = ["dissolve", "lift", "swipe", "instant"] as const;
export const animMessageEditIds = ["highlight", "flip", "shimmer", "none"] as const;
export const animReplyJumpIds = ["glow", "bounce", "spotlight", "none"] as const;
export const animScrollIds = ["smooth", "spring", "native", "instant"] as const;
export const animChatSwitchIds = ["crossfade", "slide", "zoom", "none"] as const;
export const animReactionIds = ["pop", "burst", "float", "none"] as const;
export const animModalIds = ["spring", "blur", "slide-up", "fade"] as const;
export const animTypingIds = ["dots", "bars", "bar", "cursor", "ring", "static"] as const;

export const motionPresets: ReadonlyArray<{ id: string; preferences: Partial<Preferences> }> = [
  {
    id: "snappy",
    preferences: {
      reduceMotion: false, motionScale: "fast",
      animMessageEnter: "fade", animMessageSend: "snap", animMessageDelete: "swipe",
      animMessageEdit: "highlight", animReplyJump: "glow", animScroll: "smooth",
      animChatSwitch: "crossfade", animReaction: "pop", animModal: "fade", animTyping: "bar",
    },
  },
  {
    id: "gentle",
    preferences: {
      reduceMotion: false, motionScale: "relaxed",
      animMessageEnter: "glide", animMessageSend: "flight", animMessageDelete: "dissolve",
      animMessageEdit: "shimmer", animReplyJump: "spotlight", animScroll: "smooth",
      animChatSwitch: "crossfade", animReaction: "float", animModal: "blur", animTyping: "ring",
    },
  },
  {
    id: "lively",
    preferences: {
      reduceMotion: false, motionScale: "normal",
      animMessageEnter: "pop", animMessageSend: "wave", animMessageDelete: "lift",
      animMessageEdit: "flip", animReplyJump: "bounce", animScroll: "spring",
      animChatSwitch: "slide", animReaction: "burst", animModal: "spring", animTyping: "bars",
    },
  },
  {
    id: "off",
    preferences: {
      reduceMotion: true, motionScale: "fast",
      animMessageEnter: "fade", animMessageSend: "snap", animMessageDelete: "instant",
      animMessageEdit: "none", animReplyJump: "none", animScroll: "instant",
      animChatSwitch: "none", animReaction: "none", animModal: "fade", animTyping: "static",
    },
  },
];

type Pack = { id: string; palette: PaletteId; appearance: Partial<Appearance>; preferences: Partial<Preferences> };

const neutral = { customAccent: "", customBg: "", customOwnBubble: "", customOtherBubble: "", accentGradient: "none" as const };

export const designPacks: Pack[] = [
  { id: "lounge", palette: "koala", appearance: { accent: "violet", density: "comfortable", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 0, chatStyle: "bubbles", ownSide: "right", fontFamily: "default", avatarShape: "circle" } },
  { id: "cabin", palette: "forest", appearance: { accent: "violet", density: "comfortable", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 18, chatStyle: "bubbles", ownSide: "right", fontFamily: "rounded", avatarShape: "squircle" } },
  { id: "terminal", palette: "graphite", appearance: { accent: "violet", density: "compact", bubbles: "square" }, preferences: { ...neutral, bubbleRadius: 4, chatStyle: "irc", fontFamily: "mono", avatarShape: "square" } },
  { id: "paper", palette: "sepia", appearance: { accent: "violet", density: "comfortable", bubbles: "square" }, preferences: { ...neutral, bubbleRadius: 6, chatStyle: "flat", ownSide: "left", fontFamily: "serif", avatarShape: "rounded" } },
  { id: "focus", palette: "contrast", appearance: { accent: "violet", density: "compact", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 8, chatStyle: "bubbles", ownSide: "left", fontFamily: "default", avatarShape: "circle" } },
  { id: "midnight-oled", palette: "oled", appearance: { accent: "violet", density: "comfortable", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 14, chatStyle: "bubbles", ownSide: "right", fontFamily: "default", accentGradient: "indigo-cyan", avatarShape: "squircle" } },
  { id: "studio", palette: "nord", appearance: { accent: "violet", density: "comfortable", bubbles: "square" }, preferences: { ...neutral, bubbleRadius: 8, chatStyle: "flat", ownSide: "left", fontFamily: "humanist", avatarShape: "rounded" } },
  { id: "sakura", palette: "sakura", appearance: { accent: "violet", density: "comfortable", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 20, chatStyle: "bubbles", ownSide: "right", fontFamily: "rounded", accentGradient: "sunset-rose", avatarShape: "circle" } },
  { id: "cyber", palette: "tokyo", appearance: { accent: "violet", density: "compact", bubbles: "square" }, preferences: { ...neutral, bubbleRadius: 4, chatStyle: "flat", ownSide: "left", fontFamily: "mono", accentGradient: "violet-pink", avatarShape: "square" } },
  { id: "eucalyptus", palette: "catppuccin", appearance: { accent: "violet", density: "comfortable", bubbles: "rounded" }, preferences: { ...neutral, bubbleRadius: 16, chatStyle: "bubbles", ownSide: "right", fontFamily: "default", accentGradient: "mint-teal", avatarShape: "squircle" } },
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
