import { expect, type Page } from "@playwright/test";

/** Answers the themed confirmation dialog that replaced `window.confirm`. */
export async function answerConfirm(page: Page, accept = true) {
  const dialog = page.locator("#confirm-dialog[open]");
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.locator(accept ? "[data-confirm-accept]" : "[data-confirm-cancel]").click();
  await expect(page.locator("#confirm-dialog[open]")).toHaveCount(0);
}

/** Accepts every confirmation for the rest of the page's lifetime (until reload). */
export async function autoConfirm(page: Page) {
  await page.evaluate(() => {
    const scope = window as unknown as { koalaAutoConfirm?: number };
    if (scope.koalaAutoConfirm) return;
    scope.koalaAutoConfirm = window.setInterval(() => {
      document.querySelector<HTMLButtonElement>("#confirm-dialog[open] [data-confirm-accept]")?.click();
    }, 50);
  });
}
