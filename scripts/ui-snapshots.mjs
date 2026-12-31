// Renders the desktop UI against a local fixture homeserver and saves screenshots of the
// main surfaces in dark and light mode for design reviews. Nothing leaves this machine.
//   node scripts/ui-snapshots.mjs [--out=.local/ui-snapshots]
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron } from "@playwright/test";

// Windows stay out of sight and silent; KOALA_TEST_VISIBLE=1 shows them.
process.env.KOALA_TEST_BACKGROUND = process.env.KOALA_TEST_VISIBLE === "1" ? "0" : "1";

const sizes = [100, 1000, 5000];
let discoveryRequests = 0;
const outDir = resolve(process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? ".local/ui-snapshots");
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
    }, undefined, index >= size - 3 && index < size - 1 ? user : author);
  }) },
  // The author read the newest own message: shows the read marker and the double check.
  ...(size ? { ephemeral: { events: [{ type: "m.receipt", content: {
    [`$benchmark-${size}-${size - 2}`]: { "m.read": { [author]: { ts: timestamp + size * 6000 } } },
  } }] } } : {}),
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
  if (url.pathname.endsWith("/login") && request.method === "GET") {
    discoveryRequests++;
    return reply({ flows: [{ type: "m.login.password" }, { type: "m.login.sso" }] });
  }
  if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "BENCHMARK", access_token: "lab-benchmark-token" });
  if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
  // Local fixture "AI endpoint" for the assistant panel views. It answers with fixed text.
  if (url.pathname === "/v1/models") return reply({ data: [{ id: "fixture-model" }] });
  if (url.pathname === "/v1/chat/completions") {
    response.writeHead(200, { ...cors, "content-type": "text/event-stream; charset=utf-8" });
    const answer = "Offen sind zwei Punkte:\n\n- Timeline-Nachricht 98 wartet auf eine Antwort.\n- Der Code-Ausschnitt `const row = 96;` soll geprüft werden.";
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`);
    response.end("data: [DONE]\n\n");
    return;
  }
  if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
  if (url.pathname.endsWith("/pushrules/") || url.pathname.endsWith("/pushrules")) return reply({ global: {} });
  if (url.pathname.endsWith("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
  if (url.pathname.endsWith("/keys/query")) {
    const queried = Object.keys(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}").device_keys ?? {});
    return reply({ device_keys: Object.fromEntries(queried.map((id) => [id, {}])), failures: {} });
  }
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
const profile = await mkdtemp(join(temporary, "koalachat-ui-snapshots-"));
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const baseUrl = "http://127.0.0.1:" + server.address().port;
let desktop;
try {
  desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });
  const page = await desktop.firstWindow();
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800));
  await mkdir(outDir, { recursive: true });
  let mode = "dark";
  const shot = async (name) => {
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(outDir, `${mode}-${name}.png`) });
  };
  await page.getByLabel("Homeserver").waitFor();
  await shot("login");
  // Typing the address character by character must not query the server per keystroke.
  await page.getByLabel("Homeserver").pressSequentially(baseUrl, { delay: 45 });
  await page.waitForTimeout(1500);
  await page.getByLabel("Homeserver").blur();
  await page.waitForTimeout(500);
  console.log(`Discovery requests while typing ${baseUrl.length} characters: ${discoveryRequests}`);
  if (discoveryRequests > 2) throw new Error("Homeserver check is not debounced");
  await page.getByLabel("Benutzername").fill("benchmark");
  await shot("login-checked");
  await page.getByLabel("Passwort").fill("local-fixture");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Verbunden", { exact: true }).waitFor();
  await shot("onboarding");
  // One local AI profile so the assistant panel and its controls can be captured.
  await page.locator("#open-settings").click();
  await page.locator('[data-settings-page="extensions"]').click();
  await page.locator('[data-ext-card="ai"] .ext-card-pick').click();
  await page.locator("#settings-open-ai").click();
  await page.locator("#open-llm-settings").click();
  await page.locator('[data-llm-preset="ollama"]').click();
  await shot("ai-settings");
  await page.locator("#llm-url").fill(`${baseUrl}/v1`);
  await page.locator("#llm-model").fill("fixture-model");
  await page.locator("#llm-profile-form button.primary").click();
  await page.locator("#llm-settings-status").getByText(/gespeichert/u).waitFor();
  await page.keyboard.press("Escape");
  await page.locator('[data-chip="all"]').click();
  for (mode of ["dark", "light"]) {
    await page.evaluate((value) => { document.documentElement.dataset.mode = value; }, mode);
    await page.locator(`#rooms button[data-room-id="${roomId(100)}"]`).click();
    await shot("workspace");
    // Appearance options: neutral own bubble, time and checks next to the bubble.
    await page.evaluate(() => { Object.assign(document.documentElement.dataset, { ownBubble: "neutral", meta: "out" }); });
    await shot("workspace-neutral-outside");
    await page.evaluate(() => { Object.assign(document.documentElement.dataset, { ownBubble: "accent", meta: "in" }); });
    if (await page.locator("#composer-expand").isVisible() &&
        await page.locator("#composer-expand").getAttribute("aria-expanded") !== "true") {
      await page.locator("#composer-expand").click();
      await page.locator("#composer-options > summary").waitFor({ state: "visible" });
    }
    await page.locator("#composer-options > summary").click();
    await page.locator("#toggle-ephemeral").click();
    await shot("composer-menu");
    await page.keyboard.press("Escape");
    await page.locator("#composer-options").evaluate((menu) => { menu.open = false; });
    if (await page.locator("#composer-expand").getAttribute("aria-expanded") === "true") {
      await page.locator("#composer-expand").click();
    }
    const message = page.locator("#timeline article").last();
    await message.hover();
    await shot("message-actions");
    await message.click({ button: "right" });
    await shot("context-menu");
    await page.keyboard.press("Escape");
    if (await page.locator("#trust-chip").isVisible()) {
      await page.locator("#trust-chip").click();
      await shot("trust-popover");
      await page.keyboard.press("Escape");
    }
    await page.locator("#room-actions > summary").click();
    await shot("room-actions");
    await page.locator("#open-room-settings-sub").click();
    await shot("room-actions-settings");
    await page.locator('[data-view="settings"] [data-subview-back="main"]').click();
    await page.locator("#open-room-appearance-sub").click();
    await shot("room-actions-appearance");
    await page.locator('[data-view="appearance"] [data-subview-back="main"]').click();
    await page.locator("#leave").click();
    await shot("confirm-dialog");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator("#compose-room").click();
    await shot("compose");
    await page.keyboard.press("Escape");
    await page.locator("#open-settings").click();
    await page.evaluate((value) => { document.documentElement.dataset.mode = value; }, mode);
    await shot("settings");
    await page.locator('[data-settings-page="behavior"]').click();
    await shot("settings-behavior");
    await page.locator('[data-settings-page="notifications"]').click();
    await shot("settings-notifications");
    await page.locator('[data-settings-page="calls"]').click();
    await shot("settings-calls");
    await page.locator('[data-settings-page="extensions"]').click();
    await page.locator('[data-ext-card="whisper"] .ext-card-pick, [data-ext-card="qr-code"] .ext-card-pick').first().click();
    await shot("settings-extensions");
    await page.locator('[data-ext-tab="official"]').click();
    await shot("settings-extensions-official");
    await page.locator('[data-ext-tab="installed"]').click();
    await page.locator('[data-settings-page="security"]').click();
    await shot("settings-security");
    await page.locator('[data-settings-page="appearance"]').click();
    await page.keyboard.press("Escape");
    // Closing settings re-applies the saved scheme; set the captured one again.
    await page.evaluate((value) => { document.documentElement.dataset.mode = value; }, mode);
    await page.locator("#toggle-members").click();
    await page.locator("#member-list .member-open", { hasText: "Author" }).click();
    await page.locator("#person-devices-status").filter({ hasNotText: "…" }).waitFor();
    await shot("person");
    await page.keyboard.press("Escape");
    await page.locator("#close-members").click();
    await page.locator("#toggle-ai-panel").click();
    await page.locator("#ai-panel-input").fill("Was ist hier noch offen?");
    await page.locator("#ai-panel-ask").click();
    await page.locator("#ai-panel-entries .ai-panel-actions").last().waitFor();
    await shot("ai-panel");
    await page.locator("#close-ai-panel").click();
    // The conversation widens again (340 ms); its layout scroll would hide a tooltip right away.
    await page.waitForTimeout(450);
    await page.locator("#compose-room").hover();
    await page.locator("#koala-tooltip.visible").waitFor();
    await shot("tooltip");
    await page.mouse.move(640, 400);
    await page.locator('[data-chip="invites"]').click();
    await page.locator("#sidebar-empty-action").waitFor();
    await shot("empty-state");
    await page.locator('[data-chip="all"]').click();
  }
  console.log(`UI snapshots written to ${outDir}`);
} finally {
  await desktop?.close();
  server.close();
  await rm(profile, { recursive: true, force: true });
}
