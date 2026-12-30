import { app, ipcMain, type IpcMainInvokeEvent } from "electron";
import { httpFetch } from "./http-client.cjs";

/**
 * Map tiles for shared locations. The renderer only names tile numbers; the main process builds the
 * one allowed address, so no other request can leave through this bridge.
 */

const tileLimit = 512 * 1024;
const cacheByteLimit = 20 * 1024 * 1024;
const cacheEntries = 200;
const cache = new Map<string, Uint8Array>();
const inFlight = new Map<string, Promise<Uint8Array>>();
let cacheBytes = 0;

export function clearMapTileCache() {
  cache.clear();
  cacheBytes = 0;
}

async function readBoundedBytes(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error("Map tile too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

export function setupMapTiles(validateSender: (event: IpcMainInvokeEvent) => void) {
  ipcMain.handle("map:tile", async (event, z: unknown, x: unknown, y: unknown) => {
    validateSender(event);
    if (![z, x, y].every((value) => Number.isInteger(value) && (value as number) >= 0) || (z as number) > 19 ||
        (x as number) >= 2 ** (z as number) || (y as number) >= 2 ** (z as number)) throw new Error("Invalid map tile");
    const path = `${z}/${x}/${y}`;
    const known = cache.get(path);
    if (known) {
      cache.delete(path);
      cache.set(path, known);
      return known;
    }
    // Automated lab runs never contact outside services.
    if (process.env.KOALA_LAB_PROFILE) throw new Error("Map tiles are off in the lab");
    const existing = inFlight.get(path);
    if (existing) return existing;
    const job = (async () => {
      const response = await httpFetch(`https://tile.openstreetmap.org/${path}.png`, {
        headers: { "user-agent": `KoalaChat/${app.getVersion()}` }, signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok || Number(response.headers.get("content-length") ?? 0) > tileLimit) throw new Error("Map tile unavailable");
      const bytes = await readBoundedBytes(response, tileLimit);
      cache.set(path, bytes);
      cacheBytes += bytes.byteLength;
      while ((cache.size > cacheEntries || cacheBytes > cacheByteLimit) && cache.size > 0) {
        const oldestKey = cache.keys().next().value!;
        const oldestVal = cache.get(oldestKey);
        cache.delete(oldestKey);
        if (oldestVal) cacheBytes -= oldestVal.byteLength;
      }
      return bytes;
    })();
    inFlight.set(path, job);
    try { return await job; }
    finally { inFlight.delete(path); }
  });
}
