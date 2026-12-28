import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from "@electron/fuses";
import { buildMacBundle } from "./macos-bundle.mjs";
import { buildSetup } from "./windows-setup.mjs";

const root = process.cwd();
const skipBuild = process.argv.includes("--skip-build");
const production = process.argv.includes("--production");
const externalSigning = process.argv.includes("--external-update-signing");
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
if (externalSigning && (!production || process.platform !== "darwin" || updatePrivateKey)) {
  throw new Error("External update signing is available only for macOS production archives built without a local update key");
}
if (production && ((!updatePrivateKey && !externalSigning) || !extensionPublicKeyFile || skipBuild)) {
  throw new Error("Production packaging requires a fresh build, update signing and an extension catalog public key");
}
const extensionPublicKey = extensionPublicKeyFile ? createPublicKey(readFileSync(extensionPublicKeyFile)) : undefined;
if (extensionPublicKey && extensionPublicKey.asymmetricKeyType !== "ed25519") {
  throw new Error("Extension catalog key must be Ed25519");
}

if (!skipBuild) {
  execFileSync(npmCmd, ["run", "build"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
}

const require = createRequire(import.meta.url);
const { createAppIconIco, createAppIconIcns } = require(resolve(root, "dist-main/icon.cjs"));
const { canonicalManifest, maxManifestLifetimeMs, updateKeyId } = require(resolve(root, "dist-main/updater.cjs"));
const { manifestAssetName } = require(resolve(root, "dist-main/app-update.cjs"));

const electronDist = resolve(root, "node_modules/electron/dist");
// A fresh `npm ci` leaves the binary out until Electron is first used.
if (!existsSync(electronDist)) execFileSync(process.execPath, [resolve(root, "node_modules/electron/install.js")], { stdio: "inherit" });
if (!existsSync(electronDist)) throw new Error("Missing node_modules/electron/dist. Run npm install first.");

const releaseRoot = resolve(root, ".local/release");
mkdirSync(releaseRoot, { recursive: true });
const destination = process.argv.includes("--isolated") ? mkdtempSync(join(releaseRoot, "check-")) : releaseRoot;
const releaseDir = join(destination, `KoalaChat-${process.platform}-${process.arch}`);
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });
const mac = process.platform === "darwin";
// macOS ships an application bundle; the other platforms ship Electron's folder.
const bundle = mac ? join(releaseDir, "KoalaChat.app") : releaseDir;
// The bundle's frameworks are full of relative links that have to stay relative.
// ditto copies them as they are; cpSync turned some into links the signature check rejects.
if (mac) execFileSync("ditto", [join(electronDist, "Electron.app"), bundle], { stdio: "inherit" });
else cpSync(electronDist, bundle, { recursive: true });
const resources = mac ? join(bundle, "Contents", "Resources") : join(releaseDir, "resources");

const defaultApp = join(resources, "default_app.asar");
if (existsSync(defaultApp)) rmSync(defaultApp, { force: true });

const appDir = join(resources, "app");
mkdirSync(appDir, { recursive: true });
cpSync(resolve(root, "package.json"), join(appDir, "package.json"));
cpSync(resolve(root, "dist"), join(appDir, "dist"), { recursive: true });
cpSync(resolve(root, "dist-main"), join(appDir, "dist-main"), { recursive: true });
cpSync(resolve(root, "locales"), join(appDir, "locales"), { recursive: true });
cpSync(resolve(root, "extensions/catalog.json"), join(appDir, "extensions", "catalog.json"));
// The key the installed app checks its updates against.
cpSync(resolve(root, "release/update-public.pem"), join(appDir, "update-public.pem"));
if (extensionPublicKey) {
  writeFileSync(join(appDir, "extensions", "catalog-public.pem"), extensionPublicKey.export({ type: "spki", format: "pem" }));
}
// Release builds ignore lab and test environment switches (desktop/release-env.cts).
if (production) writeFileSync(join(appDir, "release-build"), "");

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
  // Command links in .bin point outside the bundle, which a signed bundle must not contain; the app runs no commands.
  cpSync(pkgPath, target, { recursive: true, filter: (source) => !/[\\/]\.bin$/u.test(source) });
}

// S-04: release binaries cannot run as plain Node, take NODE_OPTIONS or open an inspector.
// Development and smoke-test packages keep them, Playwright drives the app through the inspector.
// Set before the binary is renamed and (on macOS) signed, so the signature covers the fuses.
const electronBinary = mac ? join(bundle, "Contents", "MacOS", "Electron")
  : join(releaseDir, process.platform === "win32" ? "electron.exe" : "electron");
