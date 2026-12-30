// MatrixRTC media transport (MSC4143/MSC4195): exchanges a Matrix identity for a LiveKit SFU
// token. Runs in the main process so the renderer only ever reaches the SFU that the token
// exchange returned (see the request filter in main.cts).
import { getMainProxyConfig, httpFetch } from "./http-client.cjs";
import { isLabHomeserver, isLabUrl, isPublicHttpsName, resolvePublic, type GuardedInit } from "./net-guard.cjs";

export const rtcSlotId = "m.call#room";

export type RtcTokenRequest = {
  roomId: string;
  memberId: string;
  /** Transport as advertised by the homeserver or published in the oldest call membership. */
  transport: { livekit_service_url?: unknown; url?: unknown; server_name?: unknown };
};

export type RtcTokenResponse = { url: string; jwt: string };

type MatrixSession = { baseUrl: string; userId: string; deviceId: string; accessToken: string };

/**
 * JWT service: https on a public host name, or the local lab only when the homeserver is the lab
 * (`allowLab`). The service often comes from a call membership any room member can write (S-03).
 */
export function rtcServiceUrl(value: unknown, allowLab = false): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid RTC service URL");
  const url = new URL(value);
  const ok = url.protocol === "https:" ? isPublicHttpsName(url) || (allowLab && isLabUrl(url))
    : url.protocol === "http:" && allowLab && isLabUrl(url);
  if (!ok || url.username || url.password || url.hash || url.search) throw new Error("Invalid RTC service URL");
  return url.href.replace(/\/+$/u, "");
}

/** LiveKit SFU: wss/https on a public host name, or ws/http on the local lab for a lab homeserver. */
export function sfuUrl(value: unknown, allowLab = false): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid SFU URL");
  const url = new URL(value);
  const secure = url.protocol === "wss:" || url.protocol === "https:";
  const plain = url.protocol === "ws:" || url.protocol === "http:";
  const lab = allowLab && isLabUrl(url);
  const ok = secure ? isPublicHttpsName(url) || lab : plain && lab;
  if (!ok || url.username || url.password || url.hash) throw new Error("Invalid SFU URL");
  return url.href;
}

/** Refuses an SFU whose public name resolves to a private address before the renderer may reach it. */
export async function checkSfuResolves(value: string): Promise<void> {
  const url = new URL(value);
  if (isLabUrl(url) || getMainProxyConfig()) return;
  await resolvePublic(url.hostname);
}

/**
 * True when a token service belongs to the user's own homeserver host or Matrix server name (or a
 * subdomain of either). No guessing of a "parent" domain: on shared hosting such as dynamic DNS,
 * the neighbouring names belong to strangers.
 */
export function ownCallHost(serviceUrl: string, session: { baseUrl: string; userId: string }): boolean {
  if (isLabUrl(new URL(serviceUrl)) && isLabHomeserver(session.baseUrl)) return true;
  const host = new URL(serviceUrl).hostname.toLowerCase();
  const homeserverHost = new URL(session.baseUrl).hostname.toLowerCase();
  const serverName = session.userId.split(":").slice(1).join(":").replace(/:\d+$/u, "").toLowerCase();
  return [homeserverHost, serverName].some((domain) => domain && (host === domain || host.endsWith("." + domain)));
}

