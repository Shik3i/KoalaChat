// Matrix OAuth 2.0 API (MSC3861 "next-gen auth", Matrix 1.15) for native clients:
// server metadata, dynamic client registration, authorization code with PKCE over a
// loopback redirect (RFC 8252), refresh and revocation. Runs only in the main process;
// refresh tokens never reach the renderer.
import { createHash, randomBytes } from "node:crypto";
import { httpFetch } from "./http-client.cjs";
import { isLabHomeserver, isLabUrl, isPublicHttpsName } from "./net-guard.cjs";

export type OAuthMetadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
  revocation_endpoint?: string;
  account_management_uri?: string;
  /** The server offers account creation on its sign-in pages (`prompt=create`). */
  create?: boolean;
};

export type OAuthSessionInfo = {
  issuer: string;
  clientId: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  accountUrl?: string;
};

export type OAuthTokens = { accessToken: string; refreshToken?: string; expiresAt?: number };

const clientName = "KoalaChat";
const clientUri = "https://github.com/Shik3i/KoalaChat";

/**
 * https on a public host name; the local lab (localhost/127.0.0.1) only when the homeserver is the
 * lab itself (`allowLab`), so a remote homeserver cannot point the main process at this machine
 * (S-02). No credentials, no fragment. Requests additionally resolve and pin the address.
 */
export function oauthUrl(value: unknown, allowLab = false): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid OAuth endpoint");
  const url = new URL(value);
  const lab = allowLab && ["http:", "https:"].includes(url.protocol) && isLabUrl(url);
  if ((!lab && (url.protocol !== "https:" || !isPublicHttpsName(url))) || url.username || url.password || url.hash) {
    throw new Error("Invalid OAuth endpoint");
  }
  return url.href;
}

/** Endpoints were checked by `oauthUrl` when stored; lab ones only passed for a lab homeserver. */
function oauthFetch(endpoint: string, init: { method: string; headers: Record<string, string>; body: string; timeout: number }) {
  return httpFetch(endpoint, {
    method: init.method, headers: init.headers, body: init.body,
    signal: AbortSignal.timeout(init.timeout), allowLab: isLabUrl(new URL(endpoint)), redirect: "manual",
  });
}

const OAUTH_MAX_BYTES = 128 * 1024;

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Empty OAuth response");
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > OAUTH_MAX_BYTES) {
    await response.body.cancel().catch(() => {});
    throw new Error("OAuth response exceeds size limit");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > OAUTH_MAX_BYTES) throw new Error("OAuth response exceeds size limit");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8"));
}

export function parseMetadata(data: unknown, allowLab = false): OAuthMetadata {
  const raw = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const check = (value: unknown) => oauthUrl(value, allowLab);
  const metadata: OAuthMetadata = {
    issuer: check(raw.issuer),
    authorization_endpoint: check(raw.authorization_endpoint),
    token_endpoint: check(raw.token_endpoint),
    registration_endpoint: check(raw.registration_endpoint),
  };
  if (raw.revocation_endpoint != null) metadata.revocation_endpoint = check(raw.revocation_endpoint);
  if (raw.account_management_uri != null) metadata.account_management_uri = check(raw.account_management_uri);
  const list = (key: string) => Array.isArray(raw[key]) ? (raw[key] as unknown[]).map(String) : undefined;
  if (list("prompt_values_supported")?.includes("create")) metadata.create = true;
  if (!list("response_types_supported")?.includes("code")) throw new Error("OAuth server lacks the code flow");
  const pkce = list("code_challenge_methods_supported");
  if (pkce && !pkce.includes("S256")) throw new Error("OAuth server lacks PKCE S256");
  const grants = list("grant_types_supported");
  if (grants && !grants.includes("authorization_code")) throw new Error("OAuth server lacks authorization_code");
  return metadata;
}

/** Returns undefined when the homeserver does not delegate auth to an OAuth server. */
export async function discoverOAuth(baseUrl: string): Promise<OAuthMetadata | undefined> {
  for (const path of ["/_matrix/client/v1/auth_metadata", "/_matrix/client/unstable/org.matrix.msc2965/auth_metadata"]) {
    let response: Response;
    try {
      response = await httpFetch(baseUrl + path, { allowLab: isLabHomeserver(baseUrl), signal: AbortSignal.timeout(10_000), redirect: "manual" });
    } catch {
      return undefined;
    }
    if (response.status === 404 || response.status === 400 || response.status === 405) {
      await response.body?.cancel().catch(() => {});
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }
    try { return parseMetadata(await readBoundedJson(response), isLabHomeserver(baseUrl)); }
    catch { return undefined; }
  }
  return undefined;
}

export function base64url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32));
  return { verifier, challenge: base64url(createHash("sha256").update(verifier).digest()) };
}

export function newDeviceId(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return Array.from(randomBytes(10), (byte) => alphabet[byte % 26]).join("");
}

