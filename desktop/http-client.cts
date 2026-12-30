// Centralized Main-process HTTP client with net-guard SSRF protection and HTTP-CONNECT / SOCKS5
// proxy tunneling (#84, #83, #96). When a proxy is configured, hostnames are sent directly to the
// proxy (SOCKS5 ATYP=DOMAINNAME / HTTP CONNECT) to avoid local DNS leaks, and unreachable proxies
// fail closed instead of silently falling back to a direct connection.
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect as netConnect, isIP, type Socket } from "node:net";
import { Readable } from "node:stream";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import { guardedFetch, isDisallowedHost, isLabUrl, type GuardedInit, type Resolver } from "./net-guard.cjs";

export type ProxyConfig = {
  protocol: "http:" | "https:" | "socks4:" | "socks4a:" | "socks5:" | "socks5h:";
  host: string;
  port: number;
  username?: string;
  password?: string;
  raw: string;
};

let configuredProxy: ProxyConfig | undefined;

export function parseProxyUrl(raw: string): ProxyConfig | undefined {
  const trimmed = raw.trim().slice(0, 256);
  if (!trimmed) return undefined;
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { throw new Error("Invalid proxy URL"); }
  const allowed = new Set(["http:", "https:", "socks4:", "socks4a:", "socks5:", "socks5h:"]);
  if (!allowed.has(parsed.protocol)) throw new Error("Unsupported proxy protocol");
  const host = parsed.hostname.replace(/^\[|\]$/gu, "");
  if (!host) throw new Error("Proxy host is required");
  const defaultPort = parsed.protocol === "https:" ? 443 : parsed.protocol.startsWith("socks") ? 1080 : 8080;
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid proxy port");
  return {
    protocol: parsed.protocol as ProxyConfig["protocol"],
    host,
    port,
    ...(parsed.username || parsed.password ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    raw: trimmed,
  };
}

export function setMainProxyRules(raw: string): ProxyConfig | undefined {
  configuredProxy = parseProxyUrl(raw);
  return configuredProxy;
}

export function getMainProxyConfig(): ProxyConfig | undefined {
  return configuredProxy;
}

export function isValidProxyRules(raw: string): boolean {
  try { parseProxyUrl(raw); return true; } catch { return false; }
}

function toHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value === "string") headers.set(name, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(name, item);
  }
  return headers;
}

