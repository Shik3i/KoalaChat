import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

const [revisionText, expiryText, keyFile, output] = process.argv.slice(2);
const revision = Number(revisionText);
const expiresAt = Date.parse(expiryText);
if (!Number.isSafeInteger(revision) || revision < 1 || !keyFile || !output || !(expiresAt > Date.now())) {
  throw new Error("Usage: node scripts/sign-extension-catalog.mjs <revision> <expiry-ISO-8601> <private-key-file> <output>");
}
const key = createPrivateKey(await readFile(keyFile));
if (key.asymmetricKeyType !== "ed25519") throw new Error("Extension catalog signing key must be Ed25519");
const catalog = JSON.parse(await readFile(new URL("../extensions/catalog.json", import.meta.url), "utf8"));
const payload = Buffer.from(JSON.stringify({ revision, expiresAt, catalog }));
const envelope = JSON.stringify({ payload: payload.toString("base64"), signature: sign(null, payload, key).toString("base64") });
const require = createRequire(import.meta.url);
const { verifyCatalog } = require("../dist-main/extension-catalog.cjs");
verifyCatalog(envelope, createPublicKey(key).export({ type: "spki", format: "pem" }));
await writeFile(output, envelope, { flag: "wx" });
