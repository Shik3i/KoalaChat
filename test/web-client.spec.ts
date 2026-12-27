import { _electron, chromium, expect, test, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base64url, parseLoginReturn, parseMetadata, pkceChallenge } from "../src/web-auth";
import { ownCallHost, rtcServiceUrl, sfuUrl } from "../src/web-rtc";
import { answerConfirm } from "./helpers/confirm";
import { serveWebBuild } from "./helpers/web-site";

// #23: sign-in on the server's page, account creation and MatrixRTC calls in a plain browser, against
// the production build in dist/ and the content security policy of lab/web-nginx.conf.

test("web sign-in and call addresses stay on public https names or the lab", async () => {
  expect(rtcServiceUrl("https://livekit-jwt.call.matrix.org/")).toBe("https://livekit-jwt.call.matrix.org");
  expect(rtcServiceUrl("http://localhost:8070", true)).toBe("http://localhost:8070");
  expect(sfuUrl("wss://sfu.example.org/livekit/sfu")).toBe("wss://sfu.example.org/livekit/sfu");
  for (const bad of ["http://localhost:8070", "https://localhost", "https://10.0.0.5", "https://0x7f.1", "https://2130706433", "https://[::1]",
    "https://[fd00::1]", "https://router", "https://router.local", "https://db.internal", "http://jwt.example.org",
    "https://user:pw@jwt.example.org", "https://jwt.example.org/?x=1", "wss://jwt.example.org", "javascript:alert(1)", 42]) {
    expect(() => rtcServiceUrl(bad), String(bad)).toThrow();
  }
  for (const bad of ["ws://sfu.example.org", "wss://192.168.1.2", "ws://localhost:7880"]) expect(() => sfuUrl(bad)).toThrow();
  const session = { baseUrl: "https://matrix.example.org", userId: "@me:example.org" };
  expect(ownCallHost("https://livekit-jwt.example.org/x", session)).toBe(true);
  expect(ownCallHost("https://example.org.attacker.test", session)).toBe(false);
  expect(ownCallHost("https://evil.duckdns.org", { baseUrl: "https://alice.duckdns.org", userId: "@alice:alice.duckdns.org" })).toBe(false);

  const metadata = {
    issuer: "https://account.example.org/", authorization_endpoint: "https://account.example.org/authorize",
    token_endpoint: "https://account.example.org/token", registration_endpoint: "https://account.example.org/register",
    response_types_supported: ["code"], code_challenge_methods_supported: ["S256"],
  };
  expect(parseMetadata(metadata).token_endpoint).toBe("https://account.example.org/token");
  expect(() => parseMetadata({ ...metadata, token_endpoint: "http://127.0.0.1:9/token" })).toThrow();
  expect(() => parseMetadata({ ...metadata, code_challenge_methods_supported: ["plain"] })).toThrow("S256");
  expect(() => parseMetadata({ ...metadata, response_types_supported: ["id_token"] })).toThrow("code flow");
  // RFC 7636, appendix B.
  expect(await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  expect(base64url(new Uint8Array([251, 255]))).toBe("-_8");
});

test("only the answer of a sign-in page counts as one", () => {
  expect(parseLoginReturn("https://chat.example.org/")).toBeUndefined();
  expect(parseLoginReturn("https://chat.example.org/?source=pwa#x")).toBeUndefined();
  expect(parseLoginReturn("https://chat.example.org/?code=c&state=s")).toBeUndefined();
  expect(parseLoginReturn("https://chat.example.org/?loginToken=t")).toBeUndefined();
  expect(parseLoginReturn("https://chat.example.org/#code=c&state=s")).toEqual({ state: "s", code: "c" });
  expect(parseLoginReturn("https://chat.example.org/#error=access_denied&state=s")).toEqual({ state: "s", error: "access_denied" });
  expect(parseLoginReturn("https://chat.example.org/?koala_sso=s&loginToken=t")).toEqual({ state: "s", loginToken: "t" });
});

/** Minimal homeserver with legacy SSO; its sign-in page answers at once like a remembered session. */
async function ssoHomeserver() {
  const logins: Record<string, unknown>[] = [];
  let redirectUrl = "";
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply({});
    if (url.pathname.endsWith("/login/sso/redirect")) {
      redirectUrl = url.searchParams.get("redirectUrl")!;
      const back = new URL(redirectUrl);
      back.searchParams.set("loginToken", "one-time-token");
      return void response.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname.endsWith("/login") && request.method === "GET") return reply({ flows: [{ type: "m.login.sso" }, { type: "m.login.token" }] });
    if (url.pathname.endsWith("/login")) {
      logins.push(JSON.parse(Buffer.concat(chunks).toString()));
      return reply({ user_id: "@sso:koalachat.test", device_id: "SSODEV", access_token: "tok-sso" });
    }
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"] });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (url.pathname.endsWith("/capabilities")) return reply({ capabilities: {} });
    if (url.pathname.endsWith("/sync")) {
      const timer = setTimeout(() => reply({ next_batch: "b" }), url.searchParams.get("since") ? 500 : 0);
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, logins,
    redirectUrl: () => redirectUrl,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

test("legacy SSO returns to the web app, and a link nobody asked for signs nobody in", async () => {
  const [site, homeserver, browser] = await Promise.all([serveWebBuild(), ssoHomeserver(), chromium.launch()]);
  try {
    const context = await browser.newContext({ locale: "de-DE" });
    const page = await context.newPage();
    // Login CSRF: a foreign link with someone else's token must not open that account here.
    await page.goto(site.url + "?koala_sso=guess&loginToken=attacker");
    await expect(page.locator("#login-status")).toHaveText("SSO-/OIDC-Anmeldung fehlgeschlagen oder abgebrochen.");
    expect(page.url()).toBe(site.url);
    expect(homeserver.logins).toEqual([]);

    await page.getByLabel("Homeserver").fill(homeserver.url);
    await page.getByLabel("Homeserver").blur();
    await expect(page.locator("#password-login")).toBeHidden();
    await page.locator("#sso-login").click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await expect(page.locator("#account")).toHaveText("@sso:koalachat.test");
    expect(page.url()).toBe(site.url);
    expect(homeserver.logins).toEqual([
      { type: "m.login.token", token: "one-time-token", initial_device_display_name: "KoalaChat Web" }]);

    // The same answer a second time belongs to no sign-in any more and leaves the session alone.
    await page.goto(homeserver.redirectUrl() + "&loginToken=one-time-token");
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    expect(homeserver.logins).toHaveLength(1);
  } finally {
    await browser.close();
    await Promise.all([site.close(), homeserver.close()]);
  }
});

const masHomeserver = "http://localhost:8018";
const mas = "http://localhost:8090";
const rtcHomeserver = "http://localhost:8028";
const answers = (url: string) => fetch(url, { signal: AbortSignal.timeout(3000) }).then(({ ok }) => ok, () => false);

test("OAuth 2.0 sign-in through MAS works in the browser, refreshes and signs out by revocation", async () => {
  test.skip(!await answers(masHomeserver + "/_matrix/client/v1/auth_metadata"), "MAS lab is not running");
  test.setTimeout(240_000);
  const [site, browser] = await Promise.all([serveWebBuild(), chromium.launch()]);
  const whoami = (token: string) => fetch(masHomeserver + "/_matrix/client/v3/account/whoami", {
    headers: { authorization: "Bearer " + token } }).then((response) => response.status);
  try {
    const context = await browser.newContext({ locale: "de-DE" });
    const page = await context.newPage();
    const bearers: string[] = [];
    page.on("request", (request) => {
      const bearer = request.headers().authorization?.replace("Bearer ", "");
      if (bearer && bearer !== bearers.at(-1)) bearers.push(bearer);
    });
    await page.goto(site.url);
    await page.getByLabel("Homeserver").fill(masHomeserver);
    const button = page.locator("#sso-login");
    await expect(button).toHaveText("Weiter mit localhost:8018");
    await expect(page.locator("#password-field")).toBeHidden();
    await button.click();
    await page.waitForURL((url) => url.origin === mas);
    await page.locator('input[name="username"]').fill("dana");
    await page.locator('input[name="password"]').fill("dana-koalachat-lab");
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL((url) => url.href.startsWith(site.url) || url.pathname.startsWith("/consent"));
    if (!page.url().startsWith(site.url)) await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
    await expect(page.locator("#account")).toHaveText("@dana:koalachat-mas.test");
    // The code stays out of the address bar and out of the web server's log.
    expect(page.url()).toBe(site.url);
    expect(site.requested.filter((url) => /code=|state=/u.test(url))).toEqual([]);

    // A reload keeps the session; past the 75 s lifetime it runs on a refreshed token.
    await page.reload();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
    const first = bearers.at(-1)!;
    await expect.poll(() => whoami(first), { timeout: 120_000, intervals: [5_000] }).toBe(401);
    await expect(page.locator("#sync")).toHaveText("Verbunden");
    await expect(page.locator("#expired-session")).toBeHidden();
    const current = bearers.at(-1)!;
    expect(current).not.toBe(first);
    expect(await whoami(current)).toBe(200);

    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="account"]').click();
    await page.locator("#logout").click();
    await answerConfirm(page);
    await expect(page.locator("#server")).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => whoami(bearers.at(-1)!), { timeout: 15_000 }).toBe(401);
  } finally {
    await browser.close();
    await site.close();
  }
});

const frames = (page: Page) => page.locator("#call-remote-video").evaluate((video: HTMLVideoElement) =>
  video.getVideoPlaybackQuality().totalVideoFrames);
const remoteAudio = (page: Page) => page.locator("#call-remote-audio").evaluate((audio: HTMLAudioElement) =>
  audio.srcObject instanceof MediaStream ? audio.srcObject.getAudioTracks().filter((track) => track.readyState === "live").length : 0);

async function allowNewDevices(page: Page) {
  // Fresh lab devices are not cross-signed; media keys go to them anyway.
  await page.locator("#open-settings").click();
  await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
  await page.locator("#pref-allow-unverified").check();
  await page.locator("#settings-close").click();
}

async function rtcAccount(name: string) {
  const password = name + "-koalachat-lab";
  const response = await fetch(rtcHomeserver + "/_matrix/client/v3/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: name, password, auth: { type: "m.login.dummy" } }),
  });
  expect(response.ok).toBe(true);
  const data = await response.json();
  return { name, password, userId: data.user_id as string, token: data.access_token as string };
}

