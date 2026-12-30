import { createCipheriv, createDecipheriv, randomBytes, scrypt, webcrypto } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const protectionName = "protection.json";
const nonceBytes = 12;
const tagBytes = 16;
const keyBytes = 32;
const binaryMarker = Buffer.from("KoalaChat:attachment:1\0");

type LegacyStorage = {
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
};

type Protection = { version: 1; salt: string; passphrase: string; recovery: string };

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase, salt, keyBytes, { N: 131_072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

function seal(bytes: Buffer, key: Buffer, context: string): Buffer {
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

function unseal(bytes: Buffer, key: Buffer, context: string): Buffer {
  if (bytes.length < nonceBytes + tagBytes) throw new Error("Invalid vault record");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, nonceBytes));
  decipher.setAuthTag(bytes.subarray(nonceBytes, nonceBytes + tagBytes));
  decipher.setAAD(Buffer.from(context));
  return Buffer.concat([decipher.update(bytes.subarray(nonceBytes + tagBytes)), decipher.final()]);
}

function atomicWrite(path: string, bytes: Buffer) {
  const tmp = path + ".tmp";
  try {
    writeFileSync(tmp, bytes, { mode: 0o600, flush: true });
    renameSync(tmp, path);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

async function renameWithRetry(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code === "EPERM" || code === "EBUSY") && attempt < 4) {
        await new Promise((r) => setTimeout(r, 25 * (1 << attempt)));
        continue;
      }
      throw error;
    }
  }
}

