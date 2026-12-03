import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";

const root = process.cwd();
const skipBuild = process.argv.includes("--skip-build");
const production = process.argv.includes("--production");
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const extensionPublicKeyFile = process.env.KOALA_EXTENSION_PUBLIC_KEY_FILE;
const updatePrivateKey = process.env.KOALA_UPDATE_PRIVATE_KEY_PEM
  ? createPrivateKey(process.env.KOALA_UPDATE_PRIVATE_KEY_PEM) : undefined;
const updateUrl = process.env.KOALA_UPDATE_URL ? new URL(process.env.KOALA_UPDATE_URL) : undefined;
if (Boolean(updatePrivateKey) !== Boolean(updateUrl) ||
    (updatePrivateKey && updatePrivateKey.asymmetricKeyType !== "ed25519") ||
    (updateUrl && (updateUrl.protocol !== "https:" || updateUrl.username || updateUrl.password))) {
  throw new Error("Desktop updates require an Ed25519 key and a credential-free HTTPS archive URL");
}
if (production && (!updatePrivateKey || !extensionPublicKeyFile || skipBuild)) {
  throw new Error("Production packaging requires a fresh build, an Ed25519 update key and an extension catalog public key");
}
const extensionPublicKey = extensionPublicKeyFile ? createPublicKey(readFileSync(extensionPublicKeyFile)) : undefined;
if (extensionPublicKey && extensionPublicKey.asymmetricKeyType !== "ed25519") {
  throw new Error("Extension catalog key must be Ed25519");
}

if (!skipBuild) {
  execFileSync(npmCmd, ["run", "build"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
}

const require = createRequire(import.meta.url);
const { createAppIconIco } = require(resolve(root, "dist-main/icon.cjs"));
const { canonicalManifest, maxManifestLifetimeMs, updateKeyId } = require(resolve(root, "dist-main/updater.cjs"));

const electronDist = resolve(root, "node_modules/electron/dist");
if (!existsSync(electronDist)) {
  throw new Error("Missing node_modules/electron/dist. Run npm install first.");
}

const releaseRoot = resolve(root, ".local/release");
mkdirSync(releaseRoot, { recursive: true });
const destination = process.argv.includes("--isolated") ? mkdtempSync(join(releaseRoot, "check-")) : releaseRoot;
const releaseDir = join(destination, `KoalaChat-${process.platform}-${process.arch}`);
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
cpSync(resolve(root, "locales"), join(appDir, "locales"), { recursive: true });
cpSync(resolve(root, "extensions/catalog.json"), join(appDir, "extensions", "catalog.json"));
if (extensionPublicKey) {
  writeFileSync(join(appDir, "extensions", "catalog-public.pem"), extensionPublicKey.export({ type: "spki", format: "pem" }));
}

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

writeFileSync(join(releaseDir, "KoalaChat.ico"), createAppIconIco(readFileSync(join(appDir, "dist", "brand", "icon.png"))));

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
  // Stage first, then swap directories. The previous installation is kept until the new one
  // is complete, so an interrupted or failed update leaves the last working version in place.
  writeFileSync(join(releaseDir, "Install-KoalaChat.ps1"), [
    "$ErrorActionPreference = 'Stop'",
    "$source = $PSScriptRoot",
    "$programs = Join-Path $env:LOCALAPPDATA 'Programs'",
    "$target = Join-Path $programs 'KoalaChat'",
    "$staging = Join-Path $programs 'KoalaChat.staging'",
    "$previous = Join-Path $programs 'KoalaChat.previous'",
    "New-Item -ItemType Directory -Force -Path $programs | Out-Null",
    "if (Get-Process -Name KoalaChat -ErrorAction SilentlyContinue | Where-Object { $_.Path -like ($target + '*') }) {",
    "  throw 'KoalaChat laeuft noch. Bitte zuerst beenden.'",
    "}",
    "if ((Test-Path $previous) -and -not (Test-Path (Join-Path $target 'KoalaChat.exe'))) {",
    "  if (Test-Path $target) { Remove-Item -LiteralPath $target -Recurse -Force }",
    "  Rename-Item -LiteralPath $previous -NewName 'KoalaChat'",
    "  Write-Host 'Unterbrochene Aktualisierung erkannt, letzte Version wiederhergestellt.'",
    "}",
    "if (Test-Path $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }",
    "Copy-Item -LiteralPath $source -Destination $staging -Recurse -Force",
    "foreach ($required in @('KoalaChat.exe', 'resources\\app\\dist-main\\main.cjs', 'resources\\app\\extensions\\catalog.json')) {",
    "  if (-not (Test-Path (Join-Path $staging $required))) {",
    "    Remove-Item -LiteralPath $staging -Recurse -Force",
    "    throw ('Paket unvollstaendig: ' + $required)",
    "  }",
    "}",
    "if (Test-Path $previous) { Remove-Item -LiteralPath $previous -Recurse -Force }",
    "if (Test-Path $target) { Rename-Item -LiteralPath $target -NewName 'KoalaChat.previous' }",
    "try {",
    "  Rename-Item -LiteralPath $staging -NewName 'KoalaChat'",
    "} catch {",
    "  if (Test-Path $previous) { Rename-Item -LiteralPath $previous -NewName 'KoalaChat' }",
    "  throw",
    "}",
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

const archiveName = basename(releaseDir) + (process.platform === "win32" ? ".zip" : ".tar.gz");
const archive = join(dirname(releaseDir), archiveName);
const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const archiveCommand = process.platform === "win32" ? "-acf" : "-czf";
execFileSync(tar, [archiveCommand, archive, "-C", releaseDir, "."], { stdio: "inherit", windowsHide: true });
const sha256Hash = createHash("sha256");
const sha512Hash = createHash("sha512");
for await (const chunk of createReadStream(archive)) {
  sha256Hash.update(chunk);
  sha512Hash.update(chunk);
}
const sha256 = sha256Hash.digest("hex");
const sha512 = sha512Hash.digest("hex");
writeFileSync(archive + ".sha256", `${sha256}  ${archiveName}\n`, "utf8");
const packageVersion = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
const manifestPath = join(dirname(releaseDir), "latest-manifest.json");
if (updatePrivateKey && updateUrl) {
  const lifetimeDays = Number(process.env.KOALA_UPDATE_TTL_DAYS ?? 30);
  if (!Number.isInteger(lifetimeDays) || lifetimeDays < 1 || lifetimeDays * 86_400_000 > maxManifestLifetimeMs) {
    throw new Error("KOALA_UPDATE_TTL_DAYS must be a whole number of days within the manifest lifetime limit");
  }
  const released = new Date();
  const manifest = {
    releasedAt: released.toISOString(),
    expiresAt: new Date(released.getTime() + lifetimeDays * 86_400_000).toISOString(),
    keyId: updateKeyId(createPublicKey(updatePrivateKey).export({ type: "spki", format: "pem" }).toString()),
    sha512, url: updateUrl.href, version: packageVersion,
  };
  const canonical = canonicalManifest(manifest);
  const signature = sign(null, Buffer.from(canonical, "utf8"), updatePrivateKey).toString("base64");
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, signature }, null, 2), "utf8");
  console.log("Signed update manifest written.");
} else {
  rmSync(manifestPath, { force: true });
  console.log("Update manifest not signed: set KOALA_UPDATE_PRIVATE_KEY_PEM and KOALA_UPDATE_URL to sign.");
}

console.log(`Packaged KoalaChat desktop build at: ${releaseDir}`);
console.log(`Executable: ${newBinary}`);
