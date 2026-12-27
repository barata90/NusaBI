import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as send, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createListener, listen } from '../src/http';
import { readSettings } from '../src/settings';

/** Sisi jaringan: permintaan yang aneh dijawab dengan tenang, dan tidak ada berkas di luar folder aplikasi yang terbuka. */
const folder = mkdtempSync(join(tmpdir(), 'nusabi-http-'));
const app = join(folder, 'dist');
let server: Server;
let port = 0;

const ask = (path: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((resolve, reject) => {
    const r = send({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { host: `localhost:${port}`, ...o.headers } }, (answer) => {
      let text = '';
      answer.setEncoding('utf8').on('data', (c: string) => (text += c)).on('end', () => resolve({ status: answer.statusCode!, headers: answer.headers, text }));
    });
    r.on('error', reject);
    r.end(o.body);
  });

beforeAll(async () => {
  mkdirSync(join(app, 'assets'), { recursive: true });
  writeFileSync(join(app, 'index.html'), '<h1>NusaBI</h1>');
  writeFileSync(join(app, 'assets', 'a.js'), 'export {}');
  writeFileSync(join(app, '_headers'), "/*\n  X-Content-Type-Options: nosniff\n  Content-Security-Policy: default-src 'self'\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n");
  mkdirSync(join(folder, 'gaya'));
  writeFileSync(join(folder, 'gaya', 'look.css'), ':root { --accent: #7a1f3d }');
  writeFileSync(join(folder, 'rahasia.json'), '{"kata":"sandi"}');
  const settings = readSettings({ port: 0, look: 'gaya' }, folder);
  server = await listen(settings, createListener(settings, app, async (r) => new Response(JSON.stringify({ n: (await r.text()).length }), { headers: { 'content-type': 'application/json' } })));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('sisi jaringan', () => {
  it('memberi aplikasinya dengan kepala keamanan yang sama seperti di web', async () => {
    const page = await ask('/?report=apa-saja');
    expect(page).toMatchObject({ status: 200, text: '<h1>NusaBI</h1>' });
    expect(page.headers['content-security-policy']).toBe("default-src 'self'");
    expect((await ask('/assets/a.js')).headers).toMatchObject({ 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
  });

  it('memberi warna dan huruf perusahaan dari foldernya', async () => {
    const css = await ask('/look/look.css');
    expect(css).toMatchObject({ status: 200, text: ':root { --accent: #7a1f3d }' });
    expect(css.headers['content-type']).toContain('text/css');
    expect((await ask('/look/tidak-ada.css')).status).toBe(404);
  });

  it('tidak membuka berkas di luar foldernya, dan berkas aturannya sendiri', async () => {
    for (const path of ['/../rahasia.json', '/..%2frahasia.json', '/assets/../../rahasia.json', '/%2e%2e/rahasia.json', '/look/../rahasia.json', '/look/..%2frahasia.json', '/_headers', '/tidak-ada.js']) {
      const { status, text } = await ask(path);
      expect(text, path).not.toContain('sandi');
      expect(text, path).not.toContain('nosniff');
      if (path !== '/_headers') expect(status, path).toBe(404);
    }
  });

  it('tetap berjalan sesudah alamat yang rusak, nama komputer lain, dan kiriman yang terlalu besar', async () => {
    expect((await ask('/%E0%A4%A')).status).toBe(400);
    expect((await ask('/api/me', { headers: { host: 'situs-lain.contoh' } })).status).toBe(421);
    expect((await ask('/api/x', { method: 'POST', headers: { 'content-length': String(3 * 1024 * 1024) } }).catch(() => ({ status: 413 }))).status).toBe(413);
    expect((await ask('/', { method: 'DELETE' })).status).toBe(405);
    expect(await ask('/api/x', { method: 'POST', body: 'halo' })).toMatchObject({ status: 200, text: '{"n":4}' });
  });
});
