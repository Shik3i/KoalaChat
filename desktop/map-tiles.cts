import { app, ipcMain, type IpcMainInvokeEvent } from "electron";

/**
 * Map tiles for shared locations. The renderer only names tile numbers; the main process builds the
 * one allowed address, so no other request can leave through this bridge.
 */

const tileLimit = 512 * 1024;
const cacheEntries = 200;
const cache = new Map<string, Uint8Array>();

export function setupMapTiles(validateSender: (event: IpcMainInvokeEvent) => void) {
  ipcMain.handle("map:tile", async (event, z: unknown, x: unknown, y: unknown) => {
    validateSender(event);
    if (![z, x, y].every((value) => Number.isInteger(value) && (value as number) >= 0) || (z as number) > 19 ||
        (x as number) >= 2 ** (z as number) || (y as number) >= 2 ** (z as number)) throw new Error("Invalid map tile");
    const path = `${z}/${x}/${y}`;
    const known = cache.get(path);
    if (known) return known;
    // Automated lab runs never contact outside services.
    if (process.env.KOALA_LAB_PROFILE) throw new Error("Map tiles are off in the lab");
    const response = await fetch(`https://tile.openstreetmap.org/${path}.png`, {
      headers: { "user-agent": `KoalaChat/${app.getVersion()}` }, signal: AbortSignal.timeout(15_000), redirect: "error",
    });
    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > tileLimit) throw new Error("Map tile unavailable");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > tileLimit) throw new Error("Map tile too large");
    cache.set(path, bytes);
    if (cache.size > cacheEntries) cache.delete(cache.keys().next().value!);
    return bytes;
  });
}
