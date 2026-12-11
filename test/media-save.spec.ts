import { expect, test } from "@playwright/test";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { idleSignal, parseEncryptedFile, saveDecrypted } = require("../dist-main/media-save.cjs") as typeof import("../desktop/media-save.cts");

const unpadded = (value: Buffer) => value.toString("base64").replace(/=+$/u, "");
const urlSafe = (value: Buffer) => unpadded(value).replace(/\+/gu, "-").replace(/\//gu, "_");

function encrypt(plain: Buffer) {
  const key = randomBytes(32);
  const iv = Buffer.concat([randomBytes(8), Buffer.alloc(8)]);
  const cipher = createCipheriv("aes-256-ctr", key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { data, file: { key: urlSafe(key), iv: unpadded(iv), sha256: unpadded(createHash("sha256").update(data).digest()) } };
}

function stream(data: Buffer, chunk = 64 * 1024) {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= data.length) return controller.close();
      controller.enqueue(new Uint8Array(data.subarray(offset, offset + chunk)));
      offset += chunk;
    },
  });
}

test("a large encrypted attachment is decrypted, checked and saved without the window (E-02)", async () => {
  const folder = await mkdtemp(join(tmpdir(), "koalachat-save-"));
  try {
    const plain = randomBytes(40 * 1024 * 1024 + 17);
    const { data, file } = encrypt(plain);
    const info = parseEncryptedFile(file);
    const target = join(folder, "video.mp4");
    const idle = idleSignal(5_000);
    let touches = 0;
    const written = await saveDecrypted(stream(data), info, target, { signal: idle.signal, idle: () => { touches++; idle.touch(); } });
    idle.stop();
    expect(written).toBe(data.length);
    expect(touches).toBeGreaterThan(100);
    expect((await readFile(target)).equals(plain)).toBe(true);
    expect(await readdir(folder)).toEqual(["video.mp4"]);

    // A changed byte fails the hash check; neither the target nor a partial file remains.
    data[1234] ^= 1;
    const tampered = join(folder, "tampered.bin");
    await expect(saveDecrypted(stream(data), info, tampered, { signal: new AbortController().signal, idle: () => {} }))
      .rejects.toThrow("ATTACHMENT_INTEGRITY");
    expect(await readdir(folder)).toEqual(["video.mp4"]);

    // More than the server limit stops the transfer.
    await expect(saveDecrypted(stream(data), info, join(folder, "big.bin"), { signal: new AbortController().signal, idle: () => {}, limit: 1024 }))
      .rejects.toThrow("Attachment too large");
    expect(await readdir(folder)).toEqual(["video.mp4"]);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test("a stalled transfer ends after the idle time, not a fixed total time (E-02)", async () => {
  const folder = await mkdtemp(join(tmpdir(), "koalachat-save-"));
  try {
    const { file } = encrypt(Buffer.from("x"));
    const idle = idleSignal(200);
    const stalled = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(4)); } });
    const reading = saveDecrypted(stalled, parseEncryptedFile(file), join(folder, "a.bin"), { signal: idle.signal, idle: idle.touch });
    // The reader waits for data that never comes; the idle signal ends it.
    await expect(reading).rejects.toThrow("Download stalled");
    expect(await readdir(folder)).toEqual([]);
    expect(() => parseEncryptedFile({ key: "short", iv: file.iv, sha256: file.sha256 })).toThrow("Invalid attachment key");
  } finally { await rm(folder, { recursive: true, force: true }); }
});
