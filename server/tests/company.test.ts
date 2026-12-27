import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Accounts } from '../src/accounts';
import { createApp } from '../src/app';
import { Reports } from '../src/reports';
import { readSettings, type CompanySettings } from '../src/settings';

/**
 * Masuk dengan akun perusahaan. Penyedia tiruan di sini dapat berbuat salah dengan sengaja; dengan `NUSABI_TEST_DEX`
 * alur yang sama juga dijalankan terhadap Dex, penyedia OpenID Connect sungguhan (lihat ci.yml).
 */
const folder = mkdtempSync(join(tmpdir(), 'nusabi-company-'));
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
let provider: Server;
let issuer: string;
/** Yang diubah pada keterangan orangnya, untuk mencoba jawaban yang tidak boleh diterima. */
let twist: { claims?: Record<string, unknown>; key?: KeyObject; alg?: string } = {};
const codes = new Map<string, { nonce: string; challenge: string; redirect: string }>();

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
function token(claims: Record<string, unknown>): string {
  const text = `${b64({ alg: twist.alg ?? 'RS256', kid: 'k1' })}.${b64({ ...claims, ...twist.claims })}`;
  return `${text}.${twist.alg === 'none' ? '' : sign('sha256', Buffer.from(text), twist.key ?? keys.privateKey).toString('base64url')}`;
}

