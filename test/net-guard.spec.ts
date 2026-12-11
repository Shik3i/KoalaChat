import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const guard = require("../dist-main/net-guard.cjs") as typeof import("../desktop/net-guard.cts");
const oauth = require("../dist-main/oauth.cjs") as typeof import("../desktop/oauth.cts");
const profile = require("../dist-main/profile.cjs") as typeof import("../desktop/profile.cts");

test("OAuth endpoints of a remote homeserver may not point at this machine or the local network (S-02)", () => {
  for (const bad of ["http://127.0.0.1:9/register", "http://localhost/token", "https://localhost/token",
    "https://192.168.1.1/x", "https://203.0.113.7/x", "https://idp.local/x", "http://idp.example.org/x"]) {
    expect(() => oauth.oauthUrl(bad)).toThrow();
  }
  expect(oauth.oauthUrl("https://auth.example.org/token")).toBe("https://auth.example.org/token");
  // The lab homeserver may use lab endpoints.
  expect(oauth.oauthUrl("http://127.0.0.1:9/register", true)).toBe("http://127.0.0.1:9/register");
  const metadata = {
    issuer: "http://127.0.0.1:9/", authorization_endpoint: "http://127.0.0.1:9/auth", token_endpoint: "http://127.0.0.1:9/token",
    registration_endpoint: "http://127.0.0.1:9/register", response_types_supported: ["code"],
  };
  expect(() => oauth.parseMetadata(metadata)).toThrow();
  expect(oauth.parseMetadata(metadata, true).token_endpoint).toBe("http://127.0.0.1:9/token");

  const stored = (baseUrl: string) => JSON.stringify({
    baseUrl, userId: "@me:example.org", deviceId: "DEV", accessToken: "a", storagePassword: "s",
    oauth: { issuer: "http://127.0.0.1:9/", clientId: "c", tokenEndpoint: "http://127.0.0.1:9/token" },
  });
  expect(() => profile.parseSession(stored("https://matrix.example.org"))).toThrow();
  expect(profile.parseSession(stored("http://127.0.0.1:8008")).oauth?.tokenEndpoint).toBe("http://127.0.0.1:9/token");
});

test("guarded requests resolve the name and refuse private answers before connecting", async () => {
  const privateAnswer = async () => [{ address: "10.0.0.8", family: 4 }];
  await expect(guard.guardedFetch("https://jwt.example.org/sfu/get", {}, privateAnswer)).rejects.toThrow(/private/);
  const mixed = async () => [{ address: "203.0.113.5", family: 4 }, { address: "::1", family: 6 }];
  await expect(guard.guardedFetch("https://jwt.example.org/", {}, mixed)).rejects.toThrow(/private/);
  await expect(guard.guardedFetch("http://jwt.example.org/")).rejects.toThrow(/unsafe/);
  await expect(guard.guardedFetch("http://127.0.0.1:1/")).rejects.toThrow(/unsafe/);
  await expect(guard.guardedFetch("https://user:pw@jwt.example.org/")).rejects.toThrow(/unsafe/);
  await expect(guard.resolvePublic("sfu.example.org", async () => [])).rejects.toThrow(/private/);
  expect(await guard.resolvePublic("sfu.example.org", async () => [{ address: "203.0.113.5", family: 4 }]))
    .toEqual({ address: "203.0.113.5", family: 4 });
  expect(guard.isLabHomeserver("http://localhost:8008")).toBe(true);
  expect(guard.isLabHomeserver("https://matrix.example.org")).toBe(false);
});
