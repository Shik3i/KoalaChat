/**
 * F-48: Optional private GIF search (disabled by default).
 * Uses the owner's own endpoint and API key; never preloads, never stores queries,
 * and downloads selected GIFs so they are sent as encrypted attachments (no hotlinks).
 */

export type GifSearchResult = {
  id: string;
  title: string;
  previewUrl: string;
  fullUrl: string;
};

export type GifSearchConfig = {
  enabled: boolean;
  endpoint: string;
  apiKey: string;
};

export function validateGifEndpoint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";
    return parsed.href.replace(/\/+$/u, "");
  } catch {
    return "";
  }
}

export function buildGifSearchUrl(config: GifSearchConfig, query: string, limit = 16): string | undefined {
  const base = validateGifEndpoint(config.endpoint);
  const key = config.apiKey.trim();
  const term = query.trim();
  if (!config.enabled || !base || !key || term.length < 2) return undefined;
  const url = new URL(base);
  url.searchParams.set("q", term);
  url.searchParams.set("key", key);
  url.searchParams.set("limit", String(Math.max(1, Math.min(24, limit))));
  url.searchParams.set("contentfilter", "high");
  url.searchParams.set("media_filter", "tinygif,gif");
  return url.href;
}

function safeHttpsUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.href : "";
  } catch {
    return "";
  }
}

export function parseGifSearchResponse(payload: unknown): GifSearchResult[] {
  if (!payload || typeof payload !== "object") return [];
  const raw = (payload as { results?: unknown; data?: unknown }).results
    ?? (payload as { data?: unknown }).data;
  if (!Array.isArray(raw)) return [];
  const results: GifSearchResult[] = [];
  for (const item of raw.slice(0, 24)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as {
      id?: unknown;
      title?: unknown;
      content_description?: unknown;
      media_formats?: Record<string, { url?: unknown }>;
      images?: Record<string, { url?: unknown }>;
    };
    const previewUrl = safeHttpsUrl(
      obj.media_formats?.tinygif?.url
      ?? obj.media_formats?.nanogif?.url
      ?? obj.images?.fixed_width_small?.url
      ?? obj.media_formats?.gif?.url,
    );
    const fullUrl = safeHttpsUrl(
      obj.media_formats?.gif?.url
      ?? obj.media_formats?.tinygif?.url
      ?? obj.images?.original?.url,
    );
    if (!previewUrl || !fullUrl) continue;
    results.push({
      id: typeof obj.id === "string" ? obj.id : String(results.length),
      title: typeof obj.content_description === "string" ? obj.content_description
        : typeof obj.title === "string" ? obj.title : "GIF",
      previewUrl,
      fullUrl,
    });
  }
  return results;
}

export async function searchGifs(config: GifSearchConfig, query: string, signal?: AbortSignal): Promise<GifSearchResult[]> {
  const url = buildGifSearchUrl(config, query);
  if (!url) return [];
  const response = await fetch(url, { signal, credentials: "omit", cache: "no-store" });
  if (!response.ok) throw new Error(`GIF search failed (${response.status})`);
  return parseGifSearchResponse(await response.json());
}

export async function downloadGifBytes(url: string, maxBytes = 8 * 1024 * 1024, signal?: AbortSignal): Promise<Uint8Array> {
  const safe = safeHttpsUrl(url);
  if (!safe) throw new Error("Invalid GIF URL");
  const response = await fetch(safe, { signal, credentials: "omit", cache: "no-store" });
  if (!response.ok) throw new Error(`GIF download failed (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > maxBytes) throw new Error("GIF size rejected");
  return bytes;
}
