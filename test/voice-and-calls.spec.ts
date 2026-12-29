import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { supportedAudioType } from "../src/connector";
import { checkMatrixSend } from "../src/matrix-wire";
import { renderTranscript } from "../src/call-transcript-doc";
import { formatAudioDuration } from "../src/voice-recorder";
import { defaultSounds, playSound, soundIds } from "../src/sounds";
import { formatVoiceTime, fromMatrixWaveform, normalizePeaks, toMatrixWaveform } from "../src/voice-ui";

test("Audio MIME helpers, duration formatting, and wire guard enforce E2EE constraints", () => {
  expect(supportedAudioType("audio/ogg;codecs=opus")).toBe("audio/ogg");
  expect(supportedAudioType("audio/webm; codecs=opus")).toBe("audio/webm");
  expect(supportedAudioType("audio/mp4")).toBe("audio/mp4");
  expect(supportedAudioType("image/png")).toBeUndefined();
  expect(defaultSounds.callAccept.sound).toBe("accept");
  expect(defaultSounds.callBusy.sound).toBe("busy");
  expect(defaultSounds.callEnd.sound).toBe("hangup");
  expect(defaultSounds.callMute.sound).toBe("micOff");
  expect(defaultSounds.callUnmute.sound).toBe("micOn");
  expect(defaultSounds.callJoin.sound).toBe("join");
  expect(defaultSounds.callLeave.sound).toBe("leave");
  expect(soundIds.length).toBeGreaterThanOrEqual(17);

  expect(formatAudioDuration(0)).toBe("00:00");
  expect(formatAudioDuration(65_400)).toBe("01:05");

  expect(() => checkMatrixSend(
    new URL("https://matrix.invalid/_matrix/client/v3/rooms/!r:test/send/m.call.invite/tx1"),
    JSON.stringify({ call_id: "c1", version: 1, lifetime: 60000, offer: { type: "offer", sdp: "v=0" } }),
    () => true,
  )).toThrow("Unverschlüsseltes Nachrichten-Event blockiert.");

  expect(() => checkMatrixSend(
    new URL("https://matrix.invalid/_matrix/client/v3/rooms/!r:test/send/m.room.message/tx2"),
    JSON.stringify({ msgtype: "m.audio", body: "voice.webm" }),
    () => false,
  )).toThrow("Unverschlüsseltes Nachrichten-Event blockiert.");
});

