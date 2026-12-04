import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEEPSEEK_TIMEOUT_MS } from './assistant/server/deepseek';
import { OPENROUTER_TIMEOUT_MS } from './assistant/server/openrouter';

/**
 * Konfigurasi dua hosting (Cloudflare Pages dan Vercel) dijaga tetap setara. Kesalahan di sini tidak
 * terlihat di server dev maupun e2e, baru muncul setelah deploy, sehingga diperiksa di test unit.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

interface VercelConfig {
  functions: Record<string, { maxDuration?: number }>;
  headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
}

/** Aturan public/_headers (format Cloudflare Pages): pola, lalu baris header berindentasi. */
function pagesHeaders(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  let current: Record<string, string> | null = null;
  for (const line of read('public/_headers').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = out[line.trim()] = {};
    } else if (current) {
      const i = line.indexOf(':');
      current[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return out;
}

describe('hosting Vercel setara dengan Cloudflare Pages', () => {
  const vercel = JSON.parse(read('vercel.json')) as VercelConfig;

  it('header keamanan dan cache di vercel.json sama dengan public/_headers', () => {
    const fromVercel = Object.fromEntries(vercel.headers.map((r) => [r.source, Object.fromEntries(r.headers.map((h) => [h.key, h.value]))]));
    const pages = pagesHeaders();
    expect(fromVercel['/(.*)']).toEqual(pages['/*']);
    expect(fromVercel['/assets/(.*)']).toEqual(pages['/assets/*']);
    expect(fromVercel['/index.html']).toEqual(pages['/index.html']);
    // Halaman utama dilayani di "/" juga.
    expect(fromVercel['/']).toEqual(pages['/index.html']);
    expect(fromVercel['/(.*)']!['Content-Security-Policy']).toContain("connect-src 'self' blob: data:;");
  });

  it('durasi fungsi asisten cukup untuk batas waktu penyedia dan tidak melebihi batas paket Hobby', () => {
    const max = vercel.functions['api/asisten.ts']?.maxDuration ?? 0;
    expect(max).toBeLessThanOrEqual(300);
    expect(max * 1000).toBeGreaterThan(Math.max(DEEPSEEK_TIMEOUT_MS, OPENROUTER_TIMEOUT_MS));
  });

  it('impor relatif yang dijalankan Vercel Function memakai ekstensi .js', () => {
    // Vercel mengompilasi berkas TypeScript satu per satu menjadi ES module tanpa bundling; Node menolak
    // impor relatif tanpa ekstensi (ERR_MODULE_NOT_FOUND), padahal Vite dan Wrangler menerimanya.
    const seen = new Set<string>();
    const problems: string[] = [];
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, 'utf8');
      for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s+'([^']+)'/g)) {
        const spec = m[1]!;
        if (!spec.startsWith('.')) continue;
        if (!spec.endsWith('.js')) {
          problems.push(`${relative(root, file)}: '${spec}'`);
          continue;
        }
        const target = join(dirname(file), spec.replace(/\.js$/, '.ts'));
        if (!existsSync(target)) problems.push(`${relative(root, file)}: '${spec}' tidak ditemukan`);
        else visit(target);
      }
    };
    visit(join(root, 'api/asisten.ts'));
    expect(problems).toEqual([]);
    expect([...seen].map((f) => relative(root, f))).toContain('src/assistant/server/openrouter.ts');
  });
});