function connectRawSocket(proxy: ProxyConfig, signal?: AbortSignal): Promise<Socket | TLSSocket> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const onAbort = () => {
      socket.destroy(signal?.reason instanceof Error ? signal.reason : new Error("Proxy connection aborted"));
    };
    const socket = proxy.protocol === "https:"
      ? tlsConnect({ host: proxy.host, port: proxy.port, ...(isIP(proxy.host) ? {} : { servername: proxy.host }) })
      : netConnect({ host: proxy.host, port: proxy.port });
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      socket.removeListener("error", onError);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const readyEvent = proxy.protocol === "https:" ? "secureConnect" : "connect";
    socket.once(readyEvent, () => {
      cleanup();
      resolve(socket);
    });
    socket.once("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Buffered reader avoiding Node.js `socket.unshift()` race conditions in flowing mode. */
class SocketByteReader {
  private buf: Buffer = Buffer.alloc(0);
  private waiters: Array<() => void> = [];
  private failure?: Error;
  private closed = false;

  constructor(private readonly socket: Socket | TLSSocket) {
    socket.on("data", this.onData);
    socket.once("error", this.onError);
    socket.once("close", this.onClose);
  }

  private onData = (chunk: Buffer) => {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const list = this.waiters.splice(0);
    for (const wake of list) wake();
  };

  private onError = (err: Error) => {
    this.failure = err;
    const list = this.waiters.splice(0);
    for (const wake of list) wake();
  };

  private onClose = () => {
    this.closed = true;
    const list = this.waiters.splice(0);
    for (const wake of list) wake();
  };

  async readExact(length: number, signal?: AbortSignal): Promise<Buffer> {
    while (this.buf.length < length) {
      if (this.failure) throw this.failure;
      if (this.closed) throw new Error("Proxy closed connection prematurely");
      signal?.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => { reject(new Error("Proxy read aborted")); };
        const wake = () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        };
        this.waiters.push(wake);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    const head = this.buf.subarray(0, length);
    this.buf = this.buf.subarray(length);
    return head;
  }

  detach(): void {
    this.socket.removeListener("data", this.onData);
    this.socket.removeListener("error", this.onError);
    this.socket.removeListener("close", this.onClose);
    if (this.buf.length) {
      const leftover = this.buf;
      this.buf = Buffer.alloc(0);
      this.socket.pause();
      this.socket.unshift(leftover);
    }
  }
}

async function openHttpConnectTunnel(proxy: ProxyConfig, targetHost: string, targetPort: number, signal?: AbortSignal): Promise<Socket | TLSSocket> {
  const socket = await connectRawSocket(proxy, signal);
  try {
    const authority = targetHost.includes(":") ? `[${targetHost}]:${targetPort}` : `${targetHost}:${targetPort}`;
    const headers = [`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`, "Proxy-Connection: close"];
    if (proxy.username !== undefined) {
      const token = Buffer.from(`${proxy.username}:${proxy.password ?? ""}`, "utf8").toString("base64");
      headers.push(`Proxy-Authorization: Basic ${token}`);
    }
    socket.write(headers.join("\r\n") + "\r\n\r\n");

    const response = await new Promise<string>((resolve, reject) => {
      let buf = "";
      const cleanup = () => {
        socket.removeListener("data", onData);
        socket.removeListener("error", onErr);
        socket.removeListener("close", onClose);
        signal?.removeEventListener("abort", onAbort);
      };
      const onErr = (err: Error) => { cleanup(); reject(err); };
      const onClose = () => { cleanup(); reject(new Error("Proxy closed before CONNECT response")); };
      const onAbort = () => { cleanup(); reject(new Error("Proxy CONNECT aborted")); };
      const onData = (chunk: Buffer) => {
        buf += chunk.toString("latin1");
        const end = buf.indexOf("\r\n\r\n");
        if (end >= 0) {
          const head = buf.slice(0, end);
          const rest = buf.slice(end + 4);
          cleanup();
          if (rest.length) {
            socket.pause();
            socket.unshift(Buffer.from(rest, "latin1"));
          }
          resolve(head);
        } else if (buf.length > 16_384) {
          cleanup();
          reject(new Error("Proxy CONNECT response too large"));
        }
      };
      socket.on("data", onData);
      socket.once("error", onErr);
      socket.once("close", onClose);
      signal?.addEventListener("abort", onAbort, { once: true });
    });

    const statusLine = response.split("\r\n")[0] ?? "";
    if (!/^HTTP\/1\.[01]\s+200\b/iu.test(statusLine)) {
      throw new Error(`Proxy CONNECT rejected: ${statusLine.slice(0, 80)}`);
    }
    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

function ipv6ToBytes(raw: string): Buffer {
  const clean = raw.replace(/^\[|\]$/gu, "").split("%")[0].toLowerCase();
  const [headPart, tailPart] = clean.split("::");
  const parseGroups = (part: string | undefined): number[] => {
    if (!part) return [];
    const tokens = part.split(":");
    const out: number[] = [];
    for (const token of tokens) {
      if (token.includes(".")) {
        const octets = token.split(".").map((n) => Number(n));
        out.push(((octets[0] & 0xff) << 8) | (octets[1] & 0xff));
        out.push(((octets[2] & 0xff) << 8) | (octets[3] & 0xff));
      } else {
        out.push(Number.parseInt(token, 16) & 0xffff);
      }
    }
    return out;
  };
  const head = parseGroups(headPart);
  const tail = tailPart !== undefined ? parseGroups(tailPart) : [];
  const zeros = tailPart !== undefined ? Math.max(0, 8 - head.length - tail.length) : 0;
  const groups = [...head, ...new Array<number>(zeros).fill(0), ...tail];
  const buf = Buffer.allocUnsafe(16);
  for (let i = 0; i < 8; i++) buf.writeUInt16BE(groups[i] ?? 0, i * 2);
  return buf;
}

async function openSocks5Tunnel(proxy: ProxyConfig, targetHost: string, targetPort: number, signal?: AbortSignal): Promise<Socket | TLSSocket> {
  const socket = await connectRawSocket(proxy, signal);
  const reader = new SocketByteReader(socket);
  try {
    const useAuth = proxy.username !== undefined;
    socket.write(Buffer.from(useAuth ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]));
    const methodResp = await reader.readExact(2, signal);
    if (methodResp[0] !== 0x05) throw new Error("Invalid SOCKS5 greeting");
    if (methodResp[1] === 0x02) {
      if (!useAuth) throw new Error("SOCKS5 proxy requires authentication");
      const user = Buffer.from(proxy.username ?? "", "utf8");
      const pass = Buffer.from(proxy.password ?? "", "utf8");
      if (user.length > 255 || pass.length > 255) throw new Error("SOCKS5 credentials too long");
      socket.write(Buffer.concat([Buffer.from([0x01, user.length]), user, Buffer.from([pass.length]), pass]));
      const authResp = await reader.readExact(2, signal);
      if (authResp[1] !== 0x00) throw new Error("SOCKS5 authentication failed");
    } else if (methodResp[1] !== 0x00) {
      throw new Error("SOCKS5 auth method rejected");
    }

    // For IP literals emit ATYP 0x01/0x04; for hostnames emit ATYP 0x03 (DOMAINNAME) so DNS runs at the proxy.
    const portBuf = Buffer.allocUnsafe(2);
    portBuf.writeUInt16BE(targetPort, 0);
    const ipKind = isIP(targetHost);
    let addrHeader: Buffer;
    if (ipKind === 4) {
      const octets = targetHost.split(".").map((n) => Number(n));
      addrHeader = Buffer.from([0x05, 0x01, 0x00, 0x01, ...octets]);
    } else if (ipKind === 6) {
      const rawBytes = ipv6ToBytes(targetHost);
      addrHeader = Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x04]), rawBytes]);
    } else {
      const hostBuf = Buffer.from(targetHost, "utf8");
      if (hostBuf.length > 255) throw new Error("Target host too long for SOCKS5");
      addrHeader = Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf]);
    }
    socket.write(Buffer.concat([addrHeader, portBuf]));

    const replyHead = await reader.readExact(4, signal);
    if (replyHead[0] !== 0x05 || replyHead[1] !== 0x00) {
      throw new Error(`SOCKS5 CONNECT failed (code ${replyHead[1]})`);
    }
    if (replyHead[3] === 0x01) await reader.readExact(6, signal);
    else if (replyHead[3] === 0x04) await reader.readExact(18, signal);
    else if (replyHead[3] === 0x03) {
      const len = (await reader.readExact(1, signal))[0];
      await reader.readExact(len + 2, signal);
    } else {
      throw new Error("Unsupported SOCKS5 reply address type");
    }
    reader.detach();
    return socket;
  } catch (err) {
    reader.detach();
    socket.destroy();
    throw err;
  }
}

