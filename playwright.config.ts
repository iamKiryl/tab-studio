import { defineConfig } from "@playwright/test";

const PORT = 5175;

/**
 * Browser checks for what unit tests cannot see: the cursor following the audio clock,
 * repeats, and the playing note staying visible and readable. Runs in the installed
 * Google Chrome, so no browser download is needed.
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
    channel: "chrome",
    headless: true,
    viewport: { width: 1400, height: 900 },
    launchOptions: {
      // Lets the page start audio without a real gesture; the click still goes through the UI.
      args: ["--autoplay-policy=no-user-gesture-required"],
    },
  },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
