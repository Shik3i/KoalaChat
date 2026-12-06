import { defineConfig } from "@playwright/test";

// Test windows stay out of sight and silent, so the machine stays usable. KOALA_TEST_VISIBLE=1 shows them.
process.env.KOALA_TEST_BACKGROUND = process.env.KOALA_TEST_VISIBLE === "1" ? "0" : "1";

export default defineConfig({
  testDir: "./test",
  timeout: 150_000,
  expect: { timeout: 20_000 },
  workers: 1,
  use: { actionTimeout: 20_000, trace: "off", screenshot: "off", video: "off" },
});
