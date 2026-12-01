import { createHash, createPrivateKey, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";

const root = process.cwd();
const skipBuild = process.argv.includes("--skip-build");
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

if (!skipBuild) {
  execFileSync(npmCmd, ["run", "build"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
}

const require = createRequire(import.meta.url);
const { createAppIconIco } = require(resolve(root, "dist-main/icon.cjs"));

const electronDist = resolve(root, "node_modules/electron/dist");
if (!existsSync(electronDist)) {
  throw new Error("Missing node_modules/electron/dist. Run npm install first.");
}

const releaseDir = resolve(root, `.local/release/KoalaChat-${process.platform}-${process.arch}`);
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });
cpSync(electronDist, releaseDir, { recursive: true });

const defaultApp = join(releaseDir, "resources", "default_app.asar");
if (existsSync(defaultApp)) rmSync(defaultApp, { force: true });

const appDir = join(releaseDir, "resources", "app");
mkdirSync(appDir, { recursive: true });
cpSync(resolve(root, "package.json"), join(appDir, "package.json"));
cpSync(resolve(root, "dist"), join(appDir, "dist"), { recursive: true });
cpSync(resolve(root, "dist-main"), join(appDir, "dist-main"), { recursive: true });

const lsOutput = execFileSync(npmCmd, ["ls", "--omit=dev", "--parseable", "--all"], {
  cwd: root,
  encoding: "utf8",
  shell: process.platform === "win32",
});
const nodeModulesRoot = resolve(root, "node_modules");
const prodPackages = lsOutput.split(/\r?\n/u).map((line) => line.trim()).filter((line) =>
  line.startsWith(nodeModulesRoot) && line !== nodeModulesRoot);
for (const pkgPath of prodPackages) {
  const rel = relative(nodeModulesRoot, pkgPath);
  if (!rel || rel.startsWith("..")) continue;
  const target = join(appDir, "node_modules", rel);
  mkdirSync(resolve(target, ".."), { recursive: true });
  cpSync(pkgPath, target, { recursive: true });
}

const binaryName = process.platform === "win32" ? "KoalaChat.exe" : "koalachat";
const oldBinary = join(releaseDir, process.platform === "win32" ? "electron.exe" : "electron");
const newBinary = join(releaseDir, binaryName);
if (existsSync(oldBinary)) renameSync(oldBinary, newBinary);

writeFileSync(join(releaseDir, "KoalaChat.ico"), createAppIconIco());

const binaryBytes = readFileSync(newBinary);
const sha256 = createHash("sha256").update(binaryBytes).digest("hex");
const sha512 = createHash("sha512").update(binaryBytes).digest("hex");
writeFileSync(join(releaseDir, "SHA256SUMS.txt"), `${sha256}  ${binaryName}\n`, "utf8");
const packageVersion = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
if (process.env.KOALA_UPDATE_PRIVATE_KEY_PEM && process.env.KOALA_UPDATE_URL) {
  const manifest = {
    releasedAt: new Date().toISOString(), sha512, url: process.env.KOALA_UPDATE_URL, version: packageVersion,
  };
  const canonical = JSON.stringify({
    releasedAt: manifest.releasedAt, sha512: manifest.sha512, url: manifest.url, version: manifest.version,
  });
  const signature = sign(null, Buffer.from(canonical, "utf8"),
    createPrivateKey(process.env.KOALA_UPDATE_PRIVATE_KEY_PEM)).toString("base64");
  writeFileSync(join(releaseDir, "latest-manifest.json"), JSON.stringify({ ...manifest, signature }, null, 2), "utf8");
  console.log("Signed update manifest written.");
} else {
  console.log("Update manifest not signed: set KOALA_UPDATE_PRIVATE_KEY_PEM and KOALA_UPDATE_URL to sign.");
}

if (process.platform === "win32") {
  writeFileSync(join(releaseDir, "Uninstall-KoalaChat.ps1"), [
    "param([switch]$PurgeUserData)",
    "$ErrorActionPreference = 'Stop'",
    "$target = Join-Path $env:LOCALAPPDATA 'Programs\\KoalaChat'",
    "$shortcut = Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\KoalaChat.lnk'",
    "if (Test-Path $shortcut) { Remove-Item -LiteralPath $shortcut -Force }",
    "if (Test-Path $target) { Remove-Item -LiteralPath $target -Recurse -Force }",
    "if ($PurgeUserData) {",
    "  $data = Join-Path $env:APPDATA 'koalachat'",
    "  if (Test-Path $data) { Remove-Item -LiteralPath $data -Recurse -Force }",
    "  Write-Host 'Lokale Profildaten wurden entfernt.'",
    "} else {",
    "  Write-Host 'Lokale Profildaten, Schluessel und Entwuerfe bleiben erhalten. Mit -PurgeUserData werden sie geloescht.'",
    "}",
    "Write-Host 'KoalaChat wurde entfernt.'",
  ].join("\r\n"), "utf8");
}

if (process.platform === "win32") {
  writeFileSync(join(releaseDir, "Install-KoalaChat.ps1"), [
    "$ErrorActionPreference = 'Stop'",
    "$source = $PSScriptRoot",
    "$target = Join-Path $env:LOCALAPPDATA 'Programs\\KoalaChat'",
    "New-Item -ItemType Directory -Force -Path $target | Out-Null",
    "Copy-Item -Path (Join-Path $source '*') -Destination $target -Recurse -Force",
    "$wsh = New-Object -ComObject WScript.Shell",
    "$startMenu = Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\KoalaChat.lnk'",
    "$shortcut = $wsh.CreateShortcut($startMenu)",
    "$shortcut.TargetPath = Join-Path $target 'KoalaChat.exe'",
    "$shortcut.IconLocation = Join-Path $target 'KoalaChat.ico'",
    "$shortcut.WorkingDirectory = $target",
    "$shortcut.Save()",
    "Write-Host ('KoalaChat installiert unter: ' + $target)",
  ].join("\r\n"), "utf8");
}

console.log(`Packaged KoalaChat desktop build at: ${releaseDir}`);
console.log(`Executable: ${newBinary}`);
