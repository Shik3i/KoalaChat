import { createHash } from "node:crypto";
import { open, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { mt } from "./i18n.cjs";
import type { ExtensionAsset } from "./extension-catalog.cjs";

async function officialAsset(url: string, redirectOrigin: string, signal: AbortSignal) {
  let target = new URL(url);
  for (let hop = 0; hop < 3; hop++) {
    const response = await fetch(target, { redirect: "manual", signal });
    if (response.status < 300 || response.status >= 400) return response;
    await response.body?.cancel();
    const next = new URL(response.headers.get("location") ?? "", target);
    if (next.origin !== redirectOrigin ||
        next.username || next.password) throw new Error(mt("extensions.downloadFailed"));
    target = next;
  }
  throw new Error(mt("extensions.downloadFailed"));
}

export async function downloadAsset(asset: ExtensionAsset, url: string, redirectOrigin: string, target: string,
  signal: AbortSignal, progress?: (received: number) => void) {
  const response = await officialAsset(url, redirectOrigin, signal);
  if (!response.ok || !response.body) throw new Error(mt("extensions.packageUnavailable"));
  const reader = response.body.getReader();
  let file: FileHandle | undefined;
  const hash = createHash("sha256");
  let total = 0;
  let reported = 0;
  try {
    file = await open(join(target, asset.name), "wx", 0o600);
    const pending: Uint8Array[] = [];
    let pendingBytes = 0;
    const flushPending = async () => {
      if (!pendingBytes) return;
      await file!.writeFile(Buffer.concat(pending, pendingBytes));
      pending.length = 0;
      pendingBytes = 0;
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > asset.size) throw new Error(mt("extensions.integrityFailed"));
      hash.update(value);
      pending.push(value);
      pendingBytes += value.byteLength;
      if (pendingBytes >= 256 * 1024) await flushPending();
      if (total - reported >= 512 * 1024) {
        reported = total;
        progress?.(total);
      }
    }
    await flushPending();
    if (total !== asset.size || hash.digest("hex") !== asset.sha256) throw new Error(mt("extensions.integrityFailed"));
    await file.sync();
    progress?.(total);
  } finally {
    await reader.cancel().catch(() => {});
    await file?.close();
  }
}

