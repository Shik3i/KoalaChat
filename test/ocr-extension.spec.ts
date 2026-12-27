import { _electron, expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Desktop OCR installs official language models and recognizes a selected image locally", async () => {
  test.skip(process.env.KOALA_TEST_EXTENSION_UPSTREAMS !== "1", "Requires direct upstream network access");
  const account = "ocr-" + Date.now();
  execFileSync("docker", ["compose", "run", "--rm", "accounts", account], { timeout: 45_000 });
  const profile = await mkdtemp(join(tmpdir(), "koalachat-ocr-"));
  const keyFile = join(process.cwd(), "extensions", "catalog-public.pem");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const catalog = JSON.parse(await readFile(join(process.cwd(), "extensions", "catalog.json"), "utf8"));
  const [major, minor, patch] = catalog.extensions[1].version.split(".").map(Number);
  catalog.extensions[1].version = [major, minor, patch + 1].join(".");
  function signRelease(revision: number) {
    const payload = Buffer.from(JSON.stringify({ revision, expiresAt: Date.now() + 120_000, catalog }));
    return JSON.stringify({ payload: payload.toString("base64"), signature: sign(null, payload, privateKey).toString("base64") });
  }
  await writeFile(keyFile, publicKey.export({ type: "spki", format: "pem" }), { flag: "wx" });
  let desktop: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
    const page = await desktop.firstWindow();
    await page.locator("#server").fill("http://127.0.0.1:8008");
    await page.locator("#user").fill(account);
    await page.locator("#password").fill(account + "-koalachat-lab");
    await page.locator("#login-form button[type=submit], #login-form button:not([type])").click();
    await page.locator("#open-settings").click();
    await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
    await page.getByRole("button", { name: "Geräteidentität einrichten", exact: true }).click();
    const identity = page.locator("#identity-status");
    const password = page.getByLabel("Passwort zur Einrichtung");
    await expect(identity).toHaveText(/^(Der Homeserver verlangt dein Passwort\.|Geräteidentität eingerichtet\.)/);
    if (await password.isVisible()) {
      await password.fill(account + "-koalachat-lab");
      await page.getByRole("button", { name: "Einrichtung bestätigen", exact: true }).click();
    }
    await expect(identity).toContainText("Geräteidentität eingerichtet.");
    await page.locator('[data-settings-page="extensions"]').click();
    await expect(page.locator("#ocr-workbench")).toBeHidden();
    await page.locator('[data-ext-tab="official"]').click();
    await page.locator('[data-ext-card="ocr"] .ext-card-pick').click();
    await expect(page.locator('[data-ext-card="ocr"]')).toContainText("Offiziell");
    await page.locator("#ocr-install").click();
    await expect(page.locator("#ocr-toggle")).toBeVisible({ timeout: 90_000 });
    await expect(page.locator("#ocr-workbench")).toBeHidden();
    await page.locator("#ocr-toggle").click();
    await expect(page.locator("#ocr-workbench")).toBeVisible();
    await desktop.evaluate((_, envelope) => {
      const fetch = globalThis.fetch;
      globalThis.fetch = (input, init) => typeof input === "string" &&
        input === "https://raw.githubusercontent.com/Shik3i/KoalaChat/main/extensions/extension-catalog.json"
        ? Promise.resolve(new Response(envelope)) : fetch(input, init);
    }, signRelease(2));
    await page.locator("#extension-update").click();
    await expect(page.locator("#extension-update-status")).toHaveText("Erweiterungen wurden aktualisiert.");
    await desktop.evaluate((_, envelope) => {
      const fetch = globalThis.fetch;
      globalThis.fetch = (input, init) => typeof input === "string" &&
        input === "https://raw.githubusercontent.com/Shik3i/KoalaChat/main/extensions/extension-catalog.json"
        ? Promise.resolve(new Response(envelope)) : fetch(input, init);
    }, signRelease(1));
    await page.locator("#extension-update").click();
    await expect(page.locator("#extension-update-status")).toHaveText("Das Erweiterungsupdate konnte nicht angewendet werden.");
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1000;
      canvas.height = 200;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "black";
      context.font = "48px Arial";
      context.fillText("KoalaChat reads this text", 35, 85);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await page.locator("#ocr-image").setInputFiles({
      name: "ocr-fixture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
    });
    const external = /^https:/u;
    await page.route(external, (route) => route.abort());
    await page.locator("#ocr-start").click();
    await expect(page.locator("#ocr-result")).toHaveValue("KoalaChat reads this text");
    await page.unroute(external);
    await page.keyboard.press("Escape");
    await page.locator("#compose-room").click();
    await page.locator("#open-self-chat").click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Anhänge auswählen" }).click();
    await (await chooser).setFiles({
      name: "ocr-fixture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
    });
    await expect(page.locator("#attachment-queue li").filter({ hasText: "ocr-fixture.png" })).toContainText("Bereit");
    await page.locator("#send").click();
    await expect(page.locator("#attachment-queue li").filter({ hasText: "ocr-fixture.png" })).toHaveCount(0);
    await page.getByRole("button", { name: "Bild öffnen: ocr-fixture.png", exact: true }).click();
    await page.locator("#attachment-ocr").click();
    await expect(page.locator("#attachment-text")).toHaveText("KoalaChat reads this text");
    await expect(page.locator("#attachment-copy")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="extensions"]').click();
    await page.locator('[data-ext-card="ocr"] .ext-card-pick').click();
    await expect(page.locator('[data-ext-switch="ocr"]').first()).toHaveAttribute("aria-checked", "true");
    await page.locator("#ocr-toggle").click();
    await expect(page.locator('[data-ext-switch="ocr"]').first()).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("#ocr-result")).toHaveValue("");
    await expect(page.locator("#ocr-workbench")).toBeHidden();
    await page.locator("#ocr-uninstall").click();
    await expect(page.locator("#ocr-install")).toBeVisible();
  } finally {
    await desktop?.close();
    await unlink(keyFile);
    await rm(profile, { recursive: true, force: true });
  }
});
