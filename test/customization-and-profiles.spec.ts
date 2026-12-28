import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultPreferences, parsePreferences } from "../src/preferences";
import { applyProfileSnapshot, builtinProfiles, captureProfileSnapshot, parseSavedProfiles } from "../src/profiles";
import { parseSettingsFile } from "../src/settings-file";
import { defaultGlobalShortcuts, parseGlobalShortcuts } from "../src/shortcuts";
import { parseThemePack, resetVisualPreferences } from "../src/theme-engine";

const require = createRequire(import.meta.url);
const { CustomAssetsStore, sniffAudioExtension, sniffImageExtension } =
  require("../dist-main/custom-assets.cjs") as typeof import("../desktop/custom-assets.cts");
const { parseOverlayConfig } =
  require("../dist-main/overlay-window.cjs") as typeof import("../desktop/overlay-window.cts");

test("resetVisualPreferences resets appearance keys without wiping security, shortcuts, or OS settings", () => {
  const custom = {
    ...defaultPreferences,
    palette: "ocean" as const,
    chatStyle: "irc" as const,
    bubbleRadius: 18,
    lockPinHash: "pbkdf2$210000$abcdefghijklmnop$0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    autoLockMinutes: 15,
    launchAtLogin: true,
    startMinimized: true,
    closeToTray: false,
    callAudioInput: "mic-1",
    callAudioOutput: "spk-1",
    customCssEnabled: true,
    customCss: "body { color: pink; }",
    shortcuts: { ...defaultPreferences.shortcuts, palette: "Mod+Shift+P" },
  };
  const reset = resetVisualPreferences(custom);
  expect(reset.palette).toBe(defaultPreferences.palette);
  expect(reset.chatStyle).toBe(defaultPreferences.chatStyle);
  expect(reset.bubbleRadius).toBe(defaultPreferences.bubbleRadius);
  // Preserved non-visual settings:
  expect(reset.lockPinHash).toBe(custom.lockPinHash);
  expect(reset.autoLockMinutes).toBe(15);
  expect(reset.launchAtLogin).toBe(true);
  expect(reset.startMinimized).toBe(true);
  expect(reset.closeToTray).toBe(false);
  expect(reset.callAudioInput).toBe("mic-1");
  expect(reset.callAudioOutput).toBe("spk-1");
  expect(reset.shortcuts.palette).toBe("Mod+Shift+P");
  expect(reset.customCssEnabled).toBe(true);
});

test("layout & sound profiles never alter PIN or device keys", () => {
  const base = {
    ...defaultPreferences,
    lockPinHash: "abc123",
    autoLockMinutes: 30,
    launchAtLogin: true,
  };
  const gaming = builtinProfiles.find((p) => p.id === "gaming")!;
  const applied = applyProfileSnapshot(base, gaming.preferences);
  expect(applied.overlayEnabled).toBe(true);
  expect(applied.powerLevelColors).toBe(true);
  expect(applied.lockPinHash).toBe("abc123");
  expect(applied.autoLockMinutes).toBe(30);
  expect(applied.launchAtLogin).toBe(true);

  const snap = captureProfileSnapshot(applied);
  expect(Object.hasOwn(snap, "lockPinHash")).toBe(false);
  const parsed = parseSavedProfiles([
    { id: "my-prof", name: "Night", createdAt: 1, preferences: { ...snap, lockPinHash: "evil" } },
    { id: "bad/id", name: "Nope", preferences: {} },
  ]);
  expect(parsed).toHaveLength(1);
  expect(Object.hasOwn(parsed[0].preferences, "lockPinHash")).toBe(false);
});

test("theme pack import never auto-enables custom CSS", () => {
  const packed = {
    format: "koalachat.theme",
    version: 1,
    appearance: { mode: "dark", accent: "violet", density: "comfortable", text: "normal", bubbles: "rounded", font: "system", width: "reading" },
    preferences: { ...defaultPreferences, customCssEnabled: true, customCss: "* { display: none; }", palette: "forest" },
  };
  const parsed = parseThemePack(packed, { ...defaultPreferences, customCssEnabled: false });
  expect(parsed).toBeDefined();
  expect(parsed!.preferences.palette).toBe("forest");
  expect(parsed!.preferences.customCssEnabled).toBe(false);
});

