import { _electron } from "@playwright/test";
import { AuthType, ClientEvent, createClient, EventType, MatrixError, MatrixEvent, Preset, SyncState } from "matrix-js-sdk";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";

// Windows stay out of sight and silent; KOALA_TEST_VISIBLE=1 shows them.
process.env.KOALA_TEST_BACKGROUND = process.env.KOALA_TEST_VISIBLE === "1" ? "0" : "1";

const size = 5000;
const baseUrl = "http://127.0.0.1:8008";
const user = "encrypted-bench-" + crypto.randomUUID().slice(0, 8);
const userId = "@" + user + ":koalachat.test";
const password = user + "-koalachat-lab";
const noLog = () => {};
const logger = { trace: noLog, debug: noLog, info: noLog, warn: noLog, error: noLog, getChild: () => logger };
console.debug = noLog;
execFileSync("docker", ["compose", "run", "--rm", "accounts", user], { timeout: 45000, stdio: "ignore" });
const identifier = { type: "m.id.user", user: userId };
const login = await createClient({ baseUrl, logger }).loginRequest({ type: AuthType.Password, identifier, password });
const secrets = new Map();
const sender = createClient({
  baseUrl, logger, userId, deviceId: login.device_id, accessToken: login.access_token,
  cryptoCallbacks: {
    cacheSecretStorageKey: (id, _info, key) => secrets.set(id, key),
    getSecretStorageKey: async ({ keys }) => {
      for (const [id, key] of secrets) if (Object.hasOwn(keys, id)) return [id, key];
      return null;
    },
  },
});
await sender.initRustCrypto({ useIndexedDB: false });
const backend = sender.getCrypto();
let roomId;
let injected = false;
let fixture = [];
const relay = createServer(async (req, res) => {
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  try {
    const target = new URL(req.url, baseUrl);
    if (target.origin !== baseUrl) return res.writeHead(400).end();
    if (target.pathname.endsWith("/sync")) target.searchParams.set("timeout", "1000");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string" && !["host", "connection", "content-length", "accept-encoding"].includes(name)) {
        headers.set(name, value);
      }
    }
    const result = await fetch(target, {
      method: req.method, headers, body: body.length ? body : undefined, signal: abort.signal,
    });
    let output = Buffer.from(await result.arrayBuffer());
    if (roomId && fixture.length && !injected && target.pathname.endsWith("/sync") && result.ok) {
      const sync = JSON.parse(output);
      const room = ((sync.rooms ??= {}).join ??= {})[roomId] ??= {};
      const timeline = room.timeline ??= { events: [], limited: false };
      timeline.events.push(...fixture);
      output = Buffer.from(JSON.stringify(sync));
      injected = true;
    }
    result.headers.forEach((value, key) => {
      if (!["content-encoding", "content-length", "transfer-encoding", "connection"].includes(key)) res.setHeader(key, value);
    });
    if (!res.destroyed) res.writeHead(result.status).end(output);
  } catch {
    res.destroy();
  }
});
await new Promise((ready) => relay.listen(0, "127.0.0.1", ready));
const temporary = resolve(tmpdir());
const profile = await mkdtemp(join(temporary, "koalachat-encrypted-benchmark-"));
let desktop;
try {
  await new Promise((ready, reject) => {
    const timeout = setTimeout(() => reject(new Error("Sender sync did not prepare")), 25000);
    sender.on(ClientEvent.Sync, (state) => {
      if (state === SyncState.Prepared) {
        clearTimeout(timeout);
        ready();
      }
    });
    void sender.startClient({ initialSyncLimit: 1 }).catch(reject);
  });
  await backend.bootstrapCrossSigning({ authUploadDeviceSigningKeys: async (submit) => {
    try { await submit(null); }
    catch (error) {
      if (!(error instanceof MatrixError) || typeof error.data.session !== "string") throw error;
      await submit({ type: AuthType.Password, identifier, password, session: error.data.session });
    }
  } });
  const recovery = await backend.createRecoveryKeyFromPassphrase();
  await backend.bootstrapSecretStorage({ createSecretStorageKey: async () => recovery, setupNewKeyBackup: true });
  const rotation = {
    algorithm: "m.megolm.v1.aes-sha2", rotation_period_msgs: 20000, rotation_period_ms: 86400000,
  };
  const createRoom = (name) => sender.createRoom({
    name, preset: Preset.PrivateChat,
    initial_state: [{ type: EventType.RoomEncryption, state_key: "", content: rotation }],
  });
  ({ room_id: roomId } = await createRoom("Encrypted timeline"));
  const { room_id: other } = await createRoom("Encrypted standby");
  desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  const page = await desktop.firstWindow();
  await page.getByLabel("Homeserver").fill("http://127.0.0.1:" + relay.address().port);
  await page.getByLabel("Benutzername").fill(user);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await page.locator("#sync").getByText("Verbunden", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Einstellungen", exact: true }).click();
  await page.getByRole("button", { name: "Sicherheit & Geräte", exact: true }).click();
  await page.getByLabel("Wiederherstellungsschlüssel", { exact: true }).fill(recovery.encodedPrivateKey);
  await page.getByRole("button", { name: "Sicherung wiederherstellen", exact: true }).click();
  await page.getByText(/^Identität wiederhergestellt/).waitFor();
  await page.locator("#settings-close").click();
  await page.locator(`#rooms button[data-room-id="${roomId}"]`).click();
  const room = sender.getRoom(roomId);
  const seed = "Actual encrypted room-key handshake";
  await sender.sendTextMessage(roomId, seed);
  await page.locator(".message-body").getByText(seed, { exact: true }).waitFor({ timeout: 20000 });
  const prepared = [];
  for (let index = 0; index < size; index++) {
    const content = { msgtype: "m.text", body: `Encrypted fixture message ${index + 1}. ` + "Repeated text. ".repeat(index % 8) };
    const event = new MatrixEvent({
      event_id: "$encrypted-bench-" + index, room_id: roomId, sender: userId,
      origin_server_ts: Date.now() + index, type: EventType.RoomMessage, content,
    });
    await backend.encryptEvent(event, room);
    if (event.getWireType() !== EventType.RoomMessageEncrypted) throw new Error("Fixture message was not encrypted");
    prepared.push({ ...event.event, content: event.getWireContent(), type: event.getWireType() });
  }
  fixture = prepared;
  await page.locator(".message-body").getByText("Encrypted fixture message 5000.", { exact: false }).waitFor({ timeout: 60000 });
  const results = await page.evaluate(async ({ roomId, other }) => {
    const frame = () => new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready)));
    const events = [];
    for (let run = 0; run < 9; run++) {
      document.querySelector(`#rooms button[data-room-id="${other}"]`).click();
      await frame();
      const start = performance.now();
      document.querySelector(`#rooms button[data-room-id="${roomId}"]`).click();
      await frame();
      const elapsed = performance.now() - start;
      const final = document.querySelector('#timeline article[data-event-id="$encrypted-bench-4999"] .message-body');
      if (!final?.textContent.startsWith("Encrypted fixture message 5000.")) throw new Error("Encrypted fixture is unreadable");
      if (run) events.push(elapsed);
    }
    return events;
  }, { roomId, other });
  results.sort((a, b) => a - b);
  console.log(JSON.stringify({ size, median: (results[3] + results[4]) / 2, p95: results.at(-1), results }));
} finally {
  await desktop?.close();
  await sender.logout().catch(() => {});
  sender.stopClient();
  relay.closeAllConnections();
  relay.close();
  if (dirname(profile) === temporary) await rm(profile, { recursive: true, force: true });
}