test("Voice recording, encrypted voice upload/playback, microphone denial, and encrypted calls work in Electron", async ({}, testInfo) => {
  // Walks through recording, transcripts, the call panel and its stats flap in one profile.
  test.setTimeout(240_000);
  const user = "@caller:koalachat.test";
  const deviceId = "VOICEDEV1";
  const encRoom = "!enc-voice:koalachat.test";
  const plainRoom = "!plain-room:koalachat.test";
  let uploadedKeys: Record<string, unknown> = {};
  const mediaStore = new Map<string, Buffer>();
  const uploadedRawPayloads: Buffer[] = [];
  const encryptedSends: Array<{ type: string; sender: string; content: Record<string, unknown> }> = [];
  const pendingTimeline = new Map<string, unknown[]>();
  let holdSync: (() => void) | undefined;
  let syncBatch = 0;
  let seq = 1;

  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "content-type": "application/json",
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    request.on("data", (c) => chunks.push(c));
    request.on("end", () => {
      const rawBuf = Buffer.concat(chunks);
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: deviceId, access_token: "tok" });
      if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
      if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
      if (url.pathname.includes("/pushrules")) return reply({ global: {} });
      if (url.pathname.endsWith("/voip/turnServer")) return reply({});
      if (url.pathname.endsWith("/capabilities")) return reply({ capabilities: {} });
      if (url.pathname.endsWith("/members")) {
        return reply({
          chunk: [
            { event_id: "$em1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 3, content: { membership: "join", displayname: "Caller" } },
          ],
        });
      }
      if (url.pathname.includes("/keys/upload")) {
        const body = rawBuf.length ? JSON.parse(rawBuf.toString("utf8")) as { device_keys?: Record<string, unknown> } : {};
        if (body.device_keys) uploadedKeys = body.device_keys;
        return reply({ one_time_key_counts: { signed_curve25519: 50 } });
      }
      if (url.pathname.includes("/keys/query")) {
        return reply({
          device_keys: uploadedKeys && Object.keys(uploadedKeys).length ? { [user]: { [deviceId]: uploadedKeys } } : {},
          failures: {},
        });
      }
      if (url.pathname.includes("/keys/claim")) return reply({ one_time_keys: {}, failures: {} });
      if (url.pathname.includes("/keys/changes")) return reply({ changed: [], left: [] });
      if (url.pathname.includes("/sendToDevice/")) return reply({});
      if (url.pathname.includes("/joined_members")) return reply({ joined: { [user]: {} } });

      if (request.method === "POST" && url.pathname.includes("/upload")) {
        const id = "media-" + (++seq);
        mediaStore.set(id, rawBuf);
        uploadedRawPayloads.push(rawBuf);
        return reply({ content_uri: `mxc://koalachat.test/${id}` });
      }

      const mediaDownload = url.pathname.match(/\/download\/koalachat\.test\/([^/]+)/);
      if (request.method === "GET" && mediaDownload) {
        const bytes = mediaStore.get(decodeURIComponent(mediaDownload[1]));
        if (!bytes) return reply({ errcode: "M_NOT_FOUND", error: "missing media" }, 404);
        response.writeHead(200, {
          "access-control-allow-origin": "*",
          "content-type": "application/octet-stream",
        }).end(bytes);
        return;
      }

      const sendMatch = url.pathname.match(/\/rooms\/([^/]+)\/send\/([^/]+)\//);
      if (request.method === "PUT" && sendMatch) {
        const roomId = decodeURIComponent(sendMatch[1]);
        const evType = decodeURIComponent(sendMatch[2]);
        const content = JSON.parse(rawBuf.toString("utf8")) as Record<string, unknown>;
        const eventId = "$ev-" + (++seq);
        encryptedSends.push({ type: evType, sender: user, content });
        const list = pendingTimeline.get(roomId) ?? [];
        list.push({ event_id: eventId, type: evType, sender: user, origin_server_ts: Date.now(), content });
        pendingTimeline.set(roomId, list);
        holdSync?.();
        return reply({ event_id: eventId });
      }

      if (url.pathname.endsWith("/sync")) {
        const since = url.searchParams.get("since");
        if (!since) {
          syncBatch = 1;
          return reply({
            next_batch: "b1",
            rooms: {
              join: {
                [encRoom]: {
                  state: {
                    events: [
                      { event_id: "$ec1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user } },
                      { event_id: "$ee1", type: "m.room.encryption", state_key: "", sender: user, origin_server_ts: 2, content: { algorithm: "m.megolm.v1.aes-sha2" } },
                      { event_id: "$em1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 3, content: { membership: "join", displayname: "Caller" } },
                      { event_id: "$en1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 4, content: { name: "E2EE Studio" } },
                    ],
                  },
                  timeline: { events: [] },
                },
                [plainRoom]: {
                  state: {
                    events: [
                      { event_id: "$pc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 5, content: { creator: user } },
                      { event_id: "$pm1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 6, content: { membership: "join", displayname: "Caller" } },
                      { event_id: "$pn1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 7, content: { name: "Klartext-Raum" } },
                    ],
                  },
                  timeline: { events: [] },
                },
              },
            },
          });
        }

        const flush = () => {
          const join: Record<string, unknown> = {};
          for (const [rid, events] of pendingTimeline.entries()) {
            join[rid] = { state: { events: [] }, timeline: { events } };
          }
          pendingTimeline.clear();
          reply({ next_batch: "b" + (++syncBatch), ...(Object.keys(join).length ? { rooms: { join } } : {}) });
        };
        if (pendingTimeline.size > 0) return flush();
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          holdSync = undefined;
          flush();
        }, 400);
        holdSync = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          holdSync = undefined;
          flush();
        };
        response.on("close", () => {
          done = true;
          clearTimeout(timer);
          holdSync = undefined;
        });
        return;
      }

      reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const homeserver = `http://127.0.0.1:${port}`;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-voice-"));
  const desktop = await _electron.launch({
    args: ["--mute-audio", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "."],
    env: { ...process.env, KOALA_LAB_PROFILE: profile },
  });

  try {
    const page = await desktop.firstWindow();
    await desktop.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.setAudioMuted(true);
    });
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Benutzername").fill("caller");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    // The mock homeserver has no cross-signing, so use the app's documented opt-in for unverified devices.
    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
    await page.locator("#pref-allow-unverified").check();
    // The koala pet in the empty chat view can be switched off under Appearance and comes back.
    await page.locator('[data-settings-page="appearance"]').click();
    await page.locator("#appearance-advanced summary").click();
    await page.locator("#koala-pet-disclosure summary").click();
    await expect(page.locator("#pref-koala-pet")).toBeChecked();
    await page.locator("#pref-koala-pet").uncheck();
    await expect(page.locator("html")).toHaveAttribute("data-koala-pet", "false");
    await expect(page.locator("#koala-pet")).toBeHidden();
    await page.locator("#pref-koala-pet").check();
    await expect(page.locator("html")).toHaveAttribute("data-koala-pet", "true");
    await page.locator("#settings-close").click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#settings")).not.toBeVisible();
    await page.locator(`#rooms [data-room-id="${plainRoom}"]`).click();
    await expect(page.locator("#record-voice")).toBeDisabled();
    await expect(page.locator("#start-audio-call")).toBeHidden();
    await expect(page.locator("#start-video-call")).toBeHidden();

    // 2. Encrypted room enables voice recorder & call buttons
    await page.locator(`#rooms [data-room-id="${encRoom}"]`).click();
    await expect(page.locator("#record-voice")).toBeEnabled();
    await expect(page.locator("#start-audio-call")).toBeVisible();
    await expect(page.locator("#start-video-call")).toBeVisible();

    // 3. Record -> pause -> resume -> preview -> send encrypted voice note
    if (await page.locator("#composer-expand").getAttribute("aria-expanded") !== "true") await page.locator("#composer-expand").click();
    await page.locator("#record-voice").click();
    await expect(page.locator("#voice-recorder-bar")).toBeVisible();
    await page.waitForTimeout(350);
    await page.locator("#composer").screenshot({ path: testInfo.outputPath("voice-recording.png") });
    await page.locator("#voice-pause").click();
    await expect(page.locator("#voice-pause")).toHaveAttribute("aria-label", "Fortsetzen");
    await expect(page.locator("#voice-recorder-bar")).toHaveAttribute("data-state", "paused");
    await page.locator("#voice-pause").click();
    await page.waitForTimeout(350);
    await page.locator("#voice-stop").click();
    await expect(page.locator("#voice-review .voice-player")).toBeVisible();
    await expect(page.locator("#voice-review .voice-wave span")).not.toHaveCount(0);
    await expect(page.locator("#draft")).toBeHidden();
    await page.locator("#composer").screenshot({ path: testInfo.outputPath("voice-review.png") });
    await page.locator("#voice-send").click();
    await expect(page.locator("#voice-recorder-bar")).toBeHidden();
    await expect(page.locator("#draft")).toBeVisible();

    // Verify encrypted wire payload and inline audio player in timeline
    await expect(page.locator("#timeline .voice-player")).toBeVisible({ timeout: 20_000 });
    expect(encryptedSends.some((s) => s.type === "m.room.encrypted")).toBe(true);
    expect(encryptedSends.some((s) => s.type !== "m.room.encrypted")).toBe(false);
    expect(uploadedRawPayloads.length).toBe(1);
    expect(uploadedRawPayloads[0].subarray(0, 4).toString("utf8")).not.toBe("OggS");
    await page.locator("#timeline .voice-play").click();
    await expect(page.locator("#timeline .voice-player audio")).toHaveAttribute("src", /^blob:/u);
    await expect(page.locator("#timeline .voice-player .voice-wave[role=slider]")).toBeVisible();
    await page.waitForTimeout(400);
    await page.locator("#timeline .voice-player").last().screenshot({ path: testInfo.outputPath("voice-timeline.png") });

    // 4. Outgoing encrypted audio call uses the selected devices.
    await page.evaluate(() => {
      const devices = navigator.mediaDevices;
      const getUserMedia = devices.getUserMedia.bind(devices);
      Object.defineProperty(devices, "enumerateDevices", { value: async () => [
        { kind: "audioinput", deviceId: "test-mic", label: "Test microphone" },
        { kind: "audiooutput", deviceId: "test-speaker", label: "Test speaker" },
      ] });
      Object.defineProperty(devices, "getUserMedia", { value: async (constraints: MediaStreamConstraints) => {
        const audio = constraints.audio;
        if (typeof audio === "object" && typeof audio.deviceId === "object" && typeof audio.deviceId.exact === "string") {
          document.documentElement.dataset.testCallMicrophone = audio.deviceId.exact;
          return getUserMedia({ ...constraints, audio: true });
        }
        return getUserMedia(constraints);
      } });
      const audio = document.querySelector<HTMLAudioElement>("#call-remote-audio")!;
      Object.defineProperty(audio, "setSinkId", { value: async (id: string) => {
        audio.dataset.testCallSpeaker = id;
      } });
    });
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="calls"]').click();
    await page.locator("#pref-call-microphone").selectOption("test-mic");
    await page.locator("#pref-call-speaker").selectOption("test-speaker");
    await page.locator("#test-call-microphone").click();
    await expect(page.locator("#call-microphone-level")).toBeVisible();
    // The test runs through the noise gate, so the meter shows the level the gate decides on.
    await expect(page.locator("#call-microphone-level")).toHaveAttribute("data-open", /true|false/u);
    await page.locator("#pref-call-gate-threshold").fill("-42");
    await expect(page.locator("#pref-call-gate-threshold-label")).toHaveText("-42 dB");
    await page.locator("#test-call-microphone").click();
    await expect(page.locator("#call-microphone-level")).toBeHidden();
    // F-46: transcripts live on the calls page; lab profiles keep the folder inside the profile.
    await expect(page.locator("#settings-transcripts")).toBeVisible();
    await expect(page.locator("#transcript-folder")).toHaveText(join(profile, "Anrufe"));
    await expect(page.locator("#transcript-list-status")).toHaveText("Noch keine Mitschriften.");
    await expect(page.locator("#pref-transcript-retention")).toHaveValue("30");
    // Every file carries the tag of its profile; the bridge refuses one without it.
    const transcriptProfile = await page.evaluate(() =>
      (window as unknown as { koalaPlatform: { transcriptsStatus(): Promise<{ profile: string }> } }).koalaPlatform.transcriptsStatus()
        .then((state) => state.profile));
    expect(transcriptProfile).toMatch(/^[0-9a-f]{16}$/u);
    const transcriptMeta = {
      id: "2026-12-18-1700-caller", room: "E2EE Studio", roomId: encRoom, start: Date.now() - 3_600_000, end: Date.now() - 3_000_000,
      participants: ["Ich", "Caller"], language: "de" as const, transcribedBy: "whisper base-q5_1", recording: false, keep: false,
    };
    const untagged = renderTranscript({ meta: transcriptMeta, entries: [] });
    await expect(page.evaluate((text) =>
      (window as unknown as { koalaPlatform: { writeTranscript(name: string, text: string, create: boolean): Promise<string> } })
        .koalaPlatform.writeTranscript("fremd.md", text, true), untagged)).rejects.toThrow();
    const transcriptText = renderTranscript({ meta: { ...transcriptMeta, profile: transcriptProfile },
      entries: [{ at: Date.now() - 3_590_000, speaker: "Caller", text: "Hallo" }] });
    const savedName = await page.evaluate((text) =>
      (window as unknown as { koalaPlatform: { writeTranscript(name: string, text: string, create: boolean): Promise<string> } })
        .koalaPlatform.writeTranscript("2026-12-18-1700-caller.md", text, true), transcriptText);
    // A note that KoalaChat did not write is never overwritten through the bridge.
    await writeFile(join(profile, "Anrufe", "Notiz.md"), "# Eigene Notiz\n");
    await expect(page.evaluate((text) =>
      (window as unknown as { koalaPlatform: { writeTranscript(name: string, text: string, create: boolean): Promise<string> } })
        .koalaPlatform.writeTranscript("Notiz.md", text, false), transcriptText)).rejects.toThrow();
    if (!(await page.locator("#transcripts-disclosure").evaluate((el) => (el as HTMLDetailsElement).open))) {
      await page.locator("#transcripts-disclosure > summary").click();
    }
    await page.locator("#transcript-refresh").click();
    const transcriptItem = page.locator("#transcript-list > li");
    await expect(transcriptItem).toHaveCount(1);
    await expect(transcriptItem).toContainText("Anruf: E2EE Studio");
    await transcriptItem.locator("details.transcript-more > summary").click();
    await transcriptItem.getByRole("button", { name: "Behalten", exact: true }).click();
    await expect(transcriptItem).toContainText("behalten");
    expect(await readFile(join(profile, "Anrufe", savedName), "utf8")).toContain("keep: true");
    await transcriptItem.locator("details.transcript-more > summary").click();
    await transcriptItem.getByRole("button", { name: "Umbenennen" }).click();
    await transcriptItem.getByRole("textbox").fill("Studio-Termin");
    await transcriptItem.getByRole("textbox").press("Enter");
    await expect(transcriptItem).toContainText("Studio-Termin");
    await transcriptItem.locator("details.transcript-more > summary").click();
    await transcriptItem.getByRole("button", { name: "Papierkorb" }).click();
    await expect(page.locator("#transcript-list > li")).toHaveCount(0);
    await expect(page.locator("#transcript-trash-title")).toHaveText("Papierkorb (1)");
    // A file from before profile tags is nobody's: listed apart, and only assigned on request.
    await writeFile(join(profile, "Anrufe", "2026-11-01-0900-alt.md"), renderTranscript({ meta: { ...transcriptMeta, id: "2026-11-01-0900-alt" }, entries: [] }));
    if (!(await page.locator("#transcripts-disclosure").evaluate((el) => (el as HTMLDetailsElement).open))) {
      await page.locator("#transcripts-disclosure > summary").click();
    }
    await page.locator("#transcript-refresh").click();
    await expect(page.locator("#transcript-unassigned-title")).toHaveText("Ohne Profilzuordnung (1)");
    await expect(page.locator("#transcript-list > li")).toHaveCount(0);
    await page.locator("#transcript-unassigned-title").click();
    await page.locator("#transcript-unassigned > li").getByRole("button", { name: "Diesem Profil zuordnen" }).click();
    await page.locator("#confirm-dialog").getByRole("button", { name: "Diesem Profil zuordnen" }).click();
    await expect(page.locator("#transcript-list > li")).toHaveCount(1);
    await expect(page.locator("#transcript-unassigned-box")).toBeHidden();
    // M3: a summarized transcript: correct a speaker name, then share the head in the call's chat after the preview.
    const summarizedText = renderTranscript({ meta: { ...transcriptMeta, id: "2026-12-18-1800-caller", profile: transcriptProfile,
      summaryBy: "qwen2.5-7b (lokal)", title: "Studio-Absprache", start: Date.now() - 1_800_000 },
    entries: [{ at: Date.now() - 1_790_000, speaker: "SPEAKER_1", text: "Rohsatz bleibt privat" }],
    headText: "> [!summary] Zusammenfassung\n> Termin für das Studio steht." });
    await page.evaluate((text) =>
      (window as unknown as { koalaPlatform: { writeTranscript(name: string, text: string, create: boolean): Promise<string> } })
        .koalaPlatform.writeTranscript("2026-12-18-1800-caller.md", text, true), summarizedText);
    if (!(await page.locator("#transcripts-disclosure").evaluate((el) => (el as HTMLDetailsElement).open))) {
      await page.locator("#transcripts-disclosure > summary").click();
    }
    await page.locator("#transcript-refresh").click();
    const summarizedItem = page.locator("#transcript-list > li", { hasText: "Studio-Absprache" });
    await summarizedItem.locator("details.transcript-more > summary").click();
    await summarizedItem.getByRole("button", { name: "Sprecher" }).click();
    await summarizedItem.getByRole("textbox", { name: "Neuer Name für SPEAKER_1" }).fill("Caller");
    await summarizedItem.getByRole("button", { name: "Namen speichern" }).click();
    await expect.poll(async () => readFile(join(profile, "Anrufe", "2026-12-18-1800-caller.md"), "utf8")).toContain("**Caller:** Rohsatz bleibt privat");
    const sendsBeforeShare = encryptedSends.length;
    const shareItem = page.locator("#transcript-list > li", { hasText: "Studio-Absprache" });
    await shareItem.locator("details.transcript-more > summary").click();
    await shareItem.getByRole("button", { name: "In den Chat teilen" }).click();
    const preview = page.locator("#transcript-share-preview");
    await expect(preview).toContainText("Termin für das Studio steht.");
    await expect(preview).not.toContainText("Rohsatz");
    // Cancel sends nothing; "Post" sends exactly once.
    await page.locator("dialog.transcript-share").getByRole("button", { name: "Abbrechen" }).click();
    await expect(preview).toHaveCount(0);
    expect(encryptedSends.length).toBe(sendsBeforeShare);
    await shareItem.locator("details.transcript-more > summary").click();
    await shareItem.getByRole("button", { name: "In den Chat teilen" }).click();
    await page.locator("dialog.transcript-share").getByRole("button", { name: "Posten" }).click();
    await expect(page.locator("#transcript-list-status")).toContainText("gepostet");
    await expect.poll(() => encryptedSends.length).toBe(sendsBeforeShare + 1);
    expect(encryptedSends.at(-1)!.type).toBe("m.room.encrypted");
    // Keeping audio longer than seven days needs a confirmation; cancelled, the choice stays off.
    await page.locator("#pref-transcript-audio").selectOption("30");
    await page.locator("#confirm-dialog").getByRole("button", { name: "Abbrechen" }).click();
    await expect(page.locator("#pref-transcript-audio")).toHaveValue("0");
    await page.locator("#pref-transcript-audio").selectOption("7");
    await expect(page.locator("#confirm-dialog")).toBeHidden();
    await page.locator("#pref-transcript-audio").selectOption("0");
    expect(await readFile(join(profile, "Anrufe", "Notiz.md"), "utf8")).toBe("# Eigene Notiz\n");
    await page.locator("#settings-close").click();
    await expect(page.locator("#settings")).toBeHidden();
    await page.locator("#start-audio-call").click();
    await expect(page.locator("#call-panel")).toBeVisible();
    // Without the Whisper extension the transcript switch stays visible but off, with the reason.
    await expect(page.locator("#call-transcript-menu")).toBeVisible();
    await expect(page.locator("#call-transcript-badge")).toBeHidden();
    await page.locator("#call-transcript-menu > summary").click();
    await expect(page.locator("#call-transcript-state")).toContainText("Mitschrift braucht");
    await expect(page.locator("#call-transcript-toggle")).toBeDisabled();
    await page.locator("#call-transcript-menu > summary").click();
    await expect(page.locator("html")).toHaveAttribute("data-test-call-microphone", "test-mic");
    await expect(page.locator("#call-remote-audio")).toHaveAttribute("data-test-call-speaker", "test-speaker");
    await expect(page.locator("#call-status-label")).toContainText("Klingelt");
    // No picture in an audio call: the koala rings instead of an empty video element.
    await expect(page.locator("#call-koala")).toBeVisible();
    await expect(page.locator("#call-koala .koala")).toHaveAttribute("data-koala", "calling");
    await expect(page.locator("#call-remote-video")).toBeHidden();
    await page.locator("#call-panel").screenshot({ path: testInfo.outputPath("call-koala-calling.png") });
    await expect(page.locator("#call-screen-video")).toHaveCSS("object-fit", "contain");
    // F-52: Stats for Nerds opens under the header, reads getStats about once a second and stops when closed.
    const stats = page.locator("#call-stats");
    await expect(stats).toBeHidden();
    await page.locator("#call-toggle-stats").click();
    await expect(page.locator("#call-toggle-stats")).toHaveAttribute("aria-pressed", "true");
    await expect(stats).toBeVisible();
    await expect(stats.locator(".call-stats-peer")).toHaveCount(1);
    await expect(stats.locator(".call-stats-peer")).toHaveAttribute("open", "");
    await expect(stats.locator(".call-stats-detail")).toContainText("Codec");
    await expect.poll(async () => Number(await stats.getAttribute("data-polls")), { timeout: 5_000 }).toBeGreaterThanOrEqual(3);
    await page.locator("#call-panel").screenshot({ path: testInfo.outputPath("call-stats.png") });
    await page.locator("#call-stats-copy").click();
    await expect(page.locator("#call-stats-copied")).toHaveText("Bericht kopiert");
    const copied = await desktop.evaluate(({ clipboard }) => clipboard.readText());
    expect(copied).toContain("KoalaChat – Anrufdiagnose");
    expect(copied).toContain("[Verbindung]");
    expect(copied).not.toMatch(/Adressen:/u);
    await page.locator("#call-stats-addresses").check();
    await page.locator("#call-stats-copy").click();
    await expect.poll(() => desktop.evaluate(({ clipboard }) => clipboard.readText())).toContain("Adressen:");
    await page.locator("#call-toggle-collapse").click();
    await expect(stats).toBeVisible();
    await page.locator("#call-toggle-collapse").click();
    await page.locator("#call-toggle-stats").click();
    await expect(stats).toBeHidden();
    const pollsWhenClosed = Number(await stats.getAttribute("data-polls"));
    await page.waitForTimeout(2_500);
    expect(Number(await stats.getAttribute("data-polls"))).toBe(pollsWhenClosed);
    await page.locator("#call-toggle-stats").click();
    await expect(stats).toBeVisible();
    await page.locator("#call-toggle-collapse").click();
    await expect(page.locator("#call-panel")).toHaveAttribute("data-view", "compact");
    await expect(page.locator("#call-panel .call-stage")).toBeHidden();
    await page.locator("#call-toggle-float").click();
    await expect(page.locator("#call-panel")).toHaveAttribute("data-view", "floating");
    await expect(page.locator("#call-panel")).toHaveCSS("position", "fixed");
    await page.locator("#call-toggle-float").click();
    await expect(page.locator("#call-panel")).toHaveAttribute("data-view", "docked");
    await page.locator("#call-toggle-expand").click();
    await expect(page.locator("#call-panel")).toHaveAttribute("data-view", "expanded");
    await page.keyboard.press("Escape");
    await expect(page.locator("#call-panel")).toHaveAttribute("data-view", "docked");
    // Muting and hanging up are heard: every tone is synthesised, so the oscillator frequencies show which one played.
    await page.evaluate(() => {
      // The test speaker id is not a real device; tones go to the default output instead.
      (AudioContext.prototype as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId = async () => {};
      const played: number[] = [];
      (window as unknown as { playedTones: number[] }).playedTones = played;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (this: OscillatorNode, ...args: Parameters<OscillatorNode["start"]>) {
        played.push(this.frequency.value);
        return start.apply(this, args);
      };
    });
    const playedTones = () => page.evaluate(() => (window as unknown as { playedTones: number[] }).playedTones);
    await page.locator("#call-toggle-mic").click();
    await expect(page.locator("#call-toggle-mic")).toHaveText("Mikrofon aktivieren");
    await expect.poll(playedTones).toContain(698);
    await page.locator("#call-toggle-mic").click();
    await expect(page.locator("#call-toggle-mic")).toHaveText("Mikrofon stumm");
    await expect.poll(playedTones).toContain(466);
    await page.locator("#call-toggle-mic").click();
    await expect(page.locator("#call-toggle-mic")).toHaveText("Mikrofon aktivieren");
    await expect.poll(() => encryptedSends.filter((s) => s.type === "m.room.encrypted").length).toBeGreaterThanOrEqual(2);
    await page.locator("#call-hangup").click();
    await expect(page.locator("#call-panel")).toBeHidden();
    // Cancelling a ringing call sounds like hanging up, once, and not like a busy line.
    await expect.poll(playedTones).toContain(392);
    expect((await playedTones()).filter((frequency) => frequency === 392)).toHaveLength(1);
    expect(await playedTones()).not.toContain(425);
    // The flap lives only as long as its call: the next call starts with it closed.
    await expect(stats).toBeHidden();
    await expect(page.locator("#call-stats .call-stats-peer")).toHaveCount(0);

    // 5. Microphone permission denied surfaces clear error state
    await page.evaluate(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => { throw new DOMException("Permission denied", "NotAllowedError"); },
        },
      });
    });
    if (await page.locator("#composer-expand").getAttribute("aria-expanded") !== "true") await page.locator("#composer-expand").click();
    await page.locator("#record-voice").click();
    await expect(page.locator("#send-status")).toContainText("Mikrofonzugriff verweigert");
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(profile, { force: true, recursive: true });
  }
});