test("global voice shortcuts parse cleanly and clear duplicates", () => {
  const parsed = parseGlobalShortcuts({
    focus: "Mod+Alt+Shift+K",
    toggleMute: "Mod+Alt+Shift+K",
    toggleDeafen: "Mod+Alt+Shift+D",
    toggleOverlay: "Mod+Alt+Shift+O",
  });
  expect(parsed.focus).toBe("Mod+Alt+Shift+K");
  expect(parsed.toggleMute).toBe("");
  expect(parsed.toggleDeafen).toBe("Mod+Alt+Shift+D");
  expect(parsed.toggleOverlay).toBe("Mod+Alt+Shift+O");
  expect(parsed.reply).toBe(defaultGlobalShortcuts.reply);
});

test("preferences clamp new customization, PTT, and overlay fields", () => {
  const prefs = parsePreferences({
    customWallpaperBlur: 99,
    callPttReleaseDelayMs: 9999,
    callInputGain: 500,
    overlayOpacity: 5,
    overlayScale: 400,
    callUserVolumes: { "@alice:lab": 250, "@bob:lab": 999, "bad-id": 100 },
    powerSavingMode: "auto",
  });
  expect(prefs.customWallpaperBlur).toBe(30);
  expect(prefs.callPttReleaseDelayMs).toBe(500);
  expect(prefs.callInputGain).toBe(200);
  expect(prefs.overlayOpacity).toBe(30);
  expect(prefs.overlayScale).toBe(150);
  expect(prefs.callUserVolumes).toEqual({ "@alice:lab": 250, "@bob:lab": 300 });
});

test("CustomAssetsStore validates magic bytes, stores assets, and blocks path traversal", () => {
  const dir = mkdtempSync(join(tmpdir(), "koala-assets-"));
  try {
    const store = new CustomAssetsStore(dir);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1]);
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 0]);
    expect(sniffImageExtension(png)).toBe(".png");
    expect(sniffAudioExtension(wav)).toBe(".wav");
    expect(sniffImageExtension(new Uint8Array(16))).toBeUndefined();

    const savedWp = store.saveWallpaper(png, "global");
    expect(store.readAsset("wallpaper", savedWp.file)?.mime).toBe("image/png");
    expect(store.readAsset("wallpaper", "../secret.png")).toBeUndefined();

    const savedSnd = store.saveSound("Ping", wav);
    expect(store.readAsset("sound", savedSnd.file)?.mime).toBe("audio/wav");

    const cssUrl = store.saveCss(":root { --accent: hotpink; }");
    expect(cssUrl).toContain("user.css");
    expect(store.readAsset("css", "user.css")?.mime).toContain("text/css");

    expect(() => store.saveWallpaper(new TextEncoder().encode("not an image"), "global")).toThrow();
    expect(() => store.saveSound("Bad", new TextEncoder().encode("not audio!!"))).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("overlay config parser validates corners, opacity, and scale bounds", () => {
  const cfg = parseOverlayConfig({
    enabled: true,
    corner: "bottom-right",
    opacity: 10,
    scale: 999,
    locked: false,
    speakingOnly: true,
  });
  expect(cfg).toEqual({
    enabled: true,
    corner: "bottom-right",
    display: "primary",
    opacity: 30,
    scale: 150,
    speakingOnly: true,
    showAvatars: true,
    locked: false,
    compact: false,
  });
});

test("settings import keeps customCss, customCssEnabled, and overlayDisplay device-only", () => {
  const current = {
    ...defaultPreferences,
    customCssEnabled: true,
    customCss: ":root { --accent: teal; }",
    overlayDisplay: "12345",
  };
  const imported = parseSettingsFile({
    format: "koalachat.settings",
    version: 1,
    appearance: { mode: "dark", accent: "violet", density: "comfortable", text: "normal", bubbles: "rounded", font: "system", width: "reading" },
    preferences: { customCssEnabled: false, customCss: "* { display: none; }", overlayDisplay: "primary", palette: "forest" },
  }, current);
  expect(imported).toBeDefined();
  expect(imported!.preferences.customCssEnabled).toBe(true);
  expect(imported!.preferences.customCss).toBe(":root { --accent: teal; }");
  expect(imported!.preferences.overlayDisplay).toBe("12345");
  expect(imported!.preferences.palette).toBe("forest");
});

