import { defineConfig } from "@playwright/test";

const PORT = 5176;

/** Takes the README's pictures from the production build: `npm run screenshots`. */
export default defineConfig({
  testDir: ".",
  testMatch: "screenshots.ts",
  timeout: 60_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: "chrome",
    deviceScaleFactor: 2,
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    cwd: "../..",
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
