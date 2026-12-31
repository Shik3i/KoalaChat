import { _electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { ensureLabAccounts } from "./lab-accounts";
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

async function api(token: string, method: string, path: string, body?: unknown, baseUrl = homeserver) {
  const response = await fetch(baseUrl + "/_matrix/client/v3" + path, {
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

async function launch(user: { name: string; password: string }, baseUrl = homeserver): Promise<Client> {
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
  await page.getByLabel("Homeserver").fill(baseUrl);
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

async function syntheticCallMicrophone(page: Page, frequency: number) {
  await page.evaluate((hz) => {
    const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    oscillator.frequency.value = hz;
    const level = context.createGain();
    level.gain.value = 0.001;
    const stream = context.createMediaStreamDestination();
    oscillator.connect(level).connect(stream);
    oscillator.start();
    navigator.mediaDevices.getUserMedia = async (options) => {
      if (!options?.audio) return native(options);
      await context.resume();
      const tracks = options.video ? (await native({ ...options, audio: false })).getVideoTracks() : [];
      return new MediaStream([...tracks, stream.stream.getAudioTracks()[0].clone()]);
    };
    const fixture = window as Window & {
      setVoiceLevel?: (value: number, duration?: number) => void;
      interruptCallSocket?: () => void;
      openedCallSockets?: number;
    };
    fixture.setVoiceLevel = (value, duration) => {
      const now = context.currentTime;
      level.gain.cancelScheduledValues(now);
      level.gain.setValueAtTime(value, now);
      if (duration) level.gain.setValueAtTime(0.001, now + duration / 1000);
    };
    const Socket = window.WebSocket;
    let activeSocket: WebSocket | undefined;
    fixture.openedCallSockets = 0;
    fixture.interruptCallSocket = () => activeSocket?.close(4000, "local test reconnect");
    window.WebSocket = class extends Socket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (new URL(url, location.href).port === "7880") {
          this.addEventListener("open", () => { fixture.openedCallSockets!++; activeSocket = this; }, { once: true });
        }
      }
    };
  }, frequency);
}

const voiceLevel = (page: Page, volume: number, milliseconds?: number) =>
  page.evaluate(({ volume, milliseconds }) => {
    (window as Window & { setVoiceLevel(value: number, duration?: number): void }).setVoiceLevel(volume, milliseconds);
  }, { volume, milliseconds });

async function observePlayback(page: Page) {
  await page.evaluate(() => {
    const nativeConnect = AudioNode.prototype.connect;
    const fixture = window as Window & { callMixProbe?: AnalyserNode };
    AudioNode.prototype.connect = function (this: AudioNode, destination: AudioNode | AudioParam, ...args: number[]) {
      if (this instanceof WaveShaperNode && destination instanceof GainNode) {
        const probe = this.context.createAnalyser();
        probe.fftSize = 4096;
        probe.smoothingTimeConstant = 0;
        (nativeConnect as (...values: unknown[]) => unknown).call(destination, probe);
        fixture.callMixProbe = probe;
      }
      return (nativeConnect as (...values: unknown[]) => unknown).call(this, destination, ...args);
    } as typeof AudioNode.prototype.connect;
  });
}

function playbackLevels(page: Page, tones: number[]) {
  return page.evaluate((frequencies) => {
    const meter = (window as Window & { callMixProbe?: AnalyserNode }).callMixProbe;
    if (!meter) return { peak: 0, levels: frequencies.map(() => -Infinity) };
    const samples = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(samples);
    const bins = new Float32Array(meter.frequencyBinCount);
    meter.getFloatFrequencyData(bins);
    return {
      peak: Math.max(...samples.map(Math.abs)),
      levels: frequencies.map((frequency) => {
        const index = Math.round(frequency * meter.fftSize / meter.context.sampleRate);
        return Math.max(...bins.slice(index - 1, index + 2));
      }),
    };
  }, tones);
}

async function playbackOptions(page: Page, boost: number, compression = false, clarity = false, changeDevice = false) {
  await page.locator("#open-settings").click();
  await page.getByRole("button", { name: "Sprache & Video", exact: true }).click();
  await page.locator("#pref-call-volume").fill(String(boost));
  await page.locator("#pref-call-compression").setChecked(compression);
  await page.locator("#pref-call-clarity").setChecked(clarity);
  let chosen = "";
  if (changeDevice) {
    const speaker = page.locator("#pref-call-speaker");
    const current = await speaker.inputValue();
    chosen = await speaker.locator("option").evaluateAll((options: HTMLOptionElement[], active) =>
      options.find(({ value }) => value !== active && value && !/^(default|communications)$/u.test(value))?.value ?? "", current);
    if (chosen) await speaker.selectOption(chosen);
  }
  await page.locator("#settings-close").click();
  if (chosen) {
    await expect.poll(() => page.evaluate(() => {
      const meter = (window as Window & { callMixProbe?: AnalyserNode }).callMixProbe;
      return (meter?.context as AudioContext & { sinkId?: string } | undefined)?.sinkId;
    })).toBe(chosen);
    console.log("Connected playback device switched");
  }
}

async function expectPlayback(page: Page, present: number[], absent: number[] = []) {
  await expect(page.locator("#call-remote-audio")).toHaveAttribute("data-playback-route", "mixed");
  await expect(page.locator("#call-remote-audio")).toHaveJSProperty("volume", 0);
  await expect.poll(async () => {
    const result = await playbackLevels(page, [...present, ...absent]);
    const failures = result.peak > 0.99 ? [`peak ${result.peak}`] : [];
    for (const [index, frequency] of present.entries()) {
      if (!(result.levels[index] > -55)) failures.push(`missing ${frequency} Hz: ${result.levels[index]} dB`);
    }
    for (const [index, frequency] of absent.entries()) {
      const level = result.levels[present.length + index];
      if (!(level < -65)) failures.push(`unexpected ${frequency} Hz: ${level} dB`);
    }
    return failures;
  }).toEqual([]);
}

const groupTile = (page: Page, userId: string) =>
  page.locator(`#call-group-participants > figure:is([title="${userId}"], [data-tooltip-title="${userId}"])`);
// At boost and during a device transition the codec or gain curve can introduce microphone harmonics.
const screenToneHz = 1370;

async function checkGroupVoices(a: Client, b: Client, c: Client, aliceId: string, bobId: string) {
  for (const client of [a, b, c]) {
    await client.page.locator("#call-toggle-cam").click();
  }
  const alice = groupTile(c.page, aliceId);
  const bob = groupTile(c.page, bobId);
  const speaking = c.page.locator('#call-group-participants [data-voice-speaking="true"]');
  await expect(speaking).toHaveCount(0);
  await expect(alice.locator(".call-voice-tile-avatar")).toHaveAttribute("data-koala", "false");
  await alice.locator(".call-voice-pick").click();
  await expect(alice.locator(".call-voice-tile-avatar")).toHaveAttribute("data-koala", "true");
  await expect(bob.locator(".call-voice-tile-avatar")).toHaveAttribute("data-koala", "false");
  await expect(alice.locator(".call-voice-tile-avatar")).toBeVisible();
  await expect(bob.locator(".call-voice-tile-avatar")).toBeVisible();
  await c.page.locator("#call-panel").screenshot({ path: test.info().outputPath("voice-01-quiet.png") });
  await voiceLevel(a.page, 0.04, 180);
  await expect(alice).toHaveAttribute("data-voice-speaking", "true", { timeout: 2500 });
  await expect(bob).toHaveAttribute("data-voice-speaking", "false");
  await expect(speaking).toHaveCount(0, { timeout: 2500 });
  await Promise.all([voiceLevel(a.page, 0.06), voiceLevel(b.page, 0.06)]);
  await expect(speaking).toHaveCount(2);
  await expect(alice.locator(".call-voice-speaking").first()).toBeVisible();
  await expect(bob.locator(".call-voice-speaking").first()).toBeVisible();
  await c.page.locator("#call-panel").screenshot({ path: test.info().outputPath("voice-02-two-speakers.png") });
  await c.page.locator("#call-toggle-collapse").click();
  await expect(c.page.locator('#call-voice-rail [data-voice-speaking="true"]')).toHaveCount(2);
  await c.page.locator("#call-panel").screenshot({ path: test.info().outputPath("voice-03-compact.png") });
  await c.page.locator("#call-toggle-float").click();
  await expect(c.page.locator("#call-panel")).toHaveAttribute("data-view", "floating");
  await c.page.locator("#call-panel").screenshot({ path: test.info().outputPath("voice-04-floating.png") });
  await c.page.locator("#call-toggle-float").click();
  await c.page.emulateMedia({ reducedMotion: "reduce" });
  await expect(alice.locator(".call-voice-mouth")).toBeHidden();
  await expect(alice).toHaveAttribute("data-voice-speaking", "true");
  await c.page.emulateMedia({ reducedMotion: "no-preference" });
  await expectPlayback(c.page, [440, 600], [screenToneHz]);
  // Compare the actual destination at unity and at boost with both voices and an independently published screen tone.
  await a.page.locator("#call-device-menu").evaluate((menu: HTMLDetailsElement) => { menu.open = true; });
  await a.page.locator("#call-screen-audio").check();
  await a.page.locator("#call-device-menu").evaluate((menu: HTMLDetailsElement) => { menu.open = false; });
  await a.page.locator("#call-toggle-screen").click();
  await expect.poll(() => remoteAudio(c.page)).toBe(3);
  await expectPlayback(c.page, [440, 600, screenToneHz]);
  await playbackOptions(c.page, 190, false, false, true);
  await expectPlayback(c.page, [440, 600, screenToneHz]);
  await playbackOptions(c.page, 300, true, true);
  await voiceLevel(a.page, 0.44);
  await expectPlayback(c.page, [440, 600, screenToneHz]);
  await voiceLevel(a.page, 0.06);
  await a.page.locator("#call-toggle-screen").click();
  await expect.poll(() => remoteAudio(c.page)).toBe(2);
  await expectPlayback(c.page, [440, 600], [screenToneHz]);
  await a.page.locator("#call-toggle-mic").click();
  await expect(alice).toHaveAttribute("data-voice-speaking", "false");
  await expect(bob).toHaveAttribute("data-voice-speaking", "true");
  await b.page.locator("#call-toggle-mic").click();
  await expect(speaking).toHaveCount(0);
  // Use the same synthetic screen source as the 1:1 check, this time with both remote microphones muted.
  await a.page.locator("#call-device-menu").evaluate((menu: HTMLDetailsElement) => { menu.open = true; });
  await a.page.locator("#call-screen-audio").check();
  await a.page.locator("#call-device-menu").evaluate((menu: HTMLDetailsElement) => { menu.open = false; });
  await a.page.locator("#call-toggle-screen").click();
  await expect.poll(() => remoteAudio(c.page)).toBe(3);
  await expect(c.page.locator("#call-screen-video")).toBeVisible();
  await expect(speaking).toHaveCount(0);
  await a.page.locator("#call-toggle-screen").click();
  await expect.poll(() => remoteAudio(c.page)).toBe(2);
  await voiceLevel(a.page, 0.001);
  await a.page.locator("#call-toggle-mic").click();
  await b.page.locator("#call-toggle-mic").click();
  const socketCount = () => c.page.evaluate(() => (window as Window & { openedCallSockets?: number }).openedCallSockets ?? 0);
  const before = await socketCount();
  expect(before).toBeGreaterThan(0);
  await c.page.evaluate(() => (window as Window & { interruptCallSocket(): void }).interruptCallSocket());
  await expect.poll(socketCount, { timeout: 45_000 }).toBeGreaterThan(before);
  await expect(bob).toHaveAttribute("data-voice-speaking", "true");
  await expect(alice).toHaveAttribute("data-voice-speaking", "false");
  await expectPlayback(c.page, [600], [screenToneHz]);
  await c.page.locator("#open-settings").click();
  await c.page.getByRole("button", { name: "Sprache & Video", exact: true }).click();
  await c.page.locator("#reset-call-playback").click();
  await expect(c.page.locator("#pref-call-volume")).toHaveValue("100");
  await expect(c.page.locator("#pref-call-compression")).not.toBeChecked();
  await expect(c.page.locator("#pref-call-clarity")).not.toBeChecked();
  await c.page.locator("#settings-close").click();
  await expectPlayback(c.page, [600], [screenToneHz]);
  await voiceLevel(b.page, 0.001);
  await expect(speaking).toHaveCount(0);
}

async function checkScreenAudio(sender: Page, receiver: Page) {
  // Exercise the real call and publication path without opening an OS picker or capturing the desktop.
  await sender.evaluate((screenTone) => {
    navigator.mediaDevices.getDisplayMedia = async ({ audio } = {}) => {
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 180;
      const context = canvas.getContext("2d")!;
      const paint = setInterval(() => {
        context.fillStyle = context.fillStyle === "#0066ff" ? "#ff8800" : "#0066ff";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }, 50);
      const stream = canvas.captureStream(20);
      const video = stream.getVideoTracks()[0];
      let sound: AudioContext | undefined;
      if (audio) {
        sound = new AudioContext();
        await sound.resume();
        const tone = sound.createOscillator();
        tone.frequency.value = screenTone;
        const destination = sound.createMediaStreamDestination();
        tone.connect(destination);
        tone.start();
        stream.addTrack(destination.stream.getAudioTracks()[0]);
      }
      const stop = video.stop.bind(video);
      video.stop = () => {
        clearInterval(paint);
        void sound?.close();
        stop();
      };
      return stream;
    };
  }, screenToneHz);
  const stats = receiver.locator("#call-stats");
  await receiver.locator("#call-toggle-stats").click();
  await expect(stats.locator('[data-peer="uplink"] summary')).toContainText("Anrufserver · Upload");
  await expect(stats.locator('[data-peer="downlink"] summary')).toContainText("Anrufserver · Download");
  await expect(stats.locator('[title="Server-Ping"]')).toHaveCount(2);
  for (const id of ["uplink", "downlink"]) {
    await expect(stats.locator(`[data-peer="${id}"] [data-cell="ping"]`)).toHaveText(/^[0-9]+ ms$/u);
  }
  const peer = stats.locator('.call-stats-peer:not([data-peer="uplink"]):not([data-peer="downlink"])');
  await peer.locator("summary").click();
  const statusOf = (label: string) => peer.locator("h4").filter({ hasText: new RegExp(`^${label}$`, "u") })
    .locator("xpath=following-sibling::dl[1]").locator("dd").first();
  const share = sender.locator("#call-toggle-screen");
  const microphoneIds = await receiver.locator("#call-remote-audio").evaluate((audio: HTMLAudioElement) =>
    (audio.srcObject as MediaStream).getAudioTracks().map((track) => track.id));
  for (const withAudio of [true, false]) {
    await sender.locator("#call-device-menu").evaluate((menu: HTMLDetailsElement) => { menu.open = true; });
    await sender.locator("#call-screen-audio").setChecked(withAudio);
    await sender.locator("#call-device-menu").evaluate((menu: HTMLDetailsElement) => { menu.open = false; });
    await share.click();
    await expect.poll(async () => (await frames(receiver, "#call-screen-video"))[0], { timeout: 30_000 }).toBeGreaterThan(3);
    await expect(statusOf("Mikrofon")).toHaveText("Vorhanden");
    await expect(statusOf("Bildschirmvideo")).toHaveText("Vorhanden");
    await expect(statusOf("Bildschirmton")).toHaveText(withAudio ? "Vorhanden" : "Fehlt");
    await expect.poll(() => remoteAudio(receiver)).toBe(withAudio ? 2 : 1);
    if (withAudio) {
      // Check the decoded track itself. Browser RTP reports can omit audioLevel.
      await expect.poll(() => receiver.locator("#call-remote-audio").evaluate(async (audio: HTMLAudioElement, { micIds, screenTone }) => {
        const track = (audio.srcObject as MediaStream).getAudioTracks().find((item) => !micIds.includes(item.id));
        if (!track) return false;
        const context = new AudioContext();
        try {
          await context.resume();
          const analyser = context.createAnalyser();
          analyser.smoothingTimeConstant = 0;
          const silent = context.createGain();
          silent.gain.value = 0;
          context.createMediaStreamSource(new MediaStream([track])).connect(analyser).connect(silent).connect(context.destination);
          await new Promise((resolve) => setTimeout(resolve, 200));
          const bins = new Float32Array(analyser.frequencyBinCount);
          analyser.getFloatFrequencyData(bins);
          const peak = bins.indexOf(Math.max(...bins));
          const frequency = peak * context.sampleRate / analyser.fftSize;
          return bins[peak] > -60 && Math.abs(frequency - screenTone) < 70;
        } finally { await context.close(); }
      }, { micIds: microphoneIds, screenTone: screenToneHz })).toBe(true);
      await stats.screenshot({ path: test.info().outputPath("matrixrtc-stats-screen-audio.png") });
    }
    await share.click();
    await expect(statusOf("Bildschirmvideo")).toHaveText("Fehlt");
    await expect(statusOf("Bildschirmton")).toHaveText("Fehlt");
    await expect.poll(() => remoteAudio(receiver)).toBe(1);
  }
  await receiver.locator("#call-toggle-stats").click();
  const polls = await stats.getAttribute("data-polls");
  await receiver.waitForTimeout(2200);
  await expect(stats).toHaveAttribute("data-polls", polls!);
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
    await a.page.locator("#call-server-disclosure > summary").click();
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
    await b.page.locator("#pref-call-volume").fill("190");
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
    await checkScreenAudio(a.page, b.page);
    // The membership is a standard MatrixRTC state event Element Call and Element X read.
    const state = await api(alice.token, "GET", `/rooms/${encodeURIComponent(direct)}/state`) as { type: string; content: Record<string, unknown> }[];
    const membership = state.find((event) => event.type === "org.matrix.msc3401.call.member" && event.content.application === "m.call");
    expect(membership?.content.foci_preferred).toEqual([
      { type: "livekit", livekit_service_url: "http://localhost:8070", url: "ws://localhost:7880" },
    ]);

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
    await observePlayback(c.page);
    await Promise.all([syntheticCallMicrophone(a.page, 440), syntheticCallMicrophone(b.page, 600), syntheticCallMicrophone(c.page, 760)]);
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
    await checkGroupVoices(a, b, c, alice.userId, bob.userId);
    await b.page.locator("#call-hangup").click();
    await expect(groupTile(a.page, bob.userId)).toHaveCount(0, { timeout: 30_000 });
    await expect(groupTile(a.page, carol.userId)).toBeVisible();
    await expect.poll(() => remoteAudio(a.page)).toBe(1);
    for (const client of [a, c]) await client.page.locator("#call-hangup").click();
  } finally {
    for (const client of clients) {
      await client.app.close().catch(() => {});
      await rm(client.profile, { recursive: true, force: true });
    }
  }
});

test("Legacy direct and mesh calls attribute activity to their connected peers", async () => {
  const legacy = "http://localhost:8008";
  const ready = await fetch(legacy + "/_matrix/client/versions", { signal: AbortSignal.timeout(3000) })
    .then(({ ok }) => ok, () => false);
  test.skip(!ready, "Legacy Synapse lab is not running");
  test.setTimeout(180_000);
  const stamp = Date.now().toString(36);
  const names = ["vca", "vcb", "vcc"].map((name) => name + stamp);
  await ensureLabAccounts(names, { server: legacy });
  const [alice, bob, carol] = await Promise.all(names.map(async (name) => {
    const password = name + "-koalachat-lab";
    const response = await fetch(legacy + "/_matrix/client/v3/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user: name }, password }),
    });
    if (!response.ok) throw new Error(`Lab login failed: ${response.status}`);
    const data = await response.json();
    return { name, password, userId: data.user_id as string, token: data.access_token as string };
  }));
  const encrypted = [{ type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } }];
  const direct = (await api(alice.token, "POST", "/createRoom", {
    preset: "trusted_private_chat", is_direct: true, invite: [bob.userId], initial_state: encrypted,
  }, legacy)).room_id as string;
  const group = (await api(alice.token, "POST", "/createRoom", {
    preset: "private_chat", name: "Voice-Mesh", invite: [bob.userId, carol.userId], initial_state: encrypted,
  }, legacy)).room_id as string;
  for (const [user, room] of [[bob, direct], [bob, group], [carol, group]] as const) {
    await api(user.token, "POST", `/join/${encodeURIComponent(room)}`, {}, legacy);
  }
  const clients: Client[] = [];
  try {
    const a = await launch(alice, legacy); clients.push(a);
    const b = await launch(bob, legacy); clients.push(b);
    const c = await launch(carol, legacy); clients.push(c);
    await observePlayback(c.page);
    await Promise.all([syntheticCallMicrophone(a.page, 440), syntheticCallMicrophone(b.page, 600), syntheticCallMicrophone(c.page, 760)]);
    await openRoom(a.page, direct);
    await openRoom(b.page, direct);
    await a.page.locator("#start-audio-call").click();
    await b.page.locator("#call-accept").click({ timeout: 30_000 });
    await expect.poll(() => remoteAudio(a.page), { timeout: 25_000 }).toBe(1);
    await expect.poll(() => remoteAudio(b.page), { timeout: 25_000 }).toBe(1);
    await voiceLevel(b.page, 0.06);
    await expect(a.page.locator(".call-tile-main")).toHaveAttribute("data-voice-speaking", "true");
    await expect(b.page.locator(".call-tile-main")).toHaveAttribute("data-voice-speaking", "false");
    await a.page.locator("#call-hangup").click();
    await expect(b.page.locator("#call-panel")).toBeHidden();
    for (const client of clients) await openRoom(client.page, group);
    await voiceLevel(b.page, 0.001);
    await a.page.locator("#start-audio-call").click();
    for (const client of [b, c]) {
      await client.page.locator("#join-group-call:visible, #call-accept:visible").click({ timeout: 30_000 });
    }
    for (const client of clients) await expect.poll(() => remoteAudio(client.page), { timeout: 25_000 }).toBe(2);
    await voiceLevel(a.page, 0.06);
    const aTile = groupTile(c.page, alice.userId);
    const bTile = groupTile(c.page, bob.userId);
    await expect(aTile).toHaveAttribute("data-voice-speaking", "true");
    await expect(bTile).toHaveAttribute("data-voice-speaking", "false");
    await voiceLevel(b.page, 0.06);
    await expect(c.page.locator('#call-group-participants [data-voice-speaking="true"]')).toHaveCount(2);
    await expectPlayback(c.page, [440, 600]);
    await playbackOptions(c.page, 200);
    await expectPlayback(c.page, [440, 600]);
    await b.page.locator("#call-toggle-mic").click();
    await expect(bTile).toHaveAttribute("data-voice-speaking", "false");
    await expect(aTile).toHaveAttribute("data-voice-speaking", "true");
    for (const client of clients) await client.page.locator("#call-hangup").click();
  } finally {
    for (const client of clients) {
      await client.app.close().catch(() => {});
      await rm(client.profile, { recursive: true, force: true });
    }
  }
});
