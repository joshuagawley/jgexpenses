import { defineConfig, devices } from "@playwright/test";

// E2E runs the real backend (serving the built web app from dist/) against a
// throwaway Postgres. Set E2E_DATABASE_URL explicitly so a shared database
// (e.g. the Neon dev branch in DATABASE_URL) is never written to by accident.
const databaseUrl = process.env.E2E_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "Set E2E_DATABASE_URL to a disposable Postgres database (see `moon run web:e2e`).",
  );
}

const port = Number(process.env.E2E_PORT ?? 18080);
const backendBin = process.env.E2E_BACKEND_BIN ?? "../../target/debug/jgexpenses-backend";

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // The default is half the cores, which leaves the CI runner idle.
  workers: process.env.CI ? "100%" : "50%",
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: "en-GB",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: backendBin,
    url: `http://127.0.0.1:${port}/v1/auth/config`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: {
      DATABASE_URL: databaseUrl,
      PORT: String(port),
      STATIC_DIR: "dist",
      ALLOW_DEV_AUTH: "true",
      FX_INGEST_ENABLED: "false",
      RUST_LOG: "warn",
    },
  },
});
