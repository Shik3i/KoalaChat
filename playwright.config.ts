import { defineConfig } from "@playwright/test";

// Test windows stay out of sight and silent, so the machine stays usable. KOALA_TEST_VISIBLE=1 shows them.
process.env.KOALA_TEST_BACKGROUND = process.env.KOALA_TEST_VISIBLE === "1" ? "0" : "1";

// Specs that launch Electron, touch the system clipboard, or depend on the live Synapse lab run serially.
const LAB_SPECS = [
  "accessibility-keyboard.spec.ts",
  "audio-output.spec.ts",
  "audit-0.13.4.spec.ts",
  "autostart.spec.ts",
  "avatars.spec.ts",
  "bot-rendering.spec.ts",
  "call-stats.spec.ts",
  "composer-files.spec.ts",
  "confirm-requests.spec.ts",
  "desktop.spec.ts",
  "desktop-complete-features.spec.ts",
  "desktop-pet.spec.ts",
  "homeserver-check.spec.ts",
  "issues-f55-f58-f61.spec.ts",
  "llm-collab-and-ux.spec.ts",
  "matrixrtc.spec.ts",
  "mini-llm-settings.spec.ts",
  "modal-backdrop.spec.ts",
  "multi-account-and-extensions.spec.ts",
  "net-guard.spec.ts",
  "notifications-and-tray.spec.ts",
  "oauth-mas.spec.ts",
  "ocr-extension.spec.ts",
  "pdf-attachments.spec.ts",
  "push-rules.spec.ts",
  "pwa.spec.ts",
  "qr-extension.spec.ts",
  "registration.spec.ts",
  "room-stats.spec.ts",
  "rooms-threads-spaces.spec.ts",
  "search-and-folders.spec.ts",
  "smooth-motion.spec.ts",
  "spaces-hierarchy.spec.ts",
  "timeline-ux.spec.ts",
  "unencrypted-and-ui.spec.ts",
  "ux-zoom-and-rapid-send.spec.ts",
  "voice-and-calls.spec.ts",
  "web-and-release.spec.ts",
];

export default defineConfig({
  testDir: "./test",
  timeout: 150_000,
  expect: { timeout: 20_000 },
  workers: 1,
  use: { actionTimeout: 20_000, trace: "off", screenshot: "off", video: "off" },
  projects: [
    {
      name: "unit",
      testIgnore: LAB_SPECS,
      fullyParallel: true,
    },
    {
      name: "lab",
      testMatch: LAB_SPECS,
    },
  ],
});
