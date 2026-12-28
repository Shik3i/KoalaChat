import { _electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { answerConfirm } from "./helpers/confirm";
import { AuthType, createClient, MatrixError } from "matrix-js-sdk";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function login(page: Page, homeserver: string, account: string) {
  await expect(page.locator("#app")).toContainText("Homeserver");
  await page.getByLabel("Homeserver", { exact: true }).fill(homeserver);
  await page.getByLabel("Benutzername").fill(account);
  await page.getByLabel("Passwort").fill(account + "-koalachat-lab");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.locator("#sync")).toHaveText("Verbunden");
}

async function openDeviceSettings(page: Page) {
  await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
  await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
}

async function setUpIdentity(page: Page, account: string) {
  await openDeviceSettings(page);
  await page.getByRole("button", { name: "Geräteidentität einrichten", exact: true }).click();
  const identity = page.locator("#identity-status");
  const password = page.getByLabel("Passwort zur Einrichtung");
  await expect(identity).toHaveText(/^(Der Homeserver verlangt dein Passwort\.|Geräteidentität eingerichtet\.)/);
  if (await password.isVisible()) {
    await password.fill(account + "-koalachat-lab");
    await page.getByRole("button", { name: "Einrichtung bestätigen", exact: true }).click();
  }
  await expect(identity).toHaveText("Geräteidentität eingerichtet. Die Identitätsschlüssel sind auf diesem Gerät verfügbar.");
  await page.locator("#settings-close").click();
  await expect(page.locator("#trust-chip")).toHaveAttribute("data-trust", "verified");
}

