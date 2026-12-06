// MatrixRTC media transport (MSC4143/MSC4195): exchanges a Matrix identity for a LiveKit SFU
// token. Runs in the main process so the renderer only ever reaches the SFU that the token
// exchange returned (see the request filter in main.cts).
import { isIP } from "node:net";

export const rtcSlotId = "m.call#room";

export type RtcTokenRequest = {
  roomId: string;
  memberId: string;
  /** Transport as advertised by the homeserver or published in the oldest call membership. */
  transport: { livekit_service_url?: unknown; url?: unknown; server_name?: unknown };
};

export type RtcTokenResponse = { url: string; jwt: string };

type MatrixSession = { baseUrl: string; userId: string; deviceId: string; accessToken: string };

function isLab(url: URL): boolean {
  return ["localhost", "127.0.0.1"].includes(url.hostname);
}

function publicHost(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  return !(host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
    host.endsWith(".internal") || isIP(host) > 0);
}

/** JWT service: https on a public host, or http on the local lab. */
export function rtcServiceUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid RTC service URL");
  const url = new URL(value);
  const ok = url.protocol === "https:" ? publicHost(url) : url.protocol === "http:" && isLab(url);
  if (!ok || url.username || url.password || url.hash || url.search) throw new Error("Invalid RTC service URL");
  return url.href.replace(/\/+$/u, "");
}

/** LiveKit SFU: wss/https on a public host, or ws/http on the local lab. */
export function sfuUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid SFU URL");
  const url = new URL(value);
  const secure = url.protocol === "wss:" || url.protocol === "https:";
  const plain = url.protocol === "ws:" || url.protocol === "http:";
  const ok = secure ? publicHost(url) || isLab(url) : plain && isLab(url);
  if (!ok || url.username || url.password || url.hash) throw new Error("Invalid SFU URL");
  return url.href;
}

/** Origins the renderer may contact for this SFU (WebSocket signalling and HTTP validation). */
export function sfuOrigins(value: string): string[] {
  const url = new URL(value);
  const secure = url.protocol === "wss:" || url.protocol === "https:";
  return [`${secure ? "wss" : "ws"}://${url.host}`, `${secure ? "https" : "http"}://${url.host}`];
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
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

export async function fetchSfuToken(session: MatrixSession, request: RtcTokenRequest): Promise<RtcTokenResponse & { service?: string }> {
  if (typeof request.roomId !== "string" || !/^![^\s/]{1,255}$/u.test(request.roomId)) throw new Error("Invalid room");
  if (typeof request.memberId !== "string" || !request.memberId || request.memberId.length > 512) throw new Error("Invalid member");
  const { transport } = request;
  if (typeof transport.url === "string") {
    // MSC4195: the homeserver proxies the token request to its JWT service.
    const url = sfuUrl(transport.url);
    const body: Record<string, string> = { url: transport.url, room_id: request.roomId, slot_id: rtcSlotId, member_id: request.memberId };
    if (typeof transport.server_name === "string" && transport.server_name.length <= 255) body.server_name = transport.server_name;
    const data = await postJson(session.baseUrl + "/_matrix/client/v1/rtc/livekit/get_token", body,
      { authorization: "Bearer " + session.accessToken });
    return { url, jwt: jwt(data.jwt) };
  }
  // Earlier MSC4195 deployments (lk-jwt-service up to 0.4): an OpenID token goes to the service directly.
  const service = rtcServiceUrl(transport.livekit_service_url);
  const openid = await postJson(
    `${session.baseUrl}/_matrix/client/v3/user/${encodeURIComponent(session.userId)}/openid/request_token`, {},
    { authorization: "Bearer " + session.accessToken });
  const data = await postJson(service + "/sfu/get", { room: request.roomId, openid_token: openid, device_id: session.deviceId });
  return { url: sfuUrl(data.url), jwt: jwt(data.jwt), service };
}

/** What answers at an address someone entered as the call token service. */
export async function checkRtcService(value: unknown): Promise<"ok" | "sfu-only" | "other" | "unreachable" | "invalid"> {
  let service: string;
  try { service = rtcServiceUrl(value); }
  catch { return "invalid"; }
  const read = (url: string) => fetch(url, { redirect: "error", signal: AbortSignal.timeout(8_000) });
  try {
    if ((await read(service + "/healthz")).ok) return "ok";
    // A LiveKit server on its own greets with "OK" and knows no health check of the token service.
    const root = await read(service + "/");
    return root.ok && (await root.text()).trim() === "OK" ? "sfu-only" : "other";
  } catch {
    return "unreachable";
  }
}

/** LiveKit transports a domain announces in its Matrix well-known file (MSC4143, as Element reads it). */
export function wellKnownTransports(document: unknown): Array<{ type: "livekit"; livekit_service_url: string }> {
  const foci = (document as Record<string, unknown> | undefined)?.["org.matrix.msc4143.rtc_foci"];
  return (Array.isArray(foci) ? foci : []).slice(0, 5).flatMap((focus) => {
    const entry = focus as { type?: unknown; livekit_service_url?: unknown } | null;
    if (entry?.type !== "livekit") return [];
    try { return [{ type: "livekit" as const, livekit_service_url: rtcServiceUrl(entry.livekit_service_url) }]; }
    catch { return []; }
  });
}
