// Signs a desktop release archive into an Ed25519 update manifest (e.g. for macOS artifacts
// built on GitHub Actions and attached to a release from the maintainer's machine).
//
//   node scripts/sign-update-manifest.mjs --archive <zip> [--version <X.Y.Z>] [--url <https-url>] [--out <manifest.json>]
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";

const root = process.cwd();
const require = createRequire(import.meta.url);
const { canonicalManifest, maxManifestLifetimeMs, updateKeyId, verifySignedUpdateManifest } = require(resolve(root, "dist-main/updater.cjs"));

function argument(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

const archive = argument("--archive");
if (!archive) {
  throw new Error("Usage: sign-update-manifest.mjs --archive <file> [--version <X.Y.Z>] [--url <https-url>] [--out <manifest.json>]");
}
const archivePath = resolve(archive);
const archiveName = basename(archivePath);
const version = argument("--version") ?? JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
const repo = process.env.KOALA_GITHUB_REPO ?? "Shik3i/KoalaChat";
const url = new URL(argument("--url") ?? `https://github.com/${repo}/releases/download/v${version}/${archiveName}`);
if (url.protocol !== "https:" || url.username || url.password) {
  throw new Error("Update URL must be credential-free HTTPS");
}

const keyPem = process.env.KOALA_UPDATE_PRIVATE_KEY_PEM
  ?? readFileSync(resolve(process.env.KOALA_UPDATE_KEY_FILE ?? ".local/release-keys/update-private.pem"), "utf8");
const privateKey = createPrivateKey(keyPem);
if (privateKey.asymmetricKeyType !== "ed25519") {
  throw new Error("Update signing key must be Ed25519");
}
const publicPem = createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();

const lifetimeDays = Number(process.env.KOALA_UPDATE_TTL_DAYS ?? 90);
if (!Number.isInteger(lifetimeDays) || lifetimeDays < 1 || lifetimeDays * 86_400_000 > maxManifestLifetimeMs) {
  throw new Error("KOALA_UPDATE_TTL_DAYS must be a whole number of days within the manifest lifetime limit");
}

const hash = createHash("sha512");
for await (const chunk of createReadStream(archivePath)) hash.update(chunk);
const sha512 = hash.digest("hex");

const commit = argument("--commit") ?? process.env.GITHUB_SHA ?? "";
const released = new Date();
const manifest = {
  releasedAt: released.toISOString(),
  expiresAt: new Date(released.getTime() + lifetimeDays * 86_400_000).toISOString(),
  keyId: updateKeyId(publicPem),
  sha512,
  url: url.href,
  version,
  ...(commit && /^[0-9a-f]{7,40}$/iu.test(commit) ? { commit } : {}),
};
const signature = sign(null, Buffer.from(canonicalManifest(manifest), "utf8"), privateKey).toString("base64");
const json = JSON.stringify({ ...manifest, signature }, null, 2);

// Verify the generated manifest against the archive hash and public key before writing.
verifySignedUpdateManifest(json, publicPem, "0.0.0");

const defaultName = /^KoalaChat-(.+)\.(?:zip|tar\.gz)$/u.exec(archiveName)?.[1];
const outPath = resolve(argument("--out") ?? join(dirname(archivePath), defaultName && defaultName !== "win32-x64"
  ? `latest-manifest-${defaultName}.json`
  : "latest-manifest.json"));
writeFileSync(outPath, json, "utf8");
console.log(`Signed update manifest written: ${outPath} (version ${version}, key ${manifest.keyId})`);
