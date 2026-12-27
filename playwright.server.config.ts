import { defineConfig, devices } from '@playwright/test';

/** Uji server NusaBI dengan browser: contoh SQLite dari `server/example`, disalin ke folder sementara. */
export default defineConfig({
  testDir: './e2e/server',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://localhost:8181', trace: 'retain-on-failure', ...(process.env.NUSABI_CHROME ? { launchOptions: { executablePath: process.env.NUSABI_CHROME, args: ['--no-sandbox'] } } : {}) },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'node --disable-warning=ExperimentalWarning e2e/server/start.mjs 8181',
    url: 'http://localhost:8181/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
