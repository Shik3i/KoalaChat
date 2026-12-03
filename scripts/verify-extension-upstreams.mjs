import { createRequire } from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const { WhisperExtension } = require("../dist-main/whisper-extension.cjs");
const { OcrExtension } = require("../dist-main/ocr-extension.cjs");
const { bundledCatalog, verifyCatalog } = require("../dist-main/extension-catalog.cjs");
const { downloadAsset } = require("../dist-main/extension-download.cjs");
const profile = await mkdtemp(join(tmpdir(), "koalachat-upstream-check-"));
const signal = AbortSignal.timeout(180_000);
const execute = promisify(execFile);

try {
  const ocrRuntime = new URL("../extensions/ocr-runtime/", import.meta.url);
  const checksums = (await readFile(new URL("SHA256SUMS", ocrRuntime), "utf8")).trim().split(/\r?\n/u);
  assert.equal(checksums.length, 2);
  for (const name of ["ocr.mjs", "ocr.wasm"]) {
    const bytes = await readFile(new URL(name, ocrRuntime));
    const hash = createHash("sha256").update(bytes).digest("hex");
    assert.ok(checksums.includes(hash + "  " + name), "OCR runtime checksum mismatch: " + name);
  }
  console.log("Bundled Tesseract WASM and worker bridge match build checksums");

  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const now = Date.now();
  function envelope(catalog, expiresAt = now + 60_000) {
    const payload = Buffer.from(JSON.stringify({ revision: 1, expiresAt, catalog }));
    return { payload: payload.toString("base64"), signature: sign(null, payload, privateKey).toString("base64") };
  }
  const trusted = envelope(bundledCatalog);
  assert.equal(verifyCatalog(JSON.stringify(trusted), pem, now).revision, 1);
  assert.throws(() => verifyCatalog(JSON.stringify({ ...trusted, payload: "e30=" }), pem, now));
  assert.throws(() => verifyCatalog(JSON.stringify(envelope(bundledCatalog, now)), pem, now));
  const unapproved = structuredClone(bundledCatalog);
  unapproved.extensions[0].modelUrl = "https://example.com/ggml-base-q5_1.bin";
  assert.throws(() => verifyCatalog(JSON.stringify(envelope(unapproved)), pem, now));
  const oldRuntime = structuredClone(bundledCatalog);
  oldRuntime.extensions[0].runtime.url = oldRuntime.extensions[0].runtime.url.replace("/b5454/", "/b5453/");
  assert.throws(() => verifyCatalog(JSON.stringify(envelope(oldRuntime)), pem, now));
  console.log("Catalog rejects tampering, expiry and unapproved source URLs");

  const whisper = new WhisperExtension(profile);
  const ocr = new OcrExtension(profile);
  if (!whisper.status().supported) throw new Error("Extension verification requires Windows x64");
  await Promise.all([whisper.install(signal), ocr.install(signal)]);
  if (!await whisper.verified() || !(await ocr.status()).installed) {
    throw new Error("Official extension files failed verification");
  }
  console.log("Whisper runtime and model and both OCR models verified");
  if (process.argv.includes("--defender")) {
    const defender = join(process.env.ProgramFiles, "Windows Defender", "MpCmdRun.exe");
    execFileSync(defender, ["-Scan", "-ScanType", "3", "-File", join(profile, "extensions")],
      { stdio: "inherit", timeout: 180_000 });
    if (!await whisper.verified() || !(await ocr.status()).installed) {
      throw new Error("Defender changed or quarantined an extension file");
    }
    console.log("Defender scan completed and installed files still match their pinned hashes");
  }
  const sample = {
    name: "jfk.wav", size: 352078,
    sha256: "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e",
  };
  await downloadAsset(sample, "https://raw.githubusercontent.com/ggml-org/whisper.cpp/v1.8.2/samples/jfk.wav",
    "https://raw.githubusercontent.com", profile, signal);
  const text = await whisper.transcribe(await readFile(join(profile, sample.name)), "auto", signal);
  assert.match(text, /fellow americans.*country/is);
  const subtitles = await whisper.transcribe(await readFile(join(profile, sample.name)), "en", signal, "srt");
  assert.match(subtitles, /^1\n\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}\n/u);
  assert.match(subtitles, /fellow americans.*country/is);
  console.log("Official Whisper runtime produced SRT with engine timestamps");
  console.log("Official Whisper runtime transcribed a sample inside AppContainer");

  const damagedProfile = join(profile, "damaged");
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array(bundledCatalog.extensions[0].runtime.size));
  try {
    const damaged = new WhisperExtension(damagedProfile);
    const accepted = await damaged.install(signal).then(() => true, () => false);
    if (accepted || damaged.status().installed || (await readdir(join(damagedProfile, "extensions"))).length) {
      throw new Error("Corrupt Whisper archive was accepted or left staged files");
    }
  } finally { globalThis.fetch = fetch; }
  console.log("Same-size corrupt archive rejected and cleaned up");

  const cancelledProfile = join(profile, "cancelled");
  const cancellation = new AbortController();
  const started = Promise.withResolvers();
  globalThis.fetch = (_, { signal }) => {
    started.resolve();
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  };
  try {
    const cancelled = new WhisperExtension(cancelledProfile);
    const installation = cancelled.install(cancellation.signal);
    await Promise.race([started.promise, installation]);
    cancellation.abort();
    await assert.rejects(installation, { name: "AbortError" });
    assert.equal(cancelled.status().installed, false);
    assert.deepEqual(await readdir(join(cancelledProfile, "extensions")), []);
  } finally { globalThis.fetch = fetch; }
  console.log("Cancelled download left no installed or staged files");

  const sandboxFixture = join(profile, "sandbox-fixture");
  await mkdir(sandboxFixture);
  const compiler = join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const probe = fileURLToPath(new URL("../test/fixtures/whisper-sandbox-probe.cs", import.meta.url));
  execFileSync(compiler, ["/nologo", "/target:exe", "/platform:x64",
    "/out:" + join(sandboxFixture, "whisper-cli.exe"), probe], { stdio: "inherit" });
  const listener = createServer((connection) => connection.destroy());
  try {
    await new Promise((resolveListen, rejectListen) => {
      listener.once("error", rejectListen);
      listener.listen(0, "127.0.0.1", resolveListen);
    });
    await writeFile(join(profile, "private-test-sentinel.txt"), "not part of the Whisper package");
    await writeFile(join(sandboxFixture, "ggml-base-q5_1.bin"), String(listener.address().port));
    const launcher = fileURLToPath(new URL("../dist-main/whisper-sandbox.exe", import.meta.url));
    const { stdout } = await execute(launcher, [sandboxFixture, "en"], { signal, timeout: 15_000 });
    assert.match(stdout, /denied access to the private file and local TCP listener/u);
    console.log(stdout.trim());
  } finally { listener.close(); }
} finally {
  await rm(profile, { recursive: true, force: true });
}
