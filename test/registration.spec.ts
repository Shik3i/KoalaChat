import { _electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const homeserver = "http://127.0.0.1:8008";

/** A single-use registration token, created by a throwaway lab administrator. */
async function registrationToken(suffix: string): Promise<string> {
  const admin = "reg-admin-" + suffix;
  const password = admin + "-koalachat-lab";
  execFileSync("docker", ["compose", "run", "--rm", "--entrypoint", "register_new_matrix_user", "accounts",
    "-c", "/lab/homeserver.yaml", "-u", admin, "-p", password, "--admin", "http://synapse:8008"], { timeout: 45_000 });
  const post = async (path: string, body: unknown, token?: string) => {
    const response = await fetch(homeserver + path, {
      method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    });
    expect(response.ok, path).toBe(true);
    return await response.json() as Record<string, string>;
  };
  const login = await post("/_matrix/client/v3/login", {
    type: "m.login.password", identifier: { type: "m.id.user", user: admin }, password,
  });
  return (await post("/_synapse/admin/v1/registration_tokens/new", { uses_allowed: 1 }, login.access_token)).token;
}

test("a new account is created step by step where the homeserver allows it", async ({}, testInfo) => {
  // The lab homeserver reads its configuration at start: `docker compose up -d --force-recreate synapse`.
  const probe = await fetch(homeserver + "/_matrix/client/v3/register", { method: "POST", body: "{}" });
  expect(probe.status, "restart the lab homeserver so that registration is enabled").toBe(401);
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const token = await registrationToken(suffix);
  const account = "neu-" + suffix;
  const directory = await mkdtemp(join(tmpdir(), "koalachat-register-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: directory } });
  try {
    const page = await desktop.firstWindow();
    const start = page.locator("#register-start");
    await expect(start).toBeHidden();
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Homeserver").blur();
    await start.click();
    const form = page.locator("#register-form");
    await expect(form.locator("h2")).toHaveText("Neues Konto auf 127.0.0.1:8008");
    await form.getByRole("button", { name: "Zurück" }).click();
    await expect(form).toHaveCount(0);
    await start.click();

    await form.locator("#register-user").fill(account);
    await form.locator("#register-password").fill(account + "-koalachat-lab");
    await expect(form.locator("#register-availability")).toHaveText("Der Benutzername ist frei.");
    await form.locator("#register-repeat").fill("etwas anderes");
    await form.getByRole("button", { name: "Weiter" }).click();
    await expect(form.getByRole("status")).toHaveText("Die Passwörter stimmen nicht überein.");
    await form.locator("#register-repeat").fill(account + "-koalachat-lab");
    await form.getByRole("button", { name: "Weiter" }).click();

    await expect(form.locator("h2")).toHaveText("Einladungscode");
    await expect(form.locator(".register-progress")).toHaveText("Schritt 2 von 2");
    await form.locator("#register-token").fill("falsches-token");
    await form.getByRole("button", { name: "Weiter" }).click();
    await expect(form.getByRole("status")).toContainText("abgelehnt");
    await testInfo.attach("registration", { body: await page.screenshot(), contentType: "image/png" });
    await page.screenshot({ path: testInfo.outputPath("registration.png") });
    await form.locator("#register-token").fill(token);
    await form.getByRole("button", { name: "Weiter" }).click();

    await expect(page.locator("#sync")).toHaveText("Verbunden");
    await expect(page.locator("#account")).toContainText(account);
  } finally {
    await desktop.close().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});
