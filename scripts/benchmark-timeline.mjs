import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { cpus, release, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { _electron } from "@playwright/test";

const sizes = [100, 1000, 5000];
const check = process.argv.includes("--check");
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
  request.resume();
  const reply = (body, status = 200) => {
    if (!response.destroyed) response.writeHead(status, cors).end(JSON.stringify(body));
  };
  if (request.method === "OPTIONS") return reply(null, 204);
  if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "BENCHMARK", access_token: "lab-benchmark-token" });
  if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
  if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
  if (url.pathname.endsWith("/pushrules/") || url.pathname.endsWith("/pushrules")) return reply({ global: {} });
  if (url.pathname.endsWith("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
  if (url.pathname.endsWith("/keys/query")) return reply({ device_keys: {}, failures: {} });
  if (url.pathname.endsWith("/sync")) {
    const since = url.searchParams.get("since");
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
} finally {
  await desktop?.close();
  server.closeAllConnections();
  server.close();
  if (dirname(profile) === temporary) await rm(profile, { recursive: true, force: true });
}
