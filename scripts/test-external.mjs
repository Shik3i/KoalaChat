import { _electron, expect } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";

const configPath = resolve("lab/external-accounts/accounts.local.json");
if (!existsSync(configPath)) {
  console.error("Missing lab/external-accounts/accounts.local.json. Copy accounts.example.json and fill in test credentials.");
  process.exit(1);
}

const config = JSON.parse(readFileSync(configPath, "utf8"));
const server = config?.servers?.[0];
const accounts = server?.accounts ?? [];
if (!server?.homeserverUrl || accounts.length < 2 || accounts.some((a) => !a.password || a.password === "CHANGE_ME")) {
  console.error("lab/external-accounts/accounts.local.json must define homeserverUrl and at least 2 accounts with real passwords.");
  process.exit(1);
}

const allAccounts = process.argv.includes("--all-accounts");
const shouldLogout = process.argv.includes("--logout");
const homeserver = server.homeserverUrl.replace(/\/$/, "");
const profilesRoot = resolve(".local/external-profiles");
const runId = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
const sessions = [];
let createdGroupId = "";

async function waitUntilConnectedOrRateLimited(page) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const syncText = await page.locator("#sync").textContent().catch(() => "");
    if (syncText === "Verbunden") return;
    const statusText = (await page.locator("#login-status").textContent().catch(() => ""))?.trim() ?? "";
    if (statusText) {
      const rateMatch = /\(429\).*?(\d+)\s+Sekunden/.exec(statusText);
      if (rateMatch) throw new Error("RATE_LIMIT_WAIT:" + rateMatch[1]);
      throw new Error("Login failed: " + statusText);
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 5_000 });
}

async function launchClient(account) {
  const safeRole = String(account.role || "account").replace(/[^a-zA-Z0-9._-]/g, "_");
  const profile = join(profilesRoot, safeRole);
  mkdirSync(profile, { recursive: true });
  const app = await _electron.launch({
    args: ["."],
    env: { ...process.env, KOALA_LAB_PROFILE: profile },
  });
  const page = await app.firstWindow();
  const handle = { account, app, page, userId: account.userId.toLowerCase(), session: null };
  sessions.push(handle);

  await Promise.race([
    page.locator("#login-form").waitFor({ state: "visible", timeout: 30_000 }),
    page.locator("#sync").waitFor({ state: "visible", timeout: 30_000 }),
  ]);

  if (await page.locator("#login-form").isVisible()) {
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Benutzername").fill(account.username || account.userId);
    await page.getByLabel("Passwort").fill(account.password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await waitUntilConnectedOrRateLimited(page);
  } else {
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 45_000 });
  }

  handle.session = JSON.parse(await page.evaluate(() => window.koalaPlatform.load("session")));
  handle.userId = handle.session.userId;
  return handle;
}

async function configureE2ee(client, forceAllowUnverified) {
  const { page, account } = client;
  await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
  await page.getByRole("button", { name: "Geräte", exact: true }).click();
  const status = page.locator("#identity-status");
  await expect(status).not.toHaveText("Geräteidentität wird geprüft …", { timeout: 30_000 });
  const text = (await status.textContent()) ?? "";
  let needsUnverifiedFallback = forceAllowUnverified;

  if (text.includes("noch keine Geräteidentität")) {
    await page.getByRole("button", { name: "Geräteidentität einrichten", exact: true }).click();
    const password = page.getByLabel("Passwort zur Einrichtung");
    await expect(status).toHaveText(/^(Der Homeserver verlangt dein Passwort\.|Geräteidentität eingerichtet\.)/, { timeout: 30_000 });
    if (await password.isVisible()) {
      await password.fill(account.password);
      await page.getByRole("button", { name: "Einrichtung bestätigen", exact: true }).click();
    }
    await expect(status).toContainText("Geräteidentität eingerichtet.", { timeout: 30_000 });
  } else if (text.includes("fehlen auf diesem Gerät")) {
    if (account.recoveryKey) {
      await page.getByRole("button", { name: "Schlüsselsicherung", exact: true }).click();
      await page.getByLabel("Wiederherstellungsschlüssel", { exact: true }).fill(account.recoveryKey);
      await page.getByRole("button", { name: "Sicherung wiederherstellen", exact: true }).click();
      await expect(page.locator("#recovery-status")).toContainText("Identität wiederhergestellt", { timeout: 30_000 });
    } else {
      needsUnverifiedFallback = true;
    }
  }

  if (needsUnverifiedFallback) {
    await page.getByRole("button", { name: "Sicherheit", exact: true }).click();
    await page.locator("#pref-allow-unverified").check();
    await page.getByRole("button", { name: "Übernehmen", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "Abbrechen", exact: true }).click();
  }
  return needsUnverifiedFallback;
}