export async function openProxyTunnel(proxy: ProxyConfig, targetHost: string, targetPort: number, signal?: AbortSignal): Promise<Socket | TLSSocket> {
  if (proxy.protocol === "socks5:" || proxy.protocol === "socks5h:") {
    return openSocks5Tunnel(proxy, targetHost, targetPort, signal);
  }
  if (proxy.protocol === "http:" || proxy.protocol === "https:") {
    return openHttpConnectTunnel(proxy, targetHost, targetPort, signal);
  }
  // SOCKS4a delegates DNS to the proxy using 0.0.0.1 + null-terminated hostname.
  const socket = await connectRawSocket(proxy, signal);
  const reader = new SocketByteReader(socket);
  try {
    const portBuf = Buffer.allocUnsafe(2);
    portBuf.writeUInt16BE(targetPort, 0);
    const userBuf = Buffer.from(proxy.username ?? "", "utf8");
    const hostBuf = Buffer.from(targetHost, "utf8");
    socket.write(Buffer.concat([Buffer.from([0x04, 0x01]), portBuf, Buffer.from([0, 0, 0, 1]), userBuf, Buffer.from([0]), hostBuf, Buffer.from([0])]));
    const resp = await reader.readExact(8, signal);
    if (resp[1] !== 0x5a) throw new Error(`SOCKS4a CONNECT rejected (code ${resp[1]})`);
    reader.detach();
    return socket;
  } catch (err) {
    reader.detach();
    socket.destroy();
    throw err;
  }
}

