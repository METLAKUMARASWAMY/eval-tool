import { defineConfig } from "@playwright/test";

// Runs against a started copy of the whole app. See the README.
export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  workers: 2,
  reporter: "list",
  use: { baseURL: process.env.E2E_URL ?? "http://localhost:8088", channel: process.env.E2E_CHANNEL, trace: "off" },
});
