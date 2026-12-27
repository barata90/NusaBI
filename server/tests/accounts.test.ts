import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Accounts, goodName, hashPassword, newPassword, Patience } from '../src/accounts';

let folder: string;
beforeEach(() => void (folder = mkdtempSync(join(tmpdir(), 'nusabi-akun-'))));
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const HOUR = 3_600_000;

describe('akun', () => {
  it('menyimpan kata sandi hanya sebagai hasil hitungan, dan mengenalinya kembali', async () => {
    const accounts = await Accounts.open(folder);
    await accounts.put('siti', { title: 'Siti Rahma', password: await hashPassword('kopi-tubruk-pagi') });
    const file = readFileSync(join(folder, 'people.json'), 'utf8');
    expect(file).not.toContain('kopi');
    expect(statSync(join(folder, 'people.json')).mode & 0o077).toBe(0);
    expect((await accounts.check('siti', 'kopi-tubruk-pagi'))?.title).toBe('Siti Rahma');
    expect(await accounts.check('siti', 'kopi-tubruk-pagI')).toBeNull();
    expect(await accounts.check('budi', 'kopi-tubruk-pagi')).toBeNull();
    // Sesudah server dimulai ulang, akunnya tetap ada.
    expect(await (await Accounts.open(folder)).check('siti', 'kopi-tubruk-pagi')).not.toBeNull();
    expect(accounts.list()[0]).not.toHaveProperty('password');
  });

  it('mengakhiri sesi yang tua, yang diubah orang, dan yang kata sandinya diganti', async () => {
    const accounts = await Accounts.open(folder);
    const siti = await accounts.put('siti', { password: await hashPassword('x'.repeat(10)) });
    const now = Date.now();
    const cookie = accounts.session(siti, now);
    expect(accounts.who(cookie, now + HOUR / 2)).toMatchObject({ person: { name: 'siti' }, renew: false });
    expect(accounts.who(cookie, now + 2 * HOUR)?.renew).toBe(true);
    expect(accounts.who(cookie, now + 13 * HOUR)).toBeNull();
    const [body, mark] = cookie.split('.') as [string, string];
    const other = Buffer.from(JSON.stringify({ n: 'admin', t: now, s: siti.stamp })).toString('base64url');
    expect(accounts.who(`${other}.${mark}`)).toBeNull();
    expect(accounts.who(`${body}.${mark.slice(0, -2)}xx`)).toBeNull();
    expect([undefined, '', 'x', '.'].map((c) => accounts.who(c))).toEqual([null, null, null, null]);
    await accounts.put('siti', { password: await hashPassword('y'.repeat(10)) });
    expect(accounts.who(cookie, now + 1000)).toBeNull();
    const again = accounts.session(accounts.find('siti')!);
    await accounts.remove('siti');
    expect(accounts.who(again)).toBeNull();
  });

  it('menggabungkan hak sendiri dengan hak kelompok di perusahaan', async () => {
    const accounts = await Accounts.open(folder, { name: 'X', issuer: '', client: '', secret: '', groups: { Finance: { reads: { people: 'role_fin' } }, Leads: { reads: { people: '*', plan: '*' }, edits: true } } });
    const p = await accounts.signedInWithCompany('ani@contoh.id', 'Ani', ['Finance', 'Unknown']);
    expect(accounts.rights(p)).toEqual({ admin: false, edits: false, reads: { people: 'role_fin' } });
    expect(accounts.rights(await accounts.signedInWithCompany('ani@contoh.id', 'Ani', ['Leads', 'Finance']))).toEqual({ admin: false, edits: true, reads: { people: '*', plan: '*' } });
    // Akun perusahaan tidak punya kata sandi, jadi tidak dapat dimasuki lewat kotak kata sandi.
    expect(await accounts.check('ani@contoh.id', '')).toBeNull();
  });

  it('membuat orang menunggu sesudah lima kali salah', () => {
    const patience = new Patience();
    const now = 1_000_000;
    for (let i = 0; i < 4; i++) patience.failed('siti', now);
    expect(patience.wait('siti', now)).toBe(0);
    patience.failed('siti', now);
    expect(patience.wait('siti', now)).toBe(15);
    patience.failed('siti', now);
    expect(patience.wait('siti', now)).toBe(30);
    for (let i = 0; i < 20; i++) patience.failed('siti', now);
    expect(patience.wait('siti', now)).toBe(900);
    expect(patience.wait('budi', now)).toBe(0);
    patience.passed('siti');
    expect(patience.wait('siti', now)).toBe(0);
  });

  it('membuat kata sandi sekali pakai dan memeriksa nama', () => {
    expect(newPassword()).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(['siti', 'ani@contoh.id', 'a.b+c'].every(goodName)).toBe(true);
    expect(['', 'x', 'Siti', '../x', 'a b', '__proto__'].some(goodName)).toBe(false);
  });
});
