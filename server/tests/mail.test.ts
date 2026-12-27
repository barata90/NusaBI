import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { simpleParser, type ParsedMail } from 'mailparser';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseReportText } from '../../src/report/serialize';
import { formatValue } from '../../src/visuals/format';
import { Accounts, hashPassword } from '../src/accounts';
import { createApp } from '../src/app';
import { Mailer, transportFor, type Wish } from '../src/mailer';
import { sendMessages } from '../src/messages';
import { Reports } from '../src/reports';
import { openDatabase, readSettings, type Settings } from '../src/settings';

/** Email sungguhan ke server email percobaan di komputer ini, dengan laporan contoh dan perannya. */
const folder = mkdtempSync(join(tmpdir(), 'nusabi-mail-'));
const inbox: ParsedMail[] = [];
let post: SMTPServer;
let settings: Settings;
let accounts: Accounts;
let reports: Reports;
let mailer: Mailer;
let app: ReturnType<typeof createApp>;
const PASSWORD = 'kopi-tubruk-pagi';

const day = (n: number) => new Date(`2026-12-${String(n).padStart(2, '0')}T01:00:00Z`);
const to = (m: ParsedMail) => (Array.isArray(m.to) ? m.to[0]! : m.to!).text;
const plain = (s: string) => s.replace(/\u00a0/g, ' ');
/** Seperti kartu angka di laporannya, mis. "Rp 6,1 M". */
const rupiah = (n: number) => plain(formatValue(n, 'decimal', 'id-ID', { kind: 'currency', currency: 'IDR', compact: true }));

