// Encrypted Matrix attachments of any size saved straight to a file (E-02): the ciphertext streams
// from the homeserver through AES-256-CTR into a temporary file next to the target, its SHA-256 is
// checked against the event, and only then the file gets its name. Nothing passes the renderer.
import { createDecipheriv, createHash, randomBytes } from "node:crypto";
import { open, rename, unlink } from "node:fs/promises";

export type EncryptedFileInfo = { key: string; iv: string; sha256: string };

function base64(value: string): Buffer {
  return Buffer.from(value.replace(/-/gu, "+").replace(/_/gu, "/"), "base64");
}

/** Accepts the `key.k`, `iv` and `hashes.sha256` of an `m.room.message` file (v2 encrypted attachments). */
export function parseEncryptedFile(value: unknown): EncryptedFileInfo {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const ok = (text: unknown, pattern: RegExp) => typeof text === "string" && pattern.test(text);
  if (!ok(raw.key, /^[A-Za-z0-9_-]{43}$/u) || !ok(raw.iv, /^[A-Za-z0-9+/]{22}(?:==)?$/u) || !ok(raw.sha256, /^[A-Za-z0-9+/]{43}=?$/u)) {
    throw new Error("Invalid attachment key");
  }
  if (base64(raw.key as string).length !== 32 || base64(raw.iv as string).length !== 16) throw new Error("Invalid attachment key");
  return { key: raw.key as string, iv: raw.iv as string, sha256: raw.sha256 as string };
}

/** Largest attachment that is saved this way; servers rarely allow more than a few hundred MiB. */
export const maxSavedAttachment = 4 * 1024 * 1024 * 1024;

/**
 * Writes the decrypted stream to `target`. `idle` aborts when no data arrives for a while (a slow
 * line no longer fails a large file after a fixed time). Returns the number of bytes written.
 */
export async function saveDecrypted(body: ReadableStream<Uint8Array>, file: EncryptedFileInfo, target: string,
  options: { signal: AbortSignal; idle: () => void; progress?: (received: number) => void; limit?: number }): Promise<number> {
  const decipher = createDecipheriv("aes-256-ctr", base64(file.key), base64(file.iv));
  const hash = createHash("sha256");
  // A fresh name each time: a part file left by a crash never blocks the next save.
  const partial = `${target}.${randomBytes(4).toString("hex")}.koalachat-part`;
  const handle = await open(partial, "wx", 0o600);
  let received = 0;
  let complete = false;
  const reader = body.getReader();
  // A pending read does not see the signal on its own; cancelling the reader ends it.
  const stop = () => void reader.cancel(options.signal.reason).catch(() => {});
  options.signal.addEventListener("abort", stop, { once: true });
  try {
    for (;;) {
      options.signal.throwIfAborted();
      const { done, value } = await reader.read();
      options.signal.throwIfAborted();
      if (done) break;
      options.idle();
      received += value.byteLength;
      if (received > (options.limit ?? maxSavedAttachment)) throw new Error("Attachment too large");
      hash.update(value);
      await handle.write(decipher.update(value));
      options.progress?.(received);
    }
    await handle.write(decipher.final());
    const digest = hash.digest("base64").replace(/=+$/u, "");
    if (digest !== file.sha256.replace(/=+$/u, "")) throw new Error("ATTACHMENT_INTEGRITY");
    await handle.sync();
    complete = true;
  } finally {
    options.signal.removeEventListener("abort", stop);
    await reader.cancel().catch(() => {});
    await handle.close();
    if (!complete) await unlink(partial).catch(() => {});
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(partial, target);
      return received;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code === "EPERM" || code === "EBUSY") && attempt < 4) {
        await new Promise((r) => setTimeout(r, 25 * (1 << attempt)));
        continue;
      }
      await unlink(partial).catch(() => {});
      throw error;
    }
  }
}

/** An AbortSignal that fires when `touch` was not called for `ms` milliseconds. */
export function idleSignal(ms: number): { signal: AbortSignal; touch: () => void; stop: () => void } {
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(new Error("Download stalled")), ms);
  return {
    signal: controller.signal,
    touch: () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error("Download stalled")), ms);
    },
    stop: () => clearTimeout(timer),
  };
}
