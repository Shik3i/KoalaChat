import { createRequire } from "node:module";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const { ProfileVault } = require("../dist-main/profile-vault.cjs");

test("attachment vault keeps migrated records readable and authenticates raw binary records", async () => {
  const profile = await mkdtemp(join(tmpdir(), "koala-vault-attachment-"));
  const key = "a".repeat(64);
  const outsideScope = Buffer.from([0, 255, 13, 0, 14]);
  const legacy = { encryptString: (value: string) => Buffer.from(value), decryptString: (bytes: Buffer) => bytes.toString() };
  try {
    const vault = new ProfileVault(profile, legacy);
    const migrated = join(vault.root, "attachments", "legacy");
    const binary = join(vault.root, "attachments", "binary");
    const alternate = join(vault.root, "attachments", "alternate");
    await writeFile(migrated, await vault.encodeAttachment(migrated, outsideScope));
    await vault.enable("local-fixture-passphrase", key);
    expect(await vault.readAttachment(migrated)).toEqual(outsideScope);
    const fixture = Buffer.alloc(4096, 213);
    const encrypted = await vault.encodeAttachment(binary, fixture);
    expect(encrypted.byteLength - fixture.byteLength).toBeLessThan(80);
    await writeFile(binary, encrypted);
    await writeFile(alternate, encrypted);
    await expect(vault.readAttachment(alternate)).rejects.toThrow();
    vault.lock();
    await expect(vault.readAttachment(binary)).rejects.toThrow("Vault is locked");
    const reopened = new ProfileVault(profile, legacy);
    expect(await reopened.unlock(key, true)).toBe(true);
    expect(Buffer.from(await reopened.readAttachment(binary))).toEqual(fixture);
    const damaged = await readFile(binary);
    damaged[damaged.length - 1] ^= 1;
    await writeFile(binary, damaged);
    await expect(reopened.readAttachment(binary)).rejects.toThrow();
  } finally { await rm(profile, { recursive: true, force: true }); }
});