export function deviceScope(deviceId: string): string {
  if (!/^[A-Za-z0-9._~!$&'()*+,;=:@/-]{5,}$/u.test(deviceId)) throw new Error("Invalid device ID");
  return `openid urn:matrix:client:api:* urn:matrix:client:device:${deviceId}`;
}

/** Client IDs are public. Cache them per issuer and redirect so restarts do not re-register. */
export type ClientStore = { get(issuer: string): string | undefined; set(issuer: string, clientId: string): void };

export async function registerClient(metadata: OAuthMetadata, redirectUri: string, store?: ClientStore): Promise<string> {
  const cacheKey = metadata.issuer + " " + redirectUri;
  const cached = store?.get(cacheKey);
  if (cached) return cached;
  const response = await oauthFetch(metadata.registration_endpoint, {
    method: "POST", timeout: 15_000,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_name: clientName,
      client_uri: clientUri,
      application_type: "native",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  if (!response.ok) throw new Error("OAUTH_REGISTRATION_FAILED:" + response.status);
  const data = await readBoundedJson(response) as { client_id?: unknown };
  if (typeof data.client_id !== "string" || !data.client_id || data.client_id.length > 512) {
    throw new Error("OAUTH_REGISTRATION_FAILED");
  }
  store?.set(cacheKey, data.client_id);
  return data.client_id;
}

export function authorizationUrl(metadata: OAuthMetadata, options: {
  clientId: string; redirectUri: string; scope: string; state: string; challenge: string; locale?: string; create?: boolean;
}): string {
  const url = new URL(metadata.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("scope", options.scope);
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (options.locale) url.searchParams.set("ui_locales", options.locale);
  if (options.create) url.searchParams.set("prompt", "create");
  return url.href;
}

function parseTokens(data: unknown, previousRefresh?: string): OAuthTokens {
  const raw = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  if (typeof raw.access_token !== "string" || !raw.access_token || raw.access_token.length > 8192) {
    throw new Error("Invalid OAuth token response");
  }
  const refresh = typeof raw.refresh_token === "string" && raw.refresh_token.length <= 8192
    ? raw.refresh_token : previousRefresh;
  const expiresIn = typeof raw.expires_in === "number" && Number.isFinite(raw.expires_in) && raw.expires_in > 0
    ? raw.expires_in : undefined;
  return {
    accessToken: raw.access_token,
    ...(refresh ? { refreshToken: refresh } : {}),
    ...(expiresIn ? { expiresAt: Date.now() + expiresIn * 1000 } : {}),
  };
}

async function tokenRequest(endpoint: string, body: Record<string, string>): Promise<Response> {
  return oauthFetch(endpoint, {
    method: "POST", timeout: 20_000,
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
}

export async function exchangeCode(info: OAuthSessionInfo, code: string, redirectUri: string, verifier: string): Promise<OAuthTokens> {
  if (!code || code.length > 4096) throw new Error("Invalid authorization code");
  const response = await tokenRequest(info.tokenEndpoint, {
    grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: info.clientId, code_verifier: verifier,
  });
  if (!response.ok) throw new Error("OAUTH_TOKEN_FAILED:" + response.status);
  return parseTokens(await readBoundedJson(response));
}

/** Throws OAUTH_REFRESH_REVOKED when the server rejected the grant, which means signed out. */
export async function refreshTokens(info: OAuthSessionInfo, refreshToken: string): Promise<OAuthTokens> {
  const response = await tokenRequest(info.tokenEndpoint, {
    grant_type: "refresh_token", refresh_token: refreshToken, client_id: info.clientId,
  });
  if (response.status === 400 || response.status === 401) {
    const data = await readBoundedJson(response).catch(() => ({})) as { error?: unknown };
    if (data.error === "invalid_grant" || data.error === "invalid_client" || response.status === 401) {
      throw new Error("OAUTH_REFRESH_REVOKED");
    }
  }
  if (!response.ok) throw new Error("OAUTH_REFRESH_FAILED:" + response.status);
  return parseTokens(await readBoundedJson(response), refreshToken);
}

export async function revokeTokens(info: OAuthSessionInfo, tokens: { accessToken: string; refreshToken?: string }): Promise<void> {
  if (!info.revocationEndpoint) return;
  // Revoking the refresh token ends the whole session (and the device) on MAS.
  for (const [token, hint] of [[tokens.refreshToken, "refresh_token"], [tokens.accessToken, "access_token"]] as const) {
    if (!token) continue;
    const response = await tokenRequest(info.revocationEndpoint, { token, token_type_hint: hint, client_id: info.clientId });
    if (!response.ok && response.status !== 400) throw new Error("OAUTH_REVOKE_FAILED:" + response.status);
  }
}

/** Account page link for actions the client cannot do itself (MSC4191). */
export function accountActionUrl(accountUrl: string, action: "org.matrix.session_end" | "org.matrix.sessions_list" | "org.matrix.profile", deviceId?: string): string {
  const url = new URL(oauthUrl(accountUrl, isLabUrl(new URL(accountUrl))));
  url.searchParams.set("action", action);
  if (deviceId) url.searchParams.set("device_id", deviceId);
  return url.href;
}
