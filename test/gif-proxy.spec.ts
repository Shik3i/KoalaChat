import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { proxyGifSearch, proxyGifFetch, clearAllowedGifUrls } = require("../dist-main/gif-proxy.cjs") as typeof import("../desktop/gif-proxy.cts");

const tinyGif = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;", "binary");

test("proxyGifSearch + proxyGifFetch work end-to-end against local mock and block unauthorized URLs", async () => {
  clearAllowedGifUrls();
  let baseUrl = "";
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/search")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        results: [{
          id: "g1",
          title: "koala wave",
          media_formats: {
            tinygif: { url: `${baseUrl}/tiny.gif` },
            gif: { url: `${baseUrl}/full.gif` },
          },
        }],
      }));
      return;
    }
    if (req.url === "/tiny.gif" || req.url === "/full.gif") {
      res.writeHead(200, { "content-type": "image/gif" });
      res.end(tinyGif);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    // Reject unauthorized arbitrary URL before search.
    await expect(proxyGifFetch(`${baseUrl}/full.gif`, "full", { allowLab: true })).rejects.toThrow(/not authorized/iu);

    const results = await proxyGifSearch(
      { enabled: true, endpoint: `${baseUrl}/search`, apiKey: "test-key" },
      "koala",
      { allowLab: true },
    );
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe("koala wave");

    const preview = await proxyGifFetch(results[0].previewUrl, "preview", { allowLab: true });
    expect(preview.mime).toBe("image/gif");
    expect(preview.bytes.byteLength).toBe(tinyGif.byteLength);

    const full = await proxyGifFetch(results[0].fullUrl, "full", { allowLab: true });
    expect(full.mime).toBe("image/gif");

    // Non-lab private HTTP target must be rejected when allowLab is false.
    await expect(proxyGifSearch({ enabled: true, endpoint: `${baseUrl}/search`, apiKey: "k" }, "koala", { allowLab: false })).resolves.toEqual([]);
  } finally {
    clearAllowedGifUrls();
    server.close();
  }
});
