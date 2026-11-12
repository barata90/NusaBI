import { expect, test as base } from '@playwright/test';

/**
 * `test` dengan penjaga CSP otomatis: setiap pelanggaran Content Security Policy selama test
 * (event `securitypolicyviolation` di dokumen, atau pesan konsol "Refused to …" dari halaman maupun
 * worker) menggagalkan test. Dengan begitu kode yang membutuhkan `eval`/`new Function`, skrip inline,
 * atau host luar tidak dapat diam-diam masuk ke jalur produksi: e2e berjalan di build produksi dengan
 * header dari public/_headers (lihat playwright.config.ts).
 */
export const test = base.extend<{ cspGuard: void }>({
  cspGuard: [
    async ({ page }, use) => {
      const violations: string[] = [];
      await page.exposeFunction('__nusabiCspViolation', (text: string) => violations.push(text));
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (e) => {
          const report = (window as unknown as { __nusabiCspViolation?: (t: string) => void }).__nusabiCspViolation;
          report?.(`${e.violatedDirective} diblokir: ${e.blockedURI} (${e.sourceFile}:${e.lineNumber})`);
        });
      });
      const fromConsole = (text: string) => {
        if (/Content Security Policy|Refused to (evaluate|execute|load|connect|apply|create)/i.test(text)) violations.push(text);
      };
      page.on('console', (m) => fromConsole(m.text()));
      page.on('worker', (w) => w.on('console', (m) => fromConsole(m.text())));
      await use();
      expect(violations, 'pelanggaran CSP selama test').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
export type { Page, Locator } from '@playwright/test';