beforeAll(async () => {
  provider = createServer((req, res) => {
    const url = new URL(req.url!, issuer);
    const json = (v: unknown, status = 200) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    if (url.pathname === '/.well-known/openid-configuration') return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
    if (url.pathname === '/keys') return json({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig' }] });
    if (url.pathname === '/token') {
      let text = '';
      req.on('data', (c) => (text += c));
      req.on('end', () => {
        const q = new URLSearchParams(text);
        const c = codes.get(q.get('code')!);
        codes.delete(q.get('code')!);
        // Kode hanya berlaku sekali, untuk alamat yang sama, dan bersama rahasia yang membuat permintaannya.
        if (!c || q.get('client_secret') !== 'rahasia' || q.get('redirect_uri') !== c.redirect || createHash('sha256').update(q.get('code_verifier')!).digest('base64url') !== c.challenge) return json({ error: 'invalid_grant' }, 400);
        json({ id_token: token({ iss: issuer, aud: 'nusabi', exp: Date.now() / 1000 + 300, nonce: c.nonce, email: 'Ani@Contoh.id', name: 'Ani Wijaya', groups: ['Finance'] }) });
      });
      return;
    }
    res.writeHead(404).end();
  }).listen(0, '127.0.0.1');
  await new Promise((r) => provider.once('listening', r));
  issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
});
afterAll(() => {
  provider.close();
  rmSync(folder, { recursive: true, force: true });
});

async function appWith(company: Partial<CompanySettings>, name = 'a') {
  const settings = readSettings({ store: name, company: { name: 'Contoso', issuer, client: 'nusabi', secret: 'rahasia', groups: { Finance: { reads: { staff: 'role_fin' } } }, ...company } }, folder);
  const accounts = await Accounts.open(settings.store, settings.company);
  return { accounts, app: createApp({ settings, accounts, reports: new Reports(settings, () => null), databases: {} }) };
}

const get = (app: (r: Request, from?: string) => Promise<Response>, address: string, cookie = '') => app(new Request(address, { headers: { host: 'localhost:8080', ...(cookie ? { cookie } : {}) } }), '10.0.0.1');
const kept = (r: Response, name: string) => r.headers.getSetCookie().map((c) => c.split(';')[0]!).find((c) => c.startsWith(`${name}=`) && c !== `${name}=`) ?? '';

/** Orang menekan tombol masuk, menyetujui di halaman perusahaannya, lalu kembali. */
async function goThrough(app: Parameters<typeof get>[0], change: (back: URL) => void = () => undefined) {
  const start = await get(app, 'http://localhost:8080/api/company/start?back=/?report=staff');
  const to = new URL(start.headers.get('location')!);
  const q = to.searchParams;
  const code = randomBytes(8).toString('hex');
  codes.set(code, { nonce: q.get('nonce')!, challenge: q.get('code_challenge')!, redirect: q.get('redirect_uri')! });
  const back = new URL(q.get('redirect_uri')!);
  back.searchParams.set('code', code);
  back.searchParams.set('state', q.get('state')!);
  change(back);
  return { back, pending: kept(start, 'nusabi_pending'), end: await get(app, back.toString(), kept(start, 'nusabi_pending')) };
}

describe('masuk dengan akun perusahaan', () => {
  it('mengenali orangnya, memberinya hak kelompoknya, dan kembali ke laporan yang diminta', async () => {
    const { app, accounts } = await appWith({});
    const { end } = await goThrough(app);
    expect(end.status).toBe(303);
    expect(end.headers.get('location')).toBe('/?report=staff');
    const me = await get(app, 'http://localhost:8080/api/me', kept(end, 'nusabi'));
    expect(await me.json()).toEqual({ name: 'ani@contoh.id', title: 'Ani Wijaya', admin: false, edits: false, change: false, company: true, mail: null });
    expect(accounts.rights(accounts.find('ani@contoh.id')!).reads).toEqual({ staff: 'role_fin' });
  });

  const refused = async (r: Response) => {
    expect(r.headers.get('location')).toMatch(/^\/\?problem=/);
    expect(kept(r, 'nusabi')).toBe('');
  };
  it.each([
    ['penerbit lain', { claims: { iss: 'https://lain.example' } }],
    ['untuk program lain', { claims: { aud: 'lain' } }],
    ['sudah lewat', { claims: { exp: 1 } }],
    ['bukan untuk percobaan ini', { claims: { nonce: 'lain' } }],
    ['email yang belum diperiksa', { claims: { email_verified: false } }],
    ['tanda tangan orang lain', { key: other.privateKey }],
    ['tanpa tanda tangan', { alg: 'none' }],
  ] as Array<[string, typeof twist]>)('menolak jawaban yang %s', async (_, wrong) => {
    twist = wrong;
    try {
      await refused((await goThrough((await appWith({}, 'b')).app)).end);
    } finally {
      twist = {};
    }
  });
  it('menolak kode yang diselipkan orang lain, dan kode yang dipakai dua kali', async () => {
    const { app } = await appWith({}, 'c');
    await refused((await goThrough(app, (b) => b.searchParams.set('state', 'lain'))).end);
    const { back, pending, end } = await goThrough(app);
    expect(kept(end, 'nusabi')).not.toBe('');
    await refused(await get(app, back.toString(), pending));
    await refused(await get(app, back.toString()));
  });
  it('tidak pernah mengirim orang ke situs lain sesudah masuk', async () => {
    const { app } = await appWith({}, 'd');
    const start = await get(app, 'http://localhost:8080/api/company/start?back=//situs-lain.example');
    const q = new URL(start.headers.get('location')!).searchParams;
    codes.set('x', { nonce: q.get('nonce')!, challenge: q.get('code_challenge')!, redirect: q.get('redirect_uri')! });
    const end = await get(app, `${q.get('redirect_uri')}?code=x&state=${q.get('state')}`, kept(start, 'nusabi_pending'));
    expect(end.headers.get('location')).toBe('/');
  });
});

const dex = process.env.NUSABI_TEST_DEX;
describe.skipIf(!dex)('dengan Dex', () => {
  it('menyelesaikan seluruh alur masuk', async () => {
    const { app } = await appWith({ name: 'Dex', issuer: dex!, secret: 'rahasia-dex' }, 'dex');
    const start = await get(app, 'http://localhost:8080/api/company/start?back=/');
    // Mengisi halaman masuk Dex seperti seseorang di browser.
    const jar = new Map<string, string>();
    const visit = async (address: string, init: RequestInit = {}): Promise<{ response: Response; at: string }> => {
      const response = await fetch(address, { ...init, redirect: 'manual', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(init.headers as Record<string, string>) } });
      for (const c of response.headers.getSetCookie()) jar.set(c.split('=')[0]!, c.split(';')[0]!.slice(c.indexOf('=') + 1));
      const next = response.headers.get('location');
      if (!next || next.startsWith('http://localhost:8080')) return { response, at: next ?? address };
      return visit(new URL(next, address).toString());
    };
    let page = await visit(start.headers.get('location')!);
    const html = await page.response.text();
    expect(html).toContain('name="password"');
    const form = /<form[^>]*action="([^"]+)"/.exec(html)?.[1]?.replaceAll('&amp;', '&') ?? page.at;
    page = await visit(new URL(form, page.at).toString(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'login=ani%40contoh.id&password=password' });
    expect(page.at).toContain('http://localhost:8080/api/company/back?code=');
    const end = await get(app, page.at, kept(start, 'nusabi_pending'));
    expect(end.headers.get('location')).toBe('/');
    expect(await (await get(app, 'http://localhost:8080/api/me', kept(end, 'nusabi'))).json()).toMatchObject({ name: 'ani@contoh.id', title: 'ani', company: true });
  });
});