if (production) {
  const fuses = {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  };
  await flipFuses(electronBinary, { version: FuseVersion.V1, ...fuses });
  // Read the wire back: a release must not ship with a fuse silently left as it was.
  const wire = await getCurrentFuseWire(electronBinary);
  for (const [option, enabled] of Object.entries(fuses)) {
    if (wire[option] !== (enabled ? FuseState.ENABLE : FuseState.DISABLE)) throw new Error(`Electron fuse ${option} was not set`);
  }
  console.log("Electron fuses set for the release build.");
}
const packageVersion = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
let buildCommit = process.env.GITHUB_SHA ?? "";
if (!buildCommit) {
  try {
    buildCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch { buildCommit = ""; }
}
const builtAt = new Date().toISOString();
writeFileSync(join(appDir, "build-info.json"), JSON.stringify({
  version: packageVersion,
  ...(buildCommit && /^[0-9a-f]{7,40}$/iu.test(buildCommit) ? { commit: buildCommit } : {}),
  platform: process.platform,
  arch: process.arch,
  builtAt,
}, null, 2) + "\n", "utf8");
const appIcon = readFileSync(join(appDir, "dist", "brand", "icon.png"));
const iconFile = join(releaseDir, "KoalaChat.ico");
let newBinary;
if (mac) {
  newBinary = buildMacBundle({ bundle, version: packageVersion, icon: createAppIconIcns(appIcon) });
} else {
  newBinary = join(releaseDir, process.platform === "win32" ? "KoalaChat.exe" : "koalachat");
  const oldBinary = join(releaseDir, process.platform === "win32" ? "electron.exe" : "electron");
  if (existsSync(oldBinary)) renameSync(oldBinary, newBinary);
  writeFileSync(iconFile, createAppIconIco(appIcon));
}
if (process.platform === "win32") {
  buildSetup({ output: join(releaseDir, "Uninstall-KoalaChat.exe"), icon: iconFile, version: packageVersion });
}

const archiveName = basename(releaseDir) + (process.platform === "win32" || mac ? ".zip" : ".tar.gz");
const archive = join(dirname(releaseDir), archiveName);
const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const archiveCommand = process.platform === "win32" ? "-acf" : "-czf";
// One named top-level folder: entries below "./" are invisible to the Windows Explorer.
rmSync(archive, { force: true });
// ditto keeps the bundle's links, permissions and signature intact.
if (mac) execFileSync("ditto", ["-c", "-k", "--keepParent", bundle, archive], { stdio: "inherit" });
else execFileSync(tar, [archiveCommand, archive, "-C", dirname(releaseDir), basename(releaseDir)], { stdio: "inherit", windowsHide: true });
const sha256Hash = createHash("sha256");
const sha512Hash = createHash("sha512");
for await (const chunk of createReadStream(archive)) {
  sha256Hash.update(chunk);
  sha512Hash.update(chunk);
}
const sha256 = sha256Hash.digest("hex");
const sha512 = sha512Hash.digest("hex");
writeFileSync(archive + ".sha256", `${sha256}  ${archiveName}\n`, "utf8");
const manifestPath = join(dirname(releaseDir), manifestAssetName());
if (updatePrivateKey && updateUrl) {
  const lifetimeDays = Number(process.env.KOALA_UPDATE_TTL_DAYS ?? 90);
  if (!Number.isInteger(lifetimeDays) || lifetimeDays < 1 || lifetimeDays * 86_400_000 > maxManifestLifetimeMs) {
    throw new Error("KOALA_UPDATE_TTL_DAYS must be a whole number of days within the manifest lifetime limit");
  }
  const released = new Date();
  const manifest = {
    releasedAt: released.toISOString(),
    expiresAt: new Date(released.getTime() + lifetimeDays * 86_400_000).toISOString(),
    keyId: updateKeyId(createPublicKey(updatePrivateKey).export({ type: "spki", format: "pem" }).toString()),
    sha512, url: updateUrl.href, version: packageVersion,
    ...(buildCommit && /^[0-9a-f]{7,40}$/iu.test(buildCommit) ? { commit: buildCommit } : {}),
  };
  const canonical = canonicalManifest(manifest);
  const signature = sign(null, Buffer.from(canonical, "utf8"), updatePrivateKey).toString("base64");
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, signature }, null, 2), "utf8");
  console.log("Signed update manifest written.");
} else {
  rmSync(manifestPath, { force: true });
  console.log("Update manifest not signed: set KOALA_UPDATE_PRIVATE_KEY_PEM and KOALA_UPDATE_URL to sign.");
}

if (process.platform === "win32") {
  const setup = join(dirname(releaseDir), "KoalaChat-Setup-x64.exe");
  buildSetup({ output: setup, icon: iconFile, version: packageVersion, payload: archive });
  const setupHash = createHash("sha256").update(readFileSync(setup)).digest("hex");
  writeFileSync(setup + ".sha256", `${setupHash}  ${basename(setup)}\n`, "utf8");
  console.log(`Installer: ${setup}`);
}

console.log(`Packaged KoalaChat desktop build at: ${releaseDir}`);
console.log(`Executable: ${newBinary}`);
