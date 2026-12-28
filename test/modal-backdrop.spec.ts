import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultPreferences, parsePreferences } from "../src/preferences";
import { defaultAppearance } from "../src/settings";
import { parseThemePack, serializeThemePack } from "../src/theme-engine";

test("modal backdrop preferences parse safely and round-trip through theme packs", () => {
  const custom = {
    ...defaultPreferences,
    modalBackdropStyle: "blur" as const,
    modalBackdropBlur: 24,
    modalBackdropDim: 35,
  };
  expect(parsePreferences({ modalBackdropStyle: "invalid", modalBackdropBlur: 99, modalBackdropDim: 120 })).toMatchObject({
    modalBackdropStyle: "frost",
    modalBackdropBlur: 32,
    modalBackdropDim: 90,
  });
  const exported = JSON.parse(serializeThemePack(defaultAppearance, custom));
  expect(exported.preferences.modalBackdropStyle).toBe("blur");
  expect(exported.preferences.modalBackdropBlur).toBe(24);
  expect(exported.preferences.modalBackdropDim).toBe(35);
  const parsed = parseThemePack(exported, defaultPreferences);
  expect(parsed?.preferences.modalBackdropStyle).toBe("blur");
  expect(parsed?.preferences.modalBackdropBlur).toBe(24);
  expect(parsed?.preferences.modalBackdropDim).toBe(35);
});

