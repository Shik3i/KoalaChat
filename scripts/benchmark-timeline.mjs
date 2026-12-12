import { createServer } from "node:http";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { cpus, release, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { _electron } from "@playwright/test";

// Windows stay out of sight and silent; KOALA_TEST_VISIBLE=1 shows them.
process.env.KOALA_TEST_BACKGROUND = process.env.KOALA_TEST_VISIBLE === "1" ? "0" : "1";

const sizes = [100, 1000, 5000];
const check = process.argv.includes("--check");
const profileWorkloads = process.argv.includes("--profile");
const memoryArgument = process.argv.find((argument) => argument.startsWith("--memory="));
const memoryWorkload = memoryArgument?.slice("--memory=".length);
if (memoryArgument && !["idle", "switch", "scroll", "combined"].includes(memoryWorkload)) {
  throw new Error("Use --memory=idle, --memory=switch, --memory=scroll, or --memory=combined");
}
const syncArgument = process.argv.find((argument) => argument.startsWith("--sync="))?.slice("--sync=".length) ?? "on";
if (!["on", "off"].includes(syncArgument)) throw new Error("Use --sync=on or --sync=off");
const cooldownArgument = process.argv.find((argument) => argument.startsWith("--cooldown="));
const cooldownSeconds = cooldownArgument ? Number(cooldownArgument.slice("--cooldown=".length)) : 0;
if (!Number.isInteger(cooldownSeconds) || cooldownSeconds < 0 || cooldownSeconds > 600) {
  throw new Error("Use --cooldown=<0-600 seconds>");
}
// With --sync=off the incremental long-poll is held open after the initial sync, so the
// renderer receives no further sync traffic. This isolates the mock sync as a memory factor.
let syncHeld = false;
let offline = false;
const user = "@benchmark:koalachat.test";
const roomId = (size) => `!benchmark-${size}:koalachat.test`;
const timestamp = Date.UTC(2026, 10, 29, 8);
const author = "@author:koalachat.test";
const event = (size, id, type, content, state_key, sender = user) => ({
  event_id: `$benchmark-${size}-${id}`, room_id: roomId(size),
  sender, origin_server_ts: timestamp + (Number(id) || 0) * 6000,
  type, state_key, content,
});
const fixtures = Object.fromEntries([0, ...sizes].map((size) => [roomId(size), {
  state: { events: [
    event(size, "c", "m.room.create", { creator: user, room_version: "10" }, ""),
    event(size, "a", "m.room.member", { membership: "join", displayname: "Benchmark" }, user),
    event(size, "b", "m.room.member", { membership: "join", displayname: "Author" }, author, author),
    event(size, "n", "m.room.name", { name: size ? `Timeline ${size}` : "Timeline other" }, ""),
  ] },
  timeline: { limited: false, prev_batch: "previous", events: Array.from({ length: size }, (_, index) => {
    const body = `Timeline message ${index + 1}. ` + "Different lengths and repeated words. ".repeat(index % 9);
    return event(size, index, "m.room.message", {
      msgtype: "m.text", body, ...(index % 4 ? {} : {
        format: "org.matrix.custom.html",
        formatted_body: `<p>${body}</p><pre><code class="language-javascript">const row = ${index};</code></pre>`,
      }),
      ...(index === size - 1 ? { "m.relates_to": { "m.in_reply_to": { event_id: `$benchmark-${size}-20` } } } : {}),
    }, undefined, author);
  }) },
}]));
const cors = {
  "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json",
};
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const reply = (body, status = 200) => {
    if (!response.destroyed) response.writeHead(status, cors).end(JSON.stringify(body));
  };
  if (request.method === "OPTIONS") return reply(null, 204);
  if (offline) return reply({ errcode: "M_UNKNOWN", error: "Offline fixture" }, 503);
  if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "BENCHMARK", access_token: "lab-benchmark-token" });
  if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
  if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
  if (url.pathname.endsWith("/pushrules/") || url.pathname.endsWith("/pushrules")) return reply({ global: {} });
  if (url.pathname.endsWith("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
  if (url.pathname.endsWith("/keys/query")) {
    // Answer for every queried user, as a homeserver does; omitting them keeps the users outdated.
    const queried = Object.keys(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}").device_keys ?? {});
    return reply({ device_keys: Object.fromEntries(queried.map((id) => [id, {}])), failures: {} });
  }
  if (url.pathname.endsWith("/sync")) {
    const since = url.searchParams.get("since");
    if (since && syncHeld) return;
    if (since) {
      const poll = setTimeout(() => reply({ next_batch: "benchmark" }), 1200);
      response.on("close", () => clearTimeout(poll));
    } else {
      reply({ next_batch: "benchmark", rooms: { join: fixtures } });
    }
    return;
  }
  reply({ errcode: "M_NOT_FOUND", error: "Fixture endpoint unavailable" }, 404);
});
const temporary = resolve(tmpdir());
const profile = await mkdtemp(join(temporary, "koalachat-benchmark-"));
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const baseUrl = "http://127.0.0.1:" + server.address().port;
let desktop;
try {
  desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  const page = await desktop.firstWindow();
  await page.getByLabel("Homeserver").fill(baseUrl);
  await page.getByLabel("Benutzername").fill("benchmark");
  await page.getByLabel("Passwort").fill("local-fixture");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Verbunden", { exact: true }).waitFor();
  const results = await page.evaluate(async ({ sizes, ids }) => {
    const afterPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pick = (id) => {
      const button = document.querySelector(`#rooms button[data-room-id="${id}"]`);
      if (!button) throw new Error("Fixture room not rendered");
      button.click();
    };
    const results = [];
    for (let sizeIndex = 0; sizeIndex < sizes.length; sizeIndex++) {
      const size = sizes[sizeIndex];
      const values = [];
      for (let attempt = 0; attempt < 9; attempt++) {
        pick(ids[0]);
        await afterPaint();
        const start = performance.now();
        pick(ids[sizeIndex + 1]);
        await afterPaint();
        const elapsed = performance.now() - start;
        const rows = document.querySelectorAll("#timeline article").length;
        if (!document.querySelector(`#timeline [data-event-id="$benchmark-${size}-${size - 1}"]`)) {
          throw new Error("Last fixture message is missing");
        }
        if (attempt > 0) values.push({ elapsed, rows });
      }
      results.push({ size, values });
    }
    return results;
  }, { sizes, ids: [0, ...sizes].map(roomId) });
  const summarize = ({ size, values }) => {
    const durations = values.map(({ elapsed }) => elapsed).sort((a, b) => a - b);
    const median = (durations[durations.length / 2 - 1] + durations[durations.length / 2]) / 2;
    return { size, median, p95: durations[Math.ceil(durations.length * 0.95) - 1],
      maxMounted: Math.max(...values.map(({ rows }) => rows)), values };
  };
  const timings = results.map(summarize);
  console.log(JSON.stringify({
    host: { platform: process.platform, release: release(), cpu: cpus()[0]?.model, node: process.versions.node },
    electron: await desktop.evaluate(() => process.versions.electron),
    measurements: timings,
  }, null, 2));
  if (check) {
    const large = timings.find(({ size }) => size === 5000);
    if (large.median >= 250 || large.maxMounted >= 150) throw new Error("Large timeline budget exceeded");
    await page.locator("#timeline article .reply-quote").last().click();
    const original = page.locator('#timeline article[data-event-id="$benchmark-5000-20"]');
    await original.waitFor();
    if (!await original.evaluate((node) => node === document.activeElement)) throw new Error("Reply jump lost focus");
    await original.press("ArrowDown");
    const next = page.locator('#timeline article[data-event-id="$benchmark-5000-21"]');
    if (!await next.evaluate((node) => node === document.activeElement)) throw new Error("Arrow navigation lost focus");
    await page.locator(`#rooms button[data-room-id="${roomId(100)}"]`).click();
    await page.locator(`#rooms button[data-room-id="${roomId(5000)}"]`).click();
    await original.waitFor();
  }
  // P-02: start from the stored history with the homeserver unreachable, as after a reboot offline.
  // The memory and profile workloads keep using this window, so the start is measured only without them.
  if (check && !memoryWorkload && !profileWorkloads) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await desktop.close();
    offline = true;
    const startupRuns = [];
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
      const restored = await desktop.firstWindow();
      await restored.getByText("Offline · gespeicherter Verlauf", { exact: true }).waitFor();
      startupRuns.push(performance.now() - start);
      await desktop.close();
    }
    desktop = undefined;
    offline = false;
    const startup = startupRuns.slice().sort((a, b) => a - b)[1];
    console.log(JSON.stringify({ offlineStartupMedian: Math.round(startup), offlineStartupRuns: startupRuns.map(Math.round) }));
    if (startup >= 3000) throw new Error("Offline start budget exceeded");
  }
  if (memoryWorkload) {
    await page.locator(`#rooms button[data-room-id="${roomId(5000)}"]`).click();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    syncHeld = syncArgument === "off";
    const samples = [];
    const sample = async (label) => {
      await cdp.send("HeapProfiler.collectGarbage");
      const { metrics } = await cdp.send("Performance.getMetrics");
      const dom = await cdp.send("Memory.getDOMCounters");
      const processes = await desktop.evaluate(({ app }) => app.getAppMetrics().map(({ type, memory }) => ({
        type, workingSetKiB: memory.workingSetSize, privateKiB: memory.privateBytes ?? null,
      })));
      samples.push({
        ...label, ...dom,
        jsHeapBytes: metrics.find(({ name }) => name === "JSHeapUsedSize").value, processes,
      });
    };
    const rounds = 20;
    const cyclesPerRound = 24;
    for (let round = 0; round <= rounds; round++) {
      if (round > 0) await page.evaluate(async ({ ids, cycles, switchRooms, scroll }) => {
        const afterPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const timeline = document.querySelector("#timeline");
        for (let i = 0; i < cycles; i++) {
          if (switchRooms) document.querySelector(`#rooms button[data-room-id="${ids[i % ids.length]}"]`).click();
          await afterPaint();
          if (scroll) timeline.scrollTop = i % 2 ? 0 : 2000;
          await afterPaint();
        }
      }, {
        ids: sizes.map(roomId), cycles: cyclesPerRound,
        switchRooms: memoryWorkload === "switch" || memoryWorkload === "combined",
        scroll: memoryWorkload === "scroll" || memoryWorkload === "combined",
      });
      await sample({ cycles: round * cyclesPerRound });
    }
    for (let elapsed = 5; elapsed <= cooldownSeconds; elapsed += 5) {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      await sample({ cycles: rounds * cyclesPerRound, cooldownSeconds: elapsed });
    }
    console.log(JSON.stringify({ memoryWorkload, sync: syncArgument, cooldownSeconds, samples }));
    await cdp.detach();
  }
  if (profileWorkloads) {
    const samples = await page.evaluate(async () => {
      const afterPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      document.getElementById("open-search").click();
      const query = document.getElementById("filter");
      const change = (value) => {
        query.value = value;
        query.dispatchEvent(new InputEvent("input", { bubbles: true }));
      };
      const search = [];
      for (let run = 0; run < 9; run++) {
        change("");
        await afterPaint();
        const start = performance.now();
        change("Timeline message");
        await afterPaint();
        if (run) search.push(performance.now() - start);
      }
      if (!document.getElementById("history-search-results").textContent.includes("Timeline message")) {
        throw new Error("Search fixture produced no visible results");
      }
      const session = JSON.parse(await window.koalaPlatform.load("session"));
      const [server, user, device] = [session.baseUrl, session.userId, session.deviceId];
      const bytes = new TextEncoder().encode(JSON.stringify([server, user, device]));
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const payload = new Uint8Array(5 * 1024 * 1024).fill(17);
      const writes = [], reads = [], cacheReads = [];
      for (let run = 0; run < 9; run++) {
        const id = crypto.randomUUID();
        let start = performance.now();
        await window.koalaPlatform.storeAttachment("state-" + key, id, payload);
        if (run) writes.push(performance.now() - start);
        start = performance.now();
        const read = await window.koalaPlatform.readAttachment("state-" + key, id);
        if (run) reads.push(performance.now() - start);
        if (read?.length !== payload.length || read.at(-1) !== 17) throw new Error("Attachment vault bytes differ");
        await window.koalaPlatform.discardAttachment("state-" + key, id);
        start = performance.now();
        if (!await window.koalaPlatform.load("cache-" + key)) throw new Error("Timeline cache has not been persisted");
        if (run) cacheReads.push(performance.now() - start);
      }
      return { search, writes, reads, cacheReads };
    });
    const vault = join(profile, "vault");
    const cache = (await readdir(vault)).find((name) => /^cache-[a-f0-9]{64}$/.test(name));
    const cacheBytes = (await stat(join(vault, cache))).size;
    await desktop.close();
    offline = true;
    const start = performance.now();
    desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
    const restored = await desktop.firstWindow();
    await restored.getByText("Offline · gespeicherter Verlauf", { exact: true }).waitFor();
    const offlineStartup = performance.now() - start;
    const summaries = Object.fromEntries(Object.entries(samples).map(([name, values]) => {
      const sorted = values.slice().sort((a, b) => a - b);
      return [name, { median: (sorted[3] + sorted[4]) / 2, p95: sorted.at(-1), values }];
    }));
    console.log(JSON.stringify({ ...summaries, cacheBytes, offlineStartup }, null, 2));
  }
} finally {
  await desktop?.close();
  server.closeAllConnections();
  server.close();
  if (dirname(profile) === temporary) await rm(profile, { recursive: true, force: true });
}
