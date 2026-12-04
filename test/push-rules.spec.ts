import { _electron, expect, test, type ElectronApplication } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Room mutes are Matrix push rules: a mute set in another client silences KoalaChat, and a
// mute set in KoalaChat lands on the server for every other device.
const homeserver = "http://127.0.0.1:8008";

async function api(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(homeserver + "/_matrix/client/v3" + path, {
    method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok && response.status !== 404) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status === 404 ? undefined : response.json();
}

async function login(user: string): Promise<string> {
  const response = await fetch(homeserver + "/_matrix/client/v3/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user }, password: user + "-koalachat-lab" }),
  });
  return (await response.json()).access_token;
}

async function recordNotifications(desktop: ElectronApplication) {
  await desktop.evaluate(({ ipcMain }) => {
    const store = globalThis as unknown as { koalaNotes: string[] };
    store.koalaNotes = [];
    ipcMain.removeHandler("platform:notify");
    ipcMain.handle("platform:notify", (_event, _title: string, body: string) => { store.koalaNotes.push(body); });
  });
}

const notes = (desktop: ElectronApplication) =>
  desktop.evaluate(() => (globalThis as unknown as { koalaNotes: string[] }).koalaNotes);

test("Room mutes follow server push rules in both directions", async () => {
  try {
    await fetch(homeserver + "/_matrix/client/versions", { signal: AbortSignal.timeout(3000) });
  } catch {
    test.skip(true, "Synapse lab is not running");
  }
  test.setTimeout(150_000);
  const stamp = Date.now();
  const me = "push-" + stamp;
  const peer = "pushpeer-" + stamp;
  for (const name of [me, peer]) execFileSync("docker", ["compose", "run", "--rm", "accounts", name], { timeout: 45_000 });
  const myToken = await login(me);
  const peerToken = await login(peer);
  const { room_id: roomId } = await api(peerToken, "POST", "/createRoom", {
    name: "Push-Regeln", preset: "private_chat", invite: [`@${me}:koalachat.test`],
  });
  await api(myToken, "POST", `/join/${encodeURIComponent(roomId)}`, {});

  const profile = await mkdtemp(join(tmpdir(), "koalachat-push-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.locator("#server").fill(homeserver);
    await page.locator("#user").fill(me);
    await page.locator("#password").fill(me + "-koalachat-lab");
    await page.locator("#login-form button[type=submit], #login-form button:not([type])").click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
    await expect(page.locator(`#rooms [data-room-id="${roomId}"]`)).toBeVisible({ timeout: 30_000 });
    await recordNotifications(desktop);
    await page.evaluate(() => { document.hasFocus = () => false; });
    const say = (body: string) => api(peerToken, "PUT",
      `/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${Date.now()}${Math.random()}`, { msgtype: "m.text", body });

    await say("Erste Nachricht");
    await expect.poll(() => notes(desktop), { timeout: 20_000 }).toContain("Erste Nachricht");

    // Muted in another client (Element writes exactly this rule).
    await api(myToken, "PUT", `/pushrules/global/override/${encodeURIComponent(roomId)}`, {
      actions: [], conditions: [{ kind: "event_match", key: "room_id", pattern: roomId }],
    });
    await page.locator(`#rooms [data-room-id="${roomId}"]`).click();
    await expect(page.locator("#mute-room")).toHaveText("Stummschaltung aufheben", { timeout: 20_000 });
    await say("Leise Nachricht");
    await expect(page.locator("#timeline")).toContainText("Leise Nachricht", { timeout: 20_000 });
    await page.waitForTimeout(1500);
    expect(await notes(desktop)).not.toContain("Leise Nachricht");

    // Unmuting in KoalaChat removes the server rule.
    await page.locator("#room-actions > summary").click();
    await page.locator("#mute-room").click();
    await expect(page.locator("#mute-room")).toHaveText("Stummschalten");
    await expect.poll(() => api(myToken, "GET", `/pushrules/global/override/${encodeURIComponent(roomId)}`)
      .then((rule) => rule === undefined), { timeout: 15_000 }).toBe(true);
    await say("Wieder laut");
    await expect.poll(() => notes(desktop), { timeout: 20_000 }).toContain("Wieder laut");

    // Muting in KoalaChat writes the rule other clients read.
    if (!await page.locator("#mute-room").isVisible()) await page.locator("#room-actions > summary").click();
    await page.locator("#mute-room").click();
    await expect(page.locator("#mute-room")).toHaveText("Stummschaltung aufheben");
    await expect.poll(() => api(myToken, "GET", `/pushrules/global/override/${encodeURIComponent(roomId)}`)
      .then((rule) => rule?.actions), { timeout: 15_000 }).toEqual([]);
  } finally {
    await desktop.close();
    await rm(profile, { recursive: true, force: true });
  }
});
