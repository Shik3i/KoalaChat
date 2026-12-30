// Main-process GIF search & download proxy (#83). Keeps CSP (`img-src 'self' blob:`) and
// `onBeforeRequest` completely closed to third-party hosts, validates endpoints through `httpFetch`
// (net-guard + proxy tunneling), and restricts `gifFetch` to URLs recently returned by `gifSearch`
// so the IPC channel cannot be abused as a generic SSRF proxy.
import { httpFetch } from "./http-client.cjs";
import { isLabUrl } from "./net-guard.cjs";

export type GifProxyConfig = {
  enabled: boolean;
  endpoint: string;
  apiKey: string;
};

export type GifProxyResult = {
  id: string;
  title: string;
  previewUrl: string;
  fullUrl: string;
};

const SEARCH_MAX_BYTES = 512 * 1024;
const PREVIEW_MAX_BYTES = 1 * 1024 * 1024;
const FULL_MAX_BYTES = 8 * 1024 * 1024;
const URL_TTL_MS = 10 * 60 * 1000;
const URL_CACHE_LIMIT = 256;

const allowedGifUrls = new Map<string, number>();

export function clearAllowedGifUrls(): void {
  allowedGifUrls.clear();
}

function recordAllowedUrl(url: string, now = Date.now()): void {
  if (allowedGifUrls.size >= URL_CACHE_LIMIT) {
    for (const [key, exp] of allowedGifUrls) {
      if (exp <= now || allowedGifUrls.size >= URL_CACHE_LIMIT) allowedGifUrls.delete(key);
    }
  }
  allowedGifUrls.set(url, now + URL_TTL_MS);
}

export function isAllowedGifUrl(url: string, now = Date.now()): boolean {
  const exp = allowedGifUrls.get(url);
  if (!exp) return false;
  if (exp <= now) { allowedGifUrls.delete(url); return false; }
  return true;
}

function safeHttpsOrLab(raw: unknown, allowLab: boolean): string {
  if (typeof raw !== "string") return "";
  try {
    const parsed = new URL(raw.trim());
    if (parsed.username || parsed.password) return "";
    if (parsed.protocol === "https:") return parsed.href;
    if (allowLab && isLabUrl(parsed)) return parsed.href;
    return "";
  } catch {
    return "";
  }
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) throw new Error("Empty GIF response");
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body.cancel().catch(() => {});
    throw new Error("GIF response exceeds size limit");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error("GIF response exceeds size limit");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!total) throw new Error("Empty GIF response");
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

function detectImageMime(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  return undefined;
}

async function fetchWithRedirects(url: string, headers: Record<string, string>, allowLab: boolean, signal: AbortSignal): Promise<Response> {
  let target = new URL(url);
  for (let hop = 0; hop < 4; hop++) {
    const safe = safeHttpsOrLab(target.href, allowLab);
    if (!safe) throw new Error("Blocked unsafe GIF redirect");
    const response = await httpFetch(safe, { allowLab, signal, headers, redirect: "manual" });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get("location");
      if (!location || hop === 3) throw new Error(`GIF redirect failed (${response.status})`);
      target = new URL(location, safe);
      continue;
    }
    return response;
  }
  throw new Error("GIF redirect failed");
}

export async function proxyGifSearch(
  config: GifProxyConfig,
  query: string,
  options: { allowLab?: boolean; signal?: AbortSignal } = {},
): Promise<GifProxyResult[]> {
  const allowLab = Boolean(options.allowLab);
  const safeBase = safeHttpsOrLab(config.endpoint, allowLab);
  const key = config.apiKey.trim();
  const term = query.trim();
  if (!config.enabled || !safeBase || !key || term.length < 2) return [];

  const target = new URL(safeBase);
  target.pathname = target.pathname.replace(/\/+$/u, "") || "/";
  const isGiphy = /(?:^|\.)giphy\.com$/iu.test(target.hostname) || /^\/v1\/(?:gifs|stickers)(?:\/|$)/iu.test(target.pathname);
  if (isGiphy) {
    target.searchParams.set("q", term);
    target.searchParams.set("api_key", key);
    target.searchParams.set("limit", "16");
    target.searchParams.set("rating", "g");
  } else {
    target.searchParams.set("q", term);
    target.searchParams.set("key", key);
    target.searchParams.set("limit", "16");
    target.searchParams.set("contentfilter", "high");
    target.searchParams.set("media_filter", "tinygif,gif");
  }

  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(15_000)])
    : AbortSignal.timeout(15_000);
  const response = await fetchWithRedirects(target.href, { accept: "application/json" }, allowLab, signal);
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`GIF search failed (${response.status})`);
  }

  const rawBytes = await readBoundedBytes(response, SEARCH_MAX_BYTES);
  const payload = JSON.parse(Buffer.from(rawBytes).toString("utf8")) as { results?: unknown; data?: unknown };
  const list = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload?.data) ? payload.data : [];
  const results: GifProxyResult[] = [];
  for (const item of list.slice(0, 24)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as {
      id?: unknown; title?: unknown; content_description?: unknown;
      media_formats?: Record<string, { url?: unknown }>;
      images?: Record<string, { url?: unknown }>;
    };
    const previewUrl = safeHttpsOrLab(
      obj.media_formats?.tinygif?.url ?? obj.media_formats?.nanogif?.url ?? obj.images?.fixed_width_small?.url ?? obj.media_formats?.gif?.url,
      allowLab,
    );
    const fullUrl = safeHttpsOrLab(
      obj.media_formats?.gif?.url ?? obj.media_formats?.tinygif?.url ?? obj.images?.original?.url,
      allowLab,
    );
    if (!previewUrl || !fullUrl) continue;
    recordAllowedUrl(previewUrl);
    recordAllowedUrl(fullUrl);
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

export async function proxyGifFetch(
  url: string,
  kind: "preview" | "full",
  options: { allowLab?: boolean; signal?: AbortSignal } = {},
): Promise<{ bytes: Uint8Array; mime: string }> {
  const allowLab = Boolean(options.allowLab);
  const safe = safeHttpsOrLab(url, allowLab);
  if (!safe || !isAllowedGifUrl(safe)) throw new Error("GIF URL not authorized");
  const maxBytes = kind === "preview" ? PREVIEW_MAX_BYTES : FULL_MAX_BYTES;
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(20_000)])
    : AbortSignal.timeout(20_000);
  const response = await fetchWithRedirects(safe, {}, allowLab, signal);
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`GIF download failed (${response.status})`);
  }
  const bytes = await readBoundedBytes(response, maxBytes);
  const mime = detectImageMime(bytes);
  if (!mime) throw new Error("GIF response is not a valid image");
  if (kind === "full" && mime !== "image/gif") throw new Error("Full GIF download must be GIF format");
  return { bytes, mime };
}
