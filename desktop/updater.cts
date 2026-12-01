import { createHash, timingSafeEqual, verify } from "node:crypto";

export type UpdateManifest = {
  version: string;
  url: string;
  sha512: string;
  releasedAt: string;
  signature: string;
};

const semver = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/u;

export function compareSemver(a: string, b: string): number {
  const left = semver.exec(a);
  const right = semver.exec(b);
  if (!left || !right) throw new Error("Invalid version");
  for (let index = 1; index <= 3; index++) {
    const delta = Number(left[index]) - Number(right[index]);
    if (delta !== 0) return delta < 0 ? -1 : 1;
  }
  return 0;
}

export function canonicalManifest(manifest: Pick<UpdateManifest, "releasedAt" | "sha512" | "url" | "version">): string {
  return JSON.stringify({
    releasedAt: manifest.releasedAt, sha512: manifest.sha512, url: manifest.url, version: manifest.version,
  });
}

export function verifySignedUpdateManifest(manifestJson: string, publicKeyPem: string, currentVersion: string): UpdateManifest {
  if (manifestJson.length > 16_384) throw new Error("Manifest too large");
  const parsed = JSON.parse(manifestJson) as Partial<UpdateManifest>;
  if (!parsed || typeof parsed !== "object") throw new Error("Invalid manifest");
  const { version, url, sha512, releasedAt, signature } = parsed;
  if (typeof version !== "string" || typeof url !== "string" || typeof sha512 !== "string" ||
      typeof releasedAt !== "string" || typeof signature !== "string") throw new Error("Invalid manifest");
  if (!/^[0-9a-f]{128}$/u.test(sha512)) throw new Error("Invalid checksum");
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password) throw new Error("Update URL must be HTTPS");
  if (compareSemver(version, currentVersion) <= 0) throw new Error("Update is not newer than the installed version");
  const valid = verify(null, Buffer.from(canonicalManifest({ releasedAt, sha512, url, version }), "utf8"),
    publicKeyPem, Buffer.from(signature, "base64"));
  if (!valid) throw new Error("Invalid update signature");
  return { version, url, sha512, releasedAt, signature };
}

export function verifyArchiveSha512(bytes: Uint8Array, expectedHex: string): boolean {
  if (!/^[0-9a-f]{128}$/u.test(expectedHex)) return false;
  const actual = createHash("sha512").update(bytes).digest();
  return timingSafeEqual(actual, Buffer.from(expectedHex, "hex"));
}

export type DiagnosticMeta = {
  appVersion: string; platform: string; arch: string; electron: string; node: string;
  activeAccounts: number; vaultFileCount: number;
};

const sensitive = /(@[^\s:@]+:[^\s]+|access[_-]?token|storagePassword|https?:\/\/[^\s]+)/iu;

export function collectRedactedDiagnostics(meta: DiagnosticMeta): string {
  for (const value of [meta.appVersion, meta.platform, meta.arch, meta.electron, meta.node]) {
    if (typeof value !== "string" || value.length > 64 || sensitive.test(value)) {
      throw new Error("Diagnostic field rejected");
    }
  }
  const count = (value: number) => Math.max(0, Math.min(10_000, Math.trunc(Number.isFinite(value) ? value : 0)));
  return JSON.stringify({
    appVersion: meta.appVersion, platform: meta.platform, arch: meta.arch, electron: meta.electron, node: meta.node,
    activeAccounts: count(meta.activeAccounts), vaultFileCount: count(meta.vaultFileCount),
  }, null, 2);
}
