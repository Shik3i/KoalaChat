import { createHash, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export type Session = {
  baseUrl: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  storagePassword: string;
};

function isPrivateIp(address: string): boolean {
  const clean = address.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const mapped = clean.startsWith("::ffff:") ? clean.slice(7) : clean;
  const kind = isIP(mapped);
  if (kind === 4) {
    const [a, b] = mapped.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (kind === 6) {
    return mapped === "::" || mapped === "::1" || mapped.startsWith("fc") || mapped.startsWith("fd") ||
      /^fe[89ab]/u.test(mapped);
  }
  return false;
}

export function isDisallowedDiscoveryHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host.endsWith(".internal")) {
    return true;
  }
  return isIP(host) > 0 && isPrivateIp(host);
}

export async function assertSafeExternalUrl(url: URL): Promise<void> {
  if (url.protocol !== "https:" || url.username || url.password || isDisallowedDiscoveryHost(url.hostname)) {
    throw new Error("Blocked unsafe external URL");
  }
  if (isIP(url.hostname.replace(/^\[|\]$/g, "")) === 0) {
    const records = await lookup(url.hostname, { all: true });
    if (!records.length || records.some((record) => isPrivateIp(record.address))) {
      throw new Error("Blocked private network resolution");
    }
  }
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
  return session;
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
    await assertSafeExternalUrl(entered);
    const wellKnown = await fetch(entered.origin + "/.well-known/matrix/client", {
      redirect: "follow", signal: AbortSignal.timeout(5_000),
    });
    if (!wellKnown.ok) return fallback;
    const text = await wellKnown.text();
    if (text.length > 65_536) return fallback;
    const parsed = JSON.parse(text) as { "m.homeserver"?: { base_url?: unknown } };
    const candidate = homeserver(parsed?.["m.homeserver"]?.base_url);
    await assertSafeExternalUrl(candidate);
    const resolved = candidate.href.replace(/\/$/, "");
    const versions = await fetch(resolved + "/_matrix/client/versions", {
      redirect: "error", signal: AbortSignal.timeout(5_000),
    });
    return versions.ok ? resolved : fallback;
  } catch {
    return fallback;
  }
}

export async function login(server: unknown, user: unknown, password: unknown): Promise<Session> {
  const baseUrl = await resolveHomeserver(homeserver(server));
  if (typeof user !== "string" || !user || user.length > 1024 || typeof password !== "string" ||
      !password || password.length > 8192) throw new Error("Invalid login details");
  const response = await fetch(baseUrl + "/_matrix/client/v3/login", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "m.login.password",
      identifier: { type: "m.id.user", user },
      password,
      initial_device_display_name: "KoalaChat Desktop",
    }),
  });
  if (response.status === 429) {
    const data = await response.json().catch(() => ({})) as { retry_after_ms?: unknown };
    const waitSeconds = Math.max(1, Math.ceil((Number(data?.retry_after_ms) || 60_000) / 1000));
    throw new Error("RATE_LIMIT:" + waitSeconds);
  }
  if (!response.ok) throw new Error("Matrix login failed");
  const { user_id, device_id, access_token } = await response.json();
  return parseSession(JSON.stringify({
    baseUrl, userId: user_id, deviceId: device_id, accessToken: access_token,
    storagePassword: randomUUID() + randomUUID(),
  }));
}

export async function discoverLoginFlows(server: unknown): Promise<{ baseUrl: string; password: boolean; sso: boolean }> {
  const baseUrl = await resolveHomeserver(homeserver(server));
  const response = await fetch(baseUrl + "/_matrix/client/v3/login", {
    redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Failed to query login flows");
  const data = await response.json() as { flows?: Array<{ type?: unknown }> };
  const types = new Set((data.flows ?? []).map((f) => String(f?.type ?? "")));
  return { baseUrl, password: types.has("m.login.password"), sso: types.has("m.login.sso") };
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
