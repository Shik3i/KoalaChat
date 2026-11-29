import { createHash, randomUUID } from "node:crypto";

export type Session = {
  baseUrl: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  storagePassword: string;
};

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
  return { state: "state-" + device, cache: "cache-" + device, drafts: "drafts-" + digest([baseUrl, userId]) };
}

export async function login(server: unknown, user: unknown, password: unknown): Promise<Session> {
  const baseUrl = homeserver(server).href.replace(/\/$/, "");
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
  if (!response.ok) throw new Error("Matrix login failed");
  const { user_id, device_id, access_token } = await response.json();
  return parseSession(JSON.stringify({
    baseUrl, userId: user_id, deviceId: device_id, accessToken: access_token,
    storagePassword: randomUUID() + randomUUID(),
  }));
}
