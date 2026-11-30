import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
