import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";

// #14: the web build installs as an app and opens its shell without a network. Runs against the
// production build in dist/ (`npm run build:web`) in the browser-like harness without a preload.
test("the web build registers its service worker, opens offline and keeps chat data out of the cache", async () => {
  const dist = resolve("dist");
  const mime: Record<string, string> = {
    ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
    ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  };
  let offline = false;
  const requested: string[] = [];
  const web = createServer(async (request, response) => {
    const path = new URL(request.url!, "http://127.0.0.1").pathname;
    requested.push(path);
    if (offline) return request.socket.destroy();
    const file = resolve(dist, "." + (path === "/" ? "/index.html" : path));
    try {
      if (!file.startsWith(dist)) throw new Error("outside");
      response.writeHead(200, { "content-type": mime[extname(file)] ?? "application/octet-stream" }).end(await readFile(file));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((ready) => web.listen(0, "127.0.0.1", ready));
  const port = (web.address() as { port: number }).port;

  const manifest = JSON.parse(await readFile(join(dist, "manifest.webmanifest"), "utf8"));
  expect(manifest).toMatchObject({ id: "/", start_url: "/?source=pwa", scope: "/", display: "standalone" });
  for (const icon of manifest.icons) expect((await stat(join(dist, icon.src))).size).toBeGreaterThan(0);
  expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === "maskable")).toBe(true);

  const profile = await mkdtemp(join(tmpdir(), "koalachat-pwa-"));
  const app = await _electron.launch({
    args: [resolve("test/helpers/web-harness.cjs")],
    env: { ...process.env, KOALA_WEB_PROFILE: profile, KOALA_WEB_TEST_URL: `http://127.0.0.1:${port}/` },
  });
  try {
    const page = await app.firstWindow();
    await expect(page.getByLabel("Homeserver")).toBeVisible();
    expect(await page.evaluate(() => document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.getAttribute("href"))).toBe("/manifest.webmanifest");
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    // The first load is not controlled yet; after clients.claim() the worker serves the page.
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      const urls: string[] = [];
      for (const name of names) for (const key of await (await caches.open(name)).keys()) urls.push(new URL(key.url).pathname);
      return { names, urls };
    });
    expect(cached.names).toEqual(["koalachat-shell-v1"]);
    expect(cached.urls).toContain("/");
    expect(cached.urls.some((url) => url.startsWith("/assets/"))).toBe(true);
    expect(cached.urls.filter((url) => !/^\/(?:$|assets\/|brand\/|icons\/|fonts\/|koala\/|manifest\.webmanifest$)/u.test(url))).toEqual([]);

    // Without a network the installed app still opens to the sign-in screen.
    offline = true;
    requested.length = 0;
    await page.reload();
    await expect(page.getByLabel("Homeserver")).toBeVisible();
    await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible();
    expect(requested.filter((path) => path.startsWith("/assets/"))).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    web.closeAllConnections();
    await new Promise<void>((done) => web.close(() => done()));
    await rm(profile, { recursive: true, force: true });
  }
});