async function atomicWriteAsync(path: string, bytes: Buffer, flush = false) {
  const tmp = path + ".tmp";
  try {
    await writeFile(tmp, bytes, { mode: 0o600, flush });
    await renameWithRetry(tmp, path);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

// Operate only on app-owned migration directories. Never follow links.
function removeTree(path: string) {
  if (!existsSync(path)) return;
  const entry = lstatSync(path);
  if (entry.isDirectory() && !entry.isSymbolicLink()) {
    for (const child of readdirSync(path)) removeTree(join(path, child));
    rmdirSync(path);
  } else {
    unlinkSync(path);
  }
}

async function removeTreeAsync(path: string) {
  let entry;
  try { entry = await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (entry.isDirectory() && !entry.isSymbolicLink()) {
    for (const child of await readdir(path)) await removeTreeAsync(join(path, child));
    await rmdir(path);
  } else {
    await unlink(path);
  }
}

async function copyVaultAsync(source: string, target: string, legacy: LegacyStorage, key: Buffer, parent = "") {
  await mkdir(target, { mode: 0o700 });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    const id = parent + entry.name;
    if (entry.isDirectory()) await copyVaultAsync(from, to, legacy, key, id + "/");
    else if (entry.isFile()) {
      if (entry.name.endsWith(".tmp")) continue;
      const raw = await readFile(from);
      const clear = Buffer.from(legacy.decryptString(raw));
      try { await atomicWriteAsync(to, seal(clear, key, "record:" + id), true); }
      finally { clear.fill(0); }
      await new Promise((r) => setImmediate(r));
    } else {
      throw new Error("Invalid vault entry");
    }
  }
}

export class ProfileVault {
  readonly root: string;
  private readonly stage: string;
  private readonly previous: string;
  private _configured: boolean;
  private key?: Buffer;
  private cryptoKey?: webcrypto.CryptoKey;
  private busy = false;
  private nextAttempt = 0;
  private readonly pendingWrites = new Map<string, { value: string; flush: boolean; waiters: Array<{ resolve: () => void; reject: (err: unknown) => void }> }>();
  private readonly writeDrains = new Map<string, Promise<void>>();

  constructor(userData: string, private readonly legacy: LegacyStorage) {
    mkdirSync(userData, { recursive: true, mode: 0o700 });
    const home = realpathSync(userData);
    this.root = join(home, "vault");
    this.stage = join(home, "vault-private-staging");
    this.previous = join(home, "vault-private-previous");
    for (const path of [this.root, this.stage, this.previous]) {
      if (existsSync(path) && (!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink())) {
        throw new Error("Invalid vault directory");
      }
    }
    this._configured = existsSync(join(this.root, protectionName));
    if (existsSync(this.previous)) {
      if (!existsSync(this.root) && existsSync(join(this.stage, protectionName))) renameSync(this.stage, this.root);
      if (!existsSync(this.root)) renameSync(this.previous, this.root);
      this._configured = existsSync(join(this.root, protectionName));
      if (this._configured) removeTree(this.previous);
      else if (existsSync(this.previous)) throw new Error("Incomplete vault migration");
    }
    removeTree(this.stage);
    mkdirSync(join(this.root, "attachments"), { recursive: true, mode: 0o700 });
  }

  get configured() { return this._configured; }
  get locked() { return this._configured && !this.key; }

  lock() {
    this.key?.fill(0);
    this.key = undefined;
    this.cryptoKey = undefined;
  }

  private async importAesKey(key: Buffer): Promise<webcrypto.CryptoKey> {
    const raw = new Uint8Array(key);
    try {
      return await webcrypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    } finally {
      raw.fill(0);
    }
  }

  async enable(passphrase: string, recoveryCode: string) {
    if (this.busy || this._configured) throw new Error("Vault already protected");
    if (passphrase.length < 12 || passphrase.length > 1024 || !/^[0-9a-f]{64}$/u.test(recoveryCode)) {
      throw new Error("Invalid vault credentials");
    }
    this.busy = true;
    const key = randomBytes(keyBytes);
    const recovery = Buffer.from(recoveryCode, "hex");
    let derived: Buffer | undefined;
    try {
      const salt = randomBytes(16);
      derived = await deriveKey(passphrase, salt);
      const protection: Protection = {
        version: 1,
        salt: salt.toString("base64"),
        passphrase: seal(key, derived, "passphrase").toString("base64"),
        recovery: seal(key, recovery, "recovery").toString("base64"),
      };
      await Promise.allSettled([...this.writeDrains.values()]);
      await copyVaultAsync(this.root, this.stage, this.legacy, key);
      await atomicWriteAsync(join(this.stage, protectionName), Buffer.from(JSON.stringify(protection)), true);
      await renameWithRetry(this.root, this.previous);
      try { await renameWithRetry(this.stage, this.root); }
      catch (error) {
        await renameWithRetry(this.previous, this.root);
        throw error;
      }
      await removeTreeAsync(this.previous);
      this._configured = true;
      this.key = Buffer.from(key);
      this.cryptoKey = await this.importAesKey(this.key);
    } finally {
      derived?.fill(0);
      recovery.fill(0);
      key.fill(0);
      this.busy = false;
      if (existsSync(this.root)) await removeTreeAsync(this.stage).catch(() => {});
    }
  }

  async unlock(credential: string, viaRecovery: boolean) {
    if (!this.locked || this.busy || Date.now() < this.nextAttempt || credential.length > 1024) return false;
    if (viaRecovery && !/^[0-9a-f]{64}$/iu.test(credential)) return false;
    this.busy = true;
    let wrapping: Buffer | undefined;
    try {
      const header = JSON.parse(readFileSync(join(this.root, protectionName), "utf8")) as Protection;
      const salt = Buffer.from(header.salt, "base64");
      if (header.version !== 1 || salt.length !== 16) throw new Error("Invalid vault header");
      wrapping = viaRecovery ? Buffer.from(credential, "hex") : await deriveKey(credential, salt);
      const key = unseal(Buffer.from(viaRecovery ? header.recovery : header.passphrase, "base64"),
        wrapping, viaRecovery ? "recovery" : "passphrase");
      if (key.length !== keyBytes) { key.fill(0); throw new Error("Invalid vault key"); }
      this.key = key;
      this.cryptoKey = await this.importAesKey(key);
      return true;
    } catch {
      this.nextAttempt = Date.now() + 1000;
      return false;
    } finally {
      wrapping?.fill(0);
      this.busy = false;
    }
  }

  private context(path: string) {
    const id = relative(this.root, resolve(path));
    if (!id || id.startsWith("..") || id === protectionName ||
        (dirname(path) !== this.root && dirname(path) !== join(this.root, "attachments") &&
          dirname(path) !== join(this.root, "media-cache") &&
          dirname(path) !== join(this.root, "transcript-spool") && dirname(path) !== join(this.root, "transcript-audio"))) {
      throw new Error("Invalid vault record path");
    }
    return "record:" + id.split(sep).join("/");
  }

  encode(path: string, value: string) {
    if (this.busy) throw new Error("Vault migration in progress");
    const context = this.context(path);
    if (!this.configured) return this.legacy.encryptString(value);
    if (!this.key) throw new Error("Vault is locked");
    const clear = Buffer.from(value);
    try { return seal(clear, this.key, context); }
    finally { clear.fill(0); }
  }

  async encodeAttachment(path: string, bytes: Uint8Array) {
    if (this.busy) throw new Error("Vault migration in progress");
    const context = this.context(path);
    if (!this.configured) return this.legacy.encryptString(Buffer.from(bytes).toString("base64"));
    const key = this.key;
    if (!key) throw new Error("Vault is locked");
    const cryptoKey = this.cryptoKey ?? (this.cryptoKey = await this.importAesKey(key));
    if (this.key !== key) throw new Error("Vault is locked");
    const nonce = new Uint8Array(randomBytes(nonceBytes));
    const encoded = await webcrypto.subtle.encrypt({
      name: "AES-GCM", iv: nonce, additionalData: new TextEncoder().encode("binary:" + context),
    }, cryptoKey,
    bytes.buffer instanceof ArrayBuffer ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes));
    if (this.key !== key) throw new Error("Vault is locked");
    return Buffer.concat([binaryMarker, nonce, Buffer.from(encoded)]);
  }

  async readAttachment(path: string): Promise<Uint8Array> {
    const context = this.context(path);
    if (this.locked) throw new Error("Vault is locked");
    const key = this.key;
    let stored: Buffer;
    try { stored = await readFile(path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Uint8Array();
      throw error;
    }
    if (this.key !== key || this.locked) throw new Error("Vault is locked");
    if (!key) return Buffer.from(this.legacy.decryptString(stored), "base64");
    if (!stored.subarray(0, binaryMarker.length).equals(binaryMarker)) {
      const clear = unseal(stored, key, context);
      try { return Buffer.from(clear.toString(), "base64"); }
      finally { clear.fill(0); }
    }
    const header = binaryMarker.length + nonceBytes;
    const cryptoKey = this.cryptoKey ?? (this.cryptoKey = await this.importAesKey(key));
    if (this.key !== key) throw new Error("Vault is locked");
    const bytes = new Uint8Array(await webcrypto.subtle.decrypt({
      name: "AES-GCM", iv: new Uint8Array(stored.subarray(binaryMarker.length, header)),
      additionalData: new TextEncoder().encode("binary:" + context),
    }, cryptoKey,
    new Uint8Array(stored.buffer, stored.byteOffset + header, stored.byteLength - header)));
    if (this.key !== key) {
      bytes.fill(0);
      throw new Error("Vault is locked");
    }
    return bytes;
  }

  async readAsync(path: string): Promise<string | null> {
    const context = this.context(path);
    if (this.locked) throw new Error("Vault is locked");
    const key = this.key;
    try {
      const stored = await readFile(path);
      if (this.key !== key || this.locked) throw new Error("Vault is locked");
      if (!key) return this.legacy.decryptString(stored);
      const clear = unseal(stored, key, context);
      try { return clear.toString(); }
      finally { clear.fill(0); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  read(path: string): string | null {
    const context = this.context(path);
    if (this.locked) throw new Error("Vault is locked");
    try {
      const stored = readFileSync(path);
      if (!this.key) return this.legacy.decryptString(stored);
      const clear = unseal(stored, this.key, context);
      try { return clear.toString(); }
      finally { clear.fill(0); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  write(path: string, value: string) {
    if (this.busy) throw new Error("Vault migration in progress");
    atomicWrite(path, this.encode(path, value));
  }

  writeAsync(path: string, value: string, options: { flush?: boolean } = {}): Promise<void> {
    if (this.busy) return Promise.reject(new Error("Vault migration in progress"));
    const flush = options.flush ?? false;
    return new Promise((resolve, reject) => {
      const existing = this.pendingWrites.get(path);
      if (existing) {
        existing.value = value;
        existing.flush = existing.flush || flush;
        existing.waiters.push({ resolve, reject });
        return;
      }
      this.pendingWrites.set(path, { value, flush, waiters: [{ resolve, reject }] });
      if (!this.writeDrains.has(path)) {
        const drain = this.drainWrites(path).finally(() => { this.writeDrains.delete(path); });
        this.writeDrains.set(path, drain);
      }
    });
  }

  async drainAll(): Promise<void> {
    while (this.writeDrains.size > 0) {
      await Promise.allSettled([...this.writeDrains.values()]);
    }
  }

  cancelPrefix(prefix: string): void {
    for (const [path, job] of this.pendingWrites.entries()) {
      if (!path.startsWith(prefix)) continue;
      this.pendingWrites.delete(path);
      const err = new Error("Profile removed");
      for (const w of job.waiters) w.reject(err);
    }
  }

  private async drainWrites(path: string) {
    try {
      while (this.pendingWrites.has(path)) {
        const job = this.pendingWrites.get(path)!;
        this.pendingWrites.delete(path);
        try {
          const encoded = this.encode(path, job.value);
          await atomicWriteAsync(path, encoded, job.flush);
          for (const w of job.waiters) w.resolve();
        } catch (error) {
          for (const w of job.waiters) w.reject(error);
        }
      }
    } finally {
      this.writeDrains.delete(path);
    }
  }
}
