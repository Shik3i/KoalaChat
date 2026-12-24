import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("nested Spaces hierarchy handles cycles, duplicates, inaccessible children, invites, and sync updates", async () => {
  const user = "@alice:koalachat.test";
  const rootSpace = "!root:koalachat.test";
  const subSpace = "!sub:koalachat.test";
  const invitedSpace = "!invited:koalachat.test";
  const roomRoot = "!roomRoot:koalachat.test";
  const roomNested = "!roomNested:koalachat.test";
  const roomOther = "!roomOther:koalachat.test";
  const roomMissing = "!missing:koalachat.test";
  const roomDynamic = "!roomDynamic:koalachat.test";

  let syncBatch = 0;
  let pendingSync: Record<string, unknown> | undefined;
  let holdSync: (() => void) | undefined;

  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
    "content-type": "application/json",
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    request.on("data", () => {});
    request.on("end", () => {
      const reply = (body: unknown, status = 200) => {
        if (!response.destroyed) response.writeHead(status, cors).end(body === null ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return reply(null, 204);
      if (url.pathname.endsWith("/login")) return reply({ user_id: user, device_id: "DEV1", access_token: "tok" });
      if (url.pathname.endsWith("/versions")) return reply({ versions: ["v1.11"], unstable_features: {} });
      if (url.pathname.endsWith("/filter")) return reply({ filter_id: "1" });
      if (url.pathname.includes("/pushrules")) return reply({ global: {} });
      if (url.pathname.includes("/keys/upload")) return reply({ one_time_key_counts: { signed_curve25519: 50 } });
      if (url.pathname.includes("/keys/query")) return reply({ device_keys: {}, failures: {} });
      if (url.pathname.includes("/joined_members")) return reply({ joined: {} });

      if (url.pathname.endsWith("/sync")) {
        const since = url.searchParams.get("since");
        if (!since) {
          syncBatch = 1;
          return reply({
            next_batch: "b1",
            rooms: {
              join: {
                [rootSpace]: {
                  state: {
                    events: [
                      { event_id: "$rc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 1, content: { creator: user, type: "m.space" } },
                      { event_id: "$rm1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 2, content: { membership: "join" } },
                      { event_id: "$rn1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 3, content: { name: "Firma" } },
                      // Self-reference should be ignored
                      { event_id: "$rself", type: "m.space.child", state_key: rootSpace, sender: user, origin_server_ts: 4, content: { via: ["koalachat.test"] } },
                      // Direct room + subspace + missing/inaccessible child + duplicate child
                      { event_id: "$rch1", type: "m.space.child", state_key: roomRoot, sender: user, origin_server_ts: 5, content: { via: ["koalachat.test"], order: "b" } },
                      { event_id: "$rch2", type: "m.space.child", state_key: subSpace, sender: user, origin_server_ts: 6, content: { via: ["koalachat.test"], order: "a" } },
                      { event_id: "$rch3", type: "m.space.child", state_key: roomMissing, sender: user, origin_server_ts: 7, content: { via: ["koalachat.test"], order: "c" } },
                      { event_id: "$rch4", type: "m.space.child", state_key: invitedSpace, sender: user, origin_server_ts: 8, content: { via: ["koalachat.test"], order: "d" } },
                      // Empty via = removed child, must be ignored
                      { event_id: "$rch5", type: "m.space.child", state_key: roomOther, sender: user, origin_server_ts: 9, content: { via: [] } },
                    ],
                  },
                  timeline: { events: [] },
                },
                [subSpace]: {
                  state: {
                    events: [
                      { event_id: "$sc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 10, content: { creator: user, type: "m.space" } },
                      { event_id: "$sm1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 11, content: { membership: "join" } },
                      { event_id: "$sn1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 12, content: { name: "Engineering" } },
                      // Cycle back to rootSpace must NOT cause infinite recursion
                      { event_id: "$scyc", type: "m.space.child", state_key: rootSpace, sender: user, origin_server_ts: 13, content: { via: ["koalachat.test"] } },
                      // Duplicate reference to roomRoot must NOT duplicate it in UI
                      { event_id: "$sdup", type: "m.space.child", state_key: roomRoot, sender: user, origin_server_ts: 14, content: { via: ["koalachat.test"] } },
                      { event_id: "$sch1", type: "m.space.child", state_key: roomNested, sender: user, origin_server_ts: 15, content: { via: ["koalachat.test"] } },
                      { event_id: "$spar", type: "m.space.parent", state_key: rootSpace, sender: user, origin_server_ts: 16, content: { via: ["koalachat.test"] } },
                    ],
                  },
                  timeline: { events: [] },
                },
                [roomRoot]: {
                  state: {
                    events: [
                      { event_id: "$rrc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 20, content: { creator: user } },
                      { event_id: "$rrm1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 21, content: { membership: "join" } },
                      { event_id: "$rrn1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 22, content: { name: "Allgemein" } },
                    ],
                  },
                  timeline: { events: [] },
                },
                [roomNested]: {
                  state: {
                    events: [
                      { event_id: "$rnc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 30, content: { creator: user } },
                      { event_id: "$rnm1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 31, content: { membership: "join" } },
                      { event_id: "$rnn1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 32, content: { name: "Backend" } },
                    ],
                  },
                  timeline: { events: [] },
                },
                [roomOther]: {
                  state: {
                    events: [
                      { event_id: "$roc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 40, content: { creator: user } },
                      { event_id: "$rom1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 41, content: { membership: "join" } },
                      { event_id: "$ron1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 42, content: { name: "Privat" } },
                    ],
                  },
                  timeline: { events: [] },
                },
                [roomDynamic]: {
                  state: {
                    events: [
                      { event_id: "$rdc1", type: "m.room.create", state_key: "", sender: user, origin_server_ts: 50, content: { creator: user } },
                      { event_id: "$rdm1", type: "m.room.member", state_key: user, sender: user, origin_server_ts: 51, content: { membership: "join" } },
                      { event_id: "$rdn1", type: "m.room.name", state_key: "", sender: user, origin_server_ts: 52, content: { name: "DevOps" } },
                    ],
                  },
                  timeline: { events: [] },
                },
              },
              invite: {
                [invitedSpace]: {
                  invite_state: {
                    events: [
                      { event_id: "$ic1", type: "m.room.create", state_key: "", sender: "@bob:koalachat.test", origin_server_ts: 60, content: { creator: "@bob:koalachat.test", type: "m.space" } },
                      { event_id: "$in1", type: "m.room.name", state_key: "", sender: "@bob:koalachat.test", origin_server_ts: 61, content: { name: "Extern" } },
                      { event_id: "$im1", type: "m.room.member", state_key: user, sender: "@bob:koalachat.test", origin_server_ts: 62, content: { membership: "invite" } },
                    ],
                  },
                },
              },
            },
          });
        }

        const flush = () => {
          const payload = pendingSync;
          pendingSync = undefined;
          reply({ next_batch: "b" + (++syncBatch), ...(payload ?? {}) });
        };

        if (pendingSync) return flush();
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          holdSync = undefined;
          flush();
        }, 400);
        holdSync = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          holdSync = undefined;
          flush();
        };
        response.on("close", () => {
          done = true;
          clearTimeout(timer);
          holdSync = undefined;
        });
        return;
      }
      reply({ errcode: "M_NOT_FOUND", error: "not found" }, 404);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const homeserver = `http://127.0.0.1:${port}`;
  const profile = await mkdtemp(join(tmpdir(), "koalachat-spaces-"));
  const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: profile } });

  try {
    const page = await desktop.firstWindow();
    await page.getByLabel("Homeserver").fill(homeserver);
    await page.getByLabel("Benutzername").fill("alice");
    await page.getByLabel("Passwort").fill("secret");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.locator("#sync")).toHaveText("Verbunden", { timeout: 30_000 });

    // Spaces are never rendered as ordinary chat rooms in #rooms
    await expect(page.locator(`#rooms [data-room-id="${rootSpace}"]`)).toHaveCount(0);
    await expect(page.locator(`#rooms [data-room-id="${subSpace}"]`)).toHaveCount(0);
    await expect(page.locator(`#rooms [data-room-id="${invitedSpace}"]`)).toHaveCount(0);

    // Top-level filter shows root space "Firma"; in a pure cycle both remain reachable without infinite loops or duplicates
    const spaceFilter = page.locator("#space-filter");
    await expect(spaceFilter).toBeVisible();
    await expect(spaceFilter.locator(`[data-space-id="${rootSpace}"]`)).toHaveCount(1);
    await expect(spaceFilter.locator(`[data-space-id="${subSpace}"]`)).toHaveCount(1);
    // Invited space is a child of rootSpace and has NO cycle back, so it is NOT duplicated at top level
    await expect(spaceFilter.locator(`[data-space-id="${invitedSpace}"]`)).toHaveCount(0);

    // Select root space "Firma"
    await spaceFilter.locator(`[data-space-id="${rootSpace}"]`).click();
    await expect(page.locator("#space-nav")).toBeVisible();

    // Direct room AND nested subspace room are visible, each exactly once; unrelated room is hidden
    await expect(page.locator(`#rooms [data-room-id="${roomRoot}"]`)).toHaveCount(1);
    await expect(page.locator(`#rooms [data-room-id="${roomNested}"]`)).toHaveCount(1);
    await expect(page.locator(`#rooms [data-room-id="${roomOther}"]`)).toHaveCount(0);
    await expect(page.locator(`#rooms [data-room-id="${roomDynamic}"]`)).toHaveCount(0);

    // Inaccessible child room is clearly marked without crashing
    const missingMarker = page.locator(`#space-nav [data-unavailable-room-id="${roomMissing}"]`);
    await expect(missingMarker).toBeVisible();
    await expect(missingMarker).toContainText(roomMissing);

    // Invited subspace shows invite badge
    const invitedBtn = page.locator(`#space-nav button[data-space-id="${invitedSpace}"]`);
    await expect(invitedBtn).toBeVisible();
    await expect(invitedBtn).toContainText("Einladung");

    // Drill down into subspace "Engineering" via top-level filter (or breadcrumb) without duplicating cyclic children
    await spaceFilter.locator(`[data-space-id="${subSpace}"]`).click();
    await expect(page.locator("#space-nav .space-breadcrumb")).toContainText("Firma");
    await expect(page.locator("#space-nav .space-breadcrumb")).toContainText("Engineering");
    await expect(page.locator(`#rooms [data-room-id="${roomNested}"]`)).toHaveCount(1);
    await expect(page.locator(`#rooms [data-room-id="${roomRoot}"]`)).toHaveCount(1);

    // Sync update: dynamically add roomDynamic to subSpace (appears immediately)
    pendingSync = {
      rooms: {
        join: {
          [subSpace]: {
            state: {
              events: [
                { event_id: "$sdyn", type: "m.space.child", state_key: roomDynamic, sender: user, origin_server_ts: 100, content: { via: ["koalachat.test"] } },
              ],
            },
            timeline: { events: [] },
          },
        },
      },
    };
    holdSync?.();
    await expect(page.locator(`#rooms [data-room-id="${roomDynamic}"]`)).toHaveCount(1, { timeout: 10_000 });

    // Sync update: removing roomNested (only linked from subSpace) removes it cleanly
    pendingSync = {
      rooms: {
        join: {
          [subSpace]: {
            state: {
              events: [
                { event_id: "$srem", type: "m.space.child", state_key: roomNested, sender: user, origin_server_ts: 101, content: { via: [] } },
              ],
            },
            timeline: { events: [] },
          },
        },
      },
    };
    holdSync?.();
    await expect(page.locator(`#rooms [data-room-id="${roomNested}"]`)).toHaveCount(0, { timeout: 10_000 });

    // Navigate back to "Firma" via breadcrumb
    await page.locator(`#space-nav .space-breadcrumb button[data-space-id="${rootSpace}"]`).click();
    await expect(page.locator(`#rooms [data-room-id="${roomRoot}"]`)).toHaveCount(1);
    await expect(page.locator(`#rooms [data-room-id="${roomDynamic}"]`)).toHaveCount(1);

    // Navigate back to "Alle Spaces"
    await page.locator("#space-nav .space-breadcrumb button", { hasText: "Alle Spaces" }).click();
    await expect(page.locator("#space-nav")).toBeHidden();
    await expect(page.locator(`#rooms [data-room-id="${roomOther}"]`)).toHaveCount(1);
  } finally {
    await desktop.close().catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(profile, { force: true, recursive: true });
  }
});
