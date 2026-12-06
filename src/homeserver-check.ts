export type LoginFlowResult = { baseUrl: string; password: boolean; sso: boolean; oauth?: boolean; register?: boolean };

export type HomeserverCheckState =
  | { kind: "idle" }
  | { kind: "invalid" }
  | { kind: "checking"; host: string }
  | { kind: "ok"; host: string; result: LoginFlowResult }
  | { kind: "unreachable"; host: string }
  | { kind: "paused"; seconds: number };

const hostPattern = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\]|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62})$/iu;

/**
 * Turns what people type ("matrix.org", "https://matrix.org/", "@me:matrix.org") into a homeserver
 * URL, or undefined while it cannot be one yet. Only https, plus http for localhost labs.
 */
export function normalizeHomeserver(raw: string): string | undefined {
  let value = raw.trim();
  if (!value || value.length > 300 || /\s/u.test(value)) return undefined;
  const fromUserId = serverFromUserId(value);
  if (fromUserId) value = fromUserId;
  if (!/^[a-z][a-z0-9+.-]*:\/\//iu.test(value)) value = "https://" + value;
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return undefined;
  if (url.username || url.password || url.search || url.hash || !hostPattern.test(url.hostname)) return undefined;
  return url.href.replace(/\/$/u, "");
}

/** "@alice:example.org" → "example.org"; anything else → undefined. */
export function serverFromUserId(raw: string): string | undefined {
  const match = /^@[^\s:@]+:([^\s/@]+)$/u.exec(raw.trim());
  return match?.[1];
}

export function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

type Options = {
  delay?: number;
  limit?: number;
  windowMs?: number;
  ttl?: number;
  now?: () => number;
};

/**
 * Debounced, cached and rate-limited homeserver discovery for the login form. Typing never
 * sends a request per keystroke: a check runs `delay` ms after the last change (or at once on
 * `flush`), repeats for the same address come from the cache, stale answers are dropped and at
 * most `limit` checks run per `windowMs`.
 */
export function createHomeserverChecker(
  check: (url: string) => Promise<LoginFlowResult>,
  onState: (state: HomeserverCheckState) => void,
  { delay = 700, limit = 6, windowMs = 30_000, ttl = 300_000, now = Date.now }: Options = {},
) {
  const cache = new Map<string, { at: number; result?: LoginFlowResult }>();
  const started: number[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;
  let current: string | undefined;
  let last: HomeserverCheckState = { kind: "idle" };
  const emit = (state: HomeserverCheckState) => { last = state; onState(state); };

  async function run(url: string) {
    current = url;
    const host = hostOf(url);
    const cached = cache.get(url);
    if (cached && now() - cached.at < ttl) {
      emit(cached.result ? { kind: "ok", host, result: cached.result } : { kind: "unreachable", host });
      return;
    }
    while (started.length && now() - started[0] >= windowMs) started.shift();
    if (started.length >= limit) {
      const wait = windowMs - (now() - started[0]);
      emit({ kind: "paused", seconds: Math.ceil(wait / 1000) });
      clearTimeout(retry);
      retry = setTimeout(() => { if (current === url) void run(url); }, wait);
      return;
    }
    started.push(now());
    const id = ++sequence;
    emit({ kind: "checking", host });
    try {
      const result = await check(url);
      if (id !== sequence) return;
      cache.set(url, { at: now(), result });
      emit({ kind: "ok", host, result });
    } catch (error) {
      if (id !== sequence) return;
      const limited = /RATE_LIMIT:(\d+)/u.exec(error instanceof Error ? error.message : String(error));
      if (limited) {
        emit({ kind: "paused", seconds: Number(limited[1]) });
        return;
      }
      cache.set(url, { at: now() });
      emit({ kind: "unreachable", host });
    }
  }

  function schedule(raw: string, wait: number) {
    clearTimeout(timer);
    clearTimeout(retry);
    if (!raw.trim()) {
      sequence++;
      current = undefined;
      emit({ kind: "idle" });
      return;
    }
    const url = normalizeHomeserver(raw);
    if (url === current && last.kind !== "invalid" && last.kind !== "idle") return;
    sequence++;
    current = undefined;
    timer = setTimeout(() => {
      if (!url) emit({ kind: "invalid" });
      else void run(url);
    }, wait);
  }

  return {
    /** Call on every input event. */
    input: (raw: string) => schedule(raw, delay),
    /** Call on blur or submit: checks right away (still cached and rate-limited). */
    flush: (raw: string) => schedule(raw, 0),
    state: () => last,
    dispose() { clearTimeout(timer); clearTimeout(retry); sequence++; },
  };
}
