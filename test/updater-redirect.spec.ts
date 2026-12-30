import { expect, test } from "@playwright/test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createAppUpdater } = require("../dist-main/app-update.cjs") as typeof import("../desktop/app-update.cts");
const { httpFetch } = require("../dist-main/http-client.cjs") as typeof import("../desktop/http-client.cts");
const { canonicalManifest, trustedUpdateKeys, updateKeyId } = require("../dist-main/updater.cjs") as typeof import("../desktop/updater.cts");

test("httpFetch forwards redirect: 'manual' and returns 302 Location instead of throwing", async () => {
  const prevLab = process.env.KOALA_LAB_ORIGIN;
  const server = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/target" });
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const origin = `http://127.0.0.1:${port}`;
  process.env.KOALA_LAB_ORIGIN = origin;
  try {
    const manual = await httpFetch(`${origin}/redirect`, { allowLab: true, redirect: "manual" });
    expect(manual.status).toBe(302);
    expect(manual.headers.get("location")).toBe("/target");

    // Default behavior must remain fail-closed against redirects.
    await expect(httpFetch(`${origin}/redirect`, { allowLab: true })).rejects.toThrow();
  } finally {
    if (prevLab === undefined) delete process.env.KOALA_LAB_ORIGIN;
    else process.env.KOALA_LAB_ORIGIN = prevLab;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("createAppUpdater wrapper forwards init.redirect to httpFetch", () => {
  const src = readFileSync("desktop/app-update.cts", "utf8");
  expect(src).toMatch(/httpFetch\([\s\S]*?redirect:\s*init\?\.redirect\s*===\s*"manual"\s*\?\s*"manual"\s*:\s*"error"/u);
});

test("createAppUpdater follows GitHub-style 302 redirects on BOTH manifest check and archive download", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const keyId = updateKeyId(pubPem);
  const archiveBytes = Buffer.from("koalachat-fake-zip-payload-0.17.2");
  const sha512 = createHash("sha512").update(archiveBytes).digest("hex");
  const releasedAt = new Date(Date.now() - 60_000).toISOString();
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  const url = "https://github.com/Shik3i/KoalaChat/releases/download/v0.17.2/KoalaChat-win32-x64.zip";
  const manifestUrl = "https://github.com/Shik3i/KoalaChat/releases/download/v0.17.2/latest-manifest.json";
  const version = "0.17.2";
  const canonical = canonicalManifest({ expiresAt, keyId, releasedAt, sha512, url, version });
  const signature = sign(null, Buffer.from(canonical, "utf8"), privPem).toString("base64");
  const signedManifest = JSON.stringify({ releasedAt, expiresAt, keyId, sha512, url, version, signature });

  const requestedRedirects: Array<string | undefined> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    requestedRedirects.push(init?.redirect);
    if (init?.redirect !== "manual") throw new TypeError("Redirect refused");
    const target = typeof input === "string" ? input : input.toString();
    if (target.startsWith("https://api.github.com/repos/Shik3i/KoalaChat/releases")) {
      return new Response(JSON.stringify([
        {
          tag_name: "v0.17.2",
          draft: false,
          prerelease: true,
          assets: [{ name: "latest-manifest.json", browser_download_url: manifestUrl }],
        },
      ]), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (target === manifestUrl) {
      return new Response(null, { status: 302, headers: { location: "https://release-assets.githubusercontent.com/manifest-0.17.2.json" } });
    }
    if (target === "https://release-assets.githubusercontent.com/manifest-0.17.2.json") {
      return new Response(signedManifest, { status: 200, headers: { "content-type": "application/octet-stream" } });
    }
    if (target === url) {
      return new Response(null, { status: 302, headers: { location: "https://release-assets.githubusercontent.com/KoalaChat-0.17.2.zip" } });
    }
    if (target === "https://release-assets.githubusercontent.com/KoalaChat-0.17.2.zip") {
      return new Response(archiveBytes, {
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": String(archiveBytes.byteLength) },
      });
    }
    return new Response(null, { status: 404 });
  };

  const dir = await mkdtemp(join(tmpdir(), "koala-upd-redirect-"));
  try {
    const updater = createAppUpdater({
      current: "0.17.0",
      keys: trustedUpdateKeys([pubPem]),
      directory: dir,
      canInstall: true,
      fetch: fakeFetch,
    });
    const state = await updater.check();
    expect(state.phase).toBe("available");
    expect(state.version).toBe("0.17.2");
    const file = await updater.download();
    expect(await readFile(file)).toEqual(archiveBytes);
    expect(requestedRedirects.every((r) => r === "manual")).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("verifyCatalog accepts the repository's real signed extension-catalog.json", () => {
  const { verifyCatalog } = require("../dist-main/extension-catalog.cjs") as typeof import("../desktop/extension-catalog.cts");
  const key = readFileSync("release/extension-catalog-public.pem", "utf8");
  const envelope = readFileSync("extensions/extension-catalog.json", "utf8");
  const verified = verifyCatalog(envelope, key, Date.now());
  expect(verified.revision).toBeGreaterThanOrEqual(1);
  expect(verified.expiresAt).toBeGreaterThan(Date.now());
});