test("Settings backdrop controls update live CSS variables and image lightbox is frameless with floating controls", async () => {
  const profile = await mkdtemp(join(tmpdir(), "koalachat-lightbox-"));
  const app = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  try {
    const page = await app.firstWindow();
    const server = page.locator("#server");
    await server.waitFor({ state: "visible", timeout: 15_000 });
    await server.fill("http://127.0.0.1:8008");
    await page.locator("#user").fill("alice");
    await page.locator("#password").fill("alice-koalachat-lab");
    await page.locator("#login-form button[type=submit], #login-form button:not([type])").click();
    await expect(page.locator("#open-settings")).toBeVisible({ timeout: 25_000 });
    await page.locator("#open-settings").click();
    const styleSelect = page.locator("#pref-modal-backdrop-style");
    const blurRange = page.locator("#pref-modal-backdrop-blur");
    const dimRange = page.locator("#pref-modal-backdrop-dim");
    await page.locator("#modal-backdrop-disclosure summary").click();
    await expect(styleSelect).toBeAttached();
    await styleSelect.selectOption("blur");
    await blurRange.fill("18");
    await blurRange.dispatchEvent("input");
    await dimRange.fill("40");
    await dimRange.dispatchEvent("input");

    const appliedBlur = await page.evaluate(() => ({
      mode: document.documentElement.dataset.modalBackdrop,
      filter: document.documentElement.style.getPropertyValue("--modal-backdrop-filter"),
      alpha: document.documentElement.style.getPropertyValue("--modal-backdrop-alpha"),
    }));
    expect(appliedBlur).toEqual({ mode: "blur", filter: "blur(18px)", alpha: "0.40" });

    await styleSelect.selectOption("dim");
    await expect(blurRange).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--modal-backdrop-filter"))).toBe("none");

    await styleSelect.selectOption("frost");
    await expect(blurRange).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--modal-backdrop-filter"))).toContain("saturate(145%)");
    await page.evaluate(() => (document.getElementById("settings") as HTMLDialogElement | null)?.close());

    // Verify frameless minimalist lightbox geometry across images/GIFs, videos, PDFs, and text previews.
    const results = await page.evaluate(() => {
      const dlg = document.getElementById("attachment") as HTMLDialogElement;
      const img = document.getElementById("attachment-image") as HTMLImageElement;
      const video = document.getElementById("attachment-video") as HTMLVideoElement;
      const pdf = document.getElementById("attachment-pdf")!;
      const text = document.getElementById("attachment-text")!;
      const zoom = document.getElementById("attachment-zoom-bar")!;
      const out: Record<string, { border: string; bg: string; actionsPos: string; actionsOpacity: string; headOpacity: string }> = {};
      for (const mode of ["image", "video", "pdf", "text"] as const) {
        dlg.dataset.mode = mode;
        dlg.dataset.chrome = "visible";
        img.hidden = mode !== "image";
        video.hidden = mode !== "video";
        pdf.hidden = mode !== "pdf";
        text.textContent = mode === "text" ? "hello world" : "";
        zoom.hidden = mode === "video" || mode === "text";
        dlg.showModal();
        const cs = getComputedStyle(dlg);
        const actionsCs = getComputedStyle(dlg.querySelector(".attachment-actions")!);
        const headCs = getComputedStyle(dlg.querySelector(".attachment-head")!);
        out[mode] = {
          border: cs.borderTopWidth,
          bg: cs.backgroundColor,
          actionsPos: actionsCs.position,
          actionsOpacity: actionsCs.opacity,
          headOpacity: headCs.opacity,
        };
        dlg.close();
      }
      delete dlg.dataset.mode;
      delete dlg.dataset.chrome;
      img.hidden = video.hidden = pdf.hidden = true;
      text.textContent = "";
      zoom.hidden = true;
      return out;
    });
    for (const mode of ["image", "video", "pdf", "text"] as const) {
      expect(results[mode].border).toBe("0px");
      expect(results[mode].bg).toBe("rgba(0, 0, 0, 0)");
      expect(results[mode].actionsPos).toBe("fixed");
      expect(results[mode].actionsOpacity).toBe("1");
      expect(results[mode].headOpacity).toBe("1");
    }

    // Verify the loading preview is never artificially blurred behind the lightbox.
    const previewFilter = await page.evaluate(() => {
      const dlg = document.getElementById("attachment") as HTMLDialogElement;
      const img = document.getElementById("attachment-image") as HTMLImageElement;
      dlg.dataset.mode = "image";
      dlg.dataset.loading = "true";
      img.dataset.preview = "true";
      img.hidden = false;
      dlg.showModal();
      const filter = getComputedStyle(img).filter;
      dlg.close();
      delete dlg.dataset.mode;
      delete dlg.dataset.loading;
      delete img.dataset.preview;
      img.hidden = true;
      return filter;
    });
    expect(previewFilter).toBe("none");

    // Verify media bubbles hug their image tightly with the timestamp directly underneath, flush right.
    const bubbleMetrics = await page.evaluate(() => {
      document.documentElement.dataset.chatStyle = "bubbles";
      const timeline = document.getElementById("timeline")!;
      const article = document.createElement("article");
      article.className = "last-by-sender";
      const meta = document.createElement("div");
      meta.className = "message-meta";
      const strong = document.createElement("strong");
      strong.textContent = "Justus";
      meta.append(strong);
      const attachments = document.createElement("div");
      attachments.className = "message-attachments";
      const card = document.createElement("button");
      card.className = "inline-image-card has-thumbnail";
      const box = document.createElement("span");
      box.className = "inline-preview-box";
      box.style.width = "310px";
      box.style.height = "180px";
      card.append(box);
      attachments.append(card);
      const foot = document.createElement("span");
      foot.className = "message-foot";
      const time = document.createElement("time");
      time.textContent = "13:42";
      foot.append(time);
      article.append(meta, attachments, foot);
      timeline.append(article);
      const ar = article.getBoundingClientRect();
      const br = box.getBoundingClientRect();
      const fr = foot.getBoundingClientRect();
      article.remove();
      return {
        bubbleWidth: Math.round(ar.width),
        imageWidth: Math.round(br.width),
        leftGap: Math.round(br.left - ar.left),
        rightGap: Math.round(ar.right - br.right),
        footTop: Math.round(fr.top),
        imageBottom: Math.round(br.bottom),
        footRightGap: Math.round(ar.right - fr.right),
      };
    });
    expect(bubbleMetrics.bubbleWidth - bubbleMetrics.imageWidth).toBeLessThanOrEqual(24);
    expect(Math.abs(bubbleMetrics.leftGap - bubbleMetrics.rightGap)).toBeLessThanOrEqual(2);
    expect(bubbleMetrics.footTop).toBeGreaterThanOrEqual(bubbleMetrics.imageBottom);
    expect(bubbleMetrics.footRightGap).toBeLessThanOrEqual(16);
  } finally {
    await app.close();
    await rm(profile, { recursive: true, force: true });
  }
});
