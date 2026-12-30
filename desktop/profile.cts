import { createHash, randomUUID } from "node:crypto";
import { discoverOAuth, oauthUrl as checkOAuthUrl, type OAuthSessionInfo } from "./oauth.cjs";
import { httpFetch } from "./http-client.cjs";
import { isDisallowedHost, isLabHomeserver } from "./net-guard.cjs";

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

/** Kept for callers and tests that use the discovery name; same rule as `isDisallowedHost`. */
export function isDisallowedDiscoveryHost(hostname: string): boolean {
  return isDisallowedHost(hostname);
}

export function homeserver(value: unknown): URL {
  if (typeof value !== "string" || value.length > 8192) throw new Error("Invalid homeserver URL");
  const url = new URL(value);
  const isLab = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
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
    const lab = isLabHomeserver(session.baseUrl);
    const oauthUrl = (value: unknown) => checkOAuthUrl(value, lab);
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
      if (url.protocol !== "https:" || url.username || url.password || isDisallowedDiscoveryHost(url.hostname)) {
        return fallback;
      }
      const response = await httpFetch(url, { signal, redirect: "manual", allowLab: false });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        const location = response.headers.get("location");
        if (!location || hop === 3) return fallback;
        url = new URL(location, url);
        continue;
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        return fallback;
      }
      if (!response.body) return fallback;
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > 65_536) return fallback;
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      text = Buffer.concat(chunks).toString("utf8");
      break;
    }
    if (text === undefined) return fallback;
    const parsed = JSON.parse(text) as { "m.homeserver"?: { base_url?: unknown } };
    const candidate = homeserver(parsed?.["m.homeserver"]?.base_url);
    const resolved = candidate.href.replace(/\/$/, "");
    const versions = await httpFetch(new URL(resolved + "/_matrix/client/versions"), { signal, redirect: "manual", allowLab: false });
    await versions.body?.cancel().catch(() => {});
    return versions.status === 200 ? resolved : fallback;
  } catch {
    return fallback;
  }
}

export async function fetchPublicMedia(url: URL, signal: AbortSignal): Promise<Response> {
  let target = url;
  for (let hop = 0; hop < 4; hop++) {
    const response = await httpFetch(target, { signal, redirect: "manual" });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get("location");
      if (!location || hop === 3) throw new Error("Media redirect limit exceeded");
      target = new URL(location, target);
      continue;
    }
    return response;
  }
  throw new Error("Media redirect limit exceeded");
}

export async function login(server: unknown, user: unknown, password: unknown): Promise<Session> {
  const baseUrl = await resolveHomeserver(homeserver(server));
  if (typeof user !== "string" || !user || user.length > 1024 || typeof password !== "string" ||
      !password || password.length > 8192) throw new Error("Invalid login details");
  let response: Response;
  try {
    response = await httpFetch(baseUrl + "/_matrix/client/v3/login", {
      method: "POST", allowLab: isLabHomeserver(baseUrl), signal: AbortSignal.timeout(20_000), redirect: "manual",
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
    httpFetch(baseUrl + "/_matrix/client/v3/login", { allowLab: isLabHomeserver(baseUrl), signal: AbortSignal.timeout(10_000), redirect: "manual" })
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
    const response = await httpFetch(baseUrl + "/_matrix/client/v3/register", {
      method: "POST", allowLab: isLabHomeserver(baseUrl), signal: AbortSignal.timeout(10_000), redirect: "manual",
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
  const response = await httpFetch(`${baseUrl}/_matrix/client/v3/${path}`, {
    method: body ? "POST" : "GET", allowLab: isLabHomeserver(baseUrl), signal: AbortSignal.timeout(30_000), redirect: "manual",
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
  const response = await httpFetch(baseUrl + "/_matrix/client/v3/login", {
    method: "POST", allowLab: isLabHomeserver(baseUrl), signal: AbortSignal.timeout(20_000), redirect: "manual",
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
