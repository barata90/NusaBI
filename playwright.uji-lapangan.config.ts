import { defineConfig, devices } from '@playwright/test';

/**
 * Konfigurasi uji lapangan (terpisah dari suite e2e bawaan). Dijalankan lewat `npm run uji:lapangan`
 * terhadap hasil build produksi yang disajikan dengan header dari public/_headers (CSP produksi).
 * Berkas uji memakai akhiran `.uji.ts` sehingga tidak ikut `npm run test:e2e`.
 */
const PORT = Number(process.env.UJI_PORT ?? 4174);
const browsers = (process.env.UJI_BROWSER ?? 'chromium').split(',').map((s) => s.trim());

const all = [
  { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
];

export default defineConfig({
  testDir: './e2e/uji-lapangan',
  testMatch: /.*\.uji\.ts$/,
  outputDir: './uji-data/hasil/playwright',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'uji-data/hasil/playwright.json' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    acceptDownloads: true,
  },
  projects: all.filter((p) => browsers.includes(p.name)),
  webServer: {
    command: `node scripts/serve-dist.mjs ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
