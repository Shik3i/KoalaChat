/**
 * Pure metadata and validation helpers for the optional Accessibility Fonts extension.
 * No font binaries are bundled in the main repository or installer (see AGENTS.md / extensions/README.md).
 */
export type FontPackAsset = {
  id: "atkinson-hyperlegible" | "opendyslexic";
  family: string;
  license: "OFL-1.1" | "OpenDyslexic-1.0";
  licenseUrl: string;
  upstreamUrl: string;
  approxSizeKb: number;
  summaryKey: "extFonts.atkinsonSummary" | "extFonts.openDyslexicSummary";
};

export const optionalFontPacks: readonly FontPackAsset[] = [
  {
    id: "atkinson-hyperlegible",
    family: "Atkinson Hyperlegible",
    license: "OFL-1.1",
    licenseUrl: "https://scripts.sil.org/OFL",
    upstreamUrl: "https://github.com/googlefonts/atkinson-hyperlegible",
    approxSizeKb: 180,
    summaryKey: "extFonts.atkinsonSummary",
  },
  {
    id: "opendyslexic",
    family: "OpenDyslexic",
    license: "OpenDyslexic-1.0",
    licenseUrl: "https://opendyslexic.org/license",
    upstreamUrl: "https://github.com/antijingoist/opendyslexic",
    approxSizeKb: 240,
    summaryKey: "extFonts.openDyslexicSummary",
  },
];

/** Builds a safe CSS font-family stack for the chosen accessibility pack with readable local fallbacks. */
export function buildAccessibleFontStack(pack: FontPackAsset["id"]): string {
  if (pack === "atkinson-hyperlegible") {
    return '"Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif';
  }
  return '"OpenDyslexic", "Comic Neue", "Verdana", system-ui, sans-serif';
}

/** Validates an imported local WOFF2 file before keeping it in profile-local state (never remote URLs). */
export function isValidWoff2(bytes: Uint8Array, maxBytes = 2 * 1024 * 1024): boolean {
  if (bytes.byteLength < 4 || bytes.byteLength > maxBytes) return false;
  // WOFF2 magic signature: 'wOF2' (0x77, 0x4F, 0x46, 0x32)
  return bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32;
}
