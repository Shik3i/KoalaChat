import { loadCachedImageUrl } from "./media-cache";

/** A still map for a shared location, put together from OpenStreetMap tiles around the point. */

const zoom = 15;
const tile = 256;
export const mapWidth = 300;
export const mapHeight = 160;

/** Position of a coordinate in the pixel plane of the Web Mercator tiles at the preview zoom. */
export function mapPixel(latitude: number, longitude: number): { x: number; y: number } {
  const size = tile * 2 ** zoom;
  const latitudeRadians = Math.max(-85.05, Math.min(85.05, latitude)) * Math.PI / 180;
  return {
    x: (Math.max(-180, Math.min(180, longitude)) + 180) / 360 * size,
    y: (1 - Math.asinh(Math.tan(latitudeRadians)) / Math.PI) / 2 * size,
  };
}

export function mapPreview(latitude: number, longitude: number,
  load: (z: number, x: number, y: number) => Promise<Uint8Array>): HTMLElement {
  const map = document.createElement("span");
  map.className = "map-preview";
  const centre = mapPixel(latitude, longitude);
  const left = centre.x - mapWidth / 2;
  const top = centre.y - mapHeight / 2;
  const count = 2 ** zoom;
  for (let column = Math.floor(left / tile); column * tile < left + mapWidth; column++) {
    for (let row = Math.floor(top / tile); row * tile < top + mapHeight; row++) {
      if (row < 0 || row >= count) continue;
      const x = ((column % count) + count) % count;
      const image = document.createElement("img");
      image.alt = "";
      image.hidden = true;
      // Set through the CSSOM: the content security policy blocks style attributes.
      image.style.left = `calc(50% + ${Math.round(column * tile - centre.x)}px)`;
      image.style.top = `${Math.round(row * tile - top)}px`;
      map.append(image);
      void loadCachedImageUrl(`tile:${zoom}/${x}/${row}`, async () => ({ bytes: await load(zoom, x, row), mime: "image/png" }))
        .then((url) => {
          if (!url) return;
          image.onload = () => { image.hidden = false; map.dataset.loaded = "true"; };
          image.src = url;
        }).catch(() => {});
    }
  }
  const pin = document.createElement("i");
  pin.setAttribute("aria-hidden", "true");
  const credit = document.createElement("small");
  credit.textContent = "© OpenStreetMap";
  map.append(pin, credit);
  return map;
}