/** Origins the renderer may contact for this SFU (WebSocket signalling and HTTP validation). */
export function sfuOrigins(value: string): string[] {
  const url = new URL(value);
  const secure = url.protocol === "wss:" || url.protocol === "https:";
  return [`${secure ? "wss" : "ws"}://${url.host}`, `${secure ? "https" : "http"}://${url.host}`];
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {},
  allowLab = false,
  send: (url: string, init: GuardedInit) => Promise<Response> = (target, init) =>
    httpFetch(target, { ...init, allowLab, redirect: "error" })): Promise<Record<string, unknown>> {
  const response = await send(url, {
    method: "POST", signal: AbortSignal.timeout(15_000), allowLab,
    headers: { "content-type": "application/json", accept: "application/json", ...headers },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { errcode?: unknown };
    throw new Error(`RTC_TOKEN_FAILED:${response.status}${typeof data.errcode === "string" ? ":" + data.errcode.slice(0, 40) : ""}`);
  }
  const data = await response.json() as unknown;
  if (!data || typeof data !== "object") throw new Error("RTC_TOKEN_FAILED");
  return data as Record<string, unknown>;
}

function jwt(value: unknown): string {
  if (typeof value !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(value) || value.length > 8192) {
    throw new Error("RTC_TOKEN_FAILED");
  }
  return value;
}

/** The host a transport sends the user's identity to: the token service, or the SFU for MSC4195. */
export function transportHost(transport: RtcTokenRequest["transport"], allowLab = false): string {
  return typeof transport.url === "string" ? sfuUrl(transport.url, allowLab) : rtcServiceUrl(transport.livekit_service_url, allowLab);
}

export async function fetchSfuToken(session: MatrixSession, request: RtcTokenRequest): Promise<RtcTokenResponse & { service?: string }> {
  const allowLab = isLabHomeserver(session.baseUrl);
  if (typeof request.roomId !== "string" || !/^![^\s/]{1,255}$/u.test(request.roomId)) throw new Error("Invalid room");
  if (typeof request.memberId !== "string" || !request.memberId || request.memberId.length > 512) throw new Error("Invalid member");
  const { transport } = request;
  if (typeof transport.url === "string") {
    // MSC4195: the homeserver proxies the token request to its JWT service.
    const url = sfuUrl(transport.url, allowLab);
    await checkSfuResolves(url);
    const body: Record<string, string> = { url: transport.url, room_id: request.roomId, slot_id: rtcSlotId, member_id: request.memberId };
    if (typeof transport.server_name === "string" && transport.server_name.length <= 255) body.server_name = transport.server_name;
    const data = await postJson(session.baseUrl + "/_matrix/client/v1/rtc/livekit/get_token", body,
      { authorization: "Bearer " + session.accessToken }, allowLab);
    return { url, jwt: jwt(data.jwt) };
  }
  // Earlier MSC4195 deployments (lk-jwt-service up to 0.4): an OpenID token goes to the service directly.
  const service = rtcServiceUrl(transport.livekit_service_url, allowLab);
  const openid = await postJson(
    `${session.baseUrl}/_matrix/client/v3/user/${encodeURIComponent(session.userId)}/openid/request_token`, {},
    { authorization: "Bearer " + session.accessToken }, allowLab);
  // The service is not the homeserver: resolved, private addresses refused, address pinned.
  const data = await postJson(service + "/sfu/get", { room: request.roomId, openid_token: openid, device_id: session.deviceId }, {}, allowLab);
  const url = sfuUrl(data.url, allowLab);
  await checkSfuResolves(url);
  return { url, jwt: jwt(data.jwt), service };
}

/** What answers at an address someone entered as the call token service. */
export async function checkRtcService(value: unknown, allowLab = false,
  send: (url: string, init: GuardedInit) => Promise<Response> = httpFetch): Promise<"ok" | "sfu-only" | "other" | "unreachable" | "invalid"> {
  let service: string;
  try { service = rtcServiceUrl(value, allowLab); }
  catch { return "invalid"; }
  const read = (url: string) => send(url, { signal: AbortSignal.timeout(8_000), allowLab });
  try {
    const health = await read(service + "/healthz");
    await health.body?.cancel().catch(() => {});
    if (health.ok) return "ok";
    // A LiveKit server on its own greets with "OK" and knows no health check of the token service.
    const root = await read(service + "/");
    if (!root.ok) {
      await root.body?.cancel().catch(() => {});
      return "other";
    }
    return (await root.text()).trim() === "OK" ? "sfu-only" : "other";
  } catch {
    return "unreachable";
  }
}

/** LiveKit transports a domain announces in its Matrix well-known file (MSC4143, as Element reads it). */
export function wellKnownTransports(document: unknown, allowLab = false): Array<{ type: "livekit"; livekit_service_url: string }> {
  const foci = (document as Record<string, unknown> | undefined)?.["org.matrix.msc4143.rtc_foci"];
  return (Array.isArray(foci) ? foci : []).slice(0, 5).flatMap((focus) => {
    const entry = focus as { type?: unknown; livekit_service_url?: unknown } | null;
    if (entry?.type !== "livekit") return [];
    try { return [{ type: "livekit" as const, livekit_service_url: rtcServiceUrl(entry.livekit_service_url, allowLab) }]; }
    catch { return []; }
  });
}