/**
 * Main-process fetch that enforces `net-guard` SSRF rules and tunnels through the configured
 * proxy when set. Fails closed if the proxy cannot be reached.
 */
export async function httpFetch(
  input: string | URL,
  init: GuardedInit & { proxy?: ProxyConfig | null } = {},
  resolve?: Resolver,
): Promise<Response> {
  const url = new URL(input);
  if (url.username || url.password) throw new Error("Blocked unsafe external URL");

  // Local lab URLs always bypass proxies (matching Chromium's proxyBypassRules).
  if (isLabUrl(url)) {
    if (!init.allowLab) throw new Error("Blocked unsafe external URL");
    const labBody = init.body instanceof Uint8Array ? Buffer.from(init.body) : init.body;
    return fetch(url, { method: init.method, headers: init.headers, body: labBody, signal: init.signal, redirect: init.redirect === "manual" ? "manual" : "error" });
  }

  const proxy = init.proxy === undefined ? configuredProxy : (init.proxy ?? undefined);
  if (!proxy) {
    return guardedFetch(url, init, resolve);
  }

  if (url.protocol !== "https:" || isDisallowedHost(url.hostname)) {
    throw new Error("Blocked unsafe external URL");
  }

  const targetHost = url.hostname.replace(/^\[|\]$/gu, "");
  const targetPort = url.port ? Number(url.port) : 443;
  const tunnel = await openProxyTunnel(proxy, targetHost, targetPort, init.signal);
  const tlsSocket = tlsConnect({ socket: tunnel, ...(isIP(targetHost) ? {} : { servername: targetHost }) });

  const requestHeaders: Record<string, string> = {
    Host: url.host,
    Connection: "close",
  };
  let hasAcceptEncoding = false;
  for (const [key, value] of Object.entries(init.headers ?? {})) {
    const lower = key.toLowerCase();
    if (lower === "host" || lower === "connection") continue;
    if (lower === "accept-encoding") hasAcceptEncoding = true;
    requestHeaders[key] = value;
  }
  if (!hasAcceptEncoding) requestHeaders["accept-encoding"] = "identity";

  return new Promise<Response>((resolveResponse, reject) => {
    let settled = false;
    const onAbort = () => fail(init.signal?.reason instanceof Error ? init.signal.reason : new Error("Request aborted"));
    const fail = (err: Error) => {
      init.signal?.removeEventListener("abort", onAbort);
      if (!settled) { settled = true; tlsSocket.destroy(); reject(err); }
    };
    init.signal?.addEventListener("abort", onAbort, { once: true });
    tlsSocket.once("error", fail);
    tlsSocket.once("secureConnect", () => {
      if (settled) return;
      const path = `${url.pathname}${url.search}`;
      const req = httpRequest({
        createConnection: () => tlsSocket,
        hostname: targetHost,
        port: targetPort,
        path,
        method: init.method ?? "GET",
        headers: requestHeaders,
        signal: init.signal,
      }, (incoming) => {
        const status = incoming.statusCode ?? 502;
        const headers = toHeaders(incoming.headers);
        if (status >= 300 && status < 400) {
          incoming.destroy();
          if (init.redirect === "manual") {
            settled = true;
            init.signal?.removeEventListener("abort", onAbort);
            resolveResponse(new Response(null, { status, headers }));
            return;
          }
          fail(new TypeError("Redirect refused"));
          return;
        }
        settled = true;
        init.signal?.removeEventListener("abort", onAbort);
        if (status < 200 || [204, 205, 304].includes(status)) {
          incoming.destroy();
          resolveResponse(new Response(null, { status: status < 200 ? 502 : status, headers }));
          return;
        }
        resolveResponse(new Response(Readable.toWeb(incoming) as ReadableStream<Uint8Array>, { status, headers }));
      });
      req.once("error", fail);
      if (init.body !== undefined) req.write(init.body);
      req.end();
    });
  });
}