test("voice waveforms resample, keep silence low in live mode and round-trip the Matrix format", () => {
  expect(normalizePeaks([], 4)).toEqual([0.18, 0.18, 0.18, 0.18]);
  expect(normalizePeaks([0, 0.5, 0.25, 1], 2)).toEqual([0.5, 1]);
  expect(normalizePeaks([0.01, 0.02], 2, false)).toEqual([0.08, 0.08]);
  const wire = toMatrixWaveform([0, 0.2, 0.4, 0.8, 0.4, 0.1], 6);
  expect(wire.every((value) => Number.isInteger(value) && value >= 0 && value <= 1024)).toBe(true);
  expect(Math.max(...wire)).toBe(1024);
  expect(fromMatrixWaveform(wire)!.at(3)).toBe(1);
  expect(fromMatrixWaveform([1, 2])).toBeUndefined();
  expect(fromMatrixWaveform(["x", null, -5, 5000])).toEqual([0, 0, 0, 1]);
  expect(formatVoiceTime(7.9)).toBe("0:07");
  expect(formatVoiceTime(754)).toBe("12:34");
});

test("playSound falls back to default output for call tones when setSinkId fails", async () => {
  const original = (globalThis as { AudioContext?: unknown }).AudioContext;
  const sinkCalls: string[] = [];
  let started = 0;
  class FakeAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    async setSinkId(id: string) {
      sinkCalls.push(id);
      if (id === "missing-device") throw new Error("NotFoundError");
    }
    async resume() {}
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelAndHoldAtTime() {} },
        connect() { return this; },
        disconnect() {},
      };
    }
    createOscillator() {
      return {
        type: "sine",
        frequency: { value: 0 },
        connect() { return this; },
        disconnect() {},
        start() { started++; },
        stop() {},
        onended: null,
      };
    }
  }
  (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  try {
    await expect(playSound("hangup", 1, "missing-device")).rejects.toThrow();
    expect(started).toBe(0);
    await playSound("hangup", 1, "missing-device", undefined, undefined, true);
    expect(sinkCalls).toEqual(["missing-device", "missing-device", ""]);
    expect(started).toBe(3);
  } finally {
    if (original === undefined) delete (globalThis as { AudioContext?: unknown }).AudioContext;
    else (globalThis as { AudioContext?: unknown }).AudioContext = original;
  }
});
