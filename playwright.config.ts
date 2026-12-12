import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const FAKE_PORT = 4110;
export const BASE_URL = `http://localhost:${PORT}`;
export const FAKE_URL = `http://localhost:${FAKE_PORT}`;

/** Scratch database; reset on every server boot, so never the dev database. */
function e2eDatabaseUrl(): string {
  const base = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!base) return "postgresql://localhost:5432/curia_e2e";
  const url = new URL(base);
  url.pathname = "/curia_e2e";
  return url.toString();
}

export default defineConfig({
  testDir: "./e2e",
  // One shared database and fake AtomGit: keep specs serial and deterministic.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: BASE_URL, trace: "on-first-retry" },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: [
    {
      command: "bun scripts/fake-atomgit.ts",
      url: `${FAKE_URL}/__fake/state`,
      reuseExistingServer: !process.env.CI,
      env: { PORT: String(FAKE_PORT) },
    },
    {
      command: "bash scripts/e2e-server.sh",
      url: `${BASE_URL}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        PORT: String(PORT),
        DATABASE_URL: e2eDatabaseUrl(),
        BETTER_AUTH_SECRET: "curia-e2e-secret-not-for-production-0123456789",
        BETTER_AUTH_URL: BASE_URL,
        ATOMGIT_WEB_URL: FAKE_URL,
        ATOMGIT_API_URL: `${FAKE_URL}/api/v5`,
        ATOMGIT_CLIENT_ID: "curia-e2e",
        ATOMGIT_CLIENT_SECRET: "curia-e2e-secret",
        ATOMGIT_ORG: "atomgit",
        CURIA_ADMIN_LOGINS: "admin",
        ATOMGIT_BOT_TOKEN: "fake-bot-token",
        ATOMGIT_PARENT_REPO: "atomgit-dev/platform",
        ATOMGIT_WEBHOOK_SECRET: "e2e-webhook-secret",
        CRON_SECRET: "e2e-cron-secret",
        // Keyless: no Blob storage or email in e2e.
        BLOB_READ_WRITE_TOKEN: "",
        RESEND_API_KEY: "",
      },
    },
  ],
});
