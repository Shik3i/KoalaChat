import { _electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const homeserver = "http://127.0.0.1:8008";

/** A small but complete PDF: one page per line of text, each with a black bar to find on the canvas. */
function pdfDocument(lines: string[]): Buffer {
  const pages = lines.map((_, index) => 4 + index * 2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((id) => `${id} 0 R`).join(" ")}] /Count ${lines.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...lines.flatMap((line, index) => {
      const content = `0 0 0 rg 40 760 515 40 re f BT /F1 28 Tf 60 700 Td (${line}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pages[index] + 1} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

async function login(page: Page, account: string) {
  await page.getByLabel("Homeserver").fill(homeserver);
  await page.getByLabel("Benutzername").fill(account);
  await page.getByLabel("Passwort").fill(account + "-koalachat-lab");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.locator("#sync")).toHaveText("Verbunden");
}

async function setUpIdentity(page: Page, account: string) {
  await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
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
  await page.locator("#settings-close").click();
}

async function openChat(page: Page, peer: string) {
  await page.locator("#compose-room").click();
  await page.locator("#invitee").fill(peer);
  await page.getByRole("button", { name: "Chat öffnen", exact: true }).click();
}

async function sendFile(page: Page, name: string, buffer: Buffer) {
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#add-attachments").click();
  await (await chooser).setFiles({ name, mimeType: "application/pdf", buffer });
  await expect(page.locator("#attachment-queue li").filter({ hasText: name })).toContainText("Bereit");
  await page.locator("#send").click();
  await expect(card(page, name)).toBeVisible();
}

const card = (page: Page, name: string) => page.locator("#timeline").getByRole("button", { name: "Öffnen: " + name, exact: true });

/** Pixels of the first page that are clearly dark, which only a drawn page has. */
const darkPixels = (page: Page) => page.locator('#attachment-pdf [data-page="1"] canvas').evaluate((canvas: HTMLCanvasElement) => {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let dark = 0;
  for (let index = 0; index < data.length; index += 4) if (data[index + 3] === 255 && data[index] < 60) dark++;
  return dark;
});

async function readPdf(page: Page, name: string) {
  await card(page, name).click();
  const dialog = page.locator("#attachment");
  await expect(dialog.locator("#attachment-name")).toHaveText(name);
  await expect(dialog.locator("#attachment-status")).toHaveText("2 Seiten");
  const first = dialog.locator('#attachment-pdf [data-page="1"]');
  await expect(first).toHaveAttribute("data-rendered", "true");
  await expect(first.locator(".textLayer")).toContainText("Koala Vertrag Seite eins");
  await expect.poll(() => darkPixels(page)).toBeGreaterThan(5_000);
  const second = dialog.locator('#attachment-pdf [data-page="2"]');
  await second.scrollIntoViewIfNeeded();
  await expect(second).toHaveAttribute("data-rendered", "true");
  await expect(second.locator(".textLayer")).toContainText("Koala Vertrag Seite zwei");
  return dialog;
}

test("a PDF is sent in an encrypted chat and read inside the app on both sides", async ({}, testInfo) => {
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const accounts = { alice: "pdf-a-" + suffix, bob: "pdf-b-" + suffix };
  execFileSync("docker", ["compose", "run", "--rm", "accounts", ...Object.values(accounts)], { timeout: 45_000 });
  const directory = await mkdtemp(join(tmpdir(), "koalachat-pdf-"));
  const opened: ElectronApplication[] = [];
  const launch = async (account: string) => {
    const running = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: join(directory, account) } });
    opened.push(running);
    const page = await running.firstWindow();
    const problems: string[] = [];
    page.on("console", (message) => { if (/Content Security Policy|PDF page could not|pdfjs/iu.test(message.text())) problems.push(message.text()); });
    await login(page, account);
    await setUpIdentity(page, account);
    return { running, page, problems };
  };
  try {
    const alice = await launch(accounts.alice);
    const bob = await launch(accounts.bob);
    await openChat(alice.page, `@${accounts.bob}:koalachat.test`);
    await expect(alice.page.locator("#encryption")).toHaveText("Ende-zu-Ende-verschlüsselt");
    await bob.page.getByRole("button", { name: "Einladungen", exact: true }).click();
    await expect(bob.page.locator("#rooms .entry").first()).toBeVisible();
    await openChat(bob.page, `@${accounts.alice}:koalachat.test`);
    await bob.page.getByRole("button", { name: "Beitreten", exact: true }).click();
    await expect(bob.page.locator("#encryption")).toHaveText("Ende-zu-Ende-verschlüsselt");
    await bob.page.getByRole("button", { name: "Alle", exact: true }).click();

    const document = pdfDocument(["Koala Vertrag Seite eins", "Koala Vertrag Seite zwei"]);
    await sendFile(alice.page, "vertrag.pdf", document);
    await expect(card(bob.page, "vertrag.pdf")).toContainText("PDF");

    await test.step("The recipient reads, zooms and saves the document", async () => {
      const dialog = await readPdf(bob.page, "vertrag.pdf");
      await dialog.locator("#attachment-pdf").evaluate((host) => { host.scrollTop = 0; });
      await expect(dialog.locator('#attachment-pdf [data-page="1"]')).toHaveAttribute("data-rendered", "true");
      const shot = testInfo.outputPath("pdf-viewer.png");
      await bob.page.screenshot({ path: shot });
      await testInfo.attach("pdf-viewer", { path: shot, contentType: "image/png" });
      await dialog.locator('#attachment-pdf [data-page="1"]').scrollIntoViewIfNeeded();
      const sheet = dialog.locator('#attachment-pdf [data-page="1"]');
      const width = (await sheet.boundingBox())!.width;
      await dialog.locator("#attachment-zoom-in").click();
      await expect.poll(async () => (await sheet.boundingBox())!.width).toBeGreaterThan(width * 1.2);
      await sheet.scrollIntoViewIfNeeded();
      await expect(sheet).toHaveAttribute("data-rendered", "true");
      const saved = join(directory, "gespeichert.pdf");
      await bob.running.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, saved);
      await dialog.locator("#attachment-download").click();
      await expect.poll(() => readFile(saved).catch(() => Buffer.alloc(0))).toEqual(document);
      await bob.page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(bob.page.locator("#attachment-pdf canvas")).toHaveCount(0);
    });

    await bob.page.screenshot({ path: testInfo.outputPath("pdf-card.png") });
    await bob.page.getByRole("button", { name: "Einstellungen", exact: true }).click();
    await bob.page.getByRole("button", { name: "Darstellung", exact: true }).click();
    await bob.page.locator("[data-swatch]").first().scrollIntoViewIfNeeded();
    await expect(bob.page.locator("[data-swatch]").first()).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await bob.page.screenshot({ path: testInfo.outputPath("swatches.png") });
    await bob.page.locator("#settings-close").click();

    await test.step("The sender can read the own document, also a second time", async () => {
      for (let round = 0; round < 2; round++) {
        await readPdf(alice.page, "vertrag.pdf");
        await alice.page.keyboard.press("Escape");
      }
    });

    await test.step("A broken document says so and can still be saved", async () => {
      await sendFile(alice.page, "kaputt.pdf", Buffer.from("%PDF-1.4\nnichts davon ist ein Dokument"));
      await card(bob.page, "kaputt.pdf").click();
      const dialog = bob.page.locator("#attachment");
      await expect(dialog.locator("#attachment-status")).toHaveText("Diese PDF kann nicht angezeigt werden. Du kannst sie speichern.");
      await expect(dialog.locator("#attachment-pdf")).toBeHidden();
      await expect(dialog.locator("#attachment-download")).toBeVisible();
    });

    expect([...alice.problems, ...bob.problems]).toEqual([]);
  } finally {
    for (const running of opened) await running.close().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});
