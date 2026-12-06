import { _electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a pasted or picked image waits in the composer, Enter sends it, and the sender sees its preview", async () => {
  const homeserver = "http://127.0.0.1:8008";
  const account = "files-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const password = account + "-koalachat-lab";
  execFileSync("docker", ["compose", "run", "--rm", "accounts", account], { timeout: 45_000 });
  const login = await (await fetch(homeserver + "/_matrix/client/v3/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user: account }, password }),
  })).json() as { access_token: string };
  const room = String((await (await fetch(homeserver + "/_matrix/client/v3/createRoom", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + login.access_token },
    body: JSON.stringify({ name: "Bilder", initial_state: [{ type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } }] }),
  })).json() as { room_id: string }).room_id);
  const image = await readFile("public/brand/icon-192.png");

  const directory = await mkdtemp(join(tmpdir(), "koalachat-files-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: directory } });
  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver", { exact: true }).fill(homeserver);
    await page.getByLabel("Benutzername").fill(account);
    await page.getByLabel("Passwort").fill(password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden");
    await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
    await page.getByRole("button", { name: "Geräteidentität einrichten", exact: true }).click();
    const identity = page.locator("#identity-status");
    const secret = page.getByLabel("Passwort zur Einrichtung");
    await expect(identity).toHaveText(/^(Der Homeserver verlangt dein Passwort\.|Geräteidentität eingerichtet\.)/);
    if (await secret.isVisible()) {
      await secret.fill(password);
      await page.getByRole("button", { name: "Einrichtung bestätigen", exact: true }).click();
    }
    await expect(identity).toContainText("Geräteidentität eingerichtet.");
    await page.locator("#settings-close").click();
    await page.locator(`#rooms [data-room-id="${room}"]`).click();
    // A photo-sized JPEG: the preview must also work for what cameras produce, not just tiny icons.
    const photo = Buffer.from(await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(3000, 2000);
      const context = canvas.getContext("2d")!;
      for (let i = 0; i < 400; i++) {
        context.fillStyle = `hsl(${i * 7 % 360} 70% 50%)`;
        context.fillRect(Math.random() * 3000, Math.random() * 2000, 300, 300);
      }
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    }));
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Anhänge auswählen" }).click();
    await (await chooser).setFiles([{ name: "foto.jpg", mimeType: "image/jpeg", buffer: photo }]);
    const row = page.locator("#attachment-queue li").filter({ hasText: "foto.jpg" });
    await expect(row.locator(".queue-thumb")).toBeVisible();
    await expect(row).toContainText("Bereit");
    // No text typed: Enter alone sends the picture.
    await page.locator("#draft").press("Enter");
    await expect(row).toHaveCount(0);
    const preview = page.locator("#timeline .inline-preview-image");
    await expect(preview).toBeVisible({ timeout: 20_000 });
    expect(await preview.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    // A pasted picture without a declared type is still a picture, not a plain file.
    const typeless = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Anhänge auswählen" }).click();
    await (await typeless).setFiles([{ name: "image.png", mimeType: "", buffer: image }]);
    await page.locator("#draft").press("Enter");
    // The timeline only keeps rows near the window, so the first photo may have scrolled away: look for the second by name.
    const second = page.getByRole("button", { name: "Bild öffnen: image.png", exact: true });
    await expect(second).toHaveClass(/has-thumbnail/u, { timeout: 20_000 });
  } finally {
    await desktop.close().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});
