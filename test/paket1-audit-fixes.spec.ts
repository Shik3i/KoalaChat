import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { SemanticIndex } from "../src/semantic-index";
import type { Conversation } from "../src/connector";

const require = createRequire(import.meta.url);
const { CallRecordingStore } = require("../dist-main/call-recordings.cjs") as typeof import("../desktop/call-recordings.cts");

test("DATA-04: CallRecordingStore.closeAll waits for an in-flight finish() and writes a valid WAV header", async () => {
  const dir = mkdtempSync(join(tmpdir(), "koala-rec-"));
  try {
    const store = new CallRecordingStore(() => dir);
    const created = await store.start("Test Room", 1_700_000_000_000);
    await store.append(created.id, new Uint8Array(640));
    const finishing = store.finish(created.id);
    await store.closeAll();
    const done = await finishing;
    expect(done.bytes).toBe(44 + 640);
    const wav = readFileSync(join(done.folder, done.file));
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 36, 40)).toBe("data");
    expect(wav.readUInt32LE(40)).toBe(640);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SEC-05: SemanticIndex.ingest skips expiring messages", async () => {
  const seenInputs: string[] = [];
  const idx = new SemanticIndex({
    load: async () => null,
    save: async () => {},
    llmEmbed: async ({ inputs }: { inputs: string[] }) => {
      seenInputs.push(...inputs);
      return inputs.map(() => [1, 0, 0]);
    },
  } as never, "sem-ttl-test");
  idx.setEngine({ profileId: "local", model: "test" });
  idx.setEnabled("!r:e", "@me:e", true);
  idx.ingest([{
    id: "!r:e",
    name: "Room",
    accountId: "@me:e",
    unread: 0,
    invited: false,
    updatedAt: 10,
    messages: [
      { id: "$keep", sender: "@a:e", body: "normal message", timestamp: 10, own: false },
      { id: "$ttl", sender: "@a:e", body: "secret expiring message", timestamp: 11, own: false, expiresAt: 999_999 },
    ],
  } as Conversation]);
  await new Promise((r) => setTimeout(r, 30));
  expect(seenInputs.some((t) => t.includes("normal message"))).toBe(true);
  expect(seenInputs.some((t) => t.includes("secret expiring"))).toBe(false);
});
