// Browser sign-in for the web build. The page leaves for the server's sign-in page and comes back
// with a one-time code: OAuth 2.0 (MSC3861, authorization code with PKCE) where the homeserver
// delegates authentication, else legacy SSO with a login token. The desktop counterpart with a
// loopback redirect is desktop/oauth.cts.
import { isLabUrl, publicHttpsUrl } from "./web-net";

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

/** What has to survive the trip to the sign-in page; kept per tab in sessionStorage. */
export type PendingLogin = {
  state: string;
  baseUrl: string;
  startedAt: number;
  oauth?: { info: OAuthSessionInfo; deviceId: string; verifier: string; redirectUri: string };
};

export type LoginReturn = { state: string; code?: string; loginToken?: string; error?: string };

const pendingKey = "koalachat-pending-login";
const pendingMs = 15 * 60_000;
/** Marks the way back from legacy SSO, which has no `state` parameter of its own. */
const ssoStateParam = "koala_sso";

/** https on a public host name; the local lab only for a homeserver that is the lab itself. */
function endpoint(value: unknown, allowLab: boolean): string {
  return publicHttpsUrl(value, allowLab, "Invalid OAuth endpoint").href;
}

export function parseMetadata(data: unknown, allowLab = false): OAuthMetadata {
  const raw = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const list = (key: string) => Array.isArray(raw[key]) ? (raw[key] as unknown[]).map(String) : undefined;
  const metadata: OAuthMetadata = {
    issuer: endpoint(raw.issuer, allowLab),
    authorization_endpoint: endpoint(raw.authorization_endpoint, allowLab),
    token_endpoint: endpoint(raw.token_endpoint, allowLab),
    registration_endpoint: endpoint(raw.registration_endpoint, allowLab),
  };
  if (raw.revocation_endpoint !== undefined) metadata.revocation_endpoint = endpoint(raw.revocation_endpoint, allowLab);
  if (raw.account_management_uri !== undefined) metadata.account_management_uri = endpoint(raw.account_management_uri, allowLab);
  if (list("prompt_values_supported")?.includes("create")) metadata.create = true;
  if (!list("response_types_supported")?.includes("code")) throw new Error("OAuth server lacks the code flow");
  const pkce = list("code_challenge_methods_supported");
  if (pkce && !pkce.includes("S256")) throw new Error("OAuth server lacks PKCE S256");
  const grants = list("grant_types_supported");
  if (grants && !grants.includes("authorization_code")) throw new Error("OAuth server lacks authorization_code");
  return metadata;
}

