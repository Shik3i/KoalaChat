import { execFileSync } from "node:child_process";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const identifier = "io.github.shik3i.koalachat";
const helpers = ["", " (GPU)", " (Plugin)", " (Renderer)"];
const usage = {
  NSMicrophoneUsageDescription: "KoalaChat verwendet das Mikrofon für Sprachnachrichten und Anrufe.",
  NSCameraUsageDescription: "KoalaChat verwendet die Kamera für Videoanrufe.",
  NSAudioCaptureUsageDescription: "KoalaChat überträgt beim Teilen des Bildschirms auf Wunsch den Ton mit.",
};

function plist(file, values) {
  for (const [key, value] of Object.entries(values)) {
    execFileSync("plutil", ["-replace", key, "-string", value, file], { stdio: "inherit" });
  }
}

/**
 * Turns a copy of Electron.app into KoalaChat.app and signs it ad hoc. Electron finds its helper
 * processes by the application name, so they are renamed along with it. Runs on macOS only.
 */
export function buildMacBundle({ bundle, version, icon }) {
  const contents = join(bundle, "Contents");
  const binary = join(contents, "MacOS", "KoalaChat");
  renameSync(join(contents, "MacOS", "Electron"), binary);
  writeFileSync(join(contents, "Resources", "KoalaChat.icns"), icon);
  rmSync(join(contents, "Resources", "electron.icns"), { force: true });
  plist(join(contents, "Info.plist"), {
    CFBundleName: "KoalaChat", CFBundleDisplayName: "KoalaChat", CFBundleExecutable: "KoalaChat",
    CFBundleIdentifier: identifier, CFBundleIconFile: "KoalaChat.icns",
    CFBundleShortVersionString: version, CFBundleVersion: version,
    LSApplicationCategoryType: "public.app-category.social-networking", ...usage,
  });
  for (const suffix of helpers) {
    const frameworks = join(contents, "Frameworks");
    const helper = join(frameworks, `KoalaChat Helper${suffix}.app`);
    renameSync(join(frameworks, `Electron Helper${suffix}.app`), helper);
    renameSync(join(helper, "Contents", "MacOS", `Electron Helper${suffix}`), join(helper, "Contents", "MacOS", `KoalaChat Helper${suffix}`));
    plist(join(helper, "Contents", "Info.plist"), {
      CFBundleName: `KoalaChat Helper${suffix}`, CFBundleDisplayName: `KoalaChat Helper${suffix}`,
      CFBundleExecutable: `KoalaChat Helper${suffix}`,
      CFBundleIdentifier: `${identifier}.helper${suffix.replace(/[^A-Za-z]/gu, "")}`,
    });
  }
  // Renaming invalidated Electron's signature, and Apple Silicon refuses unsigned code. An ad hoc
  // signature needs no certificate; Gatekeeper still asks before the first start.
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", bundle], { stdio: "inherit" });
  try { execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "inherit" }); }
  catch (error) {
    console.error("Links in the bundle:");
    execFileSync("find", [bundle, "-type", "l", "-exec", "ls", "-ld", "{}", ";"], { stdio: "inherit" });
    throw error;
  }
  return binary;
}
