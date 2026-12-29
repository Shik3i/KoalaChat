import { expect, test } from "@playwright/test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateAssetPack } from "../src/asset-pack";
import { ExtensionHost, type ExtensionContext, type KoalaExtension } from "../src/extension-host";

test("ExtensionHost exposes composerActions and fires onEnable/onDisable hooks safely", async () => {
  const events: string[] = [];
  const ext: KoalaExtension = {
    id: "sample-ext",
    apiVersion: 1,
    name: () => "Sample",
    description: () => "Sample extension",
    enabledByDefault: false,
    composerActions: [
      { id: "insert", label: () => "Insert Sample", run: () => { events.push("composer"); } },
    ],
    onEnable: () => { events.push("enabled"); },
    onDisable: () => { events.push("disabled"); throw new Error("hook error contained"); },
  };
  let enabled = false;
  const ctx = { status: (m: string) => { events.push("status:" + m); } } as unknown as ExtensionContext;
  const host = new ExtensionHost([ext], () => ({ "sample-ext": enabled }), () => ctx);

  expect(host.composerActions()).toHaveLength(0);
  enabled = true;
  host.notifyToggle("sample-ext", true);
  expect(host.composerActions()).toHaveLength(1);
  host.composerActions()[0].run();
  enabled = false;
  host.notifyToggle("sample-ext", false);
  await new Promise((r) => setTimeout(r, 10));

  expect(events).toContain("enabled");
  expect(events).toContain("composer");
  expect(events).toContain("disabled");
  expect(events).toContain("status:hook error contained");
});

test("validateAssetPack accepts safe declarative packs and rejects unsafe CSS or missing licenses", () => {
  const valid = validateAssetPack(JSON.stringify({
    schemaVersion: 1,
    id: "koala-nord",
    name: "Koala Nord",
    version: "1.0.0",
    license: "MIT",
    kind: "theme",
    homepage: "https://example.org/koala-nord",
    variables: { "--koala-accent": "#88c0d0" },
    snippets: [{ trigger: "shrug", label: "Shrug", text: "¯\\_(ツ)_/¯" }],
  }));
  expect(valid.ok).toBe(true);

  const badCss = validateAssetPack(JSON.stringify({
    schemaVersion: 1, id: "evil", name: "Evil", version: "1.0.0", license: "MIT", kind: "theme",
    variables: { "--koala-bg": "url(https://evil.example/x.png)" },
  }));
  expect(badCss.ok).toBe(false);

  const badVar = validateAssetPack(JSON.stringify({
    schemaVersion: 1, id: "evil2", name: "Evil", version: "1.0.0", license: "MIT", kind: "theme",
    variables: { "background": "red" },
  }));
  expect(badVar.ok).toBe(false);

  const noLicense = validateAssetPack(JSON.stringify({
    schemaVersion: 1, id: "nol", name: "No License", version: "1.0.0", kind: "snippets",
  }));
  expect(noLicense.ok).toBe(false);
});

test("verifyCatalog accepts schemaVersion 2 with packages[] and compareCatalogChanges summarizes updates", async () => {
  const catalogMod = await import("../dist-main/extension-catalog.cjs") as {
    bundledCatalog: Record<string, unknown>;
    verifyCatalog(envelope: string, key: string, now?: number): { revision: number; expiresAt: number; catalog: Record<string, unknown> };
    compareCatalogChanges(cur: unknown, next: unknown, installed: { whisper: boolean; ocr: boolean; miniLlm: boolean }): {
      hasUpdate: boolean; revision: number; totalDownloadBytes: number; changes: Array<{ id: string; toVersion: string }>;
    };
  };
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const baseCatalog = structuredClone(catalogMod.bundledCatalog) as {
    schemaVersion: number;
    extensions: Array<{ id: string; version: string }>;
    packages?: Array<Record<string, unknown>>;
  };
  const v2 = {
    ...baseCatalog,
    schemaVersion: 2,
    packages: [{
      id: "atkinson-font",
      kind: "font-pack",
      version: "1.0.0",
      license: "OFL-1.1",
      platform: "any",
      changelog: "Initial font pack",
      files: [{ name: "Atkinson.woff2", size: 1024, sha256: "a".repeat(64) }],
    }],
  };
  const signCatalog = (revision: number, catalog: unknown) => {
    const payload = Buffer.from(JSON.stringify({ revision, expiresAt: Date.now() + 60_000, catalog }));
    return JSON.stringify({ payload: payload.toString("base64"), signature: sign(null, payload, privateKey).toString("base64") });
  };
  const verifiedV1 = catalogMod.verifyCatalog(signCatalog(1, baseCatalog), pubPem);
  const verifiedV2 = catalogMod.verifyCatalog(signCatalog(2, v2), pubPem);
  const diff = catalogMod.compareCatalogChanges(verifiedV1, verifiedV2, { whisper: false, ocr: false, miniLlm: false });
  expect(diff.hasUpdate).toBe(true);
  expect(diff.revision).toBe(2);
  expect(diff.totalDownloadBytes).toBe(1024);
  expect(diff.changes.some((c) => c.id === "atkinson-font" && c.toVersion === "1.0.0")).toBe(true);

  const badPkg = { ...v2, packages: [{ ...(v2.packages[0]), license: "" }] };
  expect(() => catalogMod.verifyCatalog(signCatalog(3, badPkg), pubPem)).toThrow();
});

test("ensureDiskSpace rejects impossibly large downloads and downloadAsset validates integrity", async () => {
  const downloadMod = await import("../dist-main/extension-download.cjs") as {
    ensureDiskSpace(targetDir: string, requiredBytes: number): Promise<void>;
    downloadAsset(
      asset: { name: string; size: number; sha256: string },
      url: string,
      redirectOrigins: string | readonly string[],
      target: string,
      signal: AbortSignal,
      progress?: (received: number, metrics?: { bytesPerSec: number }) => void,
    ): Promise<void>;
  };
  const dir = await mkdtemp(join(tmpdir(), "koala-dl-"));
  try {
    await expect(downloadMod.ensureDiskSpace(dir, 10)).resolves.toBeUndefined();
    await expect(downloadMod.ensureDiskSpace(dir, 1e18)).rejects.toThrow(/MiB benötigt/);

    const content = Buffer.from("hello-koala-download-check");
    const hash = createHash("sha256").update(content).digest("hex");
    // Reject non-HTTPS download URLs strictly.
    const server = createServer((_req, res) => { res.writeHead(200); res.end(content); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      await expect(downloadMod.downloadAsset(
        { name: "test.bin", size: content.length, sha256: hash },
        `http://127.0.0.1:${port}/test.bin`,
        "https://example.org",
        dir,
        AbortSignal.timeout(5000),
      )).rejects.toThrow();
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
    expect(await readFile(join(dir, "test.bin")).catch(() => null)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
