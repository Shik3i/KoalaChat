import { _electron, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("audio output device ids survive an app restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "koalachat-sink-"));
  const ids = async () => {
    const desktop = await _electron.launch({ args: ["."], env: { ...process.env, KOALA_LAB_PROFILE: directory } });
    try {
      const page = await desktop.firstWindow();
      return await page.evaluate(async () =>
        (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audiooutput").map((d) => d.deviceId));
    } finally { await desktop.close().catch(() => {}); }
  };
  try {
    const first = await ids();
    const second = await ids();
    console.log("IDS", first.length, second.length, first.filter((id) => !second.includes(id)).length);
    expect(first.length).toBeGreaterThan(1);
    expect(second).toEqual(first);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
