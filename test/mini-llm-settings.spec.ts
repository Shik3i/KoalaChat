import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Settings shows the embedded Mini-LLM card with Qwen3-1.7B metadata and Install button", async () => {
  test.skip(process.platform !== "win32", "Catalog pins the Windows x64 mini-LLM package");
  const profile = await mkdtemp(join(tmpdir(), "koalachat-mini-llm-ui-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await desktop.firstWindow();
    // Create a minimal local session via login mock? Open settings directly only if logged in; instead verify via Synapse lab user if available.
    const server = page.locator("#server");
    await server.waitFor({ state: "visible", timeout: 15_000 });
    await server.fill("http://127.0.0.1:8008");
    await page.locator("#user").fill("alice");
    await page.locator("#password").fill("alice-koalachat-lab");
    await page.locator("#login-form button[type=submit], #login-form button:not([type])").click();
    await expect(page.locator("#open-settings")).toBeVisible({ timeout: 25_000 });
    await page.locator("#open-settings").click();
    await page.locator('[data-settings-page="extensions"]').click();
    await page.locator('[data-ext-tab="official"]').click();
    const card = page.locator('[data-ext-card="mini-llm"]');
    await expect(card).toBeVisible();
    await card.locator(".ext-card-pick").click();
    const detail = page.locator('[data-ext-detail="mini-llm"]');
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("Qwen3-1.7B-Q4_K_M.gguf");
    await expect(detail).toContainText("llama.cpp b13718");
    await expect(page.locator("#mini-llm-install")).toBeVisible();
  } finally {
    await desktop.close();
    await rm(profile, { recursive: true, force: true });
  }
});
