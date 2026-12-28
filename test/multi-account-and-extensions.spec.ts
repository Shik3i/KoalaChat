import { _electron, expect, test } from "@playwright/test";
import { answerConfirm } from "./helpers/confirm";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expandSlashCommand, matchingSlashCommands } from "../src/extensions";
import { defaultPreferences } from "../src/preferences";
import { defaultAppearance } from "../src/settings";
import { parseSafeCssVars, parseThemePack, serializeThemePack } from "../src/theme-engine";

function createMockMatrixServer(userId: string, roomId: string, roomName: string) {
  let syncCount = 0;
  const sentBodies: string[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "content-type": "application/json",
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString("utf8");
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply(null, 204);
    if (url.pathname.endsWith("/login")) return reply({ user_id: userId, device_id: "DEV1", access_token: "tok-" + userId });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (url.pathname.includes("/keys/changes")) return reply({ changed: [], left: [] });
    if (request.method === "GET" && url.pathname.includes("/profile/")) return reply({ displayname: userId });
    if (request.method === "PUT" && url.pathname.includes("/send/m.room.message/")) {
      const parsed = JSON.parse(raw);
      sentBodies.push(String(parsed.body ?? ""));
      return reply({ event_id: "$ev-" + sentBodies.length });
    }
    if (url.pathname.endsWith("/sync")) {
      const since = url.searchParams.get("since");
      if (!since) {
        syncCount = 1;
        return reply({
          next_batch: "b1",
          rooms: {
            join: {
              [roomId]: {
                state: {
                  events: [
                    { event_id: "$c", type: "m.room.create", state_key: "", sender: userId, origin_server_ts: 1, content: { creator: userId } },
                    { event_id: "$m", type: "m.room.member", state_key: userId, sender: userId, origin_server_ts: 2, content: { membership: "join" } },
                    { event_id: "$n", type: "m.room.name", state_key: "", sender: userId, origin_server_ts: 3, content: { name: roomName } },
                  ],
                },
                timeline: { events: [] },
              },
            },
          },
        });
      }
      const timer = setTimeout(() => reply({ next_batch: "b" + (++syncCount) }), 500);
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });
  return { server, sentBodies };
}

test("Extensions slash commands and theme pack sanitization validate safely", () => {
  const snippets = [{ trigger: "hallo", expansion: "Hallo zusammen!" }];
  expect(matchingSlashCommands("/sp", snippets).map((c) => c.trigger)).toEqual(["spoiler"]);
  expect(matchingSlashCommands("/ha", snippets).map((c) => c.trigger)).toEqual(["hallo"]);
  expect(expandSlashCommand("/shrug Test", snippets)).toEqual({ text: "Test ¯\\_(ツ)_/¯" });
  expect(expandSlashCommand("/spoiler geheim", snippets)).toEqual({ text: "||geheim||", markdown: true });
  expect(expandSlashCommand("/hallo Team", snippets)).toEqual({ text: "Hallo zusammen! Team" });

  expect(parseSafeCssVars("--koala-glow: 1px;\ncolor: red;\n--koala-bad: url(https://evil.invalid)")).toEqual([
    ["--koala-glow", "1px"],
  ]);

  const maliciousPack = {
    format: "koalachat.theme",
    version: 1,
    appearance: defaultAppearance,
    preferences: { ...defaultPreferences, allowUnverifiedDevices: true, customOwnBubble: "#223344", slashSnippets: snippets },
  };
  const parsed = parseThemePack(maliciousPack, { ...defaultPreferences, allowUnverifiedDevices: false });
  expect(parsed).toBeDefined();
  expect(parsed!.preferences.allowUnverifiedDevices).toBe(false);
  expect(parsed!.preferences.customOwnBubble).toBe("#223344");
  expect(parsed!.preferences.slashSnippets).toEqual([]);
  expect(JSON.parse(serializeThemePack(defaultAppearance, { ...defaultPreferences, allowUnverifiedDevices: true })).preferences.allowUnverifiedDevices)
    .toBe(false);
});