async function rtcApi(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(rtcHomeserver + "/_matrix/client/v3" + path, {
    method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`);
  return response.json();
}

async function signIn(page: Page, user: { name: string; password: string }) {
  await page.getByLabel("Homeserver").fill(rtcHomeserver);
  await page.getByLabel("Benutzername").fill(user.name);
  await page.getByLabel("Passwort").fill(user.password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
}

test("a browser and the desktop app call each other over LiveKit with encrypted media", async () => {
  test.skip(!await answers(rtcHomeserver + "/_matrix/client/versions") || !await answers("http://127.0.0.1:8070/healthz"),
    "MatrixRTC lab is not running");
  test.setTimeout(240_000);
  const stamp = Date.now().toString(36);
  const [web, desk] = await Promise.all([rtcAccount("web" + stamp), rtcAccount("desk" + stamp)]);
  const room = (await rtcApi(web.token, "POST", "/createRoom", {
    preset: "trusted_private_chat", is_direct: true, invite: [desk.userId],
    initial_state: [{ type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } }],
  })).room_id as string;
  await rtcApi(desk.token, "POST", `/join/${encodeURIComponent(room)}`, {});

  const profile = await mkdtemp(join(tmpdir(), "koalachat-web-call-"));
  const media = ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"];
  const [site, browser, app] = await Promise.all([
    serveWebBuild(), chromium.launch({ args: media }),
    _electron.launch({ args: [...media, "."], env: { ...process.env, KOALA_LAB_PROFILE: profile } }),
  ]);
  try {
    const page = await (await browser.newContext({ locale: "de-DE" })).newPage();
    const violations: string[] = [];
    page.on("console", (message) => { if (/Content Security Policy/u.test(message.text())) violations.push(message.text()); });
    await page.goto(site.url);
    const desktop = await app.firstWindow();
    await Promise.all([signIn(page, web), signIn(desktop, desk)]);
    await Promise.all([allowNewDevices(page), allowNewDevices(desktop)]);

    // The browser finds the call server and tells a token service from a bare LiveKit server.
    await page.locator("#open-settings").click();
    await page.getByRole("button", { name: "Sprache & Video", exact: true }).click();
    await expect(page.locator("#call-server-found")).toHaveText("Dein Homeserver nennt: http://localhost:8070");
    const own = page.locator("#call-server-url");
    for (const [address, result] of [["http://localhost:7880", "Es fehlt der Token-Dienst"], ["http://localhost:8070", "Der Token-Dienst antwortet."]]) {
      await own.fill(address);
      await own.blur();
      await expect(page.locator("#call-server-result")).toContainText(result);
    }
    await own.fill("");
    await own.blur();
    await page.locator("#settings-close").click();

    await Promise.all([page, desktop].map((client) => client.locator(`#rooms [data-room-id="${room}"]`).click({ timeout: 30_000 })));
    for (const [caller, callee] of [[page, desktop], [desktop, page]]) {
      await caller.locator("#start-video-call").click();
      await callee.locator("#call-accept").click({ timeout: 30_000 });
      await Promise.all([caller, callee].map(async (client) => {
        // Decoded frames prove the end-to-end keys arrived: without them the video stays empty.
        await expect.poll(() => frames(client), { timeout: 45_000 }).toBeGreaterThan(5);
        await expect.poll(() => remoteAudio(client), { timeout: 30_000 }).toBeGreaterThan(0);
      }));
      await page.screenshot({ path: test.info().outputPath("browser-call.png") });
      await caller.locator("#call-hangup").click();
      await Promise.all([caller, callee].map((client) => expect(client.locator("#call-panel")).toBeHidden({ timeout: 30_000 })));
    }
    expect(violations).toEqual([]);
  } finally {
    await Promise.all([app.close().catch(() => {}), browser.close()]);
    await site.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("an account can be created in the browser", async () => {
  test.skip(!await answers(rtcHomeserver + "/_matrix/client/versions"), "MatrixRTC lab is not running");
  const [site, browser] = await Promise.all([serveWebBuild(), chromium.launch()]);
  try {
    const page = await (await browser.newContext({ locale: "de-DE" })).newPage();
    await page.goto(site.url);
    await page.getByLabel("Homeserver").fill(rtcHomeserver);
    await page.locator("#register-start").click();
    const form = page.locator("#register-form");
    const account = "neu" + Date.now().toString(36);
    await form.locator("#register-user").fill(account);
    await form.locator("#register-user").blur();
    await expect(form.locator("#register-availability")).toHaveText("Der Benutzername ist frei.");
    await form.locator("#register-password").fill(account + "-koalachat-lab");
    await form.locator("#register-repeat").fill(account + "-koalachat-lab");
    await form.getByRole("button", { name: "Weiter" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
    await expect(page.locator("#account")).toHaveText(`@${account}:koalachat-rtc.test`);
    await page.reload();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
  } finally {
    await browser.close();
    await site.close();
  }
});