test("parseSavedProfiles validates and clamps profile preference values", () => {
  const parsed = parseSavedProfiles([
    { id: "clamped", name: "Clamped", preferences: { overlayOpacity: 9999, overlayScale: 1, palette: "invalid" } },
  ]);
  expect(parsed).toHaveLength(1);
  expect(parsed[0].preferences.overlayOpacity).toBe(100);
  expect(parsed[0].preferences.overlayScale).toBe(75);
  expect(parsed[0].preferences.palette).toBe("koala");
});

test("CustomAssetsStore isolates profiles and cleans up on profile removal", () => {
  const dir = mkdtempSync(join(tmpdir(), "koala-assets-iso-"));
  try {
    const store = new CustomAssetsStore(dir);
    const pngA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1]);
    const pngB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 2]);
    const wpA = store.saveWallpaper(pngA, "global", "profile-a");
    const wpB = store.saveWallpaper(pngB, "global", "profile-b");
    expect(store.readAsset("wallpaper", wpA.file, "profile-a")).toBeDefined();
    expect(store.readAsset("wallpaper", wpA.file, "profile-b")).toBeUndefined();
    expect(store.readAsset("wallpaper", wpB.file, "profile-b")).toBeDefined();
    store.clearProfile("profile-a");
    expect(store.readAsset("wallpaper", wpA.file, "profile-a")).toBeUndefined();
    expect(store.readAsset("wallpaper", wpB.file, "profile-b")).toBeDefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("desktop Jump List / Dock i18n keys exist in both de and en locales", () => {
  for (const locale of ["de", "en"]) {
    const json = JSON.parse(readFileSync(join("locales", `${locale}.json`), "utf8")) as {
      desktop: Record<string, string>;
      extras: { palette: Record<string, string>; pack: Record<string, string> };
      motion: Record<string, unknown>;
      customStyle: Record<string, unknown>;
    };
    for (const key of ["jumpNewChat", "jumpSelfChat", "jumpLock", "trayOpen", "addToDictionary", "contextCut", "contextCopy", "contextPaste", "contextSelectAll"]) {
      expect(typeof json.desktop[key], `${locale}.desktop.${key}`).toBe("string");
      expect(json.desktop[key].length).toBeGreaterThan(0);
    }
    for (const pal of ["oled", "nord", "tokyo", "catppuccin", "gruvbox", "rosepine", "dracula", "sakura", "deuteranopia", "protanopia", "tritanopia"]) {
      expect(typeof json.extras.palette[pal], `${locale}.extras.palette.${pal}`).toBe("string");
    }
    for (const pk of ["midnight-oled", "studio", "sakura", "cyber", "eucalyptus"]) {
      expect(typeof json.extras.pack[pk], `${locale}.extras.pack.${pk}`).toBe("string");
    }
    expect(typeof json.motion.title).toBe("string");
    expect(typeof json.customStyle.soundsTitle).toBe("string");
  }
});

test("motion & style customization preferences validate and reset cleanly", () => {
  const prefs = parsePreferences({
    palette: "tokyo",
    accentGradient: "indigo-cyan",
    avatarShape: "squircle",
    motionScale: "fast",
    animMessageEnter: "pop",
    animMessageSend: "wave",
    animMessageDelete: "swipe",
    animMessageEdit: "flip",
    animReplyJump: "bounce",
    animScroll: "spring",
    animChatSwitch: "slide",
    animReaction: "burst",
    animModal: "blur",
    animTyping: "wave",
    lockPinHash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  });
  expect(prefs.palette).toBe("tokyo");
  expect(prefs.accentGradient).toBe("indigo-cyan");
  expect(prefs.avatarShape).toBe("squircle");
  expect(prefs.animMessageDelete).toBe("swipe");
  expect(prefs.animScroll).toBe("spring");
  const reset = resetVisualPreferences(prefs);
  expect(reset.palette).toBe("koala");
  expect(reset.accentGradient).toBe("none");
  expect(reset.avatarShape).toBe("circle");
  expect(reset.animMessageEnter).toBe("glide");
  expect(reset.animMessageDelete).toBe("dissolve");
  expect(reset.lockPinHash).toBe("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
});