/** Undefined when the homeserver does not delegate authentication to an OAuth server. */
export async function discoverOAuth(baseUrl: string): Promise<OAuthMetadata | undefined> {
  for (const path of ["/_matrix/client/v1/auth_metadata", "/_matrix/client/unstable/org.matrix.msc2965/auth_metadata"]) {
    try {
      const response = await fetch(baseUrl + path, { redirect: "error", signal: AbortSignal.timeout(10_000) });
      if ([400, 404, 405].includes(response.status)) continue;
      return response.ok ? parseMetadata(await response.json(), isLabUrl(new URL(baseUrl))) : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

const randomToken = (length: number) => base64url(crypto.getRandomValues(new Uint8Array(length)));

export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

function newDeviceId(): string {
  // 256 is not a multiple of 26: values above the last full cycle are drawn again.
  let id = "";
  while (id.length < 10) {
    const [value] = crypto.getRandomValues(new Uint8Array(1));
    if (value < 234) id += String.fromCharCode(65 + value % 26);
  }
  return id;
}

async function registerClient(metadata: OAuthMetadata, redirectUri: string): Promise<string> {
  const response = await fetch(metadata.registration_endpoint, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_name: "KoalaChat Web",
      // Servers compare this host with the redirect address, so it names this deployment.
      client_uri: redirectUri,
      application_type: "web",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  if (!response.ok) throw new Error("OAUTH_REGISTRATION_FAILED:" + response.status);
  const data = await response.json() as { client_id?: unknown };
  if (typeof data.client_id !== "string" || !data.client_id || data.client_id.length > 512) {
    throw new Error("OAUTH_REGISTRATION_FAILED");
  }
  return data.client_id;
}

/** Prepares the sign-in, remembers it in this tab and returns the address to open. */
export async function beginLogin(baseUrl: string, options: { sso: boolean; create?: boolean; locale?: string }): Promise<string> {
  const metadata = await discoverOAuth(baseUrl);
  if (!metadata && !options.sso) throw new Error("LOGIN_NO_BROWSER_FLOW");
  const state = randomToken(16);
  const redirectUri = location.origin + "/";
  const pending: PendingLogin = { state, baseUrl, startedAt: Date.now() };
  let target: URL;
  if (metadata) {
    const verifier = randomToken(32);
    const deviceId = newDeviceId();
    const clientId = await registerClient(metadata, redirectUri);
    pending.oauth = {
      verifier, deviceId, redirectUri,
      info: {
        issuer: metadata.issuer, clientId, tokenEndpoint: metadata.token_endpoint,
        ...(metadata.revocation_endpoint ? { revocationEndpoint: metadata.revocation_endpoint } : {}),
        ...(metadata.account_management_uri ? { accountUrl: metadata.account_management_uri } : {}),
      },
    };
    target = new URL(metadata.authorization_endpoint);
    const parameters: Record<string, string> = {
      response_type: "code",
      // A fragment stays in the browser: the code never reaches the web server's access log.
      response_mode: "fragment",
      client_id: clientId, redirect_uri: redirectUri, state,
      scope: `openid urn:matrix:client:api:* urn:matrix:client:device:${deviceId}`,
      code_challenge: await pkceChallenge(verifier), code_challenge_method: "S256",
      ...(options.locale ? { ui_locales: options.locale } : {}),
      ...(options.create ? { prompt: "create" } : {}),
    };
    for (const [key, value] of Object.entries(parameters)) target.searchParams.set(key, value);
  } else {
    const back = new URL(redirectUri);
    back.searchParams.set(ssoStateParam, state);
    target = new URL(baseUrl + "/_matrix/client/v3/login/sso/redirect");
    target.searchParams.set("redirectUrl", back.href);
  }
  sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  return target.href;
}

/** Reads the answer of a sign-in page from an address; undefined for every ordinary address. */
export function parseLoginReturn(href: string): LoginReturn | undefined {
  const url = new URL(href);
  const ssoState = url.searchParams.get(ssoStateParam);
  if (ssoState) {
    const loginToken = url.searchParams.get("loginToken");
    return loginToken ? { state: ssoState, loginToken } : { state: ssoState, error: "missing_token" };
  }
  const answer = new URLSearchParams(url.hash.slice(1));
  const state = answer.get("state");
  if (!state) return undefined;
  const code = answer.get("code");
  if (code) return { state, code };
  const error = answer.get("error");
  return error ? { state, error: error.slice(0, 100) } : undefined;
}

/**
 * Takes the answer out of the address bar and the history at once. `pending` is the sign-in it
 * belongs to; it is missing for an answer this tab never asked for (forged, stale or repeated link).
 */
export function takeLoginReturn(): { answer: LoginReturn; pending?: PendingLogin } | undefined {
  const answer = parseLoginReturn(location.href);
  if (!answer) return undefined;
  history.replaceState(null, "", location.pathname);
  const stored = sessionStorage.getItem(pendingKey);
  sessionStorage.removeItem(pendingKey);
  const pending = stored ? JSON.parse(stored) as PendingLogin : undefined;
  return pending?.state === answer.state && Date.now() - pending.startedAt <= pendingMs ? { answer, pending } : { answer };
}

function parseTokens(data: unknown, previousRefresh?: string): OAuthTokens {
  const raw = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  if (typeof raw.access_token !== "string" || !raw.access_token || raw.access_token.length > 8192) {
    throw new Error("Invalid OAuth token response");
  }
  const refresh = typeof raw.refresh_token === "string" && raw.refresh_token.length <= 8192 ? raw.refresh_token : previousRefresh;
  const lifetime = typeof raw.expires_in === "number" && Number.isFinite(raw.expires_in) && raw.expires_in > 0
    ? raw.expires_in : undefined;
  return {
    accessToken: raw.access_token,
    ...(refresh ? { refreshToken: refresh } : {}),
    ...(lifetime ? { expiresAt: Date.now() + lifetime * 1000 } : {}),
  };
}

function tokenRequest(url: string, body: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
}

export async function exchangeCode(oauth: NonNullable<PendingLogin["oauth"]>, code: string): Promise<OAuthTokens> {
  const response = await tokenRequest(oauth.info.tokenEndpoint, {
    grant_type: "authorization_code", code, redirect_uri: oauth.redirectUri,
    client_id: oauth.info.clientId, code_verifier: oauth.verifier,
  });
  if (!response.ok) throw new Error("OAUTH_TOKEN_FAILED:" + response.status);
  return parseTokens(await response.json());
}

/** Throws OAUTH_REFRESH_REVOKED when the server rejected the grant, which means signed out. */
export async function refreshTokens(info: OAuthSessionInfo, refreshToken: string): Promise<OAuthTokens> {
  const response = await tokenRequest(info.tokenEndpoint, {
    grant_type: "refresh_token", refresh_token: refreshToken, client_id: info.clientId,
  });
  if (response.status === 400 || response.status === 401) {
    const data = await response.json().catch(() => ({})) as { error?: unknown };
    if (data.error === "invalid_grant" || data.error === "invalid_client" || response.status === 401) {
      throw new Error("OAUTH_REFRESH_REVOKED");
    }
  }
  if (!response.ok) throw new Error("OAUTH_REFRESH_FAILED:" + response.status);
  return parseTokens(await response.json(), refreshToken);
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
