import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";

export type UpdateManifest = {
  version: string;
  url: string;
  sha512: string;
  releasedAt: string;
  expiresAt: string;
  keyId: string;
  signature: string;
  commit?: string;
  manifestVersion?: 2;
  platform?: string;
  arch?: string;
};

/** Trusted update keys by key id. Rotation ships the next key alongside the current one; removal revokes it. */
export type TrustedUpdateKeys = Readonly<Record<string, string>>;

export const maxManifestLifetimeMs = 90 * 24 * 60 * 60 * 1000;

export function updateKeyId(publicKeyPem: string): string {
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Update keys must be Ed25519");
  return createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex").slice(0, 16);
}

export function trustedUpdateKeys(publicKeyPems: readonly string[]): TrustedUpdateKeys {
  return Object.fromEntries(publicKeyPems.map((pem) => [updateKeyId(pem), pem]));
}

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

export function canonicalManifest(
  manifest: Pick<UpdateManifest, "expiresAt" | "keyId" | "releasedAt" | "sha512" | "url" | "version" | "commit" | "manifestVersion" | "platform" | "arch">,
): string {
  if (manifest.manifestVersion === 2) {
    return JSON.stringify({
      arch: manifest.arch ?? "",
      commit: manifest.commit ?? "",
      expiresAt: manifest.expiresAt,
      keyId: manifest.keyId,
      manifestVersion: 2,
      platform: manifest.platform ?? "",
      releasedAt: manifest.releasedAt,
      sha512: manifest.sha512,
      url: manifest.url,
      version: manifest.version,
    });
  }
  return JSON.stringify({
    expiresAt: manifest.expiresAt, keyId: manifest.keyId, releasedAt: manifest.releasedAt,
    sha512: manifest.sha512, url: manifest.url, version: manifest.version,
  });
}

function timestamp(value: string): number {
  const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value) ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(time)) throw new Error("Invalid manifest time");
  return time;
}

export function verifySignedUpdateManifest(
  manifestJson: string, keys: TrustedUpdateKeys | string, currentVersion: string, now = Date.now(),
  expected?: { platform?: string; arch?: string },
): UpdateManifest {
  if (manifestJson.length > 16_384) throw new Error("Manifest too large");
  const parsed = JSON.parse(manifestJson) as Partial<UpdateManifest>;
  if (!parsed || typeof parsed !== "object") throw new Error("Invalid manifest");
  const { version, url, sha512, releasedAt, expiresAt, keyId, signature, commit, manifestVersion, platform, arch } = parsed;
  if (typeof version !== "string" || typeof url !== "string" || typeof sha512 !== "string" ||
      typeof releasedAt !== "string" || typeof expiresAt !== "string" || typeof keyId !== "string" ||
      typeof signature !== "string") throw new Error("Invalid manifest");
  if (commit !== undefined && (typeof commit !== "string" || !/^[0-9a-f]{7,40}$/iu.test(commit))) {
    throw new Error("Invalid manifest commit");
  }
  if (manifestVersion !== undefined && manifestVersion !== 2) throw new Error("Unsupported manifest version");
  if (expected?.platform && ((manifestVersion === 2 && !platform) || (platform !== undefined && platform !== expected.platform))) {
    throw new Error("Update manifest platform mismatch");
  }
  if (expected?.arch && ((manifestVersion === 2 && !arch) || (arch !== undefined && arch !== expected.arch))) {
    throw new Error("Update manifest architecture mismatch");
  }
  if (!/^[0-9a-f]{128}$/u.test(sha512)) throw new Error("Invalid checksum");
  const trusted = typeof keys === "string" ? trustedUpdateKeys([keys]) : keys;
  const publicKeyPem = Object.hasOwn(trusted, keyId) ? trusted[keyId] : undefined;
  if (!publicKeyPem) throw new Error("Untrusted or revoked update key");
  const canonical = canonicalManifest({ expiresAt, keyId, releasedAt, sha512, url, version, commit, manifestVersion, platform, arch });
  const valid = verify(null, Buffer.from(canonical, "utf8"),
    publicKeyPem, Buffer.from(signature, "base64"));
  if (!valid) throw new Error("Invalid update signature");
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password) throw new Error("Update URL must be HTTPS");
  const released = timestamp(releasedAt);
  const expires = timestamp(expiresAt);
  if (expires <= released || expires - released > maxManifestLifetimeMs) throw new Error("Invalid manifest lifetime");
  if (released > now + 5 * 60 * 1000) throw new Error("Manifest is not yet valid");
  if (expires <= now) throw new Error("Update manifest expired");
  if (compareSemver(version, currentVersion) <= 0) throw new Error("Update is not newer than the installed version");
  return {
    version, url, sha512, releasedAt, expiresAt, keyId, signature,
    ...(commit ? { commit } : {}),
    ...(manifestVersion === 2 ? { manifestVersion: 2 as const, platform, arch } : {}),
  };
}

export function verifyArchiveSha512(bytes: Uint8Array, expectedHex: string): boolean {
  if (!/^[0-9a-f]{128}$/u.test(expectedHex)) return false;
  const actual = createHash("sha512").update(bytes).digest();
  return timingSafeEqual(actual, Buffer.from(expectedHex, "hex"));
}

export type DiagnosticMeta = {
  appVersion: string; platform: string; arch: string; electron: string; node: string;
  activeAccounts: number; vaultFileCount: number;
  commit?: string; builtAt?: string;
};

const sensitive = /(@[^\s:@]+:[^\s]+|access[_-]?token|storagePassword|https?:\/\/[^\s]+)/iu;

export function collectRedactedDiagnostics(meta: DiagnosticMeta): string {
  for (const value of [meta.appVersion, meta.platform, meta.arch, meta.electron, meta.node]) {
    if (typeof value !== "string" || value.length > 64 || sensitive.test(value)) {
      throw new Error("Diagnostic field rejected");
    }
  }
  const count = (value: number) => Math.max(0, Math.min(10_000, Math.trunc(Number.isFinite(value) ? value : 0)));
  const out: Record<string, string | number> = {
    appVersion: meta.appVersion, platform: meta.platform, arch: meta.arch, electron: meta.electron, node: meta.node,
    activeAccounts: count(meta.activeAccounts), vaultFileCount: count(meta.vaultFileCount),
  };
  if (typeof meta.commit === "string" && /^[0-9a-f]{7,40}$/iu.test(meta.commit)) out.commit = meta.commit;
  if (typeof meta.builtAt === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/u.test(meta.builtAt)) out.builtAt = meta.builtAt;
  return JSON.stringify(out, null, 2);
}