async function visit(name: string) {
  const headers = { host: 'localhost', 'content-type': 'application/json' };
  const signed = await app(new Request('http://localhost/api/sign-in', { method: 'POST', headers, body: JSON.stringify({ name, password: PASSWORD }) }), name);
  const cookie = signed.headers.getSetCookie()[0]!.split(';')[0]!;
  return async (method: string, path: string, body?: unknown) => {
    const r = await app(new Request(`http://localhost${path}`, { method, headers: { ...headers, cookie }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), name);
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
}

beforeAll(async () => {
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../example/prepare.mjs', import.meta.url)), folder]);
  post = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onData: (stream, _, done) => void simpleParser(stream).then((m) => (inbox.push(m), done()), done),
  });
  await new Promise<void>((r) => post.listen(0, '127.0.0.1', () => r()));
  const { port } = post.server.address() as AddressInfo;
  settings = readSettings(
    {
      language: 'id',
      timezone: 'Asia/Jakarta',
      address: 'https://laporan.contoh.id',
      store: 'store',
      databases: { penjualan: { type: 'sqlite', path: 'penjualan.sqlite' }, berkas: { type: 'folder', path: fileURLToPath(new URL('../../samples', import.meta.url)) } },
      mail: { host: '127.0.0.1', port, from: 'NusaMart <laporan@contoh.id>', withoutEncryption: true },
      messages: [{ type: 'mail', address: 'data@contoh.id', when: ['problem'] }],
    },
    folder,
  );
  accounts = await Accounts.open(settings.store);
  const password = await hashPassword(PASSWORD);
  await accounts.put('direktur', { title: 'Dewi', email: 'dewi@contoh.id', password, reads: { penjualan: '*' } });
  await accounts.put('manajer', { title: 'Bagus', email: 'bagus@contoh.id', password, reads: { penjualan: 'peran_jawa' } });
  await accounts.put('tamu', { title: 'Tamu', password, reads: { penjualan: '*' } });
  await accounts.put('lain', { title: 'Lain', email: 'lain@contoh.id', password });
  const databases = Object.fromEntries(Object.entries(settings.databases).map(([k, d]) => [k, openDatabase(d)]));
  reports = new Reports(settings, (n) => databases[n] ?? null);
  await reports.start();
  mailer = new Mailer({ ...settings, mail: settings.mail! }, reports, accounts, (text) => {
    throw new Error(text);
  });
  app = createApp({ settings, accounts, reports, databases, mailer });
  await reports.publish('penjualan', 'Penjualan NusaMart', null, readFileSync(join(folder, 'penjualan.nusabi.json'), 'utf8'), 'admin');
  expect((await reports.refresh('penjualan', null)).state).toBe('done');
});
afterAll(async () => {
  await mailer.close();
  await reports.closeAll();
  await new Promise<void>((r) => post.close(() => r()));
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => void (inbox.length = 0));

const total = async (role: string) => Number((await reports.ask('penjualan', role, 'SELECT sum(nilai_penjualan) FROM tbl_penjualan')).result.rows[0]![0]);

describe('laporan lewat email', () => {
  it('hanya dapat diminta untuk diri sendiri, untuk laporan yang boleh dibaca, dan dengan alamat di akunnya', async () => {
    const [dewi, tamu, lain] = [await visit('direktur'), await visit('tamu'), await visit('lain')];
    expect((await dewi('GET', '/api/me')).body.mail).toEqual({ address: 'dewi@contoh.id' });
    const { body } = await dewi('GET', '/api/reports/penjualan/mail');
    expect(body.wish).toBeNull();
    expect((body.pages as unknown[]).length).toBeGreaterThan(1);
    expect((await dewi('PUT', '/api/reports/penjualan/mail', { wish: { attach: 'none' } })).status).toBe(200);
    expect((await dewi('PUT', '/api/reports/penjualan/mail', { wish: { attach: 'exe' } })).status).toBe(400);
    expect((await tamu('PUT', '/api/reports/penjualan/mail', { wish: { attach: 'none' } })).body.error).toBe('noEmail');
    expect((await lain('GET', '/api/reports/penjualan/mail')).status).toBe(404);
    expect((await lain('PUT', '/api/reports/penjualan/mail', { wish: { attach: 'none' } })).status).toBe(404);
    expect(((await dewi('GET', '/api/reports')).body as unknown as Array<{ mail: boolean }>)[0]!.mail).toBe(true);
  });

  it('memuat angka yang sama dengan laporannya, dan setiap orang hanya menerima barisnya sendiri', async () => {
    await mailer.setWish('penjualan', 'direktur', { attach: 'none' });
    await mailer.setWish('penjualan', 'manajer', { attach: 'none' });
    expect(await mailer.afterUpdate('penjualan', day(1))).toBe(2);
    const [dewi, bagus] = [inbox.find((m) => to(m).includes('dewi'))!, inbox.find((m) => to(m).includes('bagus'))!];
    const [all, java] = [await total('*'), await total('peran_jawa')];
    expect(java).toBeLessThan(all);
    for (const [m, own, other] of [[dewi, all, java], [bagus, java, all]] as const) {
      const [text, html] = [plain(m.text!), plain(String(m.html))];
      expect(text).toContain(`Total Penjualan: ${rupiah(own)}`);
      expect(html).toContain(rupiah(own));
      expect(text).not.toContain(`Total Penjualan: ${rupiah(other)}`);
      expect(m.subject).toMatch(/^Penjualan NusaMart, data \d+ \w+ 2026$/);
      expect(text).toContain('https://laporan.contoh.id/?report=penjualan');
    }
    expect(bagus.text).toContain('Hanya baris untuk Kepala wilayah Jawa');
    expect(dewi.text).not.toContain('Hanya baris');
    // Setiap grafik datang dengan kesimpulannya, bukan hanya judulnya.
    expect(dewi.text!.split('\n').filter((l) => /^ {2}.+: .{25,}\.$/.test(l)).length).toBeGreaterThan(5);
  });

  it('dikirim paling banyak sekali sehari', async () => {
    expect(await mailer.afterUpdate('penjualan', day(1))).toBe(0);
    expect(await mailer.afterUpdate('penjualan', day(2))).toBe(2);
    // Mengubah lampirannya pada hari yang sama tidak mengirim email kedua.
    await mailer.setWish('penjualan', 'direktur', { attach: 'pptx' });
    expect(await mailer.afterUpdate('penjualan', day(2))).toBe(0);
  });

  it('dapat membawa slide dan lembar Excel dengan baris peran penerimanya', async () => {
    const page = parseReportText(await reports.source('penjualan')).report.pages[0]!;
    const send = (name: string, wish: Wish) => mailer.sendTo(accounts.find(name)!, 'penjualan', wish);
    await send('manajer', { attach: 'pptx', page: page.id });
    await send('manajer', { attach: 'xlsx', page: page.id });
    const [slides, sheets] = inbox.map((m) => m.attachments[0]!);
    expect(slides!.filename).toBe('Penjualan NusaMart.pptx');
    const deck = unzipSync(new Uint8Array(slides!.content));
    expect(Object.keys(deck).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).length).toBeGreaterThan(3);
    const own = rupiah(await total('peran_jawa'));
    expect(Object.entries(deck).filter(([k]) => /slides\/slide\d+\.xml$/.test(k)).some(([, x]) => plain(strFromU8(x)).includes(own))).toBe(true);
    expect(sheets!.filename).toBe('Penjualan NusaMart.xlsx');
    expect(Object.keys(unzipSync(new Uint8Array(sheets!.content))).filter((k) => k.startsWith('xl/worksheets/')).length).toBeGreaterThan(2);
    // Hanya halaman yang dipilih.
    expect(inbox[0]!.text).toContain(page.name);
    for (const p of parseReportText(await reports.source('penjualan')).report.pages.slice(1)) expect(inbox[0]!.text!.split('\n')).not.toContain(p.name);
  });

  it('peringatan hanya datang bila angkanya melewati batas', async () => {
    const all = await total('*');
    const measure = parseReportText(await reports.source('penjualan')).model.measures.find((m) => /SUM\(Penjualan\[nilai_penjualan\]\)/i.test(m.expression))!;
    await mailer.setWish('penjualan', 'manajer', null);
    await mailer.setWish('penjualan', 'direktur', { attach: 'none', only: { measure: measure.id, than: 'above', value: all + 1 } });
    expect(await mailer.afterUpdate('penjualan', day(3))).toBe(0);
    await mailer.setWish('penjualan', 'direktur', { attach: 'none', only: { measure: measure.id, than: 'above', value: all - 1 } });
    expect(await mailer.afterUpdate('penjualan', day(3))).toBe(1);
    expect(inbox).toHaveLength(1);
    // Batas yang sangat dekat ditulis lengkap, supaya bedanya terlihat.
    expect(plain(inbox[0]!.subject!)).toContain(`${measure.name} sekarang ${all.toLocaleString('id-ID')}, lebih dari batas Anda ${(all - 1).toLocaleString('id-ID')}`);
    await mailer.setWish('penjualan', 'direktur', { attach: 'none', only: { measure: measure.id, than: 'above', value: 5e9 } });
    expect(await mailer.afterUpdate('penjualan', day(4))).toBe(1);
    expect(plain(inbox[1]!.subject!)).toContain(`${measure.name} sekarang ${rupiah(all)}, lebih dari batas Anda Rp 5 M`);
  });

  it('berhenti begitu haknya dicabut, dan akun perusahaan yang lama tidak masuk tidak menerima apa pun', async () => {
    await mailer.setWish('penjualan', 'direktur', { attach: 'none' });
    await accounts.put('direktur', { reads: {} });
    expect(await mailer.afterUpdate('penjualan', day(4))).toBe(0);
    expect(await mailer.wish('penjualan', 'direktur')).toBeNull();
    const person = await accounts.signedInWithCompany('tono@contoh.id', 'Tono', []);
    await accounts.put('tono@contoh.id', { reads: { penjualan: '*' } });
    await mailer.setWish('penjualan', 'tono@contoh.id', { attach: 'none' });
    const seen = Date.parse(person.seen!);
    expect(await mailer.afterUpdate('penjualan', new Date(seen + 61 * 86_400_000))).toBe(0);
    expect(await mailer.afterUpdate('penjualan', new Date(seen + 5 * 86_400_000))).toBe(1);
    expect(to(inbox[0]!)).toBe('tono@contoh.id');
  });

  it('masalah saat pembaruan dapat dikirim ke alamat yang mengurus datanya', async () => {
    const run = { id: '1', started: new Date().toISOString(), seconds: 1, state: 'held' as const, rows: 0, by: null, rules: { ok: 1, all: 2 }, problems: [{ kind: 'rule' as const, what: 'Penjualan[id]', text: 'Ada <ganda>', stops: true }] };
    await sendMessages(settings, reports.info('penjualan'), run, null, console.error, mailer.send.bind(mailer));
    expect(to(inbox[0]!)).toBe('data@contoh.id');
    expect(inbox[0]!.subject).toContain('belum dipakai');
    expect(inbox[0]!.text).toContain('Penjualan[id]: Ada <ganda>');
    expect(inbox[0]!.html).toContain('Ada &lt;ganda>');
  });

  it('kata sandi server email tidak pernah lewat jaringan tanpa enkripsi', () => {
    expect(() => transportFor({ host: 'smtp.contoh.id', from: 'a@b.id', user: 'a', password: 'b', withoutEncryption: true })).toThrow(/never sent without encryption/);
    expect((transportFor({ host: 'smtp.contoh.id', from: 'a@b.id' }).options as { requireTLS?: boolean }).requireTLS).toBe(true);
    expect(() => readSettings({ messages: [{ type: 'mail', address: 'a@b.id' }] }, folder)).toThrow(/under "mail"/);
    expect(() => readSettings({ mail: { host: 'x' } }, folder)).toThrow(/mail.from/);
  });
});
