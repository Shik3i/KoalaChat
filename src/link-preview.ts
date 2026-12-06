import type { Connector, LinkPreview } from "./connector";
import { loadCachedImageUrl } from "./media-cache";

/**
 * Link previews come from the homeserver (`preview_url`), so no website ever sees this device.
 * The homeserver does learn the address, which is why previews can be switched off in the settings.
 */

type Loaded = (LinkPreview & { imageUrl?: string }) | undefined;

const limit = 200;
const results = new Map<string, Loaded>();
const pending = new Map<string, Promise<Loaded>>();

/** The first link of a message that is meant to be seen: not hidden, quoted, code or a Matrix reference. */
export function previewTarget(body: HTMLElement): string | undefined {
  const anchors = Array.from(body.querySelectorAll<HTMLAnchorElement>("a[href]"));
  const found = anchors.find((anchor) => /^https?:\/\//iu.test(anchor.getAttribute("href")!) &&
    !/^https?:\/\/matrix\.to\//iu.test(anchor.getAttribute("href")!) &&
    !anchor.closest("[data-mx-spoiler], .spoiler, code, pre, blockquote, mx-reply"));
  if (found) return found.getAttribute("href")!;
  if (anchors.length || body.querySelector("code, pre, [data-mx-spoiler], blockquote")) return;
  return /https?:\/\/[^\s<>"'`|]+/iu.exec(body.textContent ?? "")?.[0].replace(/[.,;:!?)\]}]+$/u, "");
}

async function load(connector: Connector, url: string, timestamp: number): Promise<Loaded> {
  const preview = await connector.urlPreview?.(url, timestamp);
  if (!preview) return;
  const image = preview.image;
  const imageUrl = image ? await loadCachedImageUrl(`link:${connector.account}:${image}`,
    () => connector.previewImage?.(image) ?? Promise.resolve(undefined)).catch(() => undefined) : undefined;
  return { ...preview, imageUrl };
}

function draw(card: HTMLButtonElement, preview: NonNullable<Loaded>, url: string) {
  const text = document.createElement("span");
  const site = document.createElement("small");
  site.textContent = preview.site || new URL(url).hostname;
  const title = document.createElement("strong");
  title.textContent = preview.title;
  text.append(site, title);
  if (preview.description) {
    const description = document.createElement("span");
    description.textContent = preview.description;
    text.append(description);
  }
  card.replaceChildren(text);
  if (preview.imageUrl) {
    const image = document.createElement("img");
    image.alt = "";
    image.src = preview.imageUrl;
    image.onerror = () => image.remove();
    card.append(image);
  }
  card.title = url;
  card.hidden = false;
}

export function linkPreviewCard(connector: Connector, url: string, timestamp: number, open: (url: string) => void): HTMLElement {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "link-preview";
  card.hidden = true;
  card.onclick = () => open(url);
  const key = `${connector.account} ${url}`;
  const known = results.get(key);
  if (known) draw(card, known, url);
  else if (!results.has(key) && connector.ready) {
    let request = pending.get(key);
    if (!request) {
      request = load(connector, url, timestamp).catch(() => undefined).then((result) => {
        pending.delete(key);
        results.set(key, result);
        if (results.size > limit) results.delete(results.keys().next().value!);
        return result;
      });
      pending.set(key, request);
    }
    void request.then((result) => { if (result) draw(card, result, url); });
  }
  return card;
}
