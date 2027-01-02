#!/usr/bin/env node
/**
 * Memotret satu halaman dari setiap proyek di aplikasi yang sudah dirakit, untuk kartu di menu Proyek
 * (public/projects/<id>.webp, 1200×750).
 *
 * Pemakaian: npm run build && npm run projects:images            semua proyek
 *            npm run projects:images -- cause-for-alarm           satu proyek
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const PORT = 4199;
/** Halaman yang paling menggambarkan isi proyeknya (nomor mulai 0). */
const PAGE = { 'everyone-accounted-for': 4, 'every-line-checked': 0, 'cause-for-alarm': 2, 'wellhead-to-boardroom': 1, 'sunday-to-thursday': 4, 'first-to-notice': 2, 'straight-answers': 2 };
const [WIDTH, HEIGHT] = [1200, 750];

const server = spawn(process.execPath, [join(ROOT, 'scripts', 'serve-dist.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve) => server.stdout.once('data', resolve));
const browser = await chromium.launch();
try {
  const facts = JSON.parse(readFileSync(join(ROOT, 'src', 'projects', 'facts.json'), 'utf8'));
  const page = await browser.newPage({ viewport: { width: WIDTH + 64, height: HEIGHT + 200 }, locale: 'en-US', colorScheme: 'light' });
  const wanted = process.argv.slice(2);
  for (const [id, index] of Object.entries(PAGE).filter(([x]) => !wanted.length || wanted.includes(x))) {
    await page.goto(`http://localhost:${PORT}/?lang=en&project=${id}&page=${index}`);
    await page.getByTestId('project-bar').waitFor({ timeout: 60_000 });
    await page.getByRole('tab', { name: facts[id].pages[index], exact: true, selected: true }).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-status]')].every((v) => v.dataset.status !== 'loading'));
    await page.waitForTimeout(1500);
    const box = await page.locator('#report-canvas-export').boundingBox();
    const png = await page.screenshot({ clip: { x: box.x, y: box.y, width: WIDTH, height: HEIGHT } });
    const webp = await page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 })).arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(text);
    }, png.toString('base64'));
    const out = Buffer.from(webp, 'base64');
    writeFileSync(join(ROOT, 'public', 'projects', `${id}.webp`), out);
    console.log(`${id}: ${facts[id].pages[index]}, ${Math.round(out.length / 1024)} kB`);
  }
} finally {
  await browser.close();
  server.kill();
}
