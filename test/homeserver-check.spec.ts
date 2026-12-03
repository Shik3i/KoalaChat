import { expect, test } from "@playwright/test";
import {
  createHomeserverChecker, normalizeHomeserver, serverFromUserId, type HomeserverCheckState, type LoginFlowResult,
} from "../src/homeserver-check";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("homeserver input is normalised the way people type it", () => {
  expect(normalizeHomeserver("matrix.org")).toBe("https://matrix.org");
  expect(normalizeHomeserver("  https://Matrix.org/  ")).toBe("https://matrix.org");
  expect(normalizeHomeserver("@alice:example.org")).toBe("https://example.org");
  expect(normalizeHomeserver("matrix.example.org:8448")).toBe("https://matrix.example.org:8448");
  expect(normalizeHomeserver("http://127.0.0.1:8008")).toBe("http://127.0.0.1:8008");
  expect(normalizeHomeserver("localhost")).toBe("https://localhost");
  for (const value of ["", "m", "matrix", "matrix.", "http://matrix.org", "ftp://matrix.org", "matrix .org",
    "https://user:pw@matrix.org", "https://matrix.org/?x=1", "https://matrix.org/#a", "-bad.org", "a".repeat(301)]) {
    expect(normalizeHomeserver(value), value).toBeUndefined();
  }
  expect(serverFromUserId("@alice:example.org")).toBe("example.org");
  expect(serverFromUserId("alice")).toBeUndefined();
  expect(serverFromUserId("@alice")).toBeUndefined();
});

test("typing checks a homeserver once after a pause, never per keystroke", async () => {
  const calls: string[] = [];
  const states: HomeserverCheckState[] = [];
  const checker = createHomeserverChecker(async (url) => {
    calls.push(url);
    return { baseUrl: url, password: true, sso: false };
  }, (state) => states.push(state), { delay: 40 });
  for (const prefix of ["m", "ma", "mat", "matr", "matri", "matrix", "matrix.", "matrix.o", "matrix.or", "matrix.org"]) {
    checker.input(prefix);
    await wait(5);
  }
  await wait(80);
  expect(calls).toEqual(["https://matrix.org"]);
  expect(states.at(-1)).toMatchObject({ kind: "ok", host: "matrix.org" });
  // The same address again, typed or on blur, is served from the cache.
  checker.input("matrix.org ");
  checker.flush("https://matrix.org/");
  await wait(60);
  expect(calls).toHaveLength(1);
  // Clearing the field resets to the hint without a request.
  checker.input("");
  expect(states.at(-1)).toEqual({ kind: "idle" });
  checker.input("not a server");
  await wait(60);
  expect(states.at(-1)).toEqual({ kind: "invalid" });
  expect(calls).toHaveLength(1);
  checker.dispose();
});

test("only the newest answer is shown and checks are rate limited", async () => {
  const pending = new Map<string, (result: LoginFlowResult) => void>();
  const states: HomeserverCheckState[] = [];
  let clock = 0;
  const checker = createHomeserverChecker((url) => new Promise((resolve) => pending.set(url, resolve)),
    (state) => states.push(state), { delay: 0, limit: 3, windowMs: 1_000, now: () => clock });
  checker.flush("slow.example");
  await wait(5);
  checker.flush("fast.example");
  await wait(5);
  pending.get("https://fast.example")!({ baseUrl: "https://fast.example", password: true, sso: true });
  await wait(5);
  pending.get("https://slow.example")!({ baseUrl: "https://slow.example", password: true, sso: false });
  await wait(5);
  expect(states.at(-1)).toMatchObject({ kind: "ok", host: "fast.example" });
  checker.flush("third.example");
  await wait(5);
  checker.flush("fourth.example");
  await wait(5);
  expect(states.at(-1)).toMatchObject({ kind: "paused" });
  expect(pending.has("https://fourth.example")).toBe(false);
  clock += 1_000;
  checker.flush("fifth.example");
  await wait(5);
  expect(states.at(-1)).toMatchObject({ kind: "checking", host: "fifth.example" });
  checker.dispose();
});

test("a server-side rate limit pauses checks and an unreachable server is remembered", async () => {
  const states: HomeserverCheckState[] = [];
  let calls = 0;
  const checker = createHomeserverChecker(async (url) => {
    calls++;
    if (url.includes("busy")) throw new Error("Error invoking remote method: RATE_LIMIT:8");
    throw new Error("fetch failed");
  }, (state) => states.push(state), { delay: 0 });
  checker.flush("busy.example");
  await wait(10);
  expect(states.at(-1)).toEqual({ kind: "paused", seconds: 8 });
  checker.flush("gone.example");
  await wait(10);
  expect(states.at(-1)).toEqual({ kind: "unreachable", host: "gone.example" });
  checker.flush("busy.example");
  await wait(10);
  checker.flush("gone.example");
  await wait(10);
  expect(calls).toBe(3);
  checker.dispose();
});
