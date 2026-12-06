import { _electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "../src/connector";
import { analyseRoom } from "../src/room-stats";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
let counter = 0;
const message = (sender: string, timestamp: number, body: string, extra: Partial<Message> = {}): Message =>
  ({ id: "$" + ++counter, sender, timestamp, body, ...extra } as Message);

test("conversation statistics count who writes, starts, sends what and when", () => {
  const first = message("@a:x", at(1, 9), "Kaffee morgen? Kaffee! 😀");
  const messages = [
    first,
    message("@b:x", at(1, 9, 4), "Ja https://example.org/karte, https://www.example.org/zwei 😀", {
      reactions: [{ key: "👍", count: 1, senders: ["@c:x"] }],
    }),
    message("@a:x", at(1, 9, 6), "bild.png", { attachment: { name: "bild.png", text: false, imageType: "image/png", size: 2048 } }),
    message("@a:x", at(1, 9, 7), "Thread-Antwort", { threadRootId: first.id }),
    // After a night of silence Bob opens the next conversation.
    message("@b:x", at(2, 2), "voice.ogg", { attachment: { name: "voice.ogg", text: false, audioType: "audio/ogg", voice: true, durationMs: 4000 } }),
    message("@a:x", at(2, 2, 10), "```\nkaffee kaffee kaffee\n```"),
    message("@b:x", at(5, 15), "", { missingKeys: true }),
  ];

  const stats = analyseRoom(messages, { complete: true });
  expect(stats.total).toMatchObject({ messages: 6, started: 2, images: 1, voice: 1, voiceMs: 4000, links: 2, threads: 1, bytes: 2048 });
  expect(stats.undecrypted).toBe(1);
  const [a, b, c] = ["@a:x", "@b:x", "@c:x"].map((id) => stats.people.find((person) => person.id === id)!);
  expect(a).toMatchObject({ messages: 4, started: 1, images: 1, questions: 1, emojis: 1, answerMs: 6 * 60_000 });
  expect(b).toMatchObject({ messages: 2, started: 1, links: 2, voice: 1, nightOwl: 1, reactionsReceived: 1, answerMs: 4 * 60_000 });
  expect(c).toMatchObject({ messages: 0, reactionsGiven: 1 });
  expect(stats.domains).toEqual([{ key: "example.org", count: 2 }]);
  // Code blocks and attachment names are not words someone wrote.
  expect(stats.words).toEqual([{ key: "kaffee", count: 2 }]);
  expect(stats.emojiRanking).toEqual([{ key: "😀", count: 2 }]);
  expect(stats.reactionRanking).toEqual([{ key: "👍", count: 1 }]);
  expect(stats.weekdays).toEqual([0, 4, 2, 0, 0, 0, 0]);
  expect(stats.hours[9]).toBe(4);
  expect(stats.heat[2][2]).toBe(2);
  expect(stats.months).toEqual([{ key: "2026-12", count: 6 }]);
  expect(stats.streak?.days).toBe(2);
  expect(stats.popular.map((item) => item.reactions)).toEqual([1]);

  // Without the beginning of the history nobody is credited with the oldest message.
  expect(analyseRoom(messages).total.started).toBe(1);
  expect(analyseRoom(messages, { since: at(2, 0) }).total.messages).toBe(2);
  expect(analyseRoom([]).total.messages).toBe(0);
});

test("the statistics page loads the whole history of a chat on request", async () => {
  const homeserver = "http://127.0.0.1:8008";
  const account = "stats-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const password = account + "-koalachat-lab";
  const admin = "adm-" + account;
  execFileSync("docker", ["compose", "run", "--rm", "accounts", account], { timeout: 45_000 });
  execFileSync("docker", ["compose", "run", "--rm", "--entrypoint", "register_new_matrix_user", "accounts",
    "-c", "/lab/homeserver.yaml", "-u", admin, "-p", admin + "-koalachat-lab", "--admin", "http://synapse:8008"], { timeout: 45_000 });
  let token = "";
  const call = async (method: string, path: string, body: unknown) => {
    const response = await fetch(homeserver + path, {
      method, body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    });
    return { status: response.status, data: await response.json() as Record<string, unknown> };
  };
  const post = (method: string, path: string, body: unknown) => call(method, "/_matrix/client/v3" + path, body);
  const signIn = async (user: string) => {
    token = "";
    token = String((await post("POST", "/login", {
      type: "m.login.password", identifier: { type: "m.id.user", user }, password: user + "-koalachat-lab",
    })).data.access_token);
    return token;
  };
  // The lab server slows senders down; the test account is exempted so that a history can be written.
  await signIn(admin);
  const lifted = await call("POST", `/_synapse/admin/v1/users/${encodeURIComponent(`@${account}:koalachat.test`)}/override_ratelimit`,
    { messages_per_second: 0, burst_count: 0 });
  expect(lifted.status).toBe(200);
  await signIn(account);
  const room = String((await post("POST", "/createRoom", { name: "Langer Verlauf" })).data.room_id);
  const count = 90;
  for (let index = 0; index < count; index++) {
    const sent = await post("PUT", `/rooms/${encodeURIComponent(room)}/send/m.room.message/s${index}`,
      { msgtype: "m.text", body: "Nachricht " + index });
    expect(sent.status).toBe(200);
  }
  const directory = await mkdtemp(join(tmpdir(), "koalachat-stats-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: directory } });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver", { exact: true }).fill(homeserver);
    await page.getByLabel("Benutzername").fill(account);
    await page.getByLabel("Passwort").fill(password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden");
    await page.locator(`#rooms [data-room-id="${room}"]`).click();
    await page.locator("#room-actions > summary").click();
    await page.locator("#open-stats").click();
    const stats = page.locator("#room-stats");
    await expect(stats.locator("#stats-coverage")).toContainText("noch nicht geladen");
    await stats.getByRole("button", { name: "Ganzen Verlauf laden" }).click();
    await expect(stats.locator("#stats-coverage")).toContainText(`Ganzer Verlauf: ${count} Nachrichten`, { timeout: 30_000 });
    await expect(stats.locator('td[data-column="messages"]')).toHaveText(String(count));
    await expect(stats.locator('td[data-column="started"]')).toHaveText("1");
  } finally {
    await desktop.close().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});
