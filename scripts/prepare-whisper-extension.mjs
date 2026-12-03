import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const catalog = JSON.parse(await readFile(new URL("../extensions/catalog.json", import.meta.url), "utf8"));
const manifest = catalog.extensions.find(({ id }) => id === "whisper");
const [runtime, model] = process.argv.slice(2);
if (!runtime || !model) throw new Error("Usage: node scripts/prepare-whisper-extension.mjs <runtime-directory> <model-file>");
const target = resolve(".local", `${manifest.id}-${manifest.version}`);
await mkdir(target, { recursive: true });
for (const asset of manifest.files) {
  const file = await readFile(asset.name.endsWith(".bin") ? model : join(runtime, asset.name));
  if (file.length !== asset.size || createHash("sha256").update(file).digest("hex") !== asset.sha256) {
    throw new Error("Checksum mismatch: " + asset.name);
  }
  await writeFile(join(target, asset.name), file);
}
console.log(target);
