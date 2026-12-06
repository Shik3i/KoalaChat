import { expect, test } from "@playwright/test";
import type { Message, StatsStreamEvent } from "../src/connector";
import { parsePreferences } from "../src/preferences";
import { analyseRoom, StatsAccumulator } from "../src/room-stats";

test("StatsAccumulator handles 200,000 messages with bounded memory and exact totals", () => {
  const acc = new StatsAccumulator();
  const baseTs = new Date(2025, 0, 1, 10, 0).getTime();
  const total = 200_000;
  const batchSize = 2_000;

  const startedAt = performance.now();
  for (let offset = 0; offset < total; offset += batchSize) {
    const batch: StatsStreamEvent[] = [];
    for (let i = 0; i < batchSize; i++) {
      const idx = offset + i;
      const sender = idx % 2 === 0 ? "@alice:koalachat.test" : "@bob:koalachat.test";
      batch.push({
        id: `$ev_${idx}`,
        sender,
        timestamp: baseTs + idx * 60_000,
        body: `nachricht_${idx} projekt status update?`,
        reactions: idx % 100 === 0 ? [{ key: "👍", count: (idx % 5) + 1, senders: ["@carol:koalachat.test"] }] : undefined,
      });
    }
    acc.addBatch(batch);
  }
  const stats = acc.snapshot({ complete: true });
  const elapsedMs = performance.now() - startedAt;

  expect(stats.total.messages).toBe(total);
  expect(stats.words.length).toBeLessThanOrEqual(30);
  expect(stats.popular.length).toBeLessThanOrEqual(5);
  expect(stats.people.find((p) => p.id === "@alice:koalachat.test")?.messages).toBe(100_000);
  expect(stats.people.find((p) => p.id === "@bob:koalachat.test")?.messages).toBe(100_000);
  expect(elapsedMs).toBeLessThan(15_000);
});

test("StatsAccumulator matches analyseRoom on backward-streamed batches", () => {
  const baseTs = new Date(2026, 5, 1, 9, 0).getTime();
  const messages: Message[] = [
    { id: "$1", sender: "@a:x", timestamp: baseTs, body: "Hallo Welt! Wie gehts?" } as Message,
    { id: "$2", sender: "@b:x", timestamp: baseTs + 120_000, body: "Super https://example.org", reactions: [{ key: "❤️", count: 2, senders: ["@a:x", "@c:x"] }] } as Message,
    { id: "$3", sender: "@a:x", timestamp: baseTs + 8 * 3600_000, body: "Nächster Tag" } as Message,
  ];
  const expected = analyseRoom(messages, { complete: true });

  const acc = new StatsAccumulator();
  // Feed in reverse order (just like backward /messages pagination).
  acc.addBatch([messages[2]]);
  acc.addBatch([messages[1], messages[0]]);
  const actual = acc.snapshot({ complete: true });

  expect(actual.total).toEqual(expected.total);
  expect(actual.first).toBe(expected.first);
  expect(actual.last).toBe(expected.last);
  expect(actual.people.map((p) => ({ id: p.id, messages: p.messages, started: p.started, answerMs: p.answerMs })))
    .toEqual(expected.people.map((p) => ({ id: p.id, messages: p.messages, started: p.started, answerMs: p.answerMs })));
});

test("parsePreferences preserves sidebarRail boolean", () => {
  const parsed = parsePreferences({ sidebarRail: true, sidebarPx: 300 });
  expect(parsed?.sidebarRail).toBe(true);
  expect(parsed?.sidebarPx).toBe(300);
});
