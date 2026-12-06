import { _electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("profile pictures load on the desktop, where media only comes through the main process", async () => {
  const homeserver = "http://127.0.0.1:8008";
  const account = "avatar-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const password = account + "-koalachat-lab";
  execFileSync("docker", ["compose", "run", "--rm", "accounts", account], { timeout: 45_000 });
  const login = await (await fetch(homeserver + "/_matrix/client/v3/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user: account }, password }),
  })).json() as { access_token: string; user_id: string };
  const headers = { authorization: "Bearer " + login.access_token };
  const upload = await fetch(homeserver + "/_matrix/media/v3/upload?filename=avatar.png", {
    method: "POST", headers: { ...headers, "content-type": "image/png" }, body: await readFile("public/brand/icon-192.png"),
  });
  const { content_uri } = await upload.json() as { content_uri: string };
  expect((await fetch(`${homeserver}/_matrix/client/v3/profile/${encodeURIComponent(login.user_id)}/avatar_url`, {
    method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ avatar_url: content_uri }),
  })).status).toBe(200);

  const directory = await mkdtemp(join(tmpdir(), "koalachat-avatar-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: directory } });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver", { exact: true }).fill(homeserver);
    await page.getByLabel("Benutzername").fill(account);
    await page.getByLabel("Passwort").fill(password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden");
    const picture = page.locator("#account-avatar .avatar-img");
    await expect(picture).toBeVisible({ timeout: 20_000 });
    expect(await picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  } finally {
    await desktop.close().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});
