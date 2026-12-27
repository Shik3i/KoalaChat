import { _electron } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof _electron.launch>>["firstWindow"]>>;

/** Builds `entry` into a bundle, serves it with the call worklets and opens it in Chromium (Electron without preload). */
export async function harness(entry: string, run: (page: Page) => Promise<void>) {
  const work = await mkdtemp(join(tmpdir(), "koala-transcriber-"));
  try {
    await writeFile(join(work, "entry.ts"), entry);
    await build({
      configFile: false, logLevel: "silent", root: work,
      build: { outDir: join(work, "out"), emptyOutDir: true, lib: { entry: join(work, "entry.ts"), formats: ["iife"], name: "koala", fileName: () => "bundle.js" } },
    });
    const files: Record<string, [string, string]> = {
      "/": ["text/html", "<!doctype html><meta charset=utf-8><script src=bundle.js></script>"],
      "/bundle.js": ["text/javascript", await readFile(join(work, "out", "bundle.js"), "utf8")],
    };
    for (const name of ["call-transcript-tap", "call-speech-compressor", "call-limiter", "call-noise-gate"]) {
      files[`/${name}.js`] = ["text/javascript", await readFile(resolve(`public/${name}.js`), "utf8")];
    }
    const server = createServer((request, response) => {
      const file = files[new URL(request.url!, "http://x").pathname];
      if (!file) { response.writeHead(404).end(); return; }
      response.writeHead(200, { "content-type": file[0] }).end(file[1]);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as { port: number }).port;
    const profile = await mkdtemp(join(tmpdir(), "koala-transcriber-profile-"));
    const app = await _electron.launch({
      args: ["--autoplay-policy=no-user-gesture-required", resolve("test/helpers/web-harness.cjs")],
      env: { ...process.env, KOALA_WEB_PROFILE: profile, KOALA_WEB_TEST_URL: `http://127.0.0.1:${port}/` },
    });
    try {
      await run(await app.firstWindow());
    } finally {
      await app.close();
      server.close();
      await rm(profile, { recursive: true, force: true });
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
