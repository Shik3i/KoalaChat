import { _electron, expect, test } from "@playwright/test";
import { generateKeyPairSync, createHash, sign } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";

const nodeRequire = createRequire(resolve("package.json"));
const updater = nodeRequire("./dist-main/updater.cjs") as {
  compareSemver(a: string, b: string): number;
  canonicalManifest(m: Record<string, string>): string;
  verifySignedUpdateManifest(json: string, keys: string | Record<string, string>, current: string, now?: number): { version: string };
  updateKeyId(pem: string): string;
  trustedUpdateKeys(pems: string[]): Record<string, string>;
  verifyArchiveSha512(bytes: Uint8Array, hex: string): boolean;
  collectRedactedDiagnostics(meta: Record<string, unknown>): string;
};

const updaterKeys = (pem: string) => updater.trustedUpdateKeys([pem]);

function signedManifest(overrides: Record<string, string> = {}, key = generateKeyPairSync("ed25519")) {
  const archive = Buffer.from("koala-archive");
  const releasedAt = new Date(Date.now() - 60_000);
  const base = {
    version: "1.2.0", url: "https://updates.example.org/koala.zip", releasedAt: releasedAt.toISOString(),
    expiresAt: new Date(releasedAt.getTime() + 30 * 86_400_000).toISOString(),
    keyId: updater.updateKeyId(key.publicKey.export({ type: "spki", format: "pem" }).toString()),
    sha512: createHash("sha512").update(archive).digest("hex"), ...overrides,
  };
  const signature = sign(null, Buffer.from(updater.canonicalManifest(base), "utf8"), key.privateKey).toString("base64");
  return {
    key, archive,
    json: JSON.stringify({ ...base, signature }),
    publicPem: key.publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

test("Update manifests verify Ed25519 signatures, HTTPS, versions, and archive checksums", () => {
  expect(updater.compareSemver("1.2.0", "1.10.0")).toBe(-1);
  expect(updater.compareSemver("2.0.0", "1.99.99")).toBe(1);
  expect(updater.compareSemver("1.0.0", "1.0.0")).toBe(0);

  const good = signedManifest();
  expect(updater.verifySignedUpdateManifest(good.json, good.publicPem, "1.1.0").version).toBe("1.2.0");
  expect(updater.verifyArchiveSha512(good.archive, JSON.parse(good.json).sha512)).toBe(true);
  expect(updater.verifyArchiveSha512(Buffer.from("tampered"), JSON.parse(good.json).sha512)).toBe(false);

  // Downgrade and equal versions
  expect(() => updater.verifySignedUpdateManifest(good.json, good.publicPem, "1.2.0")).toThrow("not newer");
  expect(() => updater.verifySignedUpdateManifest(good.json, good.publicPem, "2.0.0")).toThrow("not newer");
  // Tampered fields invalidate the signature
  const tampered = JSON.stringify({ ...JSON.parse(good.json), version: "9.9.9" });
  expect(() => updater.verifySignedUpdateManifest(tampered, good.publicPem, "1.1.0")).toThrow("Invalid update signature");
  // Wrong key
  const other = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
  expect(() => updater.verifySignedUpdateManifest(good.json, other, "1.1.0")).toThrow("Untrusted or revoked update key");
  // Plain HTTP URL, even when correctly signed
  const http = signedManifest({ url: "http://updates.example.org/koala.zip" });
  expect(() => updater.verifySignedUpdateManifest(http.json, http.publicPem, "1.1.0")).toThrow("HTTPS");
  // Malformed checksum
  const badSum = signedManifest({ sha512: "abc" });
  expect(() => updater.verifySignedUpdateManifest(badSum.json, badSum.publicPem, "1.1.0")).toThrow("checksum");
  // Expiry: a signed manifest stops being accepted after its lifetime, and the lifetime is bounded.
  const expires = Date.parse(JSON.parse(good.json).expiresAt);
  expect(() => updater.verifySignedUpdateManifest(good.json, good.publicPem, "1.1.0", expires)).toThrow("expired");
  const forever = signedManifest({ expiresAt: "2099-01-01T00:00:00.000Z" });
  expect(() => updater.verifySignedUpdateManifest(forever.json, forever.publicPem, "1.1.0")).toThrow("lifetime");
  const future = signedManifest({ releasedAt: new Date(Date.now() + 86_400_000).toISOString(),
    expiresAt: new Date(Date.now() + 2 * 86_400_000).toISOString() });
  expect(() => updater.verifySignedUpdateManifest(future.json, future.publicPem, "1.1.0")).toThrow("not yet valid");
  // Rotation: a trusted key set accepts current and next keys; removing a key revokes it.
  const nextPem = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
  const rotated = updater.trustedUpdateKeys([nextPem, good.publicPem]);
  expect(updater.verifySignedUpdateManifest(good.json, rotated, "1.1.0").version).toBe("1.2.0");
  expect(() => updater.verifySignedUpdateManifest(good.json, updater.trustedUpdateKeys([nextPem]), "1.1.0"))
    .toThrow("revoked");
  const swappedKeyId = JSON.stringify({ ...JSON.parse(good.json), keyId: updater.updateKeyId(nextPem) });
  expect(() => updater.verifySignedUpdateManifest(swappedKeyId, rotated, "1.1.0")).toThrow("Invalid update signature");
});

const appUpdate = nodeRequire("./dist-main/app-update.cjs") as {
  releaseDownloads: string;
  manifestAssetName(platform?: string, arch?: string): string;
  createAppUpdater(options: Record<string, unknown>): {
    check(): Promise<{ phase: string; version?: string; failed?: string }>;
    download(): Promise<string>;
    state(): { phase: string; failed?: string };
  };
};
const macUpdate = nodeRequire("./dist-main/mac-update.cjs") as {
  macAppBundlePath(execPath: string, platform?: string): string | undefined;
  canInstallMacUpdate(execPath: string, platform?: string): boolean;
};

test("The app updater takes only a newer, signed release and an archive that matches it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "koala-update-"));
  const key = generateKeyPairSync("ed25519");
  const url = appUpdate.releaseDownloads + "v1.2.0/KoalaChat-win32-x64.zip";
  const manifestUrl = appUpdate.releaseDownloads + "v1.2.0/latest-manifest.json";
  const release = signedManifest({ url }, key);
  const releases = [
    { tag_name: "v9.0.0", draft: true, assets: [{ name: "latest-manifest.json", browser_download_url: manifestUrl }] },
    { tag_name: "v1.2.0", prerelease: true, assets: [{ name: "latest-manifest.json", browser_download_url: manifestUrl }] },
    { tag_name: "v1.1.0", assets: [] },
  ];
  const updater = (served: { manifest?: string; archive?: Buffer }, current = "1.1.0") => appUpdate.createAppUpdater({
    current, directory, canInstall: true,
    keys: updaterKeys(release.publicPem),
    fetch: async (target: string) => new Response(target.startsWith("https://api.github.com/") ? JSON.stringify(releases)
      : target === manifestUrl ? served.manifest ?? release.json : new Uint8Array(served.archive ?? release.archive)),
  });
  try {
    expect((await updater({}, "1.2.0").check()).phase).toBe("current");

    const good = updater({});
    expect(await good.check()).toMatchObject({ phase: "available", version: "1.2.0" });
    expect(await readFile(await good.download())).toEqual(release.archive);
    expect(good.state().phase).toBe("ready");

    const swapped = updater({ archive: Buffer.from("tampered") });
    await swapped.check();
    await expect(swapped.download()).rejects.toThrow("checksum");
    expect(swapped.state()).toMatchObject({ phase: "error", failed: "download" });
    expect(await readdir(directory)).toEqual([]);

    // Signed by someone else, or pointing outside the release downloads.
    expect((await updater({ manifest: signedManifest({ url }).json }).check()).failed).toBe("check");
    expect((await updater({ manifest: signedManifest({}, key).json }).check()).failed).toBe("check");

    // Platform-specific manifest selection (e.g. macOS Apple Silicon).
    expect(appUpdate.manifestAssetName("win32", "x64")).toBe("latest-manifest.json");
    expect(appUpdate.manifestAssetName("darwin", "arm64")).toBe("latest-manifest-darwin-arm64.json");
    const macUrl = appUpdate.releaseDownloads + "v1.2.0/KoalaChat-darwin-arm64.zip";
    const macManifestUrl = appUpdate.releaseDownloads + "v1.2.0/latest-manifest-darwin-arm64.json";
    const macRelease = signedManifest({ url: macUrl }, key);
    const mixedReleases = [
      { tag_name: "v1.2.0", prerelease: true, assets: [
        { name: "latest-manifest.json", browser_download_url: manifestUrl },
        { name: "latest-manifest-darwin-arm64.json", browser_download_url: macManifestUrl },
      ] },
    ];
    const macUpdater = appUpdate.createAppUpdater({
      current: "1.1.0", directory, canInstall: true, manifestName: "latest-manifest-darwin-arm64.json",
      keys: updaterKeys(macRelease.publicPem),
      fetch: async (target: string) => new Response(target.startsWith("https://api.github.com/") ? JSON.stringify(mixedReleases)
        : target === macManifestUrl ? macRelease.json : new Uint8Array(macRelease.archive)),
    });
    expect(await macUpdater.check()).toMatchObject({ phase: "available", version: "1.2.0" });
    expect(await readFile(await macUpdater.download())).toEqual(macRelease.archive);

    // Self-installable macOS bundle detection rejects non-darwin, non-bundles and AppTranslocation.
    expect(macUpdate.macAppBundlePath("/Applications/KoalaChat.app/Contents/MacOS/KoalaChat", "darwin")).toBe("/Applications/KoalaChat.app");
    expect(macUpdate.macAppBundlePath("/Applications/KoalaChat.app/Contents/MacOS/KoalaChat", "win32")).toBeUndefined();
    expect(macUpdate.macAppBundlePath("/usr/local/bin/electron", "darwin")).toBeUndefined();
    expect(macUpdate.canInstallMacUpdate(
      "/private/var/folders/xx/yy/T/AppTranslocation/1234/d/KoalaChat.app/Contents/MacOS/KoalaChat", "darwin",
    )).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Diagnostics contain only version and counter fields and reject identifying data", () => {
  const meta = { appVersion: "0.1.0", platform: "win32", arch: "x64", electron: "45.5.0", node: "24.22.3", activeAccounts: 2, vaultFileCount: 5 };
  const report = updater.collectRedactedDiagnostics(meta);
  expect(Object.keys(JSON.parse(report)).sort()).toEqual(
    ["activeAccounts", "appVersion", "arch", "electron", "node", "platform", "vaultFileCount"]);
  expect(() => updater.collectRedactedDiagnostics({ ...meta, platform: "@someone:server.test" })).toThrow();
  expect(() => updater.collectRedactedDiagnostics({ ...meta, appVersion: "https://matrix.example.org" })).toThrow();
  expect(() => updater.collectRedactedDiagnostics({ ...meta, node: "access_token=abc" })).toThrow();
});

test("Web build stores the session encrypted in IndexedDB, survives reload, and blocks a second tab", async () => {
  const user = "@webuser:koalachat.test";
  const roomId = "!web:koalachat.test";
  const token = "tok-web-secret";
  const mime: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
  const csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*; img-src 'self' blob:; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  const dist = resolve("dist");

  const web = createServer(async (request, response) => {
    const path = new URL(request.url!, "http://127.0.0.1").pathname;
    const file = resolve(dist, "." + (path === "/" ? "/index.html" : path));
    try {
      if (!file.startsWith(dist)) throw new Error("outside");
      const body = await readFile(file);
      response.writeHead(200, {
        "content-type": mime[extname(file)] ?? "application/octet-stream",
        "content-security-policy": csp, "x-content-type-options": "nosniff",
      }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });

  let syncCount = 0;
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "content-type": "application/json",
  };
  const matrix = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    request.resume();
    const reply = (body: unknown, status = 200) => {
      if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
    };
    if (request.method === "OPTIONS") return reply(null, 204);
    if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "WEBDEV", access_token: token });
    if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
    if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
    if (url.pathname.includes("/pushrules")) return reply({ global: {} });
    if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
    if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
    if (url.pathname.includes("/keys/changes")) return reply({ changed: [], left: [] });
    if (url.pathname.endsWith("/capabilities")) return reply({ capabilities: {} });
    if (url.pathname.endsWith("/voip/turnServer")) return reply({});
    if (url.pathname.includes("/profile/")) return reply({ displayname: "Web" });
    if (url.pathname.endsWith("/sync")) {
      if (!url.searchParams.get("since")) {
        syncCount = 1;
        return reply({
          next_batch: "b1",
          rooms: { join: { [roomId]: {
            state: { events: [
              { event_id: "$c", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user } },
              { event_id: "$m", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join" } },
              { event_id: "$n", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 3, content: { name: "Web Raum" } },
            ] },
            timeline: { events: [] },
          } } },
        });
      }
      const timer = setTimeout(() => reply({ next_batch: "b" + (++syncCount) }), 500);
      response.on("close", () => clearTimeout(timer));
      return;
    }
    reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
  });

  await Promise.all([
    new Promise<void>((r) => web.listen(0, "127.0.0.1", r)),
    new Promise<void>((r) => matrix.listen(0, "127.0.0.1", r)),
  ]);
  const webPort = (web.address() as { port: number }).port;
  const matrixPort = (matrix.address() as { port: number }).port;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-web-"));
  const app = await _electron.launch({
    args: [resolve("test/helpers/web-harness.cjs")],
    env: { ...process.env, KOALA_WEB_PROFILE: profile, KOALA_WEB_TEST_URL: `http://127.0.0.1:${webPort}/` },
  });

  try {
    const page = await app.firstWindow();
    expect(await page.evaluate(() => typeof (window as unknown as { koalaPlatform?: unknown }).koalaPlatform)).toBe("undefined");
    await page.getByLabel("Homeserver").fill(`http://127.0.0.1:${matrixPort}`);
    await page.getByLabel("Benutzername").fill("webuser");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await expect(page.locator("#rooms")).toContainText("Web Raum");

    // Everything persisted in the vault is ciphertext: the token never appears in plain text.
    const stored = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const req = indexedDB.open("koalachat-web-vault");
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      const values: number[][] = [];
      const kv = db.transaction("kv", "readonly").objectStore("kv");
      await new Promise<void>((res) => {
        const req = kv.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) { res(); return; }
          values.push(Array.from(cursor.value as Uint8Array));
          cursor.continue();
        };
      });
      const keys = db.transaction("keys", "readonly").objectStore("keys").get("master");
      const master = await new Promise<CryptoKey>((res) => { keys.onsuccess = () => res(keys.result); });
      return { values, extractable: master.extractable };
    });
    expect(stored.values.length).toBeGreaterThan(0);
    expect(stored.extractable).toBe(false);
    for (const bytes of stored.values) {
      const text = Buffer.from(bytes).toString("latin1");
      expect(text).not.toContain(token);
      expect(text).not.toContain(user);
    }

    // Reload keeps the session without a second login.
    await page.reload();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });
    await expect(page.locator("#rooms")).toContainText("Web Raum");

    // A second tab of the same origin must not open the local key database concurrently.
    const [second] = await Promise.all([
      app.waitForEvent("window"),
      page.evaluate(() => { window.open(location.href); }),
    ]);
    await expect(second.locator("#multi-tab-guard")).toBeVisible({ timeout: 20_000 });
    await expect(second.locator("#multi-tab-guard")).toContainText("bereits in einem anderen Browser-Tab");
    await expect(second.locator("#rooms")).toHaveCount(0);
  } finally {
    await app.close().catch(() => {});
    await Promise.all([
      new Promise<void>((r) => web.close(() => r())),
      new Promise<void>((r) => matrix.close(() => r())),
    ]);
    await rm(profile, { force: true, recursive: true });
  }
});

test("The macOS icon file wraps the shipped PNG", async () => {
  const { createAppIconIcns } = nodeRequire("./dist-main/icon.cjs") as { createAppIconIcns(png: Buffer): Buffer };
  const png = await readFile("public/brand/icon.png");
  const icns = createAppIconIcns(png);
  expect(icns.toString("ascii", 0, 4)).toBe("icns");
  expect(icns.readUInt32BE(4)).toBe(icns.length);
  expect(icns.toString("ascii", 8, 12)).toBe("ic08");
  expect(icns.subarray(16).equals(png)).toBe(true);
});
