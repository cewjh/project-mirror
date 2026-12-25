import { defineConfig, devices } from "@playwright/test";

// Its own port and no reuse: a running `pnpm start` may hold a model key.
const url = "http://localhost:5273";

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  workers: 1,
  reporter: "list",
  outputDir: "test-results",
  use: { ...devices["Desktop Chrome"], baseURL: url, trace: "retain-on-failure" },
  webServer: {
    command:
      "node scripts/setup-local.ts && pnpm exec vite --config e2e/vite.config.ts --port 5273 --strictPort",
    url,
    reuseExistingServer: false,
    timeout: 90_000,
  },
});
