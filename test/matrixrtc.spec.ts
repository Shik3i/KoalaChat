import { _electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { checkRtcService, ownCallHost, rtcServiceUrl, sfuOrigins, sfuUrl, wellKnownTransports } = require("../dist-main/rtc.cjs");

test("MatrixRTC service and SFU URLs stay on public https hosts or the local lab", () => {
  expect(rtcServiceUrl("https://livekit-jwt.call.matrix.org/")).toBe("https://livekit-jwt.call.matrix.org");
  // S-03: the lab is reachable only for a lab homeserver.
  expect(rtcServiceUrl("http://localhost:8070", true)).toBe("http://localhost:8070");
  for (const lab of ["http://localhost:8070", "http://127.0.0.1:9/", "https://localhost"]) expect(() => rtcServiceUrl(lab)).toThrow();
  expect(() => sfuUrl("ws://localhost:7880")).toThrow();
  for (const bad of ["http://jwt.example.org", "https://10.0.0.5", "https://router.local", "https://user:pw@jwt.example.org",
    "https://jwt.example.org/?x=1", "file:///etc/passwd", 42]) expect(() => rtcServiceUrl(bad)).toThrow();
  expect(sfuUrl("wss://sfu.example.org/livekit/sfu")).toBe("wss://sfu.example.org/livekit/sfu");
  expect(sfuUrl("ws://localhost:7880", true)).toBe("ws://localhost:7880/");
  expect(() => sfuUrl("wss://203.0.113.9")).toThrow();
  for (const bad of ["ws://sfu.example.org", "wss://192.168.1.2", "wss://sfu.internal", "javascript:alert(1)"]) {
    expect(() => sfuUrl(bad)).toThrow();
  }
  expect(sfuOrigins("wss://sfu.example.org:8443/x")).toEqual(["wss://sfu.example.org:8443", "https://sfu.example.org:8443"]);
  const session = { baseUrl: "https://matrix.example.org", userId: "@me:example.org" };
  expect(ownCallHost("https://livekit-jwt.example.org/x", session)).toBe(true);
  expect(ownCallHost("https://matrix.example.org", session)).toBe(true);
  expect(ownCallHost("https://call.attacker.test", session)).toBe(false);
  expect(ownCallHost("https://example.org.attacker.test", session)).toBe(false);
  // Shared parent domains (dynamic DNS, hosting) are not the user's own.
  const shared = { baseUrl: "https://alice.duckdns.org", userId: "@alice:alice.duckdns.org" };
  expect(ownCallHost("https://jwt.alice.duckdns.org", shared)).toBe(true);
  expect(ownCallHost("https://evil.duckdns.org", shared)).toBe(false);
});

test("an announced or entered call token service is recognised", async () => {
  expect(wellKnownTransports({ "org.matrix.msc4143.rtc_foci": [
    { type: "livekit", livekit_service_url: "https://livekit.example.org/livekit/jwt/" },
    { type: "livekit", livekit_service_url: "https://10.0.0.1" }, { type: "other" }, null,
  ] })).toEqual([{ type: "livekit", livekit_service_url: "https://livekit.example.org/livekit/jwt" }]);
  for (const none of [undefined, {}, { "org.matrix.msc4143.rtc_foci": "x" }]) expect(wellKnownTransports(none)).toEqual([]);

  const answers = (routes: Record<string, string>) => async (url: string) => {
    const body = routes[new URL(url).pathname];
    return new Response(body ?? "", { status: body === undefined ? 404 : 200 });
  };
  expect(await checkRtcService("https://jwt.example.org", false, answers({ "/healthz": "" }))).toBe("ok");
  expect(await checkRtcService("https://sfu.example.org", false, answers({ "/": "OK" }))).toBe("sfu-only");
  expect(await checkRtcService("https://www.example.org", false, answers({ "/": "<html></html>" }))).toBe("other");
  expect(await checkRtcService("https://sfu.example.org", false, async () => { throw new TypeError("offline"); })).toBe("unreachable");
  expect(await checkRtcService("ftp://sfu.example.org")).toBe("invalid");
  expect(await checkRtcService("http://localhost:8070")).toBe("invalid");
});

// MatrixRTC calls (Element Call / Element X compatible) through the rtc lab:
// docker compose --profile rtc up -d --wait synapse-rtc lk-jwt
const homeserver = "http://localhost:8028";
const server = "koalachat-rtc.test";

async function labUp(): Promise<boolean> {
  try {
    const [hs, jwt] = await Promise.all([
      fetch(homeserver + "/_matrix/client/versions", { signal: AbortSignal.timeout(3000) }),
      fetch("http://127.0.0.1:8070/healthz", { signal: AbortSignal.timeout(3000) }),
    ]);
    return hs.ok && jwt.ok;
  } catch {
    return false;
  }
}

async function api(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(homeserver + "/_matrix/client/v3" + path, {
    method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

async function register(name: string) {
  const password = name + "-koalachat-lab";
  const response = await fetch(homeserver + "/_matrix/client/v3/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: name, password, auth: { type: "m.login.dummy" }, inhibit_login: false }),
  });
  if (!response.ok) throw new Error("register " + name + ": " + await response.text());
  const data = await response.json();
  return { name, password, userId: data.user_id as string, token: data.access_token as string };
}

type Client = { app: ElectronApplication; page: Page; profile: string };

async function launch(user: { name: string; password: string }): Promise<Client> {
  const profile = await mkdtemp(join(tmpdir(), "koalachat-rtc-"));
  const app = await _electron.launch({
    args: ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "."],
    env: { ...process.env, KOALA_LAB_PROFILE: profile },
  });
  const page = await app.firstWindow();
  if (process.env.KOALA_RTC_DEBUG) {
    const { appendFileSync } = await import("node:fs");
    page.on("console", (message) => {
      const text = message.text();
      if (/rtc|livekit|membership|notification|call|error/iu.test(text) && !/FetchHttpApi: <--.*sync/u.test(text)) {
        appendFileSync(join(process.env.KOALA_RTC_DEBUG!, user.name.slice(0, 4) + ".log"), text.slice(0, 600) + String.fromCharCode(10));
      }
    });
  }
  await page.getByLabel("Homeserver").fill(homeserver);
  await page.getByLabel("Benutzername").fill(user.name);
  await page.getByLabel("Passwort").fill(user.password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
  // Fresh lab devices are not cross-signed; media keys go to them anyway.
  await page.locator("#open-settings").click();
  await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
  await page.locator("#pref-allow-unverified").check();
  await page.locator("#settings-close").click();
  return { app, page, profile };
}

const frames = (page: Page, selector: string) => page.evaluate((query) =>
  Array.from(document.querySelectorAll<HTMLVideoElement>(query))
    .map((video) => video.getVideoPlaybackQuality().totalVideoFrames), selector);

const remoteAudio = (page: Page) => page.locator("#call-remote-audio").evaluate((audio: HTMLAudioElement) => {
  const stream = audio.srcObject;
  return stream instanceof MediaStream ? stream.getAudioTracks().filter((track) => track.readyState === "live").length : 0;
});

async function openRoom(page: Page, roomId: string) {
  await page.locator(`#rooms [data-room-id="${roomId}"]`).click({ timeout: 30_000 });
}

test("MatrixRTC 1:1 and group calls connect with end-to-end encrypted media over LiveKit", async () => {
  test.skip(!await labUp(), "MatrixRTC lab is not running");
  test.setTimeout(300_000);
  const stamp = Date.now().toString(36);
  const [alice, bob, carol] = await Promise.all(["rtca", "rtcb", "rtcc"].map((name) => register(name + stamp)));
  const encrypted = [{ type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } }];
  const direct = (await api(alice.token, "POST", "/createRoom", {
    preset: "trusted_private_chat", is_direct: true, invite: [bob.userId], initial_state: encrypted,
  })).room_id as string;
  const group = (await api(alice.token, "POST", "/createRoom", {
    preset: "private_chat", name: "RTC-Gruppe", invite: [bob.userId, carol.userId], initial_state: encrypted,
    power_level_content_override: { events: { "org.matrix.msc3401.call.member": 0 } },
  })).room_id as string;
  for (const [user, room] of [[bob, direct], [bob, group], [carol, group]] as const) {
    await api(user.token, "POST", `/join/${encodeURIComponent(room)}`, {});
  }

  const clients: Client[] = [];
  try {
    const a = await launch(alice); clients.push(a);
    const b = await launch(bob); clients.push(b);

    // The settings say where calls run and check an address someone enters instead.
    await a.page.locator("#open-settings").click();
    await a.page.getByRole("button", { name: "Sprache & Video", exact: true }).click();
    const own = a.page.locator("#call-server-url");
    await expect(a.page.locator("#call-server-found")).toHaveText("Dein Homeserver nennt: http://localhost:8070");
    await own.fill("http://localhost:7880");
    await own.blur();
    await expect(a.page.locator("#call-server-result")).toContainText("Es fehlt der Token-Dienst");
    await expect(a.page.locator("#call-server-found")).toHaveText("Neue Anrufe laufen über deinen Eintrag: http://localhost:7880");
    await own.fill("http://localhost:8070");
    await own.blur();
    await expect(a.page.locator("#call-server-result")).toHaveText("Der Token-Dienst antwortet.");
    await a.page.locator("#call-server").scrollIntoViewIfNeeded();
    await a.page.screenshot({ path: test.info().outputPath("call-server.png") });
    await own.fill("");
    await own.blur();
    await expect(a.page.locator("#call-server-found")).toHaveText("Dein Homeserver nennt: http://localhost:8070");
    await a.page.locator("#settings-close").click();

    // Bob picks a speaker other than the default; the call audio has to come out of exactly that one.
    await b.page.locator("#open-settings").click();
    await b.page.getByRole("button", { name: "Sprache & Video", exact: true }).click();
    const speaker = b.page.locator("#pref-call-speaker");
    const choices = await speaker.locator("option").evaluateAll((options: HTMLOptionElement[]) =>
      options.map((option) => ({ value: option.value, label: option.textContent ?? "" })).filter((option) => option.value && !/^(default|communications)$/u.test(option.value)));
    if (choices.length) await speaker.selectOption(choices[0].value);
    const microphone = b.page.locator("#pref-call-microphone");
    const mics = await microphone.locator("option").evaluateAll((options: HTMLOptionElement[]) =>
      options.map((option) => option.value).filter((value) => value && !/^(default|communications)$/u.test(value)));
    console.log("MICS", mics.length, "SPEAKERS", choices.length);
    if (mics.length) await microphone.selectOption(mics[mics.length - 1]);
    await b.page.locator("#settings-close").click();

    // 1:1: Alice rings Bob over MatrixRTC (MSC4075 ring), Bob answers, media flows both ways.
    await openRoom(a.page, direct);
    await openRoom(b.page, direct);
    await a.page.locator("#start-video-call").click();
    await expect(b.page.locator("#call-accept")).toBeVisible({ timeout: 30_000 });
    await b.page.locator("#call-accept").click();
    for (const page of [a.page, b.page]) {
      await expect.poll(() => frames(page, "#call-remote-video"), { timeout: 45_000 })
        .toEqual([expect.any(Number)]);
      await expect.poll(async () => (await frames(page, "#call-remote-video"))[0], { timeout: 45_000 }).toBeGreaterThan(5);
      await expect.poll(() => remoteAudio(page), { timeout: 30_000 }).toBeGreaterThan(0);
    }
    if (mics.length) {
      const used = await b.page.locator("#call-local-video").evaluate((video: HTMLVideoElement) =>
        (video.srcObject as MediaStream | null)?.getAudioTracks().map((track) => track.getSettings().deviceId) ?? []);
      console.log("MIC USED", JSON.stringify(used), "WANTED", mics[mics.length - 1]);
      expect(used).toContain(mics[mics.length - 1]);
    }
    if (choices.length) {
      await expect.poll(() => b.page.locator("#call-remote-audio").evaluate((audio: HTMLAudioElement) => audio.sinkId),
        { timeout: 15_000, message: "call audio must use the chosen speaker" }).toBe(choices[0].value);
    }
    // The membership is a standard MatrixRTC state event Element Call and Element X read.
    const state = await api(alice.token, "GET", `/rooms/${encodeURIComponent(direct)}/state`) as { type: string; content: Record<string, unknown> }[];
    const membership = state.find((event) => event.type === "org.matrix.msc3401.call.member" && event.content.application === "m.call");
    expect(membership?.content.foci_preferred).toEqual([{ type: "livekit", livekit_service_url: "http://localhost:8070" }]);

    await a.page.locator("#call-hangup").click();
    await expect(b.page.locator("#call-panel")).toBeHidden({ timeout: 30_000 });
    await expect(a.page.locator("#call-panel")).toBeHidden({ timeout: 10_000 });

    // The finished call is in the history on both sides, as answered.
    for (const [client, way] of [[a, "Ausgehend"], [b, "Eingehend"]] as const) {
      await client.page.locator("#open-call-history").click();
      await expect(client.page.locator("#call-history-list li").first()).toContainText(way);
      await client.page.locator("#call-history .dialog-head button").click();
    }

    // Group: Alice starts, Bob and Carol join from the room header; everyone sees two tiles.
    const c = await launch(carol); clients.push(c);
    for (const client of [a, b, c]) await openRoom(client.page, group);
    await a.page.locator("#start-video-call").click();
    for (const client of [b, c]) {
      await expect(client.page.locator("#join-group-call")).toBeVisible({ timeout: 30_000 });
      // "Beitreten" joins with audio; the camera is switched on in the call.
      await client.page.locator("#join-group-call").click();
      await expect(client.page.locator("#call-toggle-cam")).toBeVisible({ timeout: 30_000 });
      await client.page.locator("#call-toggle-cam").click();
    }
    for (const client of [a, b, c]) {
      await expect.poll(async () => (await frames(client.page, "#call-group-participants video")).filter((count) => count > 5).length,
        { timeout: 60_000 }).toBe(2);
      await expect.poll(() => remoteAudio(client.page), { timeout: 30_000 }).toBe(2);
    }
    await b.page.locator("#call-hangup").click();
    await expect.poll(async () => (await frames(a.page, "#call-group-participants video")).length, { timeout: 30_000 }).toBe(1);
    for (const client of [a, c]) await client.page.locator("#call-hangup").click();
  } finally {
    for (const client of clients) {
      await client.app.close().catch(() => {});
      await rm(client.profile, { recursive: true, force: true });
    }
  }
});
