import { defineConfig } from "@playwright/test";

// Test windows stay out of sight and silent, so the machine stays usable. KOALA_TEST_VISIBLE=1 shows them.
process.env.KOALA_TEST_BACKGROUND = process.env.KOALA_TEST_VISIBLE === "1" ? "0" : "1";

// Electron/Synapse specs that touch the real OS clipboard stay strictly serialized (1 worker).
const LAB_SERIAL_SPECS = [
  "bot-rendering.spec.ts",
  "desktop-complete-features.spec.ts",
  "llm-collab-and-ux.spec.ts",
  "voice-and-calls.spec.ts",
];

// Electron/Synapse specs with isolated temp profiles and no real OS clipboard usage run safely in parallel.
const LAB_PARALLEL_SPECS = [
  "accessibility-keyboard.spec.ts",
  "audio-output.spec.ts",
  "audit-0.13.4.spec.ts",
  "autostart.spec.ts",
  "avatars.spec.ts",
  "call-stats.spec.ts",
  "composer-files.spec.ts",
  "confirm-requests.spec.ts",
  "desktop.spec.ts",
  "desktop-pet.spec.ts",
  "homeserver-check.spec.ts",
  "issues-f55-f58-f61.spec.ts",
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
  "web-and-release.spec.ts",
];

const ALL_LAB_SPECS = [...LAB_PARALLEL_SPECS, ...LAB_SERIAL_SPECS];

// Real-time Web Audio assertions that sample a 375 Hz tone in Chromium: they must not compete
// with five other workers (or the desktop stays usable rule) or audio dropouts look like clicks.
const AUDIO_SPECS = ["call-audio-quality.spec.ts"];

export default defineConfig({
  testDir: "./test",
  timeout: 150_000,
  expect: { timeout: 20_000 },
  workers: 1,
  use: { actionTimeout: 20_000, trace: "off", screenshot: "off", video: "off" },
  projects: [
    {
      name: "unit",
      testIgnore: [...ALL_LAB_SPECS, ...AUDIO_SPECS],
      fullyParallel: true,
    },
    {
      name: "unit-audio",
      testMatch: AUDIO_SPECS,
      workers: 1,
    },
    {
      name: "lab-parallel",
      testMatch: LAB_PARALLEL_SPECS,
    },
    {
      name: "lab-serial",
      testMatch: LAB_SERIAL_SPECS,
    },
  ],
});
