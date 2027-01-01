import { defineConfig } from "@playwright/test";

const PORT = 5175;

/**
 * Browser checks for what unit tests cannot see: the cursor following the audio clock,
 * repeats, the playing note staying visible and readable, and sound coming out. Runs in the
 * installed Google Chrome; the sound check also runs in WebKit, Safari's engine.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
    viewport: { width: 1400, height: 900 },
  },
  projects: [
    {
      name: "chrome",
      // On macOS, Chrome started by Playwright waits forever for microphone access, even to
      // its fake device; the guitar input runs in WebKit, which has mock input devices.
      testIgnore: "**/guitarInput.e2e.ts",
      use: {
        channel: "chrome",
        launchOptions: {
          // Lets the page start audio without a real gesture; the click still goes through the UI.
          args: ["--autoplay-policy=no-user-gesture-required"],
        },
      },
    },
    {
      // Safari's engine (npx playwright install webkit): Web Audio differs from Chrome there.
      name: "webkit",
      use: { browserName: "webkit" },
      testMatch: ["**/sound.e2e.ts", "**/guitarInput.e2e.ts", "**/tuner.e2e.ts", "**/playAlong.e2e.ts", "**/effects.e2e.ts", "**/pedalboard.e2e.ts", "**/tones.e2e.ts", "**/master.e2e.ts", "**/meters.e2e.ts", "**/phone.e2e.ts", "**/trackEffects.e2e.ts", "**/take.e2e.ts", "**/noteCheck.e2e.ts", "**/waitForNotes.e2e.ts", "**/timedPlay.e2e.ts", "**/drop.e2e.ts", "**/soundBank.e2e.ts", "**/library.e2e.ts", "**/offline.e2e.ts", "**/experiments/*.e2e.ts"],
    },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
