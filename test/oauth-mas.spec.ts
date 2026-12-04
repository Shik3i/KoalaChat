import { _electron, chromium, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { answerConfirm } from "./helpers/confirm";
import { tmpdir } from "node:os";
import { join } from "node:path";

// OAuth 2.0 sign-in against the MAS lab (`docker compose --profile mas up -d --wait synapse-mas`),
// the same delegated auth matrix.org uses. The lab issues access tokens for 75 s, so the
// session has to refresh while it syncs.
const homeserver = "http://localhost:8018";
const mas = "http://localhost:8090";

async function labUp(): Promise<boolean> {
  try {
    const response = await fetch(homeserver + "/_matrix/client/v1/auth_metadata", { signal: AbortSignal.timeout(3000) });
    return response.ok;
  } catch {
    return false;
  }
}

test("OAuth 2.0 sign-in through MAS refreshes tokens and signs out by revocation", async () => {
  test.skip(!await labUp(), "MAS lab is not running");
  test.setTimeout(240_000);
  const profile = await mkdtemp(join(tmpdir(), "koalachat-oauth-"));
  const urlFile = join(profile, "browser-login-url");
  const desktop = await _electron.launch({
    args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile, KOALA_TEST_BROWSER_LOGIN_FILE: urlFile },
  });
  const browser = await chromium.launch();
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(homeserver);
    const button = page.locator("#sso-login");
    await expect(button).toHaveText("Weiter mit localhost:8018");
    await expect(button).toHaveClass(/primary/u);
    await expect(page.locator("#password-field")).toBeHidden();
    await expect(page.locator("#user-field")).toBeHidden();
    await button.click();
    await expect.poll(() => readFile(urlFile, "utf8").catch(() => ""), { timeout: 20_000 }).toContain(mas + "/authorize");
    const authorize = new URL(await readFile(urlFile, "utf8"));
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("scope")).toMatch(/urn:matrix:client:api:\* urn:matrix:client:device:[A-Z]{10}$/u);
    expect(authorize.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/u);

    // The person signs in on the server's own page in the system browser.
    const web = await browser.newPage();
    await web.goto(authorize.href);
    await web.locator('input[name="username"]').fill("dana");
    await web.locator('input[name="password"]').fill("dana-koalachat-lab");
    await web.locator('button[type="submit"]').first().click();
    const consent = web.locator('form button[type="submit"]').first();
    await expect(web.locator("body")).toContainText(/KoalaChat|Anmeldung erfolgreich/u, { timeout: 20_000 });
    if (!web.url().startsWith("http://127.0.0.1")) await consent.click();
    await expect(web.locator("h1")).toHaveText("Anmeldung erfolgreich", { timeout: 20_000 });

    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 60_000 });
    await expect(page.locator("#account")).toHaveText("@dana:koalachat-mas.test");

    // The renderer never sees the refresh token.
    const stored = await page.evaluate(async () => JSON.parse(await (window as unknown as {
      koalaPlatform: { load(key: string): Promise<string> } }).koalaPlatform.load("session")));
    expect(stored.refreshToken).toBeUndefined();
    expect(stored.oauth).toBeUndefined();
    expect(stored.refreshable).toBe(true);
    expect(stored.accountUrl).toBe(mas + "/account/");
    const firstToken = stored.accessToken as string;

    // Past the 75 s lifetime the session keeps syncing on a refreshed token, and the old one is dead.
    await page.waitForTimeout(95_000);
    await expect(page.locator("#sync")).toHaveText("Verbunden");
    await expect(page.locator("#expired-session")).toBeHidden();
    const current = await page.evaluate(async () => JSON.parse(await (window as unknown as {
      koalaPlatform: { load(key: string): Promise<string> } }).koalaPlatform.load("session")).accessToken as string);
    expect(current).not.toBe(firstToken);
    const whoami = (token: string) => fetch(homeserver + "/_matrix/client/v3/account/whoami", {
      headers: { authorization: "Bearer " + token } }).then((response) => response.status);
    expect(await whoami(firstToken)).toBe(401);
    expect(await whoami(current)).toBe(200);

    // Signing out revokes the session at MAS.
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="account"]').click();
    await page.locator("#logout").click();
    await answerConfirm(page);
    await expect(page.locator("#server")).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => whoami(current), { timeout: 15_000 }).toBe(401);
  } finally {
    await browser.close();
    await desktop.close();
    await rm(profile, { recursive: true, force: true });
  }
});
