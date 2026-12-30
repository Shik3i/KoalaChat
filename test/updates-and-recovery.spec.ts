import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { PendingSendStore, parseQueuedSends } from "../src/pending-send-store";

test("verify-release.mjs rejects missing archive/manifest cleanly (TEST-01)", () => {
  const res = spawnSync(
    process.execPath,
    [resolve("scripts/verify-release.mjs"), "--archive", ".local/does-not-exist.zip", "--manifest", ".local/nope.json", "--public-key", "release/update-public.pem"],
    { encoding: "utf8" },
  );
  expect(res.status).not.toBe(0);
});

test("Truncated or corrupt persisted queue JSON recovers gracefully without crashing (TEST-01)", () => {
  for (const input of [undefined, null, "", "{bad", [123, null, { operation: {} }]]) {
    expect(parseQueuedSends(input)).toEqual([]);
  }
  const store = new PendingSendStore([
    { operation: { id: "id-1", room: "!r:test", accountId: "@u:test", text: "msg", markdown: true }, status: "sending", attempts: 2, createdAt: 100 },
  ]);
  const { replay, failed } = store.recover();
  expect(replay).toHaveLength(1);
  expect(replay[0].operation.id).toBe("id-1");
  expect(failed).toHaveLength(0);
});
