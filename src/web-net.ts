// Address rules of the web build. A page cannot resolve names or pin addresses as the desktop's main
// process does (desktop/net-guard.cts); it can refuse everything that is not https on a public name.

function bareHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/gu, "").toLowerCase().replace(/\.$/u, "");
}

/** The local lab: localhost, 127.0.0.1 or ::1. */
export function isLabUrl(url: URL): boolean {
  return ["localhost", "127.0.0.1", "::1"].includes(bareHost(url));
}

function isPublicName(url: URL): boolean {
  const host = bareHost(url);
  // The URL parser normalises every IPv4 spelling to dotted decimal; only IPv6 contains a colon.
  const literal = host.includes(":") || /^\d+(?:\.\d+){3}$/u.test(host);
  return host.includes(".") && !literal && !/\.(?:localhost|local|internal)$/u.test(host);
}

/**
 * https (or wss) on a public host name; plain or secure lab addresses only with `allowLab`, which
 * callers set when the homeserver itself is the lab.
 */
export function publicHttpsUrl(value: unknown, allowLab: boolean, message: string): URL {
  if (typeof value !== "string" || value.length > 2048) throw new Error(message);
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(message); }
  const secure = url.protocol === "https:" || url.protocol === "wss:";
  const lab = allowLab && isLabUrl(url) && (secure || url.protocol === "http:" || url.protocol === "ws:");
  if ((!lab && !(secure && isPublicName(url))) || url.username || url.password || url.hash) throw new Error(message);
  return url;
}
