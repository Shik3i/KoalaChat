import { expect, test } from "@playwright/test";
import { PendingSendStore, parseQueuedSends } from "../src/pending-send-store";

test("PendingSendStore preserves txnId across crash recovery and prevents duplicates", () => {
  const store = new PendingSendStore();
  store.enqueue({ id: "txn-1", room: "!r1:example", accountId: "@a:example", text: "first", markdown: true }, 1000);
  store.enqueue({ id: "txn-2", room: "!r1:example", accountId: "@a:example", text: "second", markdown: false }, 1001);
  // Duplicate enqueue is ignored (idempotent by operation.id)
  store.enqueue({ id: "txn-1", room: "!r1:example", accountId: "@a:example", text: "duplicate", markdown: true }, 1002);
  expect(store.size).toBe(2);

  store.markSending("txn-1");
  const serialized = JSON.parse(JSON.stringify(store.snapshot()));

  // Simulate process restart
  const restarted = new PendingSendStore(serialized);
  const { replay, failed } = restarted.recover();
  expect(failed).toHaveLength(0);
  expect(replay.map((e) => e.operation.id)).toEqual(["txn-1", "txn-2"]);
  expect(replay[0].operation.text).toBe("first");
  expect(replay[0].status).toBe("queued");
  expect(replay[0].attempts).toBe(1);
});

test("PendingSendStore moves exhausted sending entries to failed and scopes account removal", () => {
  const store = new PendingSendStore([
    { operation: { id: "txn-a", room: "!r1:example", accountId: "@a:example", text: "stuck", markdown: true }, status: "sending", attempts: 5, createdAt: 10 },
    { operation: { id: "txn-b", room: "!r2:example", accountId: "@b:example", text: "keep", markdown: true }, status: "queued", attempts: 0, createdAt: 11 },
  ]);
  const { replay, failed } = store.recover();
  expect(failed.map((e) => e.operation.id)).toEqual(["txn-a"]);
  expect(replay.map((e) => e.operation.id)).toEqual(["txn-b"]);
  expect(store.removeAccount("@a:example")).toBe(1);
  expect(store.snapshot().map((e) => e.operation.id)).toEqual(["txn-b"]);
});

test("parseQueuedSends drops corrupt entries and deduplicates safely", () => {
  expect(parseQueuedSends(null)).toEqual([]);
  expect(parseQueuedSends("corrupt")).toEqual([]);
  const parsed = parseQueuedSends([
    null,
    { operation: { id: "", room: "!r:x", text: "bad", markdown: true } },
    { operation: { id: "ok", room: "!r:x", text: "good", markdown: true }, status: "queued", attempts: 1, createdAt: 50 },
    { operation: { id: "ok", room: "!r:x", text: "dup", markdown: true }, status: "queued", attempts: 2, createdAt: 51 },
  ]);
  expect(parsed).toHaveLength(1);
  expect(parsed[0].operation.text).toBe("good");
});
