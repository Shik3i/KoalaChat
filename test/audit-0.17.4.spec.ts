import { expect, test } from "@playwright/test";
import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { parsePreferences } from "../src/preferences";

const require = createRequire(import.meta.url);
const { buildMiniLlmServerArgs, MiniLlmExtension } = require("../dist-main/mini-llm-extension.cjs") as typeof import("../desktop/mini-llm-extension.cts");
const { parseProxyUrl } = require("../dist-main/http-client.cjs") as typeof import("../desktop/http-client.cts");
const { bundledCatalog, compareCatalogChanges, verifyCatalog } = require("../dist-main/extension-catalog.cjs") as typeof import("../desktop/extension-catalog.cts");
const { resolvePublicAll } = require("../dist-main/net-guard.cjs") as typeof import("../desktop/net-guard.cts");
const { proxyGifSearch } = require("../dist-main/gif-proxy.cjs") as typeof import("../desktop/gif-proxy.cts");

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

test("buildMiniLlmServerArgs omits KV quant on CPU and omits --cache-reuse/--jinja on embedding", () => {
  const cpuArgs = buildMiniLlmServerArgs({
    modelPath: "model.gguf",
    port: 12345,
    apiKey: "k",
    gpuOffload: false,
    flashAttention: false,
    kvCacheQuant: true,
  });
  expect(cpuArgs).not.toContain("-ctk");
  expect(cpuArgs).not.toContain("-ctv");
  expect(cpuArgs).toContain("--jinja");

  const embArgs = buildMiniLlmServerArgs({
    modelPath: "embed.gguf",
    port: 12346,
    apiKey: "k",
    gpuOffload: false,
    flashAttention: false,
    embedding: true,
  });
  expect(embArgs).toContain("--embedding");
  expect(embArgs).not.toContain("--cache-reuse");
  expect(embArgs).not.toContain("--jinja");
});

test("MiniLlmExtension verified() ignores benign OS files like desktop.ini", async () => {
  const root = await mkdtemp(join(tmpdir(), "koala-mini-verify-"));
  try {
    const dir = join(root, "extensions", "mini-llm-1.0.0");
    await mkdir(dir, { recursive: true });
    const runtimeBytes = Buffer.from("runtime");
    const modelBytes = Buffer.from("model");
    await writeFile(join(dir, "llama-server.exe"), runtimeBytes);
    await writeFile(join(dir, "model.gguf"), modelBytes);
    await writeFile(join(dir, "desktop.ini"), "[.ShellClassInfo]");
    await writeFile(join(dir, "Thumbs.db"), "thumb");
    const ext = new MiniLlmExtension(root, {
      id: "mini-llm",
      version: "1.0.0",
      platform: "win32-x64",
      runtime: { name: "r.zip", url: "https://example.com/r.zip", size: 7, sha256: createHash("sha256").update(runtimeBytes).digest("hex") },
      modelUrl: "https://example.com/model.gguf",
      model: { name: "model.gguf", size: modelBytes.length, sha256: createHash("sha256").update(modelBytes).digest("hex") },
      files: [{ name: "llama-server.exe", size: runtimeBytes.length, sha256: createHash("sha256").update(runtimeBytes).digest("hex") }],
    });
    expect(await ext.verified(true)).toBe(true);
    await writeFile(join(dir, "unexpected.dll"), "bad");
    expect(await ext.verified(true)).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("parsePreferences and parseProxyUrl preserve socks5h, socks4a, user:pass, and :token proxies", () => {
  for (const proxy of [
    "socks5h://127.0.0.1:9050",
    "socks4a://127.0.0.1:1080",
    "http://user:pass@proxy.example.com:8080",
    "https://:token@proxy.example.com:8443",
  ]) {
    const prefs = parsePreferences({ proxyRules: proxy });
    expect(prefs.proxyRules).toBe(proxy);
  }
  const tokenOnly = parseProxyUrl("https://:secret@proxy.example.com:8443");
  expect(tokenOnly?.username).toBe("");
  expect(tokenOnly?.password).toBe("secret");
});

test("downloadAsset guards symlink .part files, handles HTTP 416 reset, and retries premature EOF", () => {
  const src = readFileSync("desktop/extension-download.cts", "utf8");
  expect(src).toMatch(/await lstat\(partPath\)/u);
  expect(src).toMatch(/info\.isSymbolicLink\(\)/u);
  expect(src).toMatch(/offset > 0 && response\.status === 416/u);
  expect(src).toMatch(/etag = undefined/u);
  expect(src).toMatch(/total < asset\.size/u);
});

test("resolvePublicAll returns all validated records for Happy Eyeballs fallback", async () => {
  const records = await resolvePublicAll("example.com", async () => [
    { address: "93.184.216.34", family: 4 },
    { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
  ]);
  expect(records.length).toBe(2);
  await expect(resolvePublicAll("evil.example", async () => [
    { address: "93.184.216.34", family: 4 },
    { address: "127.0.0.1", family: 4 },
  ])).rejects.toThrow();
});

test("proxyGifSearch sends Giphy api_key/rating parameters and strips trailing slash on pathname only", async () => {
  const prevLab = process.env.KOALA_LAB_ORIGIN;
  let seenUrl = "";
  const server = createServer((req, res) => {
    seenUrl = req.url ?? "";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  process.env.KOALA_LAB_ORIGIN = `http://127.0.0.1:${port}`;
  try {
    await proxyGifSearch(
      { enabled: true, endpoint: `http://127.0.0.1:${port}/v1/gifs/search/`, apiKey: "gkey" },
      "koala",
      { allowLab: true },
    );
    const parsed = new URL(`http://127.0.0.1:${port}${seenUrl}`);
    expect(parsed.pathname).toBe("/v1/gifs/search");
    expect(parsed.searchParams.get("api_key")).toBe("gkey");
    expect(parsed.searchParams.get("key")).toBeNull();
    expect(parsed.searchParams.get("rating")).toBe("g");
  } finally {
    if (prevLab === undefined) delete process.env.KOALA_LAB_ORIGIN;
    else process.env.KOALA_LAB_ORIGIN = prevLab;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("signed extension-catalog.json matches bundled extensions/catalog.json canonically including embeddingModel", () => {
  const privPath = ".local/release-keys/extension-catalog-private.pem";
  const shippedPubPath = ".local/release/KoalaChat-win32-x64/resources/app/extensions/catalog-public.pem";
  const pubPem = existsSync(shippedPubPath)
    ? readFileSync(shippedPubPath, "utf8")
    : existsSync(privPath)
      ? createPublicKey(createPrivateKey(readFileSync(privPath))).export({ type: "spki", format: "pem" }).toString()
      : "";
  test.skip(!pubPem, "No catalog public key available in this environment");
  const envelope = readFileSync("extensions/extension-catalog.json", "utf8");
  const verified = verifyCatalog(envelope, pubPem);
  expect(verified.revision).toBeGreaterThanOrEqual(4);
  expect(Boolean(verified.catalog.miniLlm?.embeddingModel)).toBe(Boolean(bundledCatalog.miniLlm?.embeddingModel));
  expect(canonicalJson(verified.catalog)).toBe(canonicalJson(bundledCatalog));
  const diff = compareCatalogChanges({ revision: 0, expiresAt: 0, catalog: bundledCatalog }, verified);
  expect(diff.changes).toEqual([]);
});
