import { createHash, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { get as httpsGet } from "node:https";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { discoverOAuth, oauthUrl, type OAuthSessionInfo } from "./oauth.cjs";

export type Session = {
  baseUrl: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  storagePassword: string;
  /** OAuth 2.0 sessions (MAS). The refresh token stays in the main process. */
  refreshToken?: string;
  expiresAt?: number;
  oauth?: OAuthSessionInfo;
};

/** What the renderer may see: no refresh token, no client details. */
export type PublicSession = Omit<Session, "refreshToken" | "oauth"> & {
  refreshable?: true; accountUrl?: string;
};

export function publicSession(session: Session): PublicSession {
  const { refreshToken, oauth, ...rest } = session;
  return {
    ...rest,
    ...(oauth && refreshToken ? { refreshable: true as const } : {}),
    ...(oauth?.accountUrl ? { accountUrl: oauth.accountUrl } : {}),
  };
}

const nonPublicIpv4 = new BlockList();
const nonPublicIpv6 = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) nonPublicIpv4.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [
  ["::", 96], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48],
  ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) nonPublicIpv6.addSubnet(address, bits, "ipv6");

function isPrivateIp(address: string): boolean {
  const clean = address.replace(/^\[|\]$/gu, "").split("%")[0];
  const kind = isIP(clean);
  return kind === 0 || (kind === 4 ? nonPublicIpv4.check(clean, "ipv4") : nonPublicIpv6.check(clean, "ipv6"));
}

export function isDisallowedDiscoveryHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/u, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host.endsWith(".internal")) {
    return true;
  }
  return isIP(host) > 0 && isPrivateIp(host);
}

export function homeserver(value: unknown): URL {
  if (typeof value !== "string" || value.length > 8192) throw new Error("Invalid homeserver URL");
  const url = new URL(value);
  const isLab = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((url.protocol !== "https:" && !isLab) || url.username || url.password || url.search || url.hash) {
    throw new Error("Invalid homeserver URL");
  }
  return url;
}

export function parseSession(text: string): Session {
  const session = JSON.parse(text);
  if (!session || !["userId", "deviceId", "accessToken", "storagePassword"].every(
    (key) => typeof session[key] === "string" && session[key].length > 0 && session[key].length <= 8192,
  ) || !/^@[^\s:]+:[^\s]+$/u.test(session.userId)) throw new Error("Invalid Matrix session");
  homeserver(session.baseUrl);
  const parsed: Session = {
    baseUrl: session.baseUrl, userId: session.userId, deviceId: session.deviceId,
    accessToken: session.accessToken, storagePassword: session.storagePassword,
  };
  if (session.oauth !== undefined) {
    const info = session.oauth;
    if (!info || typeof info !== "object" || typeof info.clientId !== "string" || !info.clientId ||
        info.clientId.length > 512) throw new Error("Invalid Matrix session");
    parsed.oauth = { issuer: oauthUrl(info.issuer), clientId: info.clientId, tokenEndpoint: oauthUrl(info.tokenEndpoint) };
    if (info.revocationEndpoint !== undefined) parsed.oauth.revocationEndpoint = oauthUrl(info.revocationEndpoint);
    if (info.accountUrl !== undefined) parsed.oauth.accountUrl = oauthUrl(info.accountUrl);
  }
  if (session.refreshToken !== undefined) {
    if (typeof session.refreshToken !== "string" || !session.refreshToken || session.refreshToken.length > 8192 ||
        !parsed.oauth) throw new Error("Invalid Matrix session");
    parsed.refreshToken = session.refreshToken;
  }
  if (typeof session.expiresAt === "number" && Number.isFinite(session.expiresAt)) parsed.expiresAt = session.expiresAt;
  return parsed;
}

export function profileKeys({ baseUrl, userId, deviceId }: Session) {
  const digest = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  const device = digest([baseUrl, userId, deviceId]);
  return {
    state: "state-" + device,
    cache: "cache-" + device,
    index: "index-" + device,
    llm: "llm-" + device,
    drafts: "drafts-" + digest([baseUrl, userId]),
  };
}

