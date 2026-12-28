import { defineConfig } from "@playwright/test";

/** One worker: the checks of a section share one temporary copy. Run with scripts/walkthrough.sh test. */
export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results/walk",
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["./reporter.ts"]],
  use: { browserName: (process.env.E2E_BROWSER ?? "chromium") as "chromium" | "firefox" | "webkit", baseURL: process.env.E2E_URL, channel: process.env.E2E_CHANNEL, trace: "off", viewport: { width: 1440, height: 900 }, acceptDownloads: true },
});
