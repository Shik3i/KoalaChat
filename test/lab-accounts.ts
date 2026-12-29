import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DEFAULT_SERVER = "http://127.0.0.1:8008";

function readSharedSecret(): string {
  const config = readFileSync(join(process.cwd(), "lab", "homeserver.yaml"), "utf8");
  const match = config.match(/^registration_shared_secret:\s*["']?([^"'\r\n]+)["']?\s*$/m);
  if (!match) throw new Error("registration_shared_secret missing in lab/homeserver.yaml");
  return match[1].trim();
}

/**
 * Registers deterministic local Synapse lab accounts directly over HTTP using
 * the shared secret from `lab/homeserver.yaml` (~20 ms instead of spawning a
 * Docker Compose container per test).
 */
export async function ensureLabAccounts(
  names: string[],
  options: { server?: string; admin?: boolean } = {},
): Promise<void> {
  const server = (options.server ?? DEFAULT_SERVER).replace(/\/+$/, "");
  const admin = options.admin === true;
  const secret = readSharedSecret();

  for (const raw of names) {
    const username = raw.trim();
    const password = `${username}-koalachat-lab`;
    const nonceRes = await fetch(`${server}/_synapse/admin/v1/register`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!nonceRes.ok) {
      throw new Error(`Synapse nonce request failed (${nonceRes.status}) for ${server}`);
    }
    const { nonce } = await nonceRes.json() as { nonce: string };
    const mac = createHmac("sha1", secret)
      .update(`${nonce}\0${username}\0${password}\0${admin ? "admin" : "notadmin"}`)
      .digest("hex");

    const regRes = await fetch(`${server}/_synapse/admin/v1/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nonce, username, password, admin, mac }),
      signal: AbortSignal.timeout(15_000),
    });

    if (regRes.ok) {
      const data = await regRes.json().catch(() => null) as { access_token?: string } | null;
      if (data?.access_token) {
        await fetch(`${server}/_matrix/client/v3/logout`, {
          method: "POST",
          headers: { authorization: `Bearer ${data.access_token}` },
          signal: AbortSignal.timeout(10_000),
        }).catch(() => {});
      }
      continue;
    }

    const body = await regRes.text();
    if (!body.includes("M_USER_IN_USE") && !body.includes("User ID already taken")) {
      throw new Error(`Lab registration failed for ${username} (${regRes.status}): ${body}`);
    }

    // Confirm existing account accepts its deterministic lab credentials.
    const loginRes = await fetch(`${server}/_matrix/client/v3/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "m.login.password",
        identifier: { type: "m.id.user", user: username },
        password,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!loginRes.ok) {
      throw new Error(`Existing lab account ${username} rejected deterministic password (${loginRes.status})`);
    }
    const { access_token: token } = await loginRes.json() as { access_token: string };
    await fetch(`${server}/_matrix/client/v3/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {});
  }
}
