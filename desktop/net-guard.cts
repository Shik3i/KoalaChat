// Outgoing requests to addresses that a homeserver, a room member or the user named (OAuth
// endpoints, call token services). Public hosts are resolved first; private, loopback and
// link-local addresses are refused, and the connection is pinned to the checked address so
// a second DNS answer cannot redirect it (DNS rebinding). The local lab (http on localhost)
// is reachable only when the caller says the homeserver itself is local.
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";

const nonPublicIpv4 = new BlockList();
const nonPublicIpv6 = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) nonPublicIpv4.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [
  ["::", 96], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48],
  ["100::", 64], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) nonPublicIpv6.addSubnet(address, bits, "ipv6");

export function isPrivateIp(address: string): boolean {
  const clean = address.replace(/^\[|\]$/gu, "").split("%")[0];
  const kind = isIP(clean);
  return kind === 0 || (kind === 4 ? nonPublicIpv4.check(clean, "ipv4") : nonPublicIpv6.check(clean, "ipv6"));
}

function bareHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/gu, "").toLowerCase().replace(/\.$/u, "");
}

/** Names and literal addresses that can never be a public server. */
export function isDisallowedHost(hostname: string): boolean {
  const host = bareHost(hostname);
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host.endsWith(".internal")) return true;
  return isIP(host) > 0 && isPrivateIp(host);
}

/** The local lab: http or https on localhost / 127.0.0.1 / ::1. */
export function isLabUrl(url: URL): boolean {
  return ["http:", "https:", "ws:", "wss:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "::1"].includes(bareHost(url.hostname));
}

/** True when a homeserver address points at the local lab, which allows lab endpoints elsewhere. */
export function isLabHomeserver(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  try { return isLabUrl(new URL(baseUrl)); } catch { return false; }
}

/** A public https host by name (literal public addresses are refused: services have names). */
export function isPublicHttpsName(url: URL): boolean {
  const host = bareHost(url.hostname);
  return (url.protocol === "https:" || url.protocol === "wss:") && !isDisallowedHost(host) && isIP(host) === 0;
}

export type Resolver = (host: string) => Promise<Array<{ address: string; family: number }>>;
const systemResolver: Resolver = (host) => lookup(host, { all: true });

/** Resolves a public name and refuses it when any answer is not a public address. */
export async function resolvePublicAll(host: string, resolve: Resolver = systemResolver): Promise<Array<{ address: string; family: number }>> {
  const clean = bareHost(host);
  const family = isIP(clean);
  const records = family ? [{ address: clean, family }] : await resolve(clean);
  if (!records.length || records.some(({ address }) => isPrivateIp(address))) {
    throw new Error("Blocked private network resolution");
  }
  return records;
}

export async function resolvePublic(host: string, resolve: Resolver = systemResolver): Promise<{ address: string; family: number }> {
  return (await resolvePublicAll(host, resolve))[0];
}

export type GuardedInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  /** The homeserver is the local lab, so lab addresses are fine. */
  allowLab?: boolean;
  /** Return 3xx responses instead of rejecting them so callers can validate redirects explicitly. */
  redirect?: "error" | "manual";
};

function toHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value === "string") headers.set(name, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(name, item);
  }
  return headers;
}

/**
 * `fetch` for addresses that came from outside: https to a public, resolved and pinned address,
 * or plain `fetch` to the lab when allowed. Redirects are refused like `redirect: "error"`.
 */
export async function guardedFetch(input: string | URL, init: GuardedInit = {}, resolve: Resolver = systemResolver): Promise<Response> {
  const url = new URL(input);
  if (url.username || url.password) throw new Error("Blocked unsafe external URL");
  const { allowLab, ...rest } = init;
  if (isLabUrl(url)) {
    if (!allowLab) throw new Error("Blocked unsafe external URL");
    const labBody = rest.body instanceof Uint8Array ? Buffer.from(rest.body) : rest.body;
    return fetch(url, { method: rest.method, headers: rest.headers, body: labBody, signal: rest.signal, redirect: rest.redirect === "manual" ? "manual" : "error" });
  }
  if (url.protocol !== "https:" || isDisallowedHost(url.hostname)) throw new Error("Blocked unsafe external URL");
  const targets = await resolvePublicAll(url.hostname, resolve);
  const target = targets[0];
  init.signal?.throwIfAborted();
  return new Promise<Response>((resolveResponse, reject) => {
    const request = httpsRequest(url, {
      method: rest.method ?? "GET",
      headers: { "accept-encoding": "identity", ...(rest.headers ?? {}) },
      signal: rest.signal,
      agent: false,
      lookup: ((_host: string, options: { all?: boolean } | undefined, callback: (...args: unknown[]) => void) => {
        if (options?.all) callback(null, targets);
        else callback(null, target.address, target.family);
      }) as never,
    }, (incoming) => {
      const status = incoming.statusCode ?? 502;
      const headers = toHeaders(incoming.headers);
      if (status >= 300 && status < 400) {
        incoming.destroy();
        if (rest.redirect === "manual") {
          resolveResponse(new Response(null, { status, headers }));
          return;
        }
        reject(new TypeError("Redirect refused"));
        return;
      }
      if (status < 200 || [204, 205, 304].includes(status)) {
        incoming.destroy();
        resolveResponse(new Response(null, { status: status < 200 ? 502 : status, headers }));
        return;
      }
      resolveResponse(new Response(Readable.toWeb(incoming) as ReadableStream<Uint8Array>, { status, headers }));
    });
    request.once("error", reject);
    if (rest.body !== undefined) request.write(rest.body);
    request.end();
  });
}