async function resolveHomeserver(entered: URL): Promise<string> {
  const fallback = entered.href.replace(/\/$/, "");
  if (entered.protocol !== "https:" || entered.pathname !== "/") return fallback;
  try {
    const signal = AbortSignal.timeout(5_000);
    let url = new URL("/.well-known/matrix/client", entered);
    let text: string | undefined;
    for (let hop = 0; hop < 4; hop++) {
      const response = await getPublicHttps(url, signal);
      if (response.statusCode && [301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.destroy();
        url = new URL(response.headers.location, url);
        continue;
      }
      if (response.statusCode !== 200) { response.destroy(); return fallback; }
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of response as AsyncIterable<Buffer>) {
        total += chunk.byteLength;
        if (total > 65_536) return fallback;
        chunks.push(chunk);
      }
      text = Buffer.concat(chunks).toString("utf8");
      break;
    }
    if (text === undefined) return fallback;
    const parsed = JSON.parse(text) as { "m.homeserver"?: { base_url?: unknown } };
    const candidate = homeserver(parsed?.["m.homeserver"]?.base_url);
    const resolved = candidate.href.replace(/\/$/, "");
    const versions = await getPublicHttps(new URL(resolved + "/_matrix/client/versions"), signal);
    versions.destroy();
    return versions.statusCode === 200 ? resolved : fallback;
  } catch {
    return fallback;
  }
}

async function getPublicHttps(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  if (url.protocol !== "https:" || url.username || url.password || isDisallowedDiscoveryHost(url.hostname)) {
    throw new Error("Blocked unsafe external URL");
  }
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  const family = isIP(host);
  const records = family ? [{ address: host, family }] : await lookup(host, { all: true });
  if (!records.length || records.some(({ address }) => isPrivateIp(address))) {
    throw new Error("Blocked private network resolution");
  }
  const selected = records[0];
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    httpsGet(url, {
      signal, agent: false, family: selected.family,
      headers: { "accept-encoding": "identity" },
      lookup: (_host, _options, callback) => callback(null, selected.address, selected.family),
    }, resolve).once("error", reject);
  });
}

export async function fetchPublicMedia(url: URL, signal: AbortSignal): Promise<Response> {
  const incoming = await getPublicHttps(url, signal);
  const status = incoming.statusCode ?? 502;
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  if (status < 200 || status >= 300 || status === 204 || status === 205) {
    incoming.destroy();
    return new Response(null, { status: status < 200 ? 502 : status, headers });
  }
  return new Response(Readable.toWeb(incoming) as ReadableStream<Uint8Array>, { status, headers });
}

export async function login(server: unknown, user: unknown, password: unknown): Promise<Session> {
  const baseUrl = await resolveHomeserver(homeserver(server));
  if (typeof user !== "string" || !user || user.length > 1024 || typeof password !== "string" ||
      !password || password.length > 8192) throw new Error("Invalid login details");
  let response: Response;
  try {
    response = await fetch(baseUrl + "/_matrix/client/v3/login", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "m.login.password",
        identifier: { type: "m.id.user", user },
        password,
        initial_device_display_name: "KoalaChat Desktop",
      }),
    });
  } catch {
    throw new Error("LOGIN_UNREACHABLE");
  }
  if (response.status === 403) {
    const data = await response.json().catch(() => ({})) as { errcode?: unknown };
    throw new Error(data?.errcode === "M_USER_DEACTIVATED" ? "LOGIN_DEACTIVATED" : "LOGIN_FORBIDDEN");
  }
  if (response.status === 429) {
    const data = await response.json().catch(() => ({})) as { retry_after_ms?: unknown };
    const waitSeconds = Math.max(1, Math.ceil((Number(data?.retry_after_ms) || 60_000) / 1000));
    throw new Error("RATE_LIMIT:" + waitSeconds);
  }
  if (response.status === 404 || response.status === 405) throw new Error("LOGIN_NOT_MATRIX");
  if (!response.ok) throw new Error("Matrix login failed");
  const { user_id, device_id, access_token } = await response.json();
  return parseSession(JSON.stringify({
    baseUrl, userId: user_id, deviceId: device_id, accessToken: access_token,
    storagePassword: randomUUID() + randomUUID(),
  }));
}

