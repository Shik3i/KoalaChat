// Verifies a packaged desktop release: Ed25519 manifest signature against the trusted key set,
// manifest lifetime, SHA-512 of the archive and the required archive members.
//
//   node scripts/verify-release.mjs --archive <zip> --manifest <json> --public-key <pem>[,<pem>...]
//   node scripts/verify-release.mjs --self-test   (CI: isolated package with an ephemeral key)
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { copyFileSync, createReadStream, readFileSync, rmSync, appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";

const root = process.cwd();
const require = createRequire(import.meta.url);
const updater = require(resolve(root, "dist-main/updater.cjs"));
const { manifestAssetName } = require(resolve(root, "dist-main/app-update.cjs"));
// The archive holds exactly one named folder, so the Windows Explorer can open and extract it.
const macMembers = [
  "KoalaChat.app/Contents/MacOS/KoalaChat",
  "KoalaChat.app/Contents/Resources/app/dist-main/main.cjs",
  "KoalaChat.app/Contents/Resources/app/extensions/catalog.json",
  "KoalaChat.app/Contents/Resources/app/update-public.pem",
  "KoalaChat.app/Contents/Resources/app/release-build",
];
const windowsMembers = [
  "KoalaChat.exe",
  "Uninstall-KoalaChat.exe",
  "resources/app/dist-main/main.cjs",
  "resources/app/dist-main/whisper-sandbox.exe",
  "resources/app/extensions/catalog.json",
  "resources/app/update-public.pem",
  "resources/app/release-build",
];

function argument(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

async function sha512(path) {
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function archiveMembers(archive) {
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  return execFileSync(tar, ["-tf", archive], { encoding: "utf8", windowsHide: true })
    .split(/\r?\n/u).map((entry) => entry.replace(/\\/gu, "/")).filter(Boolean);
}

export async function verifyRelease({ archive, manifestJson, publicKeys, currentVersion = "0.0.0", now = Date.now(), requireReleaseBuild = true }) {
  const manifest = updater.verifySignedUpdateManifest(manifestJson, updater.trustedUpdateKeys(publicKeys), currentVersion, now);
  if (await sha512(archive) !== manifest.sha512) {
    throw new Error("Archive checksum does not match the signed manifest");
  }
  const listed = archiveMembers(archive);
  const name = basename(archive);
  const mac = /^KoalaChat-darwin-(arm64|x64)\.zip$/u.test(name);
  const winMatch = /^KoalaChat-(win32|linux)-(x64|arm64)\.(?:zip|tar\.gz)$/u.exec(name);
  const archiveRoot = mac ? "KoalaChat.app/" : winMatch ? `KoalaChat-${winMatch[1]}-${winMatch[2]}/` : `KoalaChat-${process.platform}-${process.arch}/`;
  const baseMembers = mac ? macMembers : windowsMembers.map((member) => archiveRoot + member);
  const requiredMembers = requireReleaseBuild ? baseMembers : baseMembers.filter((m) => !m.endsWith("/release-build"));
  const outside = listed.find((member) => /(?:^|\/)\.\.(?:\/|$)/u.test(member) ||
    (!member.startsWith(archiveRoot) && !(mac && member.startsWith("__MACOSX/"))));
  if (outside) throw new Error("Archive entry outside its top-level folder: " + outside);
  const members = new Set(listed);
  for (const member of requiredMembers) {
    if (!members.has(member)) throw new Error("Archive is missing " + member);
  }
  return manifest;
}

async function expectRejected(label, action, pattern) {
  try {
    await action();
  } catch (error) {
    if (!pattern.test(String(error?.message ?? error))) throw new Error(`${label}: unexpected error ${error?.message}`);
    console.log(`  rejected as expected: ${label}`);
    return;
  }
  throw new Error(`${label} was accepted`);
}

async function selfTest() {
  const current = generateKeyPairSync("ed25519");
  const next = generateKeyPairSync("ed25519");
  const pem = (key) => key.publicKey.export({ type: "spki", format: "pem" }).toString();
  const packaged = spawnSync(process.execPath, ["scripts/package-desktop.mjs", "--skip-build", "--isolated"], {
    encoding: "utf8",
    env: {
      ...process.env,
      KOALA_UPDATE_URL: "https://updates.koalachat.invalid/KoalaChat-win32-x64.zip",
      KOALA_UPDATE_PRIVATE_KEY_PEM: current.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    },
  });
  if (packaged.status !== 0) throw new Error(packaged.stderr || packaged.stdout || "Isolated package failed");
  const releaseDir = /^Packaged KoalaChat desktop build at: (.+)$/mu.exec(packaged.stdout)?.[1]?.trim();
  if (!releaseDir) throw new Error("Package output did not name the release directory");
  const isolated = dirname(releaseDir);
  try {
    const archive = join(isolated, basename(releaseDir) + (process.platform === "win32" || process.platform === "darwin" ? ".zip" : ".tar.gz"));
    const manifestJson = readFileSync(join(isolated, manifestAssetName()), "utf8");
    const manifest = await verifyRelease({ archive, manifestJson, publicKeys: [pem(current)], requireReleaseBuild: false });
    console.log(`  verified ${basename(archive)} ${manifest.version}, key ${manifest.keyId}, expires ${manifest.expiresAt}`);

    // Rotation: the client trusts current + next, the release is still signed with current.
    await verifyRelease({ archive, manifestJson, publicKeys: [pem(next), pem(current)], requireReleaseBuild: false });
    console.log("  verified with rotated key set");
    await expectRejected("revoked signing key", () => verifyRelease({ archive, manifestJson, publicKeys: [pem(next)], requireReleaseBuild: false }), /Untrusted or revoked/u);

    const tampered = archive + ".tampered";
    copyFileSync(archive, tampered);
    appendFileSync(tampered, Buffer.from([0]));
    await expectRejected("modified archive copy", () => verifyRelease({ archive: tampered, manifestJson, publicKeys: [pem(current)], requireReleaseBuild: false }), /checksum/u);

    const expiredAt = Date.parse(JSON.parse(manifestJson).expiresAt) + 1;
    await expectRejected("expired manifest", () => verifyRelease({ archive, manifestJson, publicKeys: [pem(current)], now: expiredAt, requireReleaseBuild: false }), /expired/u);

    const parsed = JSON.parse(manifestJson);
    const forged = { ...parsed, expiresAt: new Date(Date.parse(parsed.expiresAt) + 86_400_000).toISOString() };
    await expectRejected("extended expiry without re-signing", () => verifyRelease({
      archive, manifestJson: JSON.stringify(forged), publicKeys: [pem(current)], requireReleaseBuild: false,
    }), /signature/u);

    const resigned = { ...parsed, keyId: updater.updateKeyId(pem(next)) };
    resigned.signature = sign(null, Buffer.from(updater.canonicalManifest(resigned), "utf8"), next.privateKey).toString("base64");
    await verifyRelease({ archive, manifestJson: JSON.stringify(resigned), publicKeys: [pem(next)], requireReleaseBuild: false });
    console.log("  verified release re-signed with the next key");
    console.log("Release verification self-test passed.");
  } finally {
    rmSync(isolated, { recursive: true, force: true });
  }
}

if (process.argv.includes("--self-test")) {
  await selfTest();
} else {
  const archive = argument("--archive");
  const manifestPath = argument("--manifest");
  const keyFiles = argument("--public-key")?.split(",").filter(Boolean) ?? [];
  if (!archive || !manifestPath || !keyFiles.length) {
    throw new Error("Usage: verify-release.mjs --archive <file> --manifest <file> --public-key <pem>[,<pem>]");
  }
  const manifest = await verifyRelease({
    archive, manifestJson: readFileSync(manifestPath, "utf8"),
    publicKeys: keyFiles.map((file) => readFileSync(file, "utf8")),
    currentVersion: argument("--current-version") ?? "0.0.0",
  });
  console.log(`Release ${manifest.version} verified (key ${manifest.keyId}, expires ${manifest.expiresAt}).`);
}
