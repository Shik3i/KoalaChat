import { expect, test } from "@playwright/test";
import { assessLinkSafety } from "../src/link-safety";
import { stripJpegMetadata } from "../src/media-cache";
import { defaultPreferences, parsePreferences } from "../src/preferences";

test("assessLinkSafety detects punycode, raw IPs and deceptive display text", () => {
  expect(assessLinkSafety("https://example.org/docs").safe).toBe(true);
  expect(assessLinkSafety("http://127.0.0.1:8080/health").safe).toBe(true);
  expect(assessLinkSafety("https://xn--pple-43d.example/login").issues).toContain("punycode");
  expect(assessLinkSafety("http://203.0.113.10/download").issues).toContain("raw-ip");
  expect(assessLinkSafety("https://evil.example/login", "https://bank.example").issues).toContain("host-mismatch");
  expect(assessLinkSafety("https://sub.bank.example/login", "https://bank.example").safe).toBe(true);
});

test("stripJpegMetadata removes APP1 EXIF/GPS and APP13 IPTC while keeping image data", () => {
  // SOI (FF D8) + APP0 (FF E0, len 4) + APP1 EXIF (FF E1, len 6) + APP13 (FF ED, len 4) + SOS (FF DA) + payload + EOI (FF D9)
  const jpeg = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0xaa, 0xbb,
    0xff, 0xe1, 0x00, 0x06, 0x45, 0x78, 0x69, 0x66,
    0xff, 0xed, 0x00, 0x04, 0x11, 0x22,
    0xff, 0xda, 0x00, 0x02, 0xde, 0xad, 0xff, 0xd9,
  ]);
  const cleaned = stripJpegMetadata(jpeg);
  expect(Array.from(cleaned)).toEqual([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0xaa, 0xbb,
    0xff, 0xda, 0x00, 0x02, 0xde, 0xad, 0xff, 0xd9,
  ]);
});

test("Phase 1 preferences parse defaults, migrate legacy notificationPreview and sanitize inputs", () => {
  expect(defaultPreferences.stripMediaMetadata).toBe(true);
  expect(defaultPreferences.forceTurnRelay).toBe(false);
  expect(defaultPreferences.contentProtection).toBe(false);
  expect(defaultPreferences.blurOnUnfocus).toBe(false);
  expect(defaultPreferences.developerMode).toBe(false);
  expect(parsePreferences({ notificationPreview: false }).notificationPreviewMode).toBe("none");
  expect(parsePreferences({ notificationPreviewMode: "name" }).notificationPreviewMode).toBe("name");
  expect(parsePreferences({
    forceTurnRelay: true,
    stripMediaMetadata: false,
    contentProtection: true,
    blurOnUnfocus: true,
    developerMode: true,
    spellcheckLanguages: ["de-DE", "en-US", "../bad"],
    roomWallpapers: { "!a:x": "room-123.png", "!b:x": "../evil.png" },
  })).toMatchObject({
    forceTurnRelay: true,
    stripMediaMetadata: false,
    contentProtection: true,
    blurOnUnfocus: true,
    developerMode: true,
    spellcheckLanguages: ["de-DE", "en-US"],
    roomWallpapers: { "!a:x": "room-123.png" },
  });
});