test("Multi-account connects two homeservers in parallel, switches filter cleanly, and runs theme v2 + extensions", async () => {
  const mockA = createMockMatrixServer("@alpha:server-a.test", "!roomA:server-a.test", "Alpha Chat");
  const mockB = createMockMatrixServer("@beta:server-b.test", "!roomB:server-b.test", "Beta Chat");
  await new Promise<void>((r) => mockA.server.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => mockB.server.listen(0, "127.0.0.1", r));
  const addrA = mockA.server.address() as { port: number };
  const addrB = mockB.server.address() as { port: number };
  const urlA = `http://127.0.0.1:${addrA.port}`;
  const urlB = `http://127.0.0.1:${addrB.port}`;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-multi-"));

  let desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    let page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(urlA);
    await page.getByLabel("Benutzername").fill("alpha");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await expect(page.locator("#rooms .entry").filter({ hasText: "Alpha Chat" })).toBeVisible();

    // Connect second Matrix account in parallel
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="account"]').click();
    await page.locator("#extra-account-disclosure summary").click();
    await page.locator("#extra-server").fill(urlB);
    await page.locator("#extra-user").fill("beta");
    await page.locator("#extra-password").fill("secret");
    await page.locator("#extra-connect").click();
    await expect(page.locator("#settings-status")).toHaveText("Weiteres Konto verbunden.", { timeout: 20_000 });
    await expect(page.locator("#extra-account-list")).toContainText("@beta:server-b.test");

    // Add custom slash snippet & theme pack security test
    await page.locator('[data-settings-page="extensions"]').click();
    await page.locator('[data-ext-card="snippets"] .ext-card-pick').click();
    await page.locator("#snippet-trigger").fill("gruss");
    await page.locator("#snippet-expansion").fill("Viele Grüße");
    await page.locator("#snippet-add").click();
    await expect(page.locator("#snippet-list")).toContainText("/gruss");

    await page.locator('[data-settings-page="appearance"]').click();
    await page.locator("#theme-pack-import").setInputFiles({
      name: "custom.koalatheme.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({
        format: "koalachat.theme",
        version: 1,
        appearance: defaultAppearance,
        preferences: {
          ...defaultPreferences,
          allowUnverifiedDevices: true,
          customOwnBubble: "#223344",
          customCssVars: "--koala-glow: 1px;\nbackground: url(https://evil.invalid)",
          slashSnippets: [{ trigger: "gruss", expansion: "Viele Grüße" }],
        },
      })),
    });
    await expect(page.locator("#settings-status")).toContainText("Theme-Paket geladen");
    await page.locator("#settings-close").click();

    // Verify theme applied safely without lowering device verification security
    const themeState = await page.evaluate(() => ({
      ownBubble: document.documentElement.style.getPropertyValue("--own-bubble"),
      koalaGlow: document.documentElement.style.getPropertyValue("--koala-glow"),
    }));
    expect(themeState).toEqual({ ownBubble: "#223344", koalaGlow: "1px" });
    await expect(page.locator("#trust-chip")).not.toHaveAttribute("data-unverified-mode", "true");

    // Both rooms visible in unified list, account switcher works
    await expect(page.locator("#rooms .entry").filter({ hasText: "Alpha Chat" })).toBeVisible();
    await expect(page.locator("#rooms .entry").filter({ hasText: "Beta Chat" })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("#account-switcher button")).toHaveCount(3);
    await page.locator("#account-switcher button", { hasText: "beta" }).click();
    await expect(page.locator("#rooms .entry").filter({ hasText: "Alpha Chat" })).toHaveCount(0);
    await expect(page.locator("#rooms .entry").filter({ hasText: "Beta Chat" })).toBeVisible();

    // Send slash command message in secondary account's room -> delivered to Server B
    await page.locator("#rooms .entry").filter({ hasText: "Beta Chat" }).click();
    await page.locator("#unlock-plaintext").click();
    await answerConfirm(page, true);
    await page.locator("#draft").fill("/gruss an Team");
    await page.locator("#draft").press("Enter");
    await expect.poll(() => mockB.sentBodies).toEqual(["Viele Grüße an Team"]);
    expect(mockA.sentBodies).toEqual([]);

    // Restart client and confirm extra session persists across restarts
    await desktop.close();
    desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
    page = await desktop.firstWindow();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await expect(page.locator("#rooms .entry").filter({ hasText: "Beta Chat" })).toBeVisible({ timeout: 20_000 });
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((done) => mockA.server.close(() => done()));
    await new Promise<void>((done) => mockB.server.close(() => done()));
    await rm(profile, { force: true, recursive: true });
  }
});
