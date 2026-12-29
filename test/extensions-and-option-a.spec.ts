import { expect, test } from "@playwright/test";
import { bundledExtensions } from "../src/extensions/index";
import { buildAccessibleFontStack, isValidWoff2, optionalFontPacks } from "../src/extensions/accessibility-fonts/fonts";
import { defaultPreferences, parsePreferences } from "../src/preferences";

test("accessibility-fonts extension follows opt-in policy without bundled binaries", () => {
  const ext = bundledExtensions.find((e) => e.id === "accessibility-fonts");
  expect(ext).toBeDefined();
  expect(ext?.enabledByDefault).toBe(false);
  expect(ext?.apiVersion).toBe(1);
  expect(ext?.capabilities).toEqual(["no-network", "no-send", "no-keys"]);
  expect(optionalFontPacks.map((p) => p.license)).toEqual(["OFL-1.1", "OpenDyslexic-1.0"]);
  expect(buildAccessibleFontStack("atkinson-hyperlegible")).toContain("Atkinson Hyperlegible");
  expect(buildAccessibleFontStack("opendyslexic")).toContain("OpenDyslexic");
  expect(isValidWoff2(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00]))).toBe(true);
  expect(isValidWoff2(new Uint8Array([0x00, 0x01, 0x00, 0x00]))).toBe(false);
});

test("contactNotes persist safely inside Preferences", () => {
  expect(defaultPreferences.contactNotes).toEqual({});
  const parsed = parsePreferences({
    contactNotes: { "@justus:example.org": "Testnote", "invalid": "drop" },
  });
  expect(parsed.contactNotes).toEqual({ "@justus:example.org": "Testnote" });
});
