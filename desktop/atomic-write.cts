/**
 * Windows-safe atomic file rename with bounded backoff for transient AV/indexer locks
 * (`EPERM`, `EBUSY`, `EACCES`, #85 / DATA-08).
 */
import { rename } from "node:fs/promises";

const RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const DELAYS_MS = [20, 60, 150, 300];

export async function atomicRenameWithRetry(
  source: string,
  target: string,
  renameImpl: (from: string, to: string) => Promise<void> = rename,
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= DELAYS_MS.length; attempt++) {
    try {
      await renameImpl(source, target);
      return;
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException)?.code;
      if (!code || !RETRY_CODES.has(code) || attempt === DELAYS_MS.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, DELAYS_MS[attempt]));
    }
  }
  throw lastError;
}
