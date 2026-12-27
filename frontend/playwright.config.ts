import { defineConfig, devices } from "@playwright/test";

if (
  process.env.TENANTFLOW_BROWSER_DISCOVERY !== "1" &&
  (!process.env.TENANTFLOW_BROWSER_RUN || !process.env.TENANTFLOW_BROWSER_FIXTURES)
) {
  throw new Error("Use npm run test:browser to create the owned application/database fixture.");
}

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  forbidOnly: true,
  reporter: [["list"]],
  outputDir: "test-results/playwright",
  use: { baseURL: "http://localhost:3000", headless: true, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