test("desktop workspace, appearance, and encrypted Matrix workflows", async ({}, testInfo) => {
  test.setTimeout(240_000);
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const accounts = { alice: "alice-" + suffix, bob: "bob-" + suffix, charlie: "charlie-" + suffix };
  const aliceId = `@${accounts.alice}:koalachat.test`;
  const bobId = `@${accounts.bob}:koalachat.test`;
  const charlieId = `@${accounts.charlie}:koalachat.test`;
  execFileSync("docker", ["compose", "run", "--rm", "accounts", ...Object.values(accounts)], { timeout: 45_000 });
  const directory = await mkdtemp(join(tmpdir(), "koalachat-test-"));
  const opened = new Set<ElectronApplication>();
  let aliceAuthorization = "";
  let secondDeviceAuthorization = "";
  let aliceLogins = 0;
  let pausePeerRecovery: { entered(): void; resume: Promise<void> } | undefined;
  let failBackupSecret = false;
  let backupCreates = 0;
  let bobAuthorization = "";
  let charlieAuthorization = "";
  let browserLogouts = 0;
  let directCreates = 0;
  let parallelDirectCreates: string[] | undefined;
  let releaseDirectCreate: (() => void) | undefined;
  let dropSendResponse = true;
  let failUpload = true;
  let suspendUpload: { entered(): void; resume: Promise<void> } | undefined;
  let lostResponse = false;
  let suppressOwnEcho = true;
  let failedUpload = false;
  let uploadInspected = false;
  let shortInitialSync = false;
  let shortenedSyncs = 0;
  let historyRequests = 0;
  let privateReceipts = 0;
  let readWrites = 0;
  const keyRecipients = new Set<string>();
  const unreadWrites: unknown[] = [];
  const readPositions: unknown[] = [];
  let directoryRequests = 0;
  const replyTargets: string[] = [];
  const replyText = "Antwort bleibt verschlüsselt 🐨";
  const editedText = "Bearbeitete verschlüsselte Antwort 🐨";
  const editTargets: string[] = [];
  let editedReplyId: string | null;
  const redactionPaths: string[] = [];
  let failRedaction = true;
  const inSessionSends: string[] = [];
  let checkInSessionRetry = false;
  const retriedText = "Einmal sichtbar nach direkter Wiederholung";
  const caption = "Der vollständige Text steht im Anhang.";
  const binary = Buffer.from([23, 10, 0, 255, 19, 32, 65, 80, 99]);
  let image: Buffer | undefined;
  let mediaUploads = 0;
  let previewId: string | undefined;
  let damagePreview = false;
  let transportWrites = 0;
  let disconnected = false;
  let offlineRequests = 0;
  let offlineSends = 0;
  let original: string | undefined;
  const marker = "Koala-" + crypto.randomUUID();
  const transactions: string[] = [];
  const relayErrors: unknown[] = [];
  const relay = createServer(async (request, response) => {
    const aborter = new AbortController();
    response.on("close", () => aborter.abort());
    try {
      const target = "http://127.0.0.1:8008";
      const url = new URL(request.url!, target);
      if (url.origin !== target) {
        response.writeHead(400).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      if (request.method === "PUT" && url.pathname.includes("/account_data/m.secret_storage.key.") &&
          request.headers.authorization === secondDeviceAuthorization && pausePeerRecovery) {
        pausePeerRecovery.entered();
        await pausePeerRecovery.resume;
      }
      if (request.method === "POST" && url.pathname.endsWith("/room_keys/version")) backupCreates++;
      if (failBackupSecret && request.method === "PUT" && url.pathname.endsWith("/account_data/m.megolm_backup.v1")) {
        failBackupSecret = false;
        response.writeHead(403, { "content-type": "application/json", "access-control-allow-origin": "*" })
          .end(JSON.stringify({ errcode: "M_FORBIDDEN", error: "Injected backup secret publication failure" }));
        return;
      }
      if (request.method === "POST" && url.pathname.endsWith("/logout") && request.headers.authorization === bobAuthorization) {
        browserLogouts++;
      }
      if (request.method === "POST" && url.pathname.endsWith("/createRoom")) {
        const payload = JSON.parse(body.toString());
        if (payload.is_direct && payload.invite?.some((id: string) => id === bobId || id === aliceId)) {
          directCreates++;
          if (directCreates === 1) aliceAuthorization = request.headers.authorization ?? "";
        }
        if (parallelDirectCreates && payload.is_direct) {
          parallelDirectCreates.push(...payload.invite);
          if (releaseDirectCreate) releaseDirectCreate();
          else await new Promise<void>((resolve) => {
            const timeout = setTimeout(resolve, 5000);
            releaseDirectCreate = () => { clearTimeout(timeout); resolve(); };
          });
        }
      }
      const send = request.method === "PUT" && url.pathname.includes("/send/");
      if (request.headers.authorization === aliceAuthorization && request.method === "PUT" &&
          url.pathname.includes("/sendToDevice/m.room.encrypted/")) {
        const { messages } = JSON.parse(body.toString());
        for (const devices of Object.values(messages)) {
          for (const device of Object.keys(devices as object)) keyRecipients.add(device);
        }
      }
      const upload = request.method === "POST" && /\/_matrix\/media\/[^/]+\/upload$/.test(url.pathname);
      if (upload && suspendUpload) {
        suspendUpload.entered();
        await suspendUpload.resume;
        if (aborter.signal.aborted) return;
      }
      if (send || upload) transportWrites++;
      if (disconnected) {
        offlineRequests++;
        if (send || upload) offlineSends++;
        response.writeHead(503, {
          "content-type": "application/json", "access-control-allow-origin": "*",
        }).end(JSON.stringify({ errcode: "M_UNKNOWN", error: "Injected network outage" }));
        return;
      }
      const previewUpload = upload && Boolean(image) && [1, 3, 5].includes(mediaUploads);
      const secondImagePreview = previewUpload && mediaUploads === 3;
      const redact = request.method === "PUT" && url.pathname.includes("/redact/");
      if (redact) {
        redactionPaths.push(url.pathname);
        expect(JSON.parse(body.toString())).toEqual({});
        if (failRedaction) {
          response.writeHead(403, {
            "content-type": "application/json", "access-control-allow-origin": "*",
          }).end(JSON.stringify({ errcode: "M_FORBIDDEN", error: "Injected redaction fault" }));
          return;
        }
      }
      if (shortInitialSync && request.method === "GET" && url.pathname.endsWith("/sync")) {
        const inlineFilter = url.searchParams.get("filter");
        if (inlineFilter?.startsWith("{")) {
          const filter = JSON.parse(inlineFilter);
          filter.room.timeline.limit = 1;
          url.searchParams.set("filter", JSON.stringify(filter));
          shortenedSyncs++;
        }
      }
      if (request.method === "GET" && url.pathname.endsWith("/messages")) historyRequests++;
      if (request.method === "POST" && url.pathname.includes("/receipt/m.read.private/")) privateReceipts++;
      if (request.method === "POST" && /\/receipt\/|\/read_markers$/u.test(url.pathname)) readWrites++;
      if (request.method === "POST" && url.pathname.endsWith("/read_markers")) {
        readPositions.push(JSON.parse(body.toString()));
      }
      if (request.method === "PUT" && url.pathname.endsWith("/account_data/m.marked_unread")) {
        unreadWrites.push(JSON.parse(body.toString()));
      }
      if (request.method === "POST" && url.pathname.endsWith("/user_directory/search")) directoryRequests++;
      if (send) {
        expect(url.pathname).toContain("/send/m.room.encrypted/");
        expect(body.includes(marker)).toBe(false);
        expect(body.includes(caption)).toBe(false);
        const wire = JSON.parse(body.toString());
        const relation = wire["m.relates_to"];
        if (relation?.["m.in_reply_to"]) {
          replyTargets.push(relation["m.in_reply_to"].event_id);
          expect(body.includes(replyText)).toBe(false);
        }
        if (relation?.rel_type === "m.replace") {
          editTargets.push(relation.event_id);
          expect(body.includes(editedText)).toBe(false);
          expect(wire["m.new_content"]).toBeUndefined();
        }
        if (checkInSessionRetry) {
          inSessionSends.push(url.pathname);
          expect(body.includes(retriedText)).toBe(false);
          if (inSessionSends.length === 1) {
            response.writeHead(403, {
              "content-type": "application/json", "access-control-allow-origin": "*",
            }).end(JSON.stringify({ errcode: "M_FORBIDDEN", error: "Injected same-session send fault" }));
            return;
          }
        }
        if (!original) transactions.push(url.pathname);
        if (dropSendResponse && lostResponse) {
          response.destroy();
          return;
        }
      }
      if (upload && image) {
        const expected = mediaUploads === 4 ? binary : image;
        if (previewUpload) {
          expect(body.length).toBeGreaterThan(10);
          expect(body.subarray(0, 8).equals(image.subarray(0, 8))).toBe(false);
        } else {
          expect(body.length).toBe(expected.length);
          expect(body.equals(expected)).toBe(false);
        }
        expect(request.headers["content-type"]).toBe("application/octet-stream");
        expect(url.searchParams.has("filename")).toBe(false);
        mediaUploads++;
        if (mediaUploads === 2) {
          response.writeHead(403, {
            "content-type": "application/json", "access-control-allow-origin": "*",
          }).end(JSON.stringify({ errcode: "M_FORBIDDEN", error: "Injected first thumbnail upload fault" }));
          return;
        }
      } else if (upload && original) {
        expect(body.length).toBe(Buffer.byteLength(original));
        expect(body.equals(Buffer.from(original))).toBe(false);
        expect(request.headers["content-type"]).toBe("application/octet-stream");
        expect(url.searchParams.has("filename")).toBe(false);
        if (failUpload) {
          failedUpload = true;
          response.writeHead(500, {
            "content-type": "application/json", "access-control-allow-origin": "*",
          }).end(JSON.stringify({ errcode: "M_UNKNOWN", error: "Injected upload fault" }));
          return;
        }
        uploadInspected = true;
      }
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (typeof value === "string" && !["host", "connection", "content-length", "accept-encoding"].includes(key)) {
          headers.set(key, value);
        }
      }
      const upstream = await fetch(url, {
        method: request.method, headers, body: body.length ? new Uint8Array(body) : undefined,
        redirect: "manual", signal: aborter.signal,
      });
      if (send && dropSendResponse) {
        expect(upstream.ok).toBe(true);
        lostResponse = true;
        response.destroy();
        return;
      }
      let output = Buffer.from(await upstream.arrayBuffer());
      const damagedDownload = damagePreview && output.length && request.method === "GET" &&
        url.pathname.endsWith("/download/koalachat.test/" + previewId);
      if (damagedDownload) output[0] ^= 1;
      if (request.method === "POST" && url.pathname.endsWith("/login") && upstream.ok) {
        const result = JSON.parse(output.toString());
        if (result.user_id === bobId) bobAuthorization = "Bearer " + result.access_token;
        if (result.user_id === charlieId) charlieAuthorization = "Bearer " + result.access_token;
        if (result.user_id === aliceId && ++aliceLogins === 2) secondDeviceAuthorization = "Bearer " + result.access_token;
      }
      if (secondImagePreview && upstream.ok) previewId = JSON.parse(output.toString()).content_uri.split("/").at(-1);
      const failedTransaction = transactions[0]?.split("/").at(-1);
      if (suppressOwnEcho && failedTransaction && request.method === "GET" &&
          url.pathname.endsWith("/sync") && upstream.ok && output.length) {
        // The recipient still sees the event, but Alice learns of acceptance only through the retry.
        const sync = JSON.parse(output.toString());
        for (const room of Object.values(sync.rooms?.join ?? {}) as Array<{
          timeline?: { events?: Array<{ unsigned?: { transaction_id?: string } }> };
        }>) {
          if (room.timeline?.events) {
            room.timeline.events = room.timeline.events.filter((event) => event.unsigned?.transaction_id !== failedTransaction);
          }
        }
        output = Buffer.from(JSON.stringify(sync));
      }
      upstream.headers.forEach((value, key) => {
        if (!["connection", "content-length", "content-encoding", "transfer-encoding"].includes(key)) {
          response.setHeader(key, value);
        }
      });
      if (damagedDownload) response.setHeader("cache-control", "no-store");
      response.writeHead(upstream.status).end(output);
    } catch (error) {
      if (!aborter.signal.aborted) relayErrors.push(error);
      response.destroy();
    }
  });
  const close = async (running: ElectronApplication) => {
    await running.close();
    opened.delete(running);
  };
  async function launch(device: string) {
    const running = await _electron.launch({
      args: ["."],
      env: { ...process.env, KOALA_LAB_PROFILE: join(directory, device) },
    });
    opened.add(running);
    const page = await running.firstWindow();
    if (process.platform === "linux") {
      const storage = await running.evaluate(({ safeStorage }) => ({
        available: safeStorage.isEncryptionAvailable(),
        backend: safeStorage.getSelectedStorageBackend(),
      }));
      expect(storage).toEqual({ available: true, backend: "gnome_libsecret" });
    }
    return { running, page };
  }
  try {
    await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
    const address = relay.address();
    if (!address || typeof address === "string") throw new Error("Lab relay did not bind");
    const homeserver = `http://127.0.0.1:${address.port}`;
    let alice = await launch("alice-1");
    let bob = await launch("bob");
    const aliceSecondDevice = await launch("alice-2");
    await login(alice.page, homeserver, accounts.alice);
    await login(bob.page, homeserver, accounts.bob);
    await login(aliceSecondDevice.page, homeserver, accounts.alice);
    await expect(aliceSecondDevice.page.locator("#trust-chip")).toHaveAttribute("data-trust", "unverified");
    await expect(aliceSecondDevice.page.locator("#trust-chip")).toContainText("Gerät nicht bestätigt");
    await test.step("Preview, validate and save an appearance profile", async () => {
      const page = alice.page;
      const settings = page.getByRole("dialog", { name: "Einstellungen" });
      const openSettings = page.getByRole("button", { name: "Einstellungen", exact: true });
      const root = page.locator("html");
      await openSettings.click();
      await settings.getByLabel("Farbschema").selectOption("light");
      await expect(root).toHaveAttribute("data-mode", "light");
      await expect(root).toHaveCSS("color-scheme", "light");
      // Settings apply immediately; switching back is the way to undo.
      await settings.getByLabel("Farbschema").selectOption("dark");
      await expect(root).toHaveAttribute("data-mode", "dark");
      await settings.locator("#settings-close").click();
      await openSettings.click();
      await settings.getByRole("button", { name: "Darstellung", exact: true }).click();
      const file = settings.locator("#profile-import");
      const importProfile = (value: object) => file.setInputFiles({
        name: "appearance.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)),
      });
      await importProfile({ format: "koalachat.appearance", version: 2 });
      await expect(settings.getByRole("status")).toContainText("kein gültiges KoalaChat-Profil");
      const profile = {
        format: "koalachat.appearance", version: 1,
        appearance: { mode: "dark", accent: "mint", density: "compact", text: "large", bubbles: "square",
          font: "serif", width: "wide" },
      };
      await importProfile(profile);
      await expect(settings.getByLabel("Akzentfarbe")).toHaveValue("mint");
      await expect(root).toHaveAttribute("data-density", "compact");
      await settings.getByRole("button", { name: "Darstellung", exact: true }).click();
      const exported = join(directory, "appearance-export.json");
      await alice.running.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, exported);
      await settings.locator('[data-settings-page="data"]').click();
      await settings.getByRole("button", { name: "Exportieren", exact: true }).click();
      await expect.poll(async () => {
        const contents = await readFile(exported, "utf8").catch(() => "");
        return contents ? JSON.parse(contents) : null;
      }).toEqual(profile);
      await settings.getByRole("button", { name: "Konten", exact: true }).click();
      await expect(settings.locator("#settings-user")).toHaveText(aliceId);
      await settings.locator("#settings-close").click();
      await expect(settings).toBeHidden();
      await expect(root).toHaveAttribute("data-accent", "mint");
    });
    await test.step("List and rename a Matrix device from another session", async () => {
      const panel = async (page: Page) => {
        await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
        await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
      };
      const device = (page: Page, id: string | null) => page.locator(`#device-list [data-device-id="${id}"]`);
      const first = await alice.page.locator("#settings-device").textContent();
      const second = await aliceSecondDevice.page.locator("#settings-device").textContent();
      expect(first).toBeTruthy();
      expect(second).toBeTruthy();
      expect(first).not.toBe(second);
      await panel(alice.page);
      await expect(device(alice.page, first)).toContainText("Dieses Gerät");
      const other = device(alice.page, second);
      await expect(other).toContainText("Weitere Sitzung");
      await other.getByRole("textbox", { name: "Gerätename" }).fill("Alice Zweitgerät");
      await other.getByRole("button", { name: "Name speichern" }).click();
      await expect(alice.page.locator("#device-status")).toHaveText("Gerätename gespeichert.");
      await alice.page.locator("#settings-close").click();
      await panel(aliceSecondDevice.page);
      await expect(device(aliceSecondDevice.page, second)).toContainText("Dieses Gerät");
      await expect(device(aliceSecondDevice.page, second).getByRole("textbox", { name: "Gerätename" })).toHaveValue("Alice Zweitgerät");
      await aliceSecondDevice.page.locator("#settings-close").click();
    });
    await setUpIdentity(alice.page, accounts.alice);
    await setUpIdentity(bob.page, accounts.bob);
    await alice.page.locator("#compose-room").click();
    await alice.page.locator("#invitee").fill(bobId);
    await alice.page.getByRole("button", { name: "Chat öffnen", exact: true }).click();
    await expect(alice.page.locator("#encryption")).toHaveText("Ende-zu-Ende-verschlüsselt");
    const id = await alice.page.locator('#rooms [aria-current="true"]').getAttribute("data-room-id");
    await bob.page.getByRole("button", { name: "Einladungen", exact: true }).click();
    await expect(bob.page.locator("#rooms .entry").first()).toBeVisible();
    await expect(bob.page.getByRole("region", { name: "Unterhaltungen", exact: true })).toHaveCount(0);
    await bob.page.locator("#compose-room").click();
    await bob.page.locator("#invitee").fill(aliceId);
    await bob.page.getByRole("button", { name: "Chat öffnen", exact: true }).click();
    await bob.page.getByRole("button", { name: "Beitreten", exact: true }).click();
    expect(directCreates).toBe(1);
    await expect(bob.page.locator("#encryption")).toHaveText("Ende-zu-Ende-verschlüsselt");
    await bob.page.getByRole("button", { name: "Alle", exact: true }).click();

    await test.step("A manual unread marker syncs across devices and clears when opening the room", async () => {
      const roomRow = (page: Page) => page.locator(`#rooms [data-room-id="${id}"]`);
      const marker = (page: Page) => roomRow(page).getByRole("img", { name: "Als ungelesen markiert" });
      const readsBefore = readWrites;
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByRole("button", { name: "Als ungelesen markieren", exact: true }).click();
      await expect(marker(alice.page)).toBeVisible();
      await expect(marker(aliceSecondDevice.page)).toBeVisible();
      await expect(marker(bob.page)).toHaveCount(0);
      await aliceSecondDevice.page.getByRole("button", { name: "Ungelesen", exact: true }).click();
      await roomRow(aliceSecondDevice.page).click();
      await expect(roomRow(aliceSecondDevice.page)).toHaveCount(0);
      await expect(marker(alice.page)).toHaveCount(0);
      expect(unreadWrites).toEqual([{ unread: true }, { unread: false }]);
      expect(readWrites).toBe(readsBefore);
      await alice.page.locator("#draft").click();
    });

    const markdown = "**" + marker + "**\n\n" + "Lange verschlüsselte Nachricht.\n".repeat(310) +
      "\n```js\nconst k = 1;\n```";
    await alice.page.locator("#draft").fill(markdown);
    await alice.page.getByRole("button", { name: "Senden", exact: true }).click();
    await expect(alice.page.locator("#send-status")).toContainText("Fehlgeschlagen", { timeout: 45_000 });
    expect(lostResponse).toBe(true);
    const rendered = bob.page.locator("#timeline article").filter({ hasText: marker });
    await expect(rendered).toHaveCount(1);
    const withheldId = await rendered.getAttribute("data-event-id");
    expect(withheldId).toBeTruthy();
    const withheld = aliceSecondDevice.page.locator(`#timeline article[data-event-id="${withheldId}"]`);
    await expect(withheld.locator(".message-body")).toHaveText(/^(Dieses Gerät muss verifiziert werden|Nicht entschlüsselt)/);
    await expect(withheld).not.toContainText(marker);
    const unsignedDevice = await aliceSecondDevice.page.locator("#settings-device").textContent();
    expect(unsignedDevice).toBeTruthy();
    expect(keyRecipients.has(unsignedDevice!)).toBe(false);
    await expect(rendered.locator("strong").last()).toHaveText(marker);
    await expect(rendered.locator("code")).toContainText("const k = 1;");
    await close(alice.running);
    dropSendResponse = false;
    alice = await launch("alice-1");
    await expect(alice.page.locator("#draft")).toHaveValue(markdown);
    await expect(alice.page.locator("html")).toHaveAttribute("data-accent", "mint");
    await expect(alice.page.locator("html")).toHaveAttribute("data-text", "large");
    const attemptsBeforeRetry = transactions.length;
    await alice.page.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(alice.page.locator("#draft")).toHaveValue("");
    await expect(alice.page.locator("#send-status")).toHaveText("");
    expect(transactions.length).toBeGreaterThan(attemptsBeforeRetry);
    expect(new Set(transactions).size).toBe(1);
    suppressOwnEcho = false;
    await expect(rendered).toHaveCount(1);

    original = "**Übergröße 🐨**\n\n```txt\n" + "    ÄÖÜ – 🦘\n".repeat(3800) + "```\n";
    const oversizedDraft = alice.page.locator("#draft");
    await expect(oversizedDraft).toBeEditable();
    // Keep the full payload while bypassing Electron's synthetic text insertion for a multi-kilobyte paste.
    await oversizedDraft.evaluate((textarea: HTMLTextAreaElement, value) => {
      textarea.value = value;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }, original);
    await expect(oversizedDraft).toHaveValue(original);
    await alice.page.getByRole("button", { name: "Senden", exact: true }).click();
    await alice.page.getByLabel("Begleittext zur Textdatei (optional)").fill(caption);
    await alice.page.getByRole("button", { name: "Als Textdatei senden" }).click();
    await expect(alice.page.locator("#send-status")).toContainText("Fehlgeschlagen");
    expect(failedUpload).toBe(true);
    await close(alice.running);
    failUpload = false;
    alice = await launch("alice-1");
    await expect(alice.page.locator("#draft")).toHaveValue(original);
    await expect(alice.page.getByLabel("Begleittext zur Textdatei (optional)")).toHaveValue(caption);
    await alice.page.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(alice.page.locator("#draft")).toHaveValue("");
    await expect(alice.page.locator("#send-status")).toHaveText("");
    expect(uploadInspected).toBe(true);
    const attachment = bob.page.getByRole("button", { name: "Öffnen: Nachricht.txt" });
    await expect(attachment).toHaveCount(1);
    await expect(bob.page.locator("#timeline article").filter({ has: attachment }).locator(".message-body")).toHaveText(caption);
    await attachment.click();
    await expect(bob.page.locator("#attachment-status")).toBeEmpty();
    const actual = await bob.page.locator("#attachment-text").textContent();
    expect(Buffer.from(actual ?? "").equals(Buffer.from(original))).toBe(true);
    const saved = join(directory, "Nachricht.txt");
    await bob.running.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, saved);
    await bob.page.getByRole("button", { name: "Herunterladen" }).click();
    await expect.poll(async () => {
      const contents = await readFile(saved).catch(() => null);
      return contents?.equals(Buffer.from(original!)) ?? false;
    }).toBe(true);
    await expect(attachment).toHaveCount(1);
    await bob.page.getByRole("button", { name: "Schließen" }).click();
    await test.step("Persist an encrypted reply and link it to the original event", async () => {
      const quote = bob.page.locator("#timeline article").filter({ hasText: marker });
      const event = await quote.getAttribute("data-event-id");
      await bob.page.locator("#draft").fill(replyText);
      await quote.getByRole("button", { name: "Antworten", exact: true }).click();
      await expect(bob.page.locator("#composer-relation")).toContainText(marker);
      await bob.page.getByRole("button", { name: "Antwortbezug entfernen" }).click();
      await expect(bob.page.locator("#composer-relation")).toBeHidden();
      await expect(bob.page.locator("#draft")).toHaveValue(replyText);
      await quote.getByRole("button", { name: "Antworten", exact: true }).click();
      await close(bob.running);
      bob = await launch("bob");
      await expect(bob.page.locator("#composer-relation")).toContainText(marker);
      await expect(bob.page.locator("#draft")).toHaveValue(replyText);
      await bob.page.getByRole("button", { name: "Senden", exact: true }).click();
      await expect(bob.page.locator("#composer-relation")).toBeHidden();
      const reply = alice.page.locator("#timeline article").filter({ hasText: replyText });
      await expect(reply).toHaveCount(1);
      await expect(reply.locator(".reply-quote")).toContainText(marker);
      expect(replyTargets).toEqual([event]);
      await reply.locator(".reply-quote").click();
      await expect(alice.page.locator(`#timeline [data-event-id="${event}"]`)).toBeFocused();
    });
    await test.step("Edit the original encrypted reply while preserving the regular draft", async () => {
      const before = bob.page.locator("#timeline article[data-event-id]").filter({ hasText: replyText });
      editedReplyId = await before.getAttribute("data-event-id");
      const mine = bob.page.locator(`#timeline [data-event-id="${editedReplyId}"]`);
      const theirs = alice.page.locator(`#timeline [data-event-id="${editedReplyId}"]`);
      await expect(theirs.getByRole("button", { name: "Bearbeiten", exact: true })).toHaveCount(0);
      const unsent = "Dieser Entwurf bleibt";
      await bob.page.locator("#draft").fill(unsent);
      await mine.getByRole("button", { name: "Bearbeiten", exact: true }).click();
      await expect(bob.page.locator("#draft")).toHaveValue(replyText);
      await bob.page.locator("#draft").fill("Nicht gesendete Änderung");
      await bob.page.getByRole("button", { name: "Bearbeitung abbrechen" }).click();
      await expect(bob.page.locator("#draft")).toHaveValue(unsent);
      await mine.getByRole("button", { name: "Bearbeiten", exact: true }).click();
      await bob.page.locator("#draft").fill("**" + editedText + "**");
      await bob.page.getByRole("button", { name: "Änderung speichern" }).click();
      await expect(bob.page.locator("#draft")).toHaveValue(unsent);
      await expect(theirs.locator(".message-body strong")).toHaveText(editedText);
      await expect(theirs.locator(".message-edited")).toHaveText("Bearbeitet");
      await expect(theirs.locator(".reply-quote")).toContainText(marker);
      await expect(alice.page.locator("#timeline article").filter({ hasText: editedText })).toHaveCount(1);
      expect(editTargets).toEqual([editedReplyId]);
    });

    const charlie = await launch("charlie");
    await test.step("Charlie joins a private encrypted group and confirms receipt of a new message", async () => {
      await login(charlie.page, homeserver, accounts.charlie);
      await setUpIdentity(charlie.page, accounts.charlie);
      // This step checks the explicit receipt actions, independently of window focus.
      for (const page of [bob.page, charlie.page]) {
        await openDeviceSettings(page);
        await page.locator("#pref-read-on-open").selectOption("manual");
        await page.locator("#settings-close").click();
      }
      await alice.page.locator("#compose-room").click();
      await alice.page.getByRole("button", { name: "Neue Gruppe", exact: true }).click();
      const groupName = "Projekt Koala " + marker.slice(-6);
      await alice.page.getByLabel("Gruppenname").fill(groupName);
      await alice.page.getByLabel("Matrix-IDs, durch Komma getrennt").fill(bobId);
      await alice.page.getByRole("button", { name: "Gruppe erstellen" }).click();
      await expect(alice.page.locator("#room-title")).toHaveText(groupName);
      const group = await alice.page.locator('#rooms [aria-current="true"]').getAttribute("data-room-id");
      const invitation = `#rooms [data-room-id="${group}"]`;
      const nav = alice.page.getByRole("navigation", { name: "Chatnavigation" });
      await nav.getByRole("button", { name: "Gruppen" }).click();
      await expect(alice.page.locator(invitation)).toBeVisible();
      await expect(alice.page.locator(`#rooms [data-room-id="${id}"]`)).toHaveCount(0);
      await nav.getByRole("button", { name: "Direkt", exact: true }).click();
      await alice.page.locator('#chip-subviews [data-subview="contacts"]').click();
      await alice.page.locator(`#contact-list [data-contact-id="${bobId}"]`).click();
      await expect(alice.page.locator("#room-members")).toHaveText("Direktchat");
      await alice.page.getByRole("searchbox").fill(accounts.bob);
      await alice.page.getByRole("button", { name: "Suchen", exact: true }).click();
      await expect(alice.page.locator("#rooms-label")).toHaveText("Kontakte und Suchtreffer");
      expect(directoryRequests).toBe(1);
      await nav.getByRole("button", { name: "Alle", exact: true }).click();
      await alice.page.locator(invitation).click();
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByRole("button", { name: "Zu Favoriten hinzufügen", exact: true }).click();
      await expect(alice.page.getByRole("region", { name: "Favoriten", exact: true }).locator(`[data-room-id="${group}"]`)).toBeVisible();
      const join = async (page: Page) => {
        await page.locator(invitation).click();
        await page.getByRole("button", { name: "Beitreten", exact: true }).click();
        await expect(page.locator("#encryption")).toHaveText("Ende-zu-Ende-verschlüsselt");
      };
      const send = async (page: Page, text: string) => {
        await page.locator("#draft").fill(text);
        await page.getByRole("button", { name: "Senden", exact: true }).click();
        await expect(page.locator("#draft")).toHaveValue("");
        await expect(page.locator("#send-status")).toHaveText("");
      };
      await join(bob.page);
      const beforeJoin = "Nur nach Bobs Beitritt";
      await send(alice.page, beforeJoin);
      await expect(bob.page.locator(".message-body").getByText(beforeJoin, { exact: true })).toBeVisible();
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByText("Person hinzufügen", { exact: true }).click();
      await alice.page.locator("#invite-member-form").getByLabel("Matrix-ID", { exact: true }).fill(charlieId);
      await alice.page.getByRole("button", { name: "Einladung senden", exact: true }).click();
      await expect(alice.page.locator("#send-status")).toHaveText("Einladung gesendet.");
      await alice.page.locator("#draft").click();
      await join(charlie.page);
      const groupMessage = "Verschlüsselte Nachricht an Bob und Charlie";
      await send(alice.page, groupMessage);
      for (const page of [bob.page, charlie.page]) {
        await expect(page.locator(".message-body").getByText(groupMessage, { exact: true })).toBeVisible();
      }
      await expect(charlie.page.locator("#timeline").getByText(beforeJoin, { exact: true })).toHaveCount(0);
      const message = alice.page.locator("#timeline article").filter({ hasText: groupMessage });
      await charlie.page.getByLabel("Raumaktionen", { exact: true }).click();
      await charlie.page.getByRole("button", { name: "Privat als gelesen markieren" }).click();
      await expect(charlie.page.locator("#send-status")).toHaveText("Privat als gelesen markiert.");
      expect(privateReceipts).toBe(1);
      await bob.page.getByLabel("Raumaktionen", { exact: true }).click();
      const groupEvent = await message.getAttribute("data-event-id");
      const position = (page: Page) => page.locator(`#timeline article[data-event-id="${groupEvent}"] + .read-position`);
      await bob.page.getByRole("button", { name: "Leseposition am Verlaufsende speichern", exact: true }).click();
      await expect(position(bob.page)).toHaveText("Gespeicherte Leseposition");
      expect(readPositions).toEqual([{ "m.fully_read": groupEvent }]);
      await expect(message.locator(".read-receipt")).toHaveCount(0);
      await expect(position(alice.page)).toHaveCount(0);
      await bob.page.getByRole("button", { name: "Öffentlich als gelesen markieren" }).click();
      await expect(message.locator(".read-receipt")).toHaveAttribute("aria-label", "Gelesen von " + bobId);
      await charlie.page.getByRole("button", { name: "Öffentlich als gelesen markieren" }).click();
      await expect(message.locator(".read-receipt")).toHaveAttribute("aria-label", `Gelesen von ${bobId}, ${charlieId}`);
      const latest = "Verschlüsselte Antwort von Charlie";
      await send(charlie.page, latest);
      for (const page of [alice.page, bob.page]) {
        await expect(page.locator(".message-body").getByText(latest, { exact: true })).toBeVisible();
      }
      await close(bob.running);
      shortInitialSync = true;
      bob = await launch("bob");
      await expect(bob.page.locator("#sync")).toHaveText("Verbunden");
      await expect(bob.page.locator(".message-body").getByText(latest, { exact: true })).toBeVisible();
      expect(shortenedSyncs).toBe(1);
      const older = bob.page.locator(".message-body").getByText(beforeJoin, { exact: true });
      await expect(older).toHaveCount(0);
      await bob.page.getByRole("button", { name: "Ältere Nachrichten laden" }).click();
      await expect(older).toBeVisible();
      await expect(position(bob.page)).toHaveText("Gespeicherte Leseposition");
      expect(historyRequests).toBeGreaterThan(0);
      await bob.page.locator(`#rooms [data-room-id="${id}"]`).click();
      const edited = bob.page.locator(`#timeline [data-event-id="${editedReplyId}"]`);
      if (!(await edited.count())) await bob.page.getByRole("button", { name: "Ältere Nachrichten laden" }).click();
      await expect.poll(() => bob.page.locator("#timeline article").evaluateAll((rows) =>
        rows.map((row) => (row as HTMLElement).dataset.eventId),
      )).toContain(editedReplyId);
      await expect(edited.locator(".message-body")).toHaveText(editedText);
      await expect(bob.page.locator("#draft")).toHaveValue("Dieser Entwurf bleibt");

      const window = await alice.running.browserWindow(alice.page);
      await window.evaluate((browser) => browser.setSize(760, 560));
      await expect.poll(() => alice.page.evaluate(() => {
        const root = document.documentElement;
        return innerWidth <= 760 && root.scrollWidth <= root.clientWidth;
      })).toBe(true);
      const modifier = process.platform === "darwin" ? "Meta" : "Control";
      await alice.page.keyboard.press(modifier + "+k");
      await expect(alice.page.getByRole("searchbox")).toBeFocused();
      await alice.page.keyboard.press(modifier + "+,");
      const dialog = alice.page.getByRole("dialog", { name: "Einstellungen" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Standard wiederherstellen" }).click();
      await expect(alice.page.locator("html")).toHaveAttribute("data-accent", "violet");
      await dialog.locator("#settings-close").click();
      await expect(dialog).toBeHidden();
      await window.evaluate((browser) => browser.setSize(1120, 760));
      if (process.env.KOALA_VISUAL_CHECK) {
        await alice.page.screenshot({ path: testInfo.outputPath("workspace.png") });
        await alice.page.getByRole("button", { name: "Einstellungen", exact: true }).click();
        await expect(dialog).toHaveCSS("opacity", "1");
        await alice.page.screenshot({ path: testInfo.outputPath("settings.png") });
        await alice.page.locator("#settings-close").click();
      }
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByRole("button", { name: "Aus Favoriten entfernen", exact: true }).click();
      await expect(alice.page.getByRole("region", { name: "Favoriten", exact: true }).locator(`[data-room-id="${group}"]`)).toHaveCount(0);
      await charlie.page.getByLabel("Raumaktionen", { exact: true }).click();
      await charlie.page.getByRole("button", { name: "Raum verlassen", exact: true }).click();
      await answerConfirm(charlie.page, true);
      await expect(charlie.page.locator(invitation)).toHaveCount(0);
      await alice.page.locator("#compose-room").click();
      await alice.page.locator("#invitee").fill(charlieId);
      await alice.page.getByRole("button", { name: "Chat öffnen", exact: true }).click();
      await expect(alice.page.locator("#send-status")).toHaveText("Einladung gesendet.");
      const rejected = await alice.page.locator('#rooms [aria-current="true"]').getAttribute("data-room-id");
      const pendingInvitation = charlie.page.locator(`#rooms [data-room-id="${rejected}"]`);
      await pendingInvitation.click();
      await charlie.page.getByLabel("Raumaktionen", { exact: true }).click();
      await charlie.page.getByRole("button", { name: "Einladung ablehnen", exact: true }).click();
      await expect(pendingInvitation).toHaveCount(0);
    });
    await test.step("Confirm removal of an own message and reuse its transaction after failure", async () => {
      await alice.page.locator(`#rooms [data-room-id="${id}"]`).click();
      const fromBob = bob.page.locator(`#timeline [data-event-id="${editedReplyId}"]`);
      const forAlice = alice.page.locator(`#timeline [data-event-id="${editedReplyId}"]`);
      await expect(forAlice.getByRole("button", { name: "Entfernen", exact: true })).toHaveCount(0);
      const remove = fromBob.getByRole("button", { name: "Entfernen", exact: true });
      await remove.click();
      await answerConfirm(bob.page, false);
      await expect(fromBob).toBeVisible();
      expect(redactionPaths).toHaveLength(0);
      await remove.click();
      await answerConfirm(bob.page, true);
      await expect(bob.page.locator("#send-status")).toContainText("Entfernen konnte nicht bestätigt werden.");
      await expect(fromBob).toBeVisible();
      await expect(forAlice).toBeVisible();
      failRedaction = false;
      await remove.click();
      await answerConfirm(bob.page, true);
      await expect(bob.page.locator("#send-status")).toHaveText("Nachricht entfernt.");
      await expect(fromBob).toHaveCount(0);
      await expect(forAlice).toHaveCount(0);
      expect(redactionPaths).toHaveLength(2);
      expect(new Set(redactionPaths).size).toBe(1);
      expect(decodeURIComponent(redactionPaths[0])).toContain("/redact/" + editedReplyId + "/");
    });
    await test.step("Retry a failed send without restarting or changing its Matrix transaction", async () => {
      checkInSessionRetry = true;
      await bob.page.locator("#draft").fill(retriedText);
      await bob.page.getByRole("button", { name: "Senden", exact: true }).click();
      await expect(bob.page.locator("#send-status")).toContainText("Fehlgeschlagen");
      await bob.page.getByRole("button", { name: "Erneut versuchen" }).click();
      await expect(bob.page.locator("#draft")).toHaveValue("");
      await expect(bob.page.locator("#send-status")).toHaveText("");
      await expect(alice.page.locator("#timeline article").filter({ hasText: retriedText })).toHaveCount(1);
      expect(inSessionSends).toHaveLength(2);
      expect(new Set(inSessionSends).size).toBe(1);
      checkInSessionRetry = false;
    });
    await test.step("Keep each encrypted attachment independent and retry one after restart", async () => {
      const dataUrl = await bob.page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 480;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#9555ce";
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/png");
      });
      image = Buffer.from(dataUrl.split(",")[1], "base64");
      const chooser = bob.page.waitForEvent("filechooser");
      await bob.page.getByRole("button", { name: "Anhänge auswählen" }).click();
      await (await chooser).setFiles([
        { name: "erstes.png", mimeType: "image/png", buffer: image },
        { name: "bild.png", mimeType: "image/png", buffer: image },
        { name: "beleg.bin", mimeType: "application/octet-stream", buffer: binary },
      ]);
      const fileRow = (name: string) => bob.page.locator("#attachment-queue li").filter({ hasText: name });
      await expect(fileRow("beleg.bin")).toContainText("Bereit");
      await expect(fileRow("bild.png")).toContainText("Bereit");
      await expect(fileRow("erstes.png")).toContainText("Bereit");
      // Alice's thumbnail download arrives altered: it must fail the integrity check and not show.
      damagePreview = true;
      await bob.page.locator("#send").click();
      await expect(fileRow("erstes.png")).toContainText("Fehlgeschlagen");
      await expect(fileRow("bild.png")).toHaveCount(0);
      await expect(fileRow("beleg.bin")).toHaveCount(0);
      // Images show as a thumbnail only: no caption, no extra open button; a click opens the original.
      const openImage = alice.page.getByRole("button", { name: "Bild öffnen: bild.png", exact: true });
      await expect(openImage).toHaveCount(1);
      expect(previewId).toBeTruthy();
      await expect(openImage).not.toHaveClass(/has-thumbnail/u);
      await expect(openImage.locator(".inline-image-label")).toHaveText("bild.png");
      await expect(alice.page.getByRole("button", { name: "Öffnen: bild.png", exact: true })).toHaveCount(0);
      damagePreview = false;
      const imageElement = alice.page.locator("#attachment-image");
      await openImage.click();
      await expect(alice.page.getByRole("img", { name: "bild.png" })).toBeVisible();
      expect(await imageElement.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(640);
      await alice.page.getByRole("button", { name: "Schließen" }).click();

      await close(bob.running);
      shortInitialSync = false;
      bob = await launch("bob");
      await expect(fileRow("erstes.png")).toContainText("Fehlgeschlagen");
      await expect(fileRow("bild.png")).toHaveCount(0);
      await expect(fileRow("beleg.bin")).toHaveCount(0);
      await fileRow("erstes.png").getByRole("button", { name: "Datei erneut versuchen" }).click();
      await expect(fileRow("erstes.png")).toHaveCount(0);
      expect(mediaUploads).toBe(6);
      await expect(openImage).toHaveCount(1);
      await expect(alice.page.getByRole("button", { name: "Bild öffnen: erstes.png", exact: true })).toHaveCount(1);
      await expect(alice.page.getByRole("button", { name: "Bild öffnen: erstes.png", exact: true })).toHaveClass(/has-thumbnail/u);
      const openFile = alice.page.getByRole("button", { name: "Öffnen: beleg.bin" });
      await expect(openFile).toHaveCount(1);
      await openFile.click();
      const saved = join(directory, "downloaded.bin");
      await alice.running.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, saved);
      await alice.page.getByRole("button", { name: "Herunterladen" }).click();
      await expect.poll(async () => {
        const bytes = await readFile(saved).catch(() => null);
        return bytes?.equals(binary) ?? false;
      }).toBe(true);
    });
    await test.step("Limit attachment capacity across rooms and release storage after cancellation and retry", async () => {
      image = undefined;
      original = undefined;
      const originalRoom = await bob.page.locator('#rooms [aria-current="true"]').getAttribute("data-room-id");
      const selectRoom = async (room: string) => {
        await bob.page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Alle", exact: true }).click();
        await bob.page.locator(`#rooms [data-room-id="${room}"]`).click();
      };
      await bob.page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Alle", exact: true }).click();
      const otherRoom = originalRoom === id ?
        await bob.page.locator("#rooms .entry").filter({ hasText: "Projekt Koala" }).getAttribute("data-room-id") : id;
      expect(Boolean(otherRoom && originalRoom && otherRoom !== originalRoom)).toBe(true);
      const pick = async (files: string[]) => {
        const chooser = bob.page.waitForEvent("filechooser");
        await bob.page.getByRole("button", { name: "Anhänge auswählen" }).click();
        await (await chooser).setFiles(files);
      };
      const payloads = await Promise.all(Array.from({ length: 7 }, async (_, index) => {
        const path = join(directory, `budget-${index}.bin`);
        await writeFile(path, Buffer.alloc((index === 6 ? 2 : 5) * 1024 * 1024, index));
        return path;
      }));
      const extra = join(directory, "retry-budget.bin");
      await writeFile(extra, Buffer.from([1, 2, 3, 4]));
      const row = (name: string) => bob.page.locator("#attachment-queue li").filter({ hasText: name });
      await pick(payloads);
      await expect(row("budget-6.bin")).toContainText("Bereit");
      await selectRoom(otherRoom!);
      await pick([extra]);
      await expect(bob.page.locator("#attachment-queue-status")).toContainText("Die Warteschlange ist voll.");
      await expect(row("retry-budget.bin")).toHaveCount(0);
      await selectRoom(originalRoom!);
      for (let index = 0; index < payloads.length; index++) {
        await row(`budget-${index}.bin`).getByRole("button", { name: "Eintrag entfernen" }).click();
      }
      await selectRoom(otherRoom!);
      await pick([extra]);
      const retry = row("retry-budget.bin");
      await expect(retry).toContainText("Bereit");

      const resumeUpload = Promise.withResolvers<void>();
      let uploadEntered = false;
      suspendUpload = { entered: () => { uploadEntered = true; }, resume: resumeUpload.promise };
      try {
        await retry.getByRole("button", { name: "Datei senden", exact: true }).click();
        await expect.poll(() => uploadEntered).toBe(true);
        await retry.getByRole("button", { name: "Übertragung abbrechen" }).click();
        await expect(bob.page.locator("#attachment-queue-status")).toContainText("Übertragung abgebrochen.");
      } finally {
        suspendUpload = undefined;
        resumeUpload.resolve();
      }
      await expect(retry).toContainText("Fehlgeschlagen");
      await retry.getByRole("button", { name: "Datei erneut versuchen" }).click();
      await expect(retry).toHaveCount(0);
      await expect.poll(() => readdir(join(directory, "bob", "vault", "attachments"))).toEqual([]);
      await selectRoom(originalRoom!);
    });
    await test.step("Open cached messages and queued files offline, then resume live Matrix sync", async () => {
      image = undefined;
      original = undefined;
      const draftText = "Entwurf ohne Verbindung";
      await bob.page.locator("#draft").fill(draftText);
      const chooser = bob.page.waitForEvent("filechooser");
      await bob.page.getByRole("button", { name: "Anhänge auswählen" }).click();
      await (await chooser).setFiles({ name: "morgen.txt", mimeType: "text/plain", buffer: Buffer.from("Wartender Anhang") });
      const waiting = () => bob.page.locator("#attachment-queue li").filter({ hasText: "morgen.txt" });
      await expect(waiting()).toContainText("Bereit");
      const accountVault = join(directory, "bob", "vault");
      const cache = (await readdir(accountVault)).find((name) => name.startsWith("cache-") && !name.endsWith(".tmp"));
      expect(cache).toBeTruthy();
      expect((await readFile(join(accountVault, cache!))).includes(Buffer.from(retriedText))).toBe(false);

      disconnected = true;
      await close(bob.running);
      bob = await launch("bob");
      await expect(bob.page.locator("#sync")).toHaveText("Offline · gespeicherter Verlauf");
      await expect(bob.page.locator("#timeline article").filter({ hasText: retriedText })).toHaveCount(1);
      await expect(bob.page.locator("#draft")).toHaveValue(draftText);
      await expect(waiting()).toContainText("Bereit");
      await expect(waiting().getByRole("button", { name: "Datei senden", exact: true })).toBeDisabled();
      await expect(bob.page.getByRole("button", { name: "Senden", exact: true })).toBeDisabled();
      await bob.page.locator("#open-search").click();
      await bob.page.getByRole("searchbox", { name: "Nachrichten durchsuchen" }).fill(retriedText);
      const cachedResult = bob.page.locator("#history-search-results button").filter({ hasText: retriedText });
      await expect(cachedResult).toHaveCount(1);
      await cachedResult.click();
      await expect(bob.page.locator("#timeline article").filter({ hasText: retriedText })).toBeFocused();
      await expect.poll(() => offlineRequests).toBeGreaterThan(0);
      expect(offlineSends).toBe(0);
      expect(directoryRequests).toBe(1);

      disconnected = false;
      await expect(bob.page.locator("#sync")).toHaveText("Verbunden", { timeout: 45_000 });
      await alice.page.getByRole("button", { name: "Schließen" }).click();
      const live = "Neue Nachricht nach Wiederverbindung";
      await alice.page.locator("#draft").fill(live);
      await alice.page.getByRole("button", { name: "Senden", exact: true }).click();
      await expect(bob.page.locator("#timeline article").filter({ hasText: live })).toHaveCount(1);
      await bob.page.getByRole("searchbox", { name: "Nachrichten durchsuchen" }).fill(live);
      await expect(bob.page.locator("#history-search-results button").filter({ hasText: live })).toHaveCount(1);
      await expect(bob.page.locator("#draft")).toHaveValue(draftText);
      await waiting().getByRole("button", { name: "Datei senden", exact: true }).click();
      await expect(waiting()).toHaveCount(0);
      await expect(alice.page.getByRole("button", { name: "Öffnen: morgen.txt" })).toHaveCount(1);
    });
    await test.step("Coalesce draft writes and retain drafts after a failed write and window close", async () => {
      const nav = (name: string) => bob.page.getByRole("navigation", { name: "Chatnavigation" })
        .getByRole("button", { name, exact: true });
      await nav("Alle").click();
      await bob.page.locator(`#rooms [data-room-id="${id}"]`).click();
      const input = () => bob.page.locator("#draft");
      const vault = join(directory, "bob", "vault");
      const entries = await readdir(vault);
      const state = entries.find((name) => /^state-[a-f0-9]{64}$/.test(name));
      expect(Boolean(state)).toBe(true);
      const temporary = join(vault, state! + ".tmp");
      await bob.running.evaluate((_, path) => {
        const fs = process.getBuiltinModule("node:fs")!;
        const fsp = process.getBuiltinModule("node:fs/promises")!;
        const originalSync = fs.writeFileSync;
        const originalAsync = fsp.writeFile;
        const store = globalThis as typeof globalThis & { koalaDraftWrites: number };
        store.koalaDraftWrites = 0;
        fs.writeFileSync = (...args: Parameters<typeof originalSync>) => {
          if (args[0] === path) store.koalaDraftWrites++;
          return originalSync(...args);
        };
        fsp.writeFile = (...args: Parameters<typeof originalAsync>) => {
          if (args[0] === path) store.koalaDraftWrites++;
          return originalAsync(...args);
        };
      }, temporary);
      const directDraft = "Schnelle Eingabe voller Verlauf";
      await input().evaluate((node: HTMLTextAreaElement, text) => {
        for (let index = 1; index <= text.length; index++) {
          node.value = text.slice(0, index);
          node.dispatchEvent(new InputEvent("input", { bubbles: true }));
        }
      }, directDraft);
      await expect.poll(() => bob.running.evaluate(() =>
        (globalThis as typeof globalThis & { koalaDraftWrites: number }).koalaDraftWrites)).toBe(1);
      await expect(input()).toHaveValue(directDraft);

      const unsaved = "Geänderter Text trotz Schreibfehler";
      await mkdir(temporary);
      try {
        await input().fill(unsaved);
        await expect(bob.page.locator("#send-status")).toHaveText("Entwurf konnte nicht gespeichert werden.");
        await bob.running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
        await expect(bob.page.locator("#send-status")).toHaveText("Entwurf konnte nicht gespeichert werden. Das Fenster bleibt geöffnet.");
        await expect(input()).toHaveValue(unsaved);
      } finally {
        await rmdir(temporary);
      }
      await nav("Gruppen").click();
      await bob.page.locator("#rooms .entry").filter({ hasText: "Projekt Koala" }).click();
      const groupDraft = "Unmittelbar vor dem Schließen eingegeben";
      await input().fill(groupDraft);
      await close(bob.running);
      bob = await launch("bob");
      await expect(input()).toHaveValue(groupDraft);
      await nav("Alle").click();
      await bob.page.locator(`#rooms [data-room-id="${id}"]`).click();
      await expect(input()).toHaveValue(unsaved);
      await input().fill("");
    });
    await test.step("Reuse one direct chat per Matrix ID and keep older rooms accessible", async () => {
      const bobRows = (page: Page) => page.locator(`#rooms [data-direct-user="${bobId}"]`);
      await aliceSecondDevice.page.getByRole("button", { name: "Alle", exact: true }).click();
      await expect(bobRows(aliceSecondDevice.page)).toHaveCount(1);
      await aliceSecondDevice.page.locator("#compose-room").click();
      await aliceSecondDevice.page.locator("#invitee").fill(bobId);
      await aliceSecondDevice.page.getByRole("button", { name: "Chat öffnen", exact: true }).click();
      await expect(bobRows(aliceSecondDevice.page)).toHaveAttribute("aria-current", "true");
      await expect(bobRows(aliceSecondDevice.page)).toHaveAttribute("data-room-id", id!);
      expect(directCreates).toBe(1);

      expect(Boolean(aliceAuthorization)).toBe(true);
      const seed = await fetch(homeserver + "/_matrix/client/v3/createRoom", {
        method: "POST",
        headers: { authorization: aliceAuthorization, "content-type": "application/json" },
        body: JSON.stringify({
          preset: "private_chat", is_direct: true, invite: [bobId],
          initial_state: [{ type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } }],
        }),
      });
      expect(seed.ok).toBe(true);
      const alternate: string = (await seed.json()).room_id;
      await expect(alice.page.locator("#direct-histories")).not.toHaveAttribute("hidden");
      await expect(bobRows(alice.page)).toHaveCount(1);
      await expect(bobRows(alice.page)).toHaveAttribute("data-room-id", id!);
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByText("Direktchat-Verläufe", { exact: true }).click();
      await alice.page.locator(`[data-history-room="${alternate}"]`).click();
      await expect(alice.page.locator("#direct-user")).toHaveText(bobId);
      await expect(alice.page.locator("#timeline").getByText(retriedText, { exact: true })).toHaveCount(0);
      await expect(bobRows(alice.page)).toHaveAttribute("aria-current", "true");
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByRole("button", { name: "Als ungelesen markieren", exact: true }).click();
      await expect(bobRows(alice.page).getByRole("img", { name: "Als ungelesen markiert" })).toBeVisible();
      await alice.page.locator("#draft").click();
      await bobRows(alice.page).click();
      await expect(alice.page.locator("#timeline").getByText(retriedText, { exact: true })).toHaveCount(1);
      await expect(bobRows(alice.page)).toHaveAttribute("data-room-id", id!);
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByText("Direktchat-Verläufe", { exact: true }).click();
      await expect(alice.page.locator(`[data-history-room="${alternate}"]`)).toContainText("Als ungelesen markiert");
      await alice.page.getByRole("button", { name: "Ungelesen", exact: true }).click();
      await expect(bobRows(alice.page)).toHaveAttribute("data-room-id", alternate);
      await bobRows(alice.page).click();
      await expect(bobRows(alice.page).getByRole("img", { name: "Als ungelesen markiert" })).toHaveCount(0);
      expect(directCreates).toBe(2);
    });
    await test.step("A direct chat separates the existing conversation from group creation", async () => {
      await alice.page.getByRole("button", { name: "Alle", exact: true }).click();
      await alice.page.locator(`#rooms [data-room-id="${id}"]`).click();
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await expect(alice.page.getByText("Person hinzufügen", { exact: true })).toBeHidden();
      await expect(alice.page.getByRole("button", { name: "Erneut einladen" })).toBeHidden();
      await alice.page.getByRole("button", { name: "Neue Gruppe mit diesem Kontakt" }).click();
      await expect(alice.page.locator("#group-invitees")).toHaveValue(bobId);
      await alice.page.locator("#group-name").fill("Separater Gruppenchat");
      await alice.page.locator("#group-invitees").fill(bobId + ", " + charlieId);
      await alice.page.getByRole("button", { name: "Gruppe erstellen", exact: true }).click();
      await expect(alice.page.locator("#room-title")).toHaveText("Separater Gruppenchat");
      await expect(alice.page.locator("#direct-user")).toBeEmpty();
      await expect(alice.page.locator(`#rooms [data-room-id="${id}"]`)).toBeVisible();

      await alice.page.locator(`#rooms [data-room-id="${id}"]`).click();
      await bob.page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Alle", exact: true }).click();
      await bob.page.locator(`#rooms [data-room-id="${id}"]`).click();
      await bob.page.getByLabel("Raumaktionen", { exact: true }).click();
      await bob.page.getByRole("button", { name: "Raum verlassen", exact: true }).click();
      await answerConfirm(bob.page, true);
      await expect(bob.page.locator(`#rooms [data-room-id="${id}"]`)).toHaveCount(0);
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByRole("button", { name: "Erneut einladen", exact: true }).click();
      await expect(alice.page.locator("#send-status")).toHaveText("Einladung gesendet.");

      const invite = await fetch(homeserver + "/_matrix/client/v3/rooms/" + encodeURIComponent(id!) + "/invite", {
        method: "POST",
        headers: { authorization: aliceAuthorization, "content-type": "application/json" },
        body: JSON.stringify({ user_id: charlieId }),
      });
      expect(invite.ok).toBe(true);
      const expandedRoom = alice.page.locator(`#rooms [data-room-id="${id}"]`);
      await expect(expandedRoom).not.toHaveAttribute("data-direct-user");
      await expandedRoom.click();
      await expect(alice.page.locator("#room-members")).toHaveText("3 Personen");
      await expect(alice.page.locator("#direct-user")).toBeEmpty();
    });
    await test.step("Parallel first chats keep both Matrix rooms reachable under one contact", async () => {
      parallelDirectCreates = [];
      const pairs = [[bob.page, charlieId], [charlie.page, bobId]] as const;
      await Promise.all(pairs.map(async ([page, peer]) => {
        await page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Alle", exact: true }).click();
        await page.getByRole("button", { name: "Alle", exact: true }).click();
        await page.locator("#compose-room").click();
        await page.locator("#invitee").fill(peer);
        await page.getByRole("button", { name: "Chat öffnen", exact: true }).click();
        await expect(page.locator("#create-dialog")).toBeHidden();
      }));
      expect(parallelDirectCreates.slice().sort()).toEqual([bobId, charlieId]);
      parallelDirectCreates = undefined;
      for (const [page, peer] of pairs) {
        const contact = page.locator(`#rooms [data-direct-user="${peer}"]`);
        await expect(contact).toHaveCount(1);
        await expect(page.locator("#direct-histories")).not.toHaveAttribute("hidden");
        await page.getByRole("button", { name: "Einladungen", exact: true }).click();
        await contact.click();
        await expect(page.getByRole("button", { name: "Beitreten", exact: true })).toBeVisible();
      }
    });
    await test.step("Logout, expiration and broken local sessions return to the login form", async () => {
      const openGroup = async () => {
        await bob.page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Gruppen" }).click();
        await bob.page.locator("#rooms .entry").filter({ hasText: "Projekt Koala" }).click();
      };
      const retained = "Textentwurf vor der Abmeldung";
      await openGroup();
      const profile = async (page: Page) => page.evaluate(async () => {
        const { baseUrl, userId, deviceId } = JSON.parse((await window.koalaPlatform.load("session"))!);
        return { baseUrl, userId, deviceId };
      });
      const keysOf = ({ baseUrl, userId, deviceId }: Awaited<ReturnType<typeof profile>>) => {
        const digest = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
        const scope = digest([baseUrl, userId, deviceId]);
        return { state: "state-" + scope, cache: "cache-" + scope, drafts: "drafts-" + digest([baseUrl, userId]) };
      };
      const prior = keysOf(await profile(bob.page));
      const accountVault = join(directory, "bob", "vault");
      const attachmentId = crypto.randomUUID();
      await bob.page.evaluate(({ scope, id }) => window.koalaPlatform.storeAttachment(scope, id, new Uint8Array([12, 34])),
        { scope: prior.state, id: attachmentId });
      await bob.page.locator("#draft").fill(retained);
      await bob.page.getByRole("button", { name: "Einstellungen", exact: true }).click();
      await bob.page.getByRole("button", { name: "Konten", exact: true }).click();
      await bob.page.getByRole("button", { name: "Von diesem Gerät abmelden", exact: true }).click();
      // Bob has encrypted rooms but no key backup: signing out says what is lost.
      await expect(bob.page.locator("#confirm-dialog-message")).toContainText("nicht vollständig gesichert");
      await expect(bob.page.locator("#confirm-dialog [data-confirm-accept]")).toHaveText("Trotzdem abmelden");
      await answerConfirm(bob.page, true);
      await expect(bob.page.getByLabel("Homeserver", { exact: true })).toBeVisible();
      expect(browserLogouts).toBe(1);
      expect(await readdir(accountVault)).toEqual(expect.arrayContaining([prior.state, prior.cache, prior.drafts]));
      expect(await readdir(join(accountVault, "attachments"))).toContain(prior.state + "-" + attachmentId);

      await close(bob.running);
      bob = await launch("bob");
      await login(bob.page, homeserver, accounts.alice);
      await openGroup();
      await expect(bob.page.locator("#draft")).toBeEmpty();
      const denials = await bob.page.evaluate(async ({ keys, id }) => {
        const platform = window.koalaPlatform;
        const attempts = [
          ...Object.values(keys).flatMap((key) => [platform.load(key), platform.save(key, "{}")]),
          platform.save("session", "{}"),
          platform.readAttachment(keys.state, id),
          platform.storeAttachment(keys.state, id, new Uint8Array([99])),
          platform.discardAttachment(keys.state, id),
          fetch("http://127.0.0.1:8008/_matrix/client/versions"),
        ];
        return (await Promise.allSettled(attempts)).map((attempt) => attempt.status);
      }, { keys: prior, id: attachmentId });
      expect(denials).toEqual(Array(11).fill("rejected"));
      const current = keysOf(await profile(bob.page));
      await bob.page.evaluate(async ({ keys, id }) => {
        const platform = window.koalaPlatform;
        await platform.save(keys.cache, '{"version":1,"rooms":[]}');
        await platform.save(keys.drafts, "null");
        await platform.storeAttachment(keys.state, id, new Uint8Array([56]));
      }, { keys: current, id: attachmentId });
      const database = "koala-" + current.state;
      await expect.poll(() => bob.page.evaluate(async (prefix) =>
        (await indexedDB.databases()).some(({ name }) => name?.startsWith(prefix)), database)).toBe(true);
      await bob.page.getByRole("button", { name: "Einstellungen", exact: true }).click();
      await bob.page.getByRole("button", { name: "Konten", exact: true }).click();
      await bob.page.getByRole("button", { name: "Lokale Profildaten entfernen", exact: true }).click();
      await answerConfirm(bob.page, true);
      await expect(bob.page.getByLabel("Homeserver", { exact: true })).toBeVisible();
      const remaining = await readdir(accountVault);
      expect(remaining).toEqual(expect.arrayContaining(Object.values(prior)));
      for (const key of Object.values(current)) expect(remaining).not.toContain(key);
      const storedAttachments = await readdir(join(accountVault, "attachments"));
      expect(storedAttachments).toContain(prior.state + "-" + attachmentId);
      expect(storedAttachments).not.toContain(current.state + "-" + attachmentId);
      expect(await bob.page.evaluate(async (prefix) =>
        (await indexedDB.databases()).some(({ name }) => name?.startsWith(prefix)), database)).toBe(false);
      await login(bob.page, homeserver, accounts.bob);
      await expect(bob.page.locator("#draft")).toHaveValue(retained);
      expect(Boolean(bobAuthorization)).toBe(true);
      const revoke = await fetch("http://127.0.0.1:8008/_matrix/client/v3/logout", {
        method: "POST",
        headers: { authorization: bobAuthorization, "content-type": "application/json" },
        body: "{}",
      });
      expect(revoke.ok).toBe(true);
      await expect(bob.page.locator("#expired-session")).toBeVisible({ timeout: 45_000 });
      await bob.page.getByRole("button", { name: "Erneut anmelden", exact: true }).click();
      await expect(bob.page.getByLabel("Homeserver", { exact: true })).toBeVisible();

      await close(bob.running);
      const slot = join(directory, "bob", "vault", "session");
      await writeFile(slot, "unlesbarer Sitzungsdatensatz");
      bob = await launch("bob");
      await expect(bob.page.getByRole("button", { name: "Anmeldung zurücksetzen" })).toBeVisible();
      await bob.page.getByRole("button", { name: "Anmeldung zurücksetzen" }).click();
      await answerConfirm(bob.page, true);
      await login(bob.page, homeserver, accounts.bob);
      await expect(bob.page.locator("#draft")).toHaveValue(retained);
      await bob.page.getByRole("button", { name: "Einstellungen", exact: true }).click();
      await bob.page.getByRole("button", { name: "Konten", exact: true }).click();
      await bob.page.getByLabel("Textentwürfe für die nächste Anmeldung behalten").uncheck();
      await bob.page.getByRole("button", { name: "Von diesem Gerät abmelden", exact: true }).click();
      await answerConfirm(bob.page, true);
      await login(bob.page, homeserver, accounts.bob);
      await openGroup();
      await expect(bob.page.locator("#draft")).toBeEmpty();
    });
    await test.step("Unknown encryption keeps the draft local and blocks media and message transport", async () => {
      const ciphertextWrites = transportWrites;
      const fixture = await fetch(homeserver + "/_matrix/client/v3/createRoom", {
        method: "POST",
        headers: { authorization: bobAuthorization, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Nicht unterstützte Raumverschlüsselung", preset: "private_chat",
          initial_state: [{ type: "m.room.encryption", state_key: "", content: { algorithm: "test.unsupported" } }],
        }),
      });
      expect(fixture.ok).toBe(true);
      const room: string = (await fixture.json()).room_id;
      await bob.page.locator(`#rooms [data-room-id="${room}"]`).click();
      await expect(bob.page.locator("#encryption")).toHaveText("Unbekannte Raumverschlüsselung · Lesemodus");
      await bob.page.locator("#draft").fill("Dieser Text bleibt lokal");
      await bob.page.locator("#draft").press("Control+Enter");
      await expect(bob.page.locator("#draft")).toHaveValue("Dieser Text bleibt lokal");
      await expect(bob.page.getByRole("button", { name: "Senden", exact: true })).toBeDisabled();
      await expect(bob.page.getByRole("button", { name: "Anhänge auswählen", exact: true })).toBeDisabled();
      expect(transportWrites).toBe(ciphertextWrites);
    });
    const queryAliceKeys = async () => {
      const response = await fetch(homeserver + "/_matrix/client/v3/keys/query", {
        method: "POST",
        headers: { authorization: aliceAuthorization, "content-type": "application/json" },
        body: JSON.stringify({ device_keys: { [aliceId]: [] } }),
      });
      expect(response.ok).toBe(true);
      return response.json();
    };
    const signingKeyId = (keys: Awaited<ReturnType<typeof queryAliceKeys>>) => Object.keys(keys.self_signing_keys[aliceId].keys)[0];
    const accountSignature = async (deviceId: string, signingKey: string) =>
      (await queryAliceKeys()).device_keys?.[aliceId]?.[deviceId]?.signatures?.[aliceId]?.[signingKey];
    await test.step("Compare Matrix verification symbols on two devices and handle a mismatch", async () => {
      const second = await aliceSecondDevice.page.locator("#settings-device").textContent();
      const initiator = alice.page.locator("#device-verification");
      const receiver = aliceSecondDevice.page.locator("#device-verification");
      const status = (dialog: typeof initiator) => dialog.locator("#verification-status");
      await alice.page.getByRole("button", { name: "Einstellungen", exact: true }).click();
      await alice.page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
      const other = alice.page.locator(`#device-list [data-device-id="${second}"]`);
      await expect(alice.page.locator("#identity-status"))
        .toHaveText("Geräteidentität eingerichtet. Die Identitätsschlüssel sind auf diesem Gerät verfügbar.");
      const initialKeys = await queryAliceKeys();
      const masterKey = initialKeys.master_keys[aliceId].keys;
      const signingKey = signingKeyId(initialKeys);
      expect(signingKey).toMatch(/^ed25519:/);
      await aliceSecondDevice.page.getByRole("button", { name: "Einstellungen", exact: true }).click();
      await aliceSecondDevice.page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
      await expect(aliceSecondDevice.page.locator("#identity-status"))
        .toHaveText("Geräteidentität vorhanden. Die privaten Identitätsschlüssel fehlen auf diesem Gerät.");
      await expect(aliceSecondDevice.page.getByRole("button", { name: "Geräteidentität einrichten", exact: true })).toBeHidden();
      await aliceSecondDevice.page.locator("#settings-close").click();
      for (const matches of [false, true]) {
        await other.getByRole("button", { name: "Gerät verifizieren", exact: true }).click();
        await receiver.getByRole("button", { name: "Anfrage annehmen", exact: true }).click();
        await initiator.getByRole("button", { name: "Schlüssel vergleichen", exact: true }).click();
        await expect(initiator.locator("#verification-emojis li")).toHaveCount(7);
        await expect(receiver.locator("#verification-emojis li")).toHaveCount(7);
        expect(await receiver.locator("#verification-emojis li").allTextContents())
          .toEqual(await initiator.locator("#verification-emojis li").allTextContents());
        if (matches) {
          await initiator.getByRole("button", { name: "Stimmt überein", exact: true }).click();
          await receiver.getByRole("button", { name: "Stimmt überein", exact: true }).click();
        } else {
          await receiver.getByRole("button", { name: "Stimmt nicht überein", exact: true }).click();
        }
        const message = matches ? "Schlüsselvergleich abgeschlossen." : "Die Vergleichsdaten stimmen nicht überein.";
        for (const dialog of [initiator, receiver]) {
          await expect(status(dialog)).toHaveText(message);
          await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
        }
      }
      await expect.poll(() => accountSignature(second!, signingKey)).toEqual(expect.any(String));
      await alice.page.getByRole("button", { name: "Geräte aktualisieren", exact: true }).click();
      await expect(other).toContainText("· Verifiziert");
      await expect(other).toContainText("· Vom Konto signiert");
      expect((await queryAliceKeys()).master_keys[aliceId].keys).toEqual(masterKey);
      await alice.page.locator("#settings-close").click();
      await expect(aliceSecondDevice.page.locator("#trust-chip")).toHaveAttribute("data-trust", "verified");
      await alice.page.getByRole("button", { name: "Alle", exact: true }).click();
      await alice.page.locator(`#rooms [data-room-id="${id}"]`).click();
      const after = "Erst nach erfolgreicher Geräteverifikation lesbar";
      await alice.page.locator("#draft").fill(after);
      await alice.page.getByRole("button", { name: "Senden", exact: true }).click();
      await expect(aliceSecondDevice.page.locator(".message-body").getByText(after, { exact: true })).toBeVisible();
      expect(keyRecipients.has(second!)).toBe(true);
    });
    await test.step("A fresh device scans a Matrix QR code and is signed only after confirmation", async () => {
      const third = await launch("alice-qr");
      await login(third.page, homeserver, accounts.alice);
      const id = await third.page.locator("#settings-device").textContent();
      const signingKey = signingKeyId(await queryAliceKeys());
      await alice.page.getByRole("button", { name: "Einstellungen", exact: true }).click();
      await alice.page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
      const target = alice.page.locator(`#device-list [data-device-id="${id}"]`);
      const origin = alice.page.locator("#device-verification");
      const scanner = third.page.locator("#device-verification");
      await target.getByRole("button", { name: "Gerät verifizieren", exact: true }).click();
      await scanner.getByRole("button", { name: "Anfrage annehmen", exact: true }).click();
      await origin.getByRole("button", { name: "QR-Code anzeigen", exact: true }).click();
      const code = origin.getByRole("img", { name: "Matrix-Verifizierungscode" });
      await expect(code).toBeVisible();
      await expect(scanner.getByRole("button", { name: "QR-Bild auswählen", exact: true })).toBeVisible();
      const image = scanner.locator("#verification-qr-file");
      await image.setInputFiles({
        name: "ohne-code.png", mimeType: "image/png",
        buffer: await scanner.getByRole("heading", { name: "Gerät verifizieren" }).screenshot(),
      });
      await expect(scanner.locator("#verification-status")).toHaveText(
        "Das Bild konnte nicht als QR-Code für diese Verifizierung verwendet werden.",
      );
      // A screenshot goes in straight from the clipboard; the test answers for it and leaves the real one alone.
      await third.running.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler("platform:read-clipboard-image");
        ipcMain.handle("platform:read-clipboard-image", () => null);
      });
      const paste = scanner.getByRole("button", { name: "Aus Zwischenablage einfügen", exact: true });
      await paste.click();
      await expect(scanner.locator("#verification-status")).toHaveText("In der Zwischenablage liegt kein Bild.");
      await third.running.evaluate(({ ipcMain }, png) => {
        ipcMain.removeHandler("platform:read-clipboard-image");
        ipcMain.handle("platform:read-clipboard-image", () => Uint8Array.from(atob(png), (char) => char.charCodeAt(0)));
      }, (await code.screenshot()).toString("base64"));
      await paste.click();
      const confirm = origin.getByRole("button", { name: "Scan bestätigen", exact: true });
      await expect(confirm).toBeVisible();
      await expect(scanner.locator("#verification-status")).toHaveText("Warte auf die Scan-Bestätigung des anderen Geräts.");
      expect(await accountSignature(id!, signingKey)).toBeUndefined();
      await confirm.click();
      for (const dialog of [origin, scanner]) {
        await expect(dialog.locator("#verification-status")).toHaveText("QR-Verifizierung abgeschlossen.");
        await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
      }
      await expect.poll(() => accountSignature(id!, signingKey)).toEqual(expect.any(String));
      await alice.page.getByRole("button", { name: "Geräte aktualisieren", exact: true }).click();
      await expect(target).toContainText("· Vom Konto signiert");
      await alice.page.locator("#settings-close").click();
      await close(third.running);
    });
    await test.step("Restore account identity, encrypted history and media on a fresh device", async () => {
      const openRecovery = async (page: Page) => {
        await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
        await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
      };
      const recoveryStatus = (page: Page) => page.locator("#recovery-status");
      const generate = async (page: Page) => {
        await openRecovery(page);
        await page.getByRole("button", { name: "Wiederherstellungsschlüssel erzeugen", exact: true }).click();
        const output = page.getByLabel("Neuer Wiederherstellungsschlüssel");
        await expect(output).toBeVisible();
        await expect(output).toHaveAttribute("type", "password");
        const key = await output.inputValue();
        expect(key.length > 20).toBe(true);
        await page.getByLabel("Ich habe den Schlüssel separat gesichert.").check();
        return key;
      };
      const [key, otherKey] = await Promise.all([generate(alice.page), generate(aliceSecondDevice.page)]);
      expect(key !== otherKey).toBe(true);
      const resumePeer = Promise.withResolvers<void>();
      let peerEntered = false;
      pausePeerRecovery = { entered: () => { peerEntered = true; }, resume: resumePeer.promise };
      const activate = (page: Page) => page.getByRole("button", { name: "Sicherung aktivieren", exact: true });
      const failed = "Aktivierung fehlgeschlagen. Lade den Status erneut, um die Einrichtung fortzusetzen.";
      const before = await queryAliceKeys();
      try {
        await activate(aliceSecondDevice.page).click();
        await expect.poll(() => peerEntered).toBe(true);
        failBackupSecret = true;
        await activate(alice.page).click();
        await expect(recoveryStatus(alice.page)).toHaveText(failed);
      } finally {
        pausePeerRecovery = undefined;
        resumePeer.resolve();
      }
      await expect(recoveryStatus(aliceSecondDevice.page)).toHaveText(failed);
      expect(backupCreates).toBe(1);
      await aliceSecondDevice.page.locator("#settings-close").click();
      const backup = async (path: string) => {
        const response = await fetch(homeserver + "/_matrix/client/v3/room_keys/" + path, {
          headers: { authorization: aliceAuthorization },
        });
        expect(response.ok).toBe(true);
        return response.json();
      };
      const { version } = await backup("version");
      await alice.page.locator("#recovery-refresh").click();
      await alice.page.getByLabel("Wiederherstellungsschlüssel", { exact: true }).fill(key);
      await alice.page.getByRole("button", { name: "Sicherung fertig einrichten", exact: true }).click();
      await expect(recoveryStatus(alice.page)).toHaveText("Schlüsselsicherung wurde aktiviert.");
      expect((await backup("version")).version).toBe(version);
      expect(backupCreates).toBe(1);
      expect((await queryAliceKeys()).master_keys[aliceId].keys).toEqual(before.master_keys[aliceId].keys);
      await alice.page.locator("#settings-close").click();
      const group = alice.page.locator("#rooms .entry").filter({ hasText: "Projekt Koala" });
      await alice.page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Gruppen", exact: true }).click();
      const room = await group.getAttribute("data-room-id");
      expect(Boolean(room)).toBe(true);
      await group.click();
      const history = "Dieser verschlüsselte Verlauf stammt aus der Sicherung";
      await alice.page.locator("#draft").fill(history);
      await alice.page.getByRole("button", { name: "Senden", exact: true }).click();
      await expect(alice.page.locator(".message-body").getByText(history, { exact: true })).toBeVisible();
      const png = await alice.page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 16;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#531f87";
        context.fillRect(0, 0, 16, 16);
        return canvas.toDataURL("image/png").split(",")[1];
      });
      const chooser = alice.page.waitForEvent("filechooser");
      await alice.page.getByRole("button", { name: "Anhänge auswählen", exact: true }).click();
      await (await chooser).setFiles({ name: "sicherung.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await alice.page.getByRole("button", { name: "Datei senden", exact: true }).click();
      await expect(alice.page.getByRole("button", { name: "Bild öffnen: sicherung.png", exact: true })).toBeVisible();
      // The key of the newest message, not just any key of the room: uploads come in delayed batches.
      const newest = await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(room!)}/messages?dir=b&limit=20`, {
        headers: { authorization: aliceAuthorization },
      }).then((response) => response.json());
      const sessions: string[] = newest.chunk.filter((event: { type: string }) => event.type === "m.room.encrypted")
        .slice(0, 2).map((event: { content: { session_id: string } }) => event.content.session_id);
      expect(sessions).toHaveLength(2);
      await expect.poll(async () => {
        const saved = (await backup("keys?version=" + encodeURIComponent(version))).rooms?.[room!]?.sessions ?? {};
        return sessions.every((id) => id in saved);
      }, { timeout: 60_000 }).toBe(true);

      const restored = await launch("alice-recovery");
      await login(restored.page, homeserver, accounts.alice);
      await restored.page.locator(`#rooms [data-room-id="${room}"]`).click();
      const received = restored.page.locator(".message-body").getByText(history, { exact: true });
      await expect(received).toHaveCount(0);
      await restored.page.getByRole("button", { name: "Fehlende Raumschlüssel wiederherstellen", exact: true }).click();
      const input = restored.page.getByLabel("Wiederherstellungsschlüssel", { exact: true });
      const restore = restored.page.getByRole("button", { name: "Sicherung wiederherstellen", exact: true });
      await input.fill(otherKey);
      await restore.click();
      await expect(recoveryStatus(restored.page)).toHaveText("Wiederherstellung fehlgeschlagen. Schlüssel und Verbindung prüfen.");
      await input.fill(key);
      await restore.click();
      await expect(recoveryStatus(restored.page)).toHaveText(/^Identität wiederhergestellt\. [1-9][0-9]* von [1-9][0-9]* Raumschlüsseln importiert\.$/);
      await restored.page.locator("#settings-close").click();
      await expect(received).toBeVisible();
      await restored.page.getByRole("button", { name: "Bild öffnen: sicherung.png", exact: true }).click();
      await expect(restored.page.getByRole("img", { name: "sicherung.png", exact: true })).toBeVisible();
      expect((await backup("version")).version).toBe(version);
      await close(restored.running);
    });
    await test.step("Revoke only the selected device after successful authentication", async () => {
      const second = await aliceSecondDevice.page.locator("#settings-device").textContent();
      const first = await alice.page.locator("#settings-device").textContent();
      const devices = async (page: Page) => {
        await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
        await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
      };
      await devices(alice.page);
      const current = alice.page.locator(`#device-list [data-device-id="${first}"]`);
      const other = alice.page.locator(`#device-list [data-device-id="${second}"]`);
      const revoke = other.getByRole("button", { name: "Sitzung widerrufen", exact: true });
      await expect(current).toContainText("Dieses Gerät");
      await expect(current.getByRole("button", { name: "Sitzung widerrufen" })).toHaveCount(0);
      await revoke.click();
      await answerConfirm(alice.page, false);
      await expect(other.getByLabel("Passwort zur Bestätigung")).toBeHidden();
      await revoke.click();
      await answerConfirm(alice.page, true);
      const password = other.getByLabel("Passwort zur Bestätigung");
      const confirm = other.getByRole("button", { name: "Widerruf bestätigen", exact: true });
      await expect(password).toBeVisible();
      await password.fill("falsches-laborpasswort");
      await confirm.click();
      await expect(alice.page.locator("#device-status")).toHaveText("Bestätigung fehlgeschlagen. Passwort prüfen.");
      await expect(password).toBeEmpty();
      await password.fill(accounts.alice + "-koalachat-lab");
      await confirm.click();
      await expect(alice.page.locator("#device-status")).toHaveText("Sitzung widerrufen.");
      await expect(other).toHaveCount(0);
      await expect(current).toBeVisible();
      await devices(aliceSecondDevice.page);
      await expect(aliceSecondDevice.page.locator("#expired-session")).not.toHaveAttribute("hidden");
      await expect(aliceSecondDevice.page.locator("#sync")).not.toHaveText("Verbunden");
      await expect(alice.page.locator("#sync")).toHaveText("Verbunden");
      const denied = await fetch(homeserver + "/_matrix/client/v3/sync?timeout=0", {
        headers: { authorization: secondDeviceAuthorization },
      });
      expect(denied.status).toBe(401);
      expect(await denied.json()).toMatchObject({ errcode: "M_UNKNOWN_TOKEN" });
      keyRecipients.clear();
      await alice.page.locator("#settings-close").click();
      const after = "Nach dem Sitzungswiderruf";
      await alice.page.locator("#draft").fill(after);
      await alice.page.getByRole("button", { name: "Senden", exact: true }).click();
      await expect(alice.page.locator(".message-body").getByText(after, { exact: true })).toBeVisible();
      expect(keyRecipients.has(second!)).toBe(false);
    });
    await test.step("Show two contacts named Bob with distinct Matrix IDs across a restart", async () => {
      const leaveExpanded = await fetch(homeserver + "/_matrix/client/v3/rooms/" + encodeURIComponent(id!) + "/leave", {
        method: "POST", headers: { authorization: charlieAuthorization, "content-type": "application/json" }, body: "{}",
      });
      expect(leaveExpanded.ok).toBe(true);
      for (const [user, token] of [[bobId, bobAuthorization], [charlieId, charlieAuthorization]]) {
        const changed = await fetch(homeserver + "/_matrix/client/v3/profile/" + encodeURIComponent(user) + "/displayname", {
          method: "PUT", headers: { authorization: token, "content-type": "application/json" },
          body: JSON.stringify({ displayname: "Bob" }),
        });
        expect(changed.ok).toBe(true);
      }
      const rejoinDirect = await fetch(homeserver + "/_matrix/client/v3/rooms/" + encodeURIComponent(id!) + "/join", {
        method: "POST", headers: { authorization: bobAuthorization, "content-type": "application/json" }, body: "{}",
      });
      expect(rejoinDirect.ok).toBe(true);
      const nav = () => alice.page.getByRole("navigation", { name: "Chatnavigation" });
      await alice.running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(720, 540));
      const directNavigation = nav().getByRole("button", { name: "Direkt", exact: true });
      await directNavigation.focus();
      await directNavigation.press("Enter");
      await expect(directNavigation).toHaveAttribute("aria-pressed", "true");
      await expect(alice.page.locator(`#rooms [data-direct-user="${bobId}"]`)).toHaveAttribute("data-room-id", id!);
      await alice.page.locator("#compose-room").click();
      await alice.page.locator("#invitee").fill(charlieId);
      await alice.page.getByRole("button", { name: "Chat öffnen", exact: true }).click();
      const invite = await alice.page.locator(`#rooms [data-direct-user="${charlieId}"]`).getAttribute("data-room-id");
      await alice.page.getByLabel("Raumaktionen", { exact: true }).click();
      await alice.page.getByRole("button", { name: "Erneut einladen", exact: true }).click();
      await expect(alice.page.locator("#send-status")).toHaveText("Einladung gesendet.");
      await charlie.page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Alle", exact: true }).click();
      await charlie.page.getByRole("button", { name: "Einladungen", exact: true }).click();
      await charlie.page.locator(`#rooms [data-room-id="${invite}"]`).click();
      await charlie.page.getByRole("button", { name: "Beitreten", exact: true }).click();
      const check = async () => {
        for (const user of [bobId, charlieId]) {
          const row = alice.page.locator(`#rooms [data-direct-user="${user}"]`);
          await expect(row).toHaveCount(1);
          await expect(row.locator("strong")).toHaveText("Bob");
          await expect(row.getByText(user, { exact: true })).toBeVisible();
        }
        await expect(alice.page.locator(`#rooms [data-direct-user="${bobId}"]`)).toHaveAttribute("data-room-id", id!);
      };
      await check();
      await close(alice.running);
      alice = await launch("alice-1");
      await expect(alice.page.locator("#sync")).toHaveText("Verbunden");
      await check();
      await nav().getByRole("button", { name: "Gruppen", exact: true }).click();
      await expect(alice.page.locator("#rooms .entry").filter({ hasText: "Projekt Koala" })).toHaveCount(1);
      await expect(alice.page.locator("#rooms [data-direct-user]")).toHaveCount(0);
    });
    await test.step("Warn a signed-in device when another client replaces its account identity", async () => {
      const password = accounts.charlie + "-koalachat-lab";
      const identifier = { type: "m.id.user" as const, user: charlieId };
      const { access_token, device_id } = await createClient({ baseUrl: homeserver }).loginRequest({
        type: "m.login.password", identifier, password,
      });
      const replacement = createClient({ baseUrl: homeserver, accessToken: access_token, deviceId: device_id, userId: charlieId });
      await replacement.initRustCrypto({ useIndexedDB: false });
      try {
        await replacement.getCrypto()!.bootstrapCrossSigning({
          setupNewCrossSigning: true,
          authUploadDeviceSigningKeys: async (submit) => {
            try {
              return await submit(null);
            } catch (error) {
              if (!(error instanceof MatrixError) || typeof error.data.session !== "string") throw error;
              return submit({ type: AuthType.Password, identifier, password, session: error.data.session });
            }
          },
        });
        await expect(charlie.page.locator("#trust-chip")).toHaveAttribute("data-trust", "identity");
        await expect(charlie.page.locator("#trust-chip")).toHaveAttribute(
          "title", "Die Kontosignatur von " + charlieId + " hat sich geändert.",
        );
      } finally {
        await replacement.logout();
        replacement.stopClient();
      }
    });
  } finally {
    await Promise.allSettled([...opened].map(close));
    await new Promise<void>((resolve) => relay.close(() => resolve()));
    await rm(directory, { force: true, recursive: true });
    if (relayErrors.length) throw new AggregateError(relayErrors, "Lab relay failed");
  }
});
