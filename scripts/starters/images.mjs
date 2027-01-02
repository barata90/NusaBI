#!/usr/bin/env node
/**
 * Memotret dashboard yang dibuat prompt pertama setiap data contoh, untuk Beranda (public/starters/<id>-<bahasa>.webp, 1200×960).
 * Gambarnya selalu hasil sungguhan dari aplikasi yang sudah dirakit, jadi jalankan lagi bila perancangnya berubah.
 *
 * Pemakaian: npm run build && npm run starters:images             semua data contoh
 *            npm run starters:images -- retail                     satu data contoh
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const PORT = 4198;
const [WIDTH, HEIGHT] = [1440, 1152];

/** Id dan prompt pertama dibaca dari daftar data contohnya. */
const source = readFileSync(join(ROOT, 'src', 'composer', 'starters', 'list.ts'), 'utf8');
const text = (raw) => raw.replace(/\\'/g, "'");
const starters = [...source.matchAll(/id: '([\w-]+)',[\s\S]*?prompts: \[\s*\{ en: '((?:[^'\\]|\\.)*)', id: '((?:[^'\\]|\\.)*)' \}/g)].map((m) => ({ id: m[1], en: text(m[2]), id_: text(m[3]) }));

const server = spawn(process.execPath, [join(ROOT, 'scripts', 'serve-dist.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve) => server.stdout.once('data', resolve));
const browser = await chromium.launch();
try {
  const wanted = process.argv.slice(2);
  for (const s of starters.filter((x) => !wanted.length || wanted.includes(x.id))) {
    for (const lang of ['en', 'id']) {
      const page = await browser.newPage({ viewport: { width: WIDTH + 64, height: HEIGHT + 400 }, locale: lang === 'en' ? 'en-US' : 'id-ID', colorScheme: 'light' });
      await page.goto(`http://localhost:${PORT}/?lang=${lang}&data=${s.id}&prompt=${encodeURIComponent(lang === 'en' ? s.en : s.id_)}`);
      await page.getByTestId('compose-bar').waitFor({ timeout: 90_000 });
      await page.getByRole('button', { name: lang === 'en' ? 'Read' : 'Baca', exact: true }).first().click();
      await page.waitForFunction(() => [...document.querySelectorAll('[data-status]')].every((v) => v.dataset.status !== 'loading'));
      await page.waitForTimeout(1500);
      const box = await page.locator('#report-canvas-export').boundingBox();
      const png = await page.screenshot({ clip: { x: box.x, y: box.y, width: WIDTH, height: HEIGHT } });
      const webp = await page.evaluate(async (data) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(1200, 960);
        const g = canvas.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(bitmap, 0, 0, 1200, 960);
        const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 })).arrayBuffer());
        let out = '';
        for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(out);
      }, png.toString('base64'));
      const out = Buffer.from(webp, 'base64');
      writeFileSync(join(ROOT, 'public', 'starters', `${s.id}-${lang}.webp`), out);
      console.log(`${s.id}-${lang}: ${Math.round(out.length / 1024)} kB`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.kill();
}
