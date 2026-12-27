import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";

const mime: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2",
};

/** Serves the web build from dist/ with the content security policy of the shipped nginx configuration. */
export async function serveWebBuild() {
  const dist = resolve("dist");
  const policy = /Content-Security-Policy "([^"]+)"/u.exec(await readFile("lab/web-nginx.conf", "utf8"))![1];
  const requested: string[] = [];
  const server = createServer(async (request, response) => {
    requested.push(request.url!);
    const path = new URL(request.url!, "http://127.0.0.1").pathname;
    const file = resolve(dist, "." + (path === "/" ? "/index.html" : path));
    try {
      if (!file.startsWith(dist)) throw new Error("outside");
      const body = await readFile(file);
      response.writeHead(200, {
        "content-type": mime[extname(file)] ?? "application/octet-stream",
        "content-security-policy": policy, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
    /** Every request line the web server saw, query included. */
    requested,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
