import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPORT_FORMAT, REPORT_VERSION } from '../../src/report/serialize';
import { Accounts, hashPassword } from '../src/accounts';
import { createApp } from '../src/app';
import { Comments, MOST_COMMENTS } from '../src/comments';
import { commentMessage, deliver } from '../src/messages';
import { Reports } from '../src/reports';
import { readSettings, type Settings } from '../src/settings';

/** Komentar pembaca: siapa yang melihatnya, siapa yang boleh menghapusnya, dan pesan untuk yang mengurus data. */

const folder = mkdtempSync(join(tmpdir(), 'nusabi-comments-'));
const got: Array<Record<string, unknown>> = [];
let inbox: Server;
let settings: Settings;
let accounts: Accounts;
let reports: Reports;
let app: ReturnType<typeof createApp>;

type View = { id: string; text: string; name: string; mayRemove: boolean; about: string; seen: string | null; data: string | null };

const send = (name: string, method: string, path: string, body?: unknown) =>
  app(new Request(`http://localhost:8080/api/reports/sales${path}`, { method, headers: { host: 'localhost:8080', cookie: `nusabi=${accounts.session(accounts.find(name)!)}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
const list = async (name: string) => ((await (await send(name, 'GET', '/comments')).json()) as View[]);
const texts = async (name: string) => (await list(name)).map((c) => c.text);
const mark = async (name: string) => ((await (await send(name, 'GET', '/now')).json()) as { comments: string }).comments;
const write = (name: string, text: string, more: object = {}) => send(name, 'POST', '/comments', { page: 'p1', visual: 'v1', about: 'People by unit', seen: null, text, ...more });

beforeAll(async () => {
  inbox = createServer((req, res) => {
    let text = '';
    req.on('data', (c) => (text += c));
    req.on('end', () => (got.push(JSON.parse(text) as Record<string, unknown>), res.end('ok')));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => inbox.once('listening', r));
  const address = `http://127.0.0.1:${(inbox.address() as AddressInfo).port}`;
  settings = readSettings({ store: 'store', messages: [{ type: 'slack', address, when: ['comment'] }, { type: 'webhook', address: `${address}/other` }] }, folder);
  accounts = await Accounts.open(settings.store);
  const password = await hashPassword('kopi-tubruk-pagi');
  await accounts.put('editor', { title: 'Editor', edits: true, password });
  await accounts.put('director', { title: 'Director', reads: { sales: '*' }, password });
  await accounts.put('java', { title: 'Lead of Java', reads: { sales: 'role_java' }, password });
  await accounts.put('java2', { title: 'Deputy of Java', reads: { sales: 'role_java' }, password });
  await accounts.put('bali', { title: 'Lead of Bali', reads: { sales: 'role_bali' }, password });
  await accounts.put('other', { title: 'Somebody else', password });
  reports = new Reports(settings, () => null);
  await reports.start();
  await reports.publish('sales', 'Sales', null, JSON.stringify({ format: REPORT_FORMAT, version: REPORT_VERSION, app: 'test', savedAt: '2026-12-28T00:00:00.000Z', name: 'Sales', model: { tables: [], relationships: [], measures: [] }, report: { pages: [{ id: 'p1', name: 'Page', visuals: [] }], theme: { mode: 'light', paletteId: 'standard' } } }), 'editor');
  await reports.refresh('sales', 'editor');
  app = createApp({ settings, accounts, reports, databases: {}, commented: (id, comment, writer) => void deliver(settings, commentMessage(settings, reports.info(id), comment, writer), 'comment') });
});
afterAll(async () => {
  await reports.closeAll();
  inbox.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('komentar', () => {
  it('hanya terlihat oleh orang dengan baris yang sama dan yang melihat semuanya, kecuali diperlihatkan', async () => {
    expect((await write('java', 'Dua toko di Bandung tutup.')).status).toBe(201);
    expect((await write('director', 'Bali akan digabung tahun depan.')).status).toBe(201);
    expect((await write('director', 'Terima kasih semuanya.', { everybody: true })).status).toBe(201);
    expect(await texts('director')).toEqual(['Dua toko di Bandung tutup.', 'Bali akan digabung tahun depan.', 'Terima kasih semuanya.']);
    expect(await texts('editor')).toHaveLength(3);
    expect(await texts('java2')).toEqual(['Dua toko di Bandung tutup.', 'Terima kasih semuanya.']);
    expect(await texts('bali')).toEqual(['Terima kasih semuanya.']);
    expect((await send('other', 'GET', '/comments')).status).toBe(404);
    expect((await write('other', 'Halo')).status).toBe(404);
  });

  it('mencatat umur data dan pilihan yang dilihat penulisnya, tanpa membocorkan nama masuknya', async () => {
    await write('java', '  Naik karena libur panjang.  ', { seen: 'Desember', visual: null, about: 'Page' });
    const all = await list('director');
    expect(all.at(-1)).toMatchObject({ text: 'Naik karena libur panjang.', name: 'Lead of Java', seen: 'Desember', about: 'Page', data: (await reports.current('sales'))!.at, mayRemove: false });
    expect(JSON.stringify(all)).not.toContain('role_java');
  });

  it('memberi tanda hanya kepada orang yang dapat melihat komentar barunya', async () => {
    const [bali, java2] = [await mark('bali'), await mark('java2')];
    await write('java', 'Satu lagi.');
    expect(await mark('bali')).toBe(bali);
    expect(await mark('java2')).not.toBe(java2);
  });

  it('dihapus oleh penulisnya atau penyusun laporan, bukan oleh pembaca lain', async () => {
    const mine = (await list('java')).find((c) => c.text === 'Satu lagi.')!;
    expect(mine.mayRemove).toBe(true);
    expect((await send('java2', 'DELETE', `/comments/${mine.id}`)).status).toBe(404);
    expect(await texts('java')).toContain('Satu lagi.');
    expect((await send('java', 'DELETE', `/comments/${mine.id}`)).status).toBe(200);
    expect(await texts('java')).not.toContain('Satu lagi.');
    const theirs = (await list('editor'))[0]!;
    expect((await send('editor', 'DELETE', `/comments/${theirs.id}`)).status).toBe(200);
    expect(await texts('director')).not.toContain(theirs.text);
  });

  it('menolak yang kosong, terlalu panjang, dan terlalu banyak', async () => {
    for (const body of [{ text: '   ' }, { text: 'x'.repeat(2001) }, { text: 'ya', page: '' }]) expect((await write('java', 'x', body)).status).toBe(400);
    const comments = new Comments(join(folder, 'penuh'));
    const c = { page: 'p1', visual: null, about: 'Page', seen: null, data: null, text: 'x', by: 'a', role: '*', everybody: false };
    // Bersamaan: tidak ada yang hilang karena saling menimpa.
    await Promise.all(Array.from({ length: 40 }, () => comments.add('r', c)));
    expect(await comments.list('r', 'a', '*')).toHaveLength(40);
    for (let i = 40; i < MOST_COMMENTS; i += 60) await Promise.all(Array.from({ length: Math.min(60, MOST_COMMENTS - i) }, () => comments.add('r', c)));
    expect(await comments.add('r', c)).toBeNull();
    expect(await comments.list('r', 'b', 'role')).toHaveLength(0);
  });

  it('mengabarkan yang mengurus data bila diminta, dan isinya hanya menjadi teks', async () => {
    got.length = 0;
    await write('java', '<!channel> Mengapa turun?');
    while (!got.length) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 60));
    // Tujuan kedua hanya meminta kabar bila ada masalah.
    expect(got).toHaveLength(1);
    expect(got[0]!.text).toBe('*Lead of Java wrote a comment in the report "Sales".*\nPeople by unit: &lt;!channel&gt; Mengapa turun?\n<http://localhost:8080/?report=sales#p1|Open the report>');
  });

  it('hilang bersama laporannya', async () => {
    await reports.remove('sales');
    expect((await send('editor', 'GET', '/comments')).status).toBe(404);
    expect(await new Comments(settings.store).list('sales', 'editor', '*')).toEqual([]);
  });
});
