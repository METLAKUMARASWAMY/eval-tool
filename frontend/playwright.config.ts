import { defineConfig } from "@playwright/test";

// Runs against a started copy of the whole app. See the README.
export default defineConfig({
  testDir: "e2e",
  testIgnore: "walk/**", // They need their own copy: scripts/walkthrough.sh
  outputDir: "test-results",
  workers: 2,
  reporter: "list",
  // Only scripts/test-production.sh sets E2E_OWN_CERTIFICATE. It makes its certificate itself.
  use: { ignoreHTTPSErrors: process.env.E2E_OWN_CERTIFICATE === "1", browserName: (process.env.E2E_BROWSER ?? "chromium") as "chromium" | "firefox" | "webkit", baseURL: process.env.E2E_URL ?? "http://localhost:8088", channel: process.env.E2E_CHANNEL, trace: "off" },
});