export type LoginFlows = { baseUrl: string; password: boolean; sso: boolean; oauth: boolean; register: boolean };

/**
 * Servers that delegate auth to an OAuth 2.0 server (MAS, e.g. matrix.org) are signed in
 * natively over OAuth; `/login` may then be missing or only offer the compatibility layer.
 */
export async function discoverLoginFlows(server: unknown): Promise<LoginFlows> {
  const baseUrl = await resolveHomeserver(homeserver(server));
  const [oauth, response] = await Promise.all([
    discoverOAuth(baseUrl),
    fetch(baseUrl + "/_matrix/client/v3/login", { redirect: "error", signal: AbortSignal.timeout(10_000) })
      .catch(() => undefined),
  ]);
  let types = new Set<string>();
  if (response?.ok) {
    const data = await response.json().catch(() => ({})) as { flows?: Array<{ type?: unknown }> };
    types = new Set((data.flows ?? []).map((f) => String(f?.type ?? "")));
  } else if (!oauth) {
    throw new Error("Failed to query login flows");
  }
  return {
    baseUrl, password: types.has("m.login.password"), sso: types.has("m.login.sso"), oauth: Boolean(oauth),
    register: oauth ? Boolean(oauth.create) : await registrationOpen(baseUrl),
  };
}

/** An empty request is answered with the required steps (401) only where accounts can be created. */
async function registrationOpen(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(baseUrl + "/_matrix/client/v3/register", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json" }, body: "{}",
    });
    if (response.status !== 401) return false;
    return Array.isArray((await response.json() as { flows?: unknown }).flows);
  } catch {
    return false;
  }
}

export type RegistrationReply = { baseUrl: string; status: number; data: Record<string, unknown>; session?: Session };

/** The three requests of account creation. Nothing else can be sent through this. */
export async function registration(server: unknown, step: unknown): Promise<RegistrationReply> {
  const baseUrl = await resolveHomeserver(homeserver(server));
  const input = (step && typeof step === "object" ? step : {}) as Record<string, unknown>;
  const text = (key: string, max: number) => {
    const value = input[key];
    if (typeof value !== "string" || !value || value.length > max) throw new Error("Invalid registration details");
    return value;
  };
  let path: string;
  let body: Record<string, unknown> | undefined;
  if (input.kind === "available") {
    path = "register/available?username=" + encodeURIComponent(text("username", 255));
  } else if (input.kind === "email") {
    path = "register/email/requestToken";
    body = { email: text("email", 320), client_secret: text("clientSecret", 255), send_attempt: Number(input.attempt) || 1 };
  } else if (input.kind === "register") {
    path = "register";
    const auth = input.auth;
    if (auth !== undefined && (!auth || typeof auth !== "object" || JSON.stringify(auth).length > 4096)) {
      throw new Error("Invalid registration details");
    }
    body = {
      username: text("username", 255), password: text("password", 8192), initial_device_display_name: "KoalaChat Desktop",
      ...(auth ? { auth } : {}),
    };
  } else throw new Error("Invalid registration details");
  const response = await fetch(`${baseUrl}/_matrix/client/v3/${path}`, {
    method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30_000),
    ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (input.kind !== "register" || !response.ok) return { baseUrl, status: response.status, data };
  const session = parseSession(JSON.stringify({
    baseUrl, userId: data.user_id, deviceId: data.device_id, accessToken: data.access_token,
    storagePassword: randomUUID() + randomUUID(),
  }));
  return { baseUrl, status: response.status, data: {}, session };
}

export async function loginWithToken(baseUrl: string, loginToken: string): Promise<Session> {
  if (!loginToken || loginToken.length > 2048) throw new Error("Invalid SSO login token");
  const response = await fetch(baseUrl + "/_matrix/client/v3/login", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "m.login.token",
      token: loginToken,
      initial_device_display_name: "KoalaChat Desktop",
    }),
  });
  if (!response.ok) throw new Error("SSO token exchange failed");
  const { user_id, device_id, access_token } = await response.json();
  return parseSession(JSON.stringify({
    baseUrl, userId: user_id, deviceId: device_id, accessToken: access_token,
    storagePassword: randomUUID() + randomUUID(),
  }));
}
