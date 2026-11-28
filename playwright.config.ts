import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./test",
  timeout: 150_000,
  expect: { timeout: 20_000 },
  workers: 1,
  use: { actionTimeout: 20_000, trace: "off", screenshot: "off", video: "off" },
});
