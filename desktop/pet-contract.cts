import type acts from "./pet-acts.json";

export const koalaActivities = [
  "idle", "typing", "speaking", "listening", "thinking", "alert", "happy", "sleep", "walking", "ringing", "calling",
] as const;
export type KoalaActivity = typeof koalaActivities[number];
export type PetSize = "small" | "medium" | "large";
export type PetLevel = "floating" | "screen-saver";
export type DesktopPetSettings = {
  enabled: boolean; size: PetSize; alwaysOnTop: boolean; level: PetLevel; reduceMotion: boolean;
};
export type PetActName = keyof typeof acts;
export type PetActVariant = 0 | 1 | 2;
export type PetAct = { name: PetActName; variant: PetActVariant; facing: -1 | 1; traveling: boolean };
export type PetView = { activity: KoalaActivity; reduceMotion: boolean; revision: number; held: boolean; label: string; act?: PetAct };
export type PetCommand = "grab" | "move" | "release" | "cancel" | "pet" | "open" | "menu";
export type PetOverlay = {
  ready(systemReducedMotion: boolean): Promise<PetView>;
  motion(systemReducedMotion: boolean): Promise<void>;
  onView(callback: (view: PetView) => void): void;
  hover(hit: boolean): Promise<void>;
  command(command: PetCommand): Promise<void>;
};

export function isKoalaActivity(value: unknown): value is KoalaActivity {
  return koalaActivities.some((activity) => value === activity);
}

export function parseDesktopPetSettings(value: unknown): DesktopPetSettings | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { enabled, size, alwaysOnTop, level, reduceMotion } = value as Record<string, unknown>;
  if (typeof enabled !== "boolean" || typeof alwaysOnTop !== "boolean" || typeof reduceMotion !== "boolean") return;
  if (size !== "small" && size !== "medium" && size !== "large") return;
  if (level !== "floating" && level !== "screen-saver") return;
  return { enabled, size, alwaysOnTop, level, reduceMotion };
}
