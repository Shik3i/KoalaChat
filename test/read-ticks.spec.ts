import { _electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A read receipt covers every earlier message: all own messages up to it show the read tick,
// while the reader's avatar stays only under the newest message they read.
const homeserver = "http://127.0.0.1:8008";

async function api(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(homeserver + "/_matrix/client/v3" + path, {
    method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

async function login(user: string): Promise<string> {
  const response = await fetch(homeserver + "/_matrix/client/v3/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user }, password: user + "-koalachat-lab" }),
  });
  return (await response.json()).access_token;
}

test("every own message up to the newest receipt shows the read tick, the avatar only on the newest", async () => {
  try {
    await fetch(homeserver + "/_matrix/client/versions", { signal: AbortSignal.timeout(3000) });
  } catch {
    test.skip(true, "Synapse lab is not running");
  }
  test.setTimeout(150_000);
  const stamp = Date.now();
  const me = "ticks-" + stamp;
  const peer = "tickpeer-" + stamp;
  for (const name of [me, peer]) execFileSync("docker", ["compose", "run", "--rm", "accounts", name], { timeout: 45_000 });
  const myToken = await login(me);
  const peerToken = await login(peer);
  const { room_id: roomId } = await api(myToken, "POST", "/createRoom", {
    name: "Lesehaken", preset: "private_chat", invite: [`@${peer}:koalachat.test`],
  });
  await api(peerToken, "POST", `/join/${encodeURIComponent(roomId)}`, {});
  const say = async (body: string): Promise<string> => (await api(myToken, "PUT",
    `/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${Date.now()}${Math.random()}`, { msgtype: "m.text", body })).event_id;
  const first = await say("Erste eigene Nachricht");
  const second = await say("Zweite eigene Nachricht");

  const profile = await mkdtemp(join(tmpdir(), "koalachat-ticks-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    await page.locator("#server").fill(homeserver);
    await page.locator("#user").fill(me);
    await page.locator("#password").fill(me + "-koalachat-lab");
    await page.locator("#login-form button[type=submit], #login-form button:not([type])").click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
    await page.locator(`#rooms [data-room-id="${roomId}"]`).click();
    const article = (id: string) => page.locator(`#timeline article[data-event-id="${id}"]`);
    await expect(article(second)).toBeVisible({ timeout: 30_000 });
    for (const id of [first, second]) await expect(article(id).locator(".message-foot")).toHaveAttribute("data-state", "sent");

    await api(peerToken, "POST", `/rooms/${encodeURIComponent(roomId)}/receipt/m.read/${encodeURIComponent(second)}`, {});
    await expect(article(second).locator(".message-foot")).toHaveAttribute("data-state", "read");
    await expect(article(first).locator(".message-foot")).toHaveAttribute("data-state", "read");
    await expect(article(second).locator(".read-receipt")).toHaveCount(1);
    await expect(article(first).locator(".read-receipt")).toHaveCount(0);

    // A message after the receipt stays unread.
    const third = await say("Dritte eigene Nachricht");
    await expect(article(third).locator(".message-foot")).toHaveAttribute("data-state", "sent");
    await expect(article(first).locator(".message-foot")).toHaveAttribute("data-state", "read");
  } finally {
    await desktop.close();
    await rm(profile, { recursive: true, force: true });
  }
});
