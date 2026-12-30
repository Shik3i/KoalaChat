import { expect, test } from "@playwright/test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  canonicalManifest, updateKeyId, verifyArchiveSha512, verifySignedUpdateManifest,
} = require("../dist-main/updater.cjs") as typeof import("../desktop/updater.cts");

test("Update manifest v1 stays compatible and v2 rejects cross-platform/arch mismatch (REL-03)", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const keyId = updateKeyId(pubPem);
  const sha512 = createHash("sha512").update("archive").digest("hex");
  const now = Date.parse("2026-12-30T00:00:00.000Z");

  const v1Base = {
    version: "1.0.0",
    url: "https://github.com/Shik3i/KoalaChat/releases/download/v1.0.0/app.zip",
    sha512,
    releasedAt: "2026-12-29T00:00:00.000Z",
    expiresAt: "2027-02-01T00:00:00.000Z",
    keyId,
  };
  const v1Sig = sign(null, Buffer.from(canonicalManifest(v1Base), "utf8"), privateKey).toString("base64");
  const verifiedV1 = verifySignedUpdateManifest(JSON.stringify({ ...v1Base, signature: v1Sig }), pubPem, "0.15.2", now);
  expect(verifiedV1.version).toBe("1.0.0");

  const v2Base = { ...v1Base, manifestVersion: 2 as const, platform: "win32", arch: "x64", commit: "abcdef1" };
  const v2Sig = sign(null, Buffer.from(canonicalManifest(v2Base), "utf8"), privateKey).toString("base64");
  const v2Json = JSON.stringify({ ...v2Base, signature: v2Sig });
  expect(verifySignedUpdateManifest(v2Json, pubPem, "0.15.2", now, { platform: "win32", arch: "x64" }).manifestVersion).toBe(2);
  expect(() => verifySignedUpdateManifest(v2Json, pubPem, "0.15.2", now, { platform: "darwin", arch: "arm64" })).toThrow(/platform mismatch/iu);
  expect(() => verifySignedUpdateManifest(v2Json, pubPem, "0.15.2", now, { platform: "win32", arch: "arm64" })).toThrow(/architecture mismatch/iu);

  // Missing platform on v2 manifest must fail when caller expects a platform
  const v2NoPlat = { ...v1Base, manifestVersion: 2 as const, arch: "x64", commit: "abcdef1" };
  const v2NoPlatSig = sign(null, Buffer.from(canonicalManifest(v2NoPlat), "utf8"), privateKey).toString("base64");
  expect(() => verifySignedUpdateManifest(JSON.stringify({ ...v2NoPlat, signature: v2NoPlatSig }), pubPem, "0.15.2", now, { platform: "win32", arch: "x64" })).toThrow(/platform mismatch/iu);

  // Tampered commit invalidates v2 signature
  const tampered = JSON.stringify({ ...v2Base, commit: "1234567", signature: v2Sig });
  expect(() => verifySignedUpdateManifest(tampered, pubPem, "0.15.2", now)).toThrow(/signature/iu);

  expect(verifyArchiveSha512(Buffer.from("archive"), sha512)).toBe(true);
  expect(verifyArchiveSha512(Buffer.from("tampered"), sha512)).toBe(false);
});
