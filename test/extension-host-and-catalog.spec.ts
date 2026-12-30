import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { ExtensionHost, type ExtensionContext, type KoalaExtension } from "../src/extension-host";
import { clearSettingsSemanticCache, createSettingsSemanticScorer } from "../src/settings-search-semantic";

const require = createRequire(import.meta.url);
const { verifyCatalog, bundledCatalog } = require("../dist-main/extension-catalog.cjs") as typeof import("../desktop/extension-catalog.cts");

test("ExtensionHost validates apiVersion, exposes AbortSignal and runs onDispose on disable", () => {
  const events: string[] = [];
  let capturedSignal: AbortSignal | undefined;
  const ctx = (): ExtensionContext => ({
    status: () => {}, copyText: async () => {}, copyImage: async () => {},
    readClipboardImage: async () => null, download: async () => {}, insertDraft: () => {},
    attachFile: () => {}, openLink: async () => {}, showPanel: () => ({ close: () => {} }),
  });
  const ext: KoalaExtension = {
    id: "demo-ext", apiVersion: 1, name: () => "Demo", description: () => "Demo", enabledByDefault: true,
    onEnable: (c) => {
      capturedSignal = c.signal;
      c.onDispose?.(() => events.push("disposed"));
      events.push("enabled");
    },
  };
  const host = new ExtensionHost([ext], () => ({ "demo-ext": true }), ctx);
  host.notifyToggle("demo-ext", true);
  expect(events).toEqual(["enabled"]);
  expect(capturedSignal?.aborted).toBe(false);
  host.notifyToggle("demo-ext", false);
  expect(capturedSignal?.aborted).toBe(true);
  expect(events).toEqual(["enabled", "disposed"]);

  const badExt = { ...ext, id: "bad-ext", apiVersion: 99 as unknown as 1 };
  expect(() => new ExtensionHost([badExt], () => ({}), ctx)).toThrow(/apiVersion/iu);
});

test("Settings semantic scorer caches static entries per locale and falls back on errors", async () => {
  clearSettingsSemanticCache();
  let embedCalls = 0;
  let locale = "de";
  const scorer = createSettingsSemanticScorer(async (texts) => {
    embedCalls += 1;
    return texts.map((t) => (t.toLowerCase().includes("schrift") || t.toLowerCase().includes("font") ? [1, 0] : [0, 1]));
  }, () => locale, 0.5);
  const fakeEl = {} as HTMLElement;
  const entries = [
    { id: "font-size", label: "Schriftgröße", section: "Darstellung", element: fakeEl },
    { id: "mic-gain", label: "Mikrofon", section: "Anrufe", element: fakeEl },
  ];
  const first = await scorer("font", entries);
  expect(first?.get("font-size")).toBeCloseTo(1);
  expect(first?.has("mic-gain")).toBe(false);
  expect(embedCalls).toBe(2); // 1 batch for entries + 1 for query

  // Second query reuses cached entry vectors (only 1 call for query).
  await scorer("schrift", entries);
  expect(embedCalls).toBe(3);

  // Locale change invalidates cache.
  locale = "en";
  await scorer("font", entries);
  expect(embedCalls).toBe(5);

  // Failing embedder returns undefined cleanly (graceful fallback).
  const broken = createSettingsSemanticScorer(async () => { throw new Error("offline"); }, () => "de");
  expect(await broken("font", entries)).toBeUndefined();
});

test("bundledCatalog stays intact and valid", () => {
  expect(bundledCatalog.extensions).toHaveLength(2);
  expect(typeof verifyCatalog).toBe("function");
});
