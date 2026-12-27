// MatrixRTC calls in the browser: trades the Matrix identity for access to a LiveKit SFU, as
// desktop/rtc.cts does in the main process. Media keys never pass through here.
import { isLabUrl, publicHttpsUrl } from "./web-net";

export type RtcTransport = { livekit_service_url?: unknown; url?: unknown; server_name?: unknown };
type MatrixSession = { baseUrl: string; userId: string; deviceId: string; accessToken: string };

export function rtcServiceUrl(value: unknown, allowLab = false): string {
  const url = publicHttpsUrl(value, allowLab, "Invalid RTC service URL");
  if (!/^https?:$/u.test(url.protocol) || url.search) throw new Error("Invalid RTC service URL");
  return url.href.replace(/\/+$/u, "");
}

export function sfuUrl(value: unknown, allowLab = false): string {
  return publicHttpsUrl(value, allowLab, "Invalid SFU URL").href;
}

/** The token service belongs to the user's own homeserver host or server name, or a subdomain. */
export function ownCallHost(serviceUrl: string, session: { baseUrl: string; userId: string }): boolean {
  const service = new URL(serviceUrl);
  const homeserver = new URL(session.baseUrl);
  if (isLabUrl(service) && isLabUrl(homeserver)) return true;
  const serverName = session.userId.split(":").slice(1).join(":").replace(/:\d+$/u, "").toLowerCase();
  return [homeserver.hostname, serverName].some((domain) =>
    domain && (service.hostname === domain || service.hostname.endsWith("." + domain)));
}

async function postJson(url: string, body: unknown, token?: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/json", accept: "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("RTC_TOKEN_FAILED:" + response.status);
  const data = await response.json() as unknown;
  if (!data || typeof data !== "object") throw new Error("RTC_TOKEN_FAILED");
  return data as Record<string, unknown>;
}

function jwt(value: unknown): string {
  if (typeof value !== "string" || value.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(value)) throw new Error("RTC_TOKEN_FAILED");
  return value;
}

/**
 * `approve` is asked before the identity goes to a token service outside the own homeserver: any
 * room member can name one in a call membership (S-03).
 */
export async function fetchSfuToken(session: MatrixSession, request: { roomId: string; memberId: string; transport: RtcTransport },
  approve: (host: string) => Promise<boolean>): Promise<{ url: string; jwt: string }> {
  const allowLab = isLabUrl(new URL(session.baseUrl));
  const { transport } = request;
  if (typeof transport.url === "string") {
    // MSC4195: the homeserver itself passes the request to its token service.
    const url = sfuUrl(transport.url, allowLab);
    const data = await postJson(session.baseUrl + "/_matrix/client/v1/rtc/livekit/get_token", {
      url: transport.url, room_id: request.roomId, slot_id: "m.call#room", member_id: request.memberId,
      ...(typeof transport.server_name === "string" && transport.server_name.length <= 255 ? { server_name: transport.server_name } : {}),
    }, session.accessToken);
    return { url, jwt: jwt(data.jwt) };
  }
  // Earlier deployments (lk-jwt-service up to 0.4): an OpenID token goes to the service directly.
  const service = rtcServiceUrl(transport.livekit_service_url, allowLab);
  if (!ownCallHost(service, session) && !await approve(new URL(service).host)) throw new Error("RTC_FOREIGN_DECLINED");
  const openid = await postJson(
    `${session.baseUrl}/_matrix/client/v3/user/${encodeURIComponent(session.userId)}/openid/request_token`, {}, session.accessToken);
  const data = await postJson(service + "/sfu/get", { room: request.roomId, openid_token: openid, device_id: session.deviceId });
  return { url: sfuUrl(data.url, allowLab), jwt: jwt(data.jwt) };
}

/** What answers at an address someone entered as the call token service. */
export async function checkRtcService(value: unknown, allowLab = false): Promise<"ok" | "sfu-only" | "other" | "unreachable" | "invalid"> {
  let service: string;
  try { service = rtcServiceUrl(value, allowLab); } catch { return "invalid"; }
  const read = (path: string, init: RequestInit = {}) => fetch(service + path, { ...init, redirect: "error", signal: AbortSignal.timeout(8_000) });
  // The health check sends no CORS headers. The token endpoint does, and refuses GET with 405.
  if ((await read("/sfu/get").catch(() => undefined))?.status === 405) return "ok";
  const root = await read("/").catch(() => undefined);
  if (root) return root.ok && (await root.text()).trim() === "OK" ? "sfu-only" : "other";
  // Something may answer without letting this page read it.
  return await read("/", { mode: "no-cors", redirect: "follow" }).then(() => "other" as const, () => "unreachable" as const);
}

/** LiveKit transports a domain announces in its Matrix well-known file (MSC4143). */
export async function wellKnownTransports(userId: string, allowLab = false): Promise<{ type: "livekit"; livekit_service_url: string }[]> {
  try {
    const { origin } = publicHttpsUrl("https://" + userId.split(":").slice(1).join(":"), allowLab, "Invalid server name");
    const response = await fetch(origin + "/.well-known/matrix/client", { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) return [];
    const text = await response.text();
    if (text.length > 65_536) return [];
    const foci = JSON.parse(text)?.["org.matrix.msc4143.rtc_foci"];
    return (Array.isArray(foci) ? foci : []).slice(0, 5).flatMap((focus) => {
      if (focus?.type !== "livekit") return [];
      try { return [{ type: "livekit" as const, livekit_service_url: rtcServiceUrl(focus.livekit_service_url, allowLab) }]; }
      catch { return []; }
    });
  } catch {
    return [];
  }
}