async function teardownClient(client) {
  const token = client.session?.accessToken;
  await client.app.close().catch(() => {});
  if (shouldLogout && token) {
    await fetch(homeserver + "/_matrix/client/v3/logout", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: "{}",
    }).catch(() => {});
  }
}

try {
  console.log("1. Launching primary & peer clients...");
  const primary = await launchClient(accounts[0]);
  const peer = await launchClient(accounts[1]);

  // Real shared test accounts may already have existing devices or cross-signing without a stored recovery key.
  const primaryFallback = await configureE2ee(primary, true);
  const peerFallback = await configureE2ee(peer, true);
  console.log(`   E2EE ready (primary allowUnverified=${primaryFallback}, peer allowUnverified=${peerFallback})`);

  console.log("2. Opening 1:1 encrypted direct chat (testing case-insensitive Matrix ID input)...");
  await primary.page.locator("#compose-room").click();
  await primary.page.locator("#invitee").fill(peer.userId.toUpperCase());
  await primary.page.getByRole("button", { name: "Chat öffnen", exact: true }).click();
  await expect(primary.page.locator("#chat-head")).toBeVisible({ timeout: 30_000 });

  await primary.page.getByLabel("Raumaktionen", { exact: true }).click();
  const reinvite = primary.page.getByRole("button", { name: "Erneut einladen", exact: true });
  if (await reinvite.isVisible()) {
    await reinvite.click();
    await expect(primary.page.locator("#send-status")).toHaveText("Einladung gesendet.", { timeout: 20_000 });
  } else {
    await primary.page.keyboard.press("Escape");
  }

  const dmRoomId = await primary.page.locator("#rooms [aria-current='true']").getAttribute("data-room-id");
  expect(dmRoomId).toBeTruthy();
  await expect(primary.page.locator("#encryption")).toHaveText("Ende-zu-Ende-verschlüsselt");
  await expect(primary.page.locator("#unverified-mode-warning")).toBeVisible();

  await peer.page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Zuletzt", exact: true }).click();
  await peer.page.getByRole("button", { name: "Alle", exact: true }).click();
  const peerDmRow = peer.page.locator(`#rooms [data-room-id="${dmRoomId}"]`);
  await expect(peerDmRow).toBeVisible({ timeout: 30_000 });
  await peerDmRow.click();
  const peerJoin = peer.page.getByRole("button", { name: "Beitreten", exact: true });
  if (await peerJoin.isVisible()) await peerJoin.click();
  await expect(peer.page.locator("#encryption")).toHaveText("Ende-zu-Ende-verschlüsselt", { timeout: 30_000 });

  console.log("3. Sending encrypted Markdown (table + code + spoiler) via Enter...");
  const mdMarker = `koala-md-${runId}`;
  const mdMessage = `**${mdMarker}**\n\n| Feature | Status |\n| --- | --- |\n| E2EE | OK |\n\n||Spoiler-${runId}||`;
  await primary.page.locator("#draft").fill(mdMessage);
  await primary.page.locator("#draft").press("Enter");
  await expect(primary.page.locator("#send-status")).toHaveText("Vom Server angenommen", { timeout: 30_000 });

  const peerArticle = peer.page.locator("#timeline article").filter({ hasText: mdMarker });
  await expect(peerArticle).toBeVisible({ timeout: 30_000 });
  await expect(peerArticle.locator("table td").nth(1)).toHaveText("OK");
  const spoiler = peerArticle.locator("[data-mx-spoiler]");
  await spoiler.click();
  await expect(spoiler).toHaveAttribute("data-revealed", "true");

  console.log("4. Testing encrypted reply + edit...");
  const replyText = `Antwort-${runId}`;
  const editedText = `Bearbeitet-${runId}`;
  await peerArticle.getByRole("button", { name: "Antworten", exact: true }).click();
  await peer.page.locator("#draft").fill(replyText);
  await peer.page.locator("#draft").press("Enter");
  await expect(peer.page.locator("#send-status")).toHaveText("Vom Server angenommen", { timeout: 30_000 });
  const peerReply = peer.page.locator("#timeline article").filter({ hasText: replyText });
  await expect(peerReply).toBeVisible({ timeout: 30_000 });
  await peerReply.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await peer.page.locator("#draft").fill(editedText);
  await peer.page.locator("#draft").press("Enter");
  const primaryEdited = primary.page.locator("#timeline article").filter({ hasText: editedText });
  await expect(primaryEdited).toBeVisible({ timeout: 30_000 });
  await expect(primaryEdited.locator(".message-edited")).toHaveText("Bearbeitet");

  console.log("5. Testing encrypted image upload, thumbnail preview, and original download...");
  const pngName = `live-${runId}.png`;
  const pngBase64 = await primary.page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 320;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#5944b7";
    ctx.fillRect(0, 0, 480, 320);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const chooser = primary.page.waitForEvent("filechooser");
  await primary.page.getByRole("button", { name: "Anhänge auswählen", exact: true }).click();
  await (await chooser).setFiles({ name: pngName, mimeType: "image/png", buffer: Buffer.from(pngBase64, "base64") });
  await primary.page.getByRole("button", { name: "Datei senden", exact: true }).click();
  await expect(primary.page.locator("#attachment-queue li").filter({ hasText: pngName })).toContainText("Vom Server angenommen", { timeout: 30_000 });

  await peer.page.getByRole("button", { name: `Vorschau: ${pngName}`, exact: true }).click();
  await expect(peer.page.locator("#attachment-image")).toBeVisible({ timeout: 30_000 });
  expect(await peer.page.locator("#attachment-image").evaluate((img) => img.naturalWidth)).toBe(320);
  await peer.page.getByRole("button", { name: "Original öffnen", exact: true }).click();
  await expect(peer.page.getByRole("img", { name: pngName, exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await peer.page.locator("#attachment-image").evaluate((img) => img.naturalWidth)).toBe(480);
  await peer.page.getByRole("button", { name: "Schließen", exact: true }).click();

  console.log("6. Testing oversized message auto-split...");
  const splitEnd = `Split-Ende-${runId}`;
  const huge = Array.from({ length: 1200 }, (_, i) => `Zeile ${i} Live-Split-Prüfung`).join("\n") + "\n" + splitEnd;
  await primary.page.locator("#draft").fill(huge);
  await primary.page.locator("#draft").press("Enter");
  await expect(primary.page.locator("#send-split")).toBeVisible({ timeout: 20_000 });
  await primary.page.locator("#send-split").click();
  await expect(primary.page.locator("#send-status")).toContainText("Teilnachrichten gesendet", { timeout: 45_000 });
  await expect(peer.page.locator("#timeline article").filter({ hasText: splitEnd })).toBeVisible({ timeout: 30_000 });

  console.log("6b. Testing E2EE checklist & shared scratchpad across real accounts...");
  await primary.page.locator("#open-checklist").click();
  await primary.page.locator("#checklist-title").fill(`Audit-${runId}`);
  await primary.page.locator("#checklist-items").fill("Punkt Eins\nPunkt Zwei");
  await primary.page.locator("#checklist-form button.primary").click();
  const peerChecklist = peer.page.locator("#timeline .checklist-card").filter({ hasText: `Audit-${runId}` });
  await expect(peerChecklist).toBeVisible({ timeout: 30_000 });
  await expect(peerChecklist).toContainText("0 / 2 erledigt");
  await peerChecklist.locator('input[type="checkbox"]').first().click();
  await expect(primary.page.locator("#timeline .checklist-card").filter({ hasText: `Audit-${runId}` }))
    .toContainText("1 / 2 erledigt", { timeout: 30_000 });

  await primary.page.locator("#toggle-scratchpad").click();
  await primary.page.locator("#scratchpad-body").fill(`Live-Notiz-${runId}`);
  await primary.page.locator("#scratchpad-form button.primary").click();
  await expect(primary.page.locator("#scratchpad-meta")).toContainText(primary.userId, { timeout: 30_000 });
  await primary.page.locator("#close-scratchpad").click();
  await peer.page.locator("#toggle-scratchpad").click();
  await expect(peer.page.locator("#scratchpad-body")).toHaveValue(`Live-Notiz-${runId}`, { timeout: 30_000 });
  await peer.page.locator("#close-scratchpad").click();

  if (allAccounts && accounts.length >= 4) {
    console.log("7. Testing 4-account encrypted group chat...");
    const groupOne = await launchClient(accounts[2]);
    const groupTwo = await launchClient(accounts[3]);
    await configureE2ee(groupOne, true);
    await configureE2ee(groupTwo, true);

    const groupName = `KoalaChat Live-Test ${runId}`;
    await primary.page.locator("#compose-room").click();
    await primary.page.getByRole("button", { name: "Neue Gruppe", exact: true }).click();
    await primary.page.getByLabel("Gruppenname").fill(groupName);
    await primary.page.getByLabel("Matrix-IDs, durch Komma getrennt")
      .fill([peer.userId, groupOne.userId, groupTwo.userId].join(", "));
    await primary.page.getByRole("button", { name: "Gruppe erstellen", exact: true }).click();
    await expect(primary.page.locator("#room-title")).toHaveText(groupName, { timeout: 30_000 });
    createdGroupId = (await primary.page.locator("#rooms [aria-current='true']").getAttribute("data-room-id")) ?? "";

    for (const member of [peer, groupOne, groupTwo]) {
      await member.page.getByRole("navigation", { name: "Chatnavigation" }).getByRole("button", { name: "Zuletzt", exact: true }).click();
      await member.page.getByRole("button", { name: "Einladungen", exact: true }).click();
      const inviteRow = member.page.locator(`#rooms [data-room-id="${createdGroupId}"]`);
      await expect(inviteRow).toBeVisible({ timeout: 30_000 });
      await inviteRow.click();
      await member.page.getByRole("button", { name: "Beitreten", exact: true }).click();
      await expect(member.page.locator("#encryption")).toHaveText("Ende-zu-Ende-verschlüsselt", { timeout: 30_000 });
    }

    const groupHello = `Hallo Gruppe ${runId}`;
    await primary.page.locator("#draft").fill(groupHello);
    await primary.page.locator("#draft").press("Enter");
    for (const member of [peer, groupOne, groupTwo]) {
      await expect(member.page.locator("#timeline article").filter({ hasText: groupHello })).toBeVisible({ timeout: 30_000 });
    }
    const groupReply = `Antwort Gruppe ${runId}`;
    await groupOne.page.locator("#draft").fill(groupReply);
    await groupOne.page.locator("#draft").press("Enter");
    await expect(primary.page.locator("#timeline article").filter({ hasText: groupReply })).toBeVisible({ timeout: 30_000 });
  }

  console.log("ALL LIVE EXTERNAL TESTS PASSED!");
} finally {
  if (createdGroupId) {
    await Promise.all(sessions.map((client) => client.session?.accessToken
      ? fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(createdGroupId)}/leave`, {
        method: "POST",
        headers: { authorization: "Bearer " + client.session.accessToken, "content-type": "application/json" },
        body: "{}",
      }).catch(() => {})
      : Promise.resolve()));
  }
  await Promise.all(sessions.map(teardownClient));
  if (shouldLogout) {
    await rm(profilesRoot, { force: true, recursive: true }).catch(() => {});
  }
}
