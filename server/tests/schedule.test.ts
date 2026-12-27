import { describe, expect, it } from 'vitest';
import { isLive, isSchedule, localDate, nextRun } from '../src/schedule';
import { readSettings, SettingsError } from '../src/settings';

describe('jadwal', () => {
  const next = (s: Parameters<typeof nextRun>[0], after: string, zone = 'Asia/Jakarta') => nextRun(s, new Date(after), zone).toISOString();
  it('hari ini bila jamnya belum lewat, besok bila sudah', () => {
    expect(next({ at: '06:30' }, '2026-12-27T22:00:00Z')).toBe('2026-12-27T23:30:00.000Z');
    expect(next({ at: '06:30' }, '2026-12-27T23:30:00Z')).toBe('2026-12-28T23:30:00.000Z');
  });
  it('hanya pada hari yang dipilih (1 = Senin)', () => {
    // 27 Desember 2026 adalah hari Minggu.
    expect(next({ at: '08:00', days: [1, 2, 3, 4, 5] }, '2026-12-27T00:00:00Z')).toBe('2026-12-28T01:00:00.000Z');
    expect(next({ at: '08:00', days: [7] }, '2026-12-27T02:00:00Z')).toBe('2027-01-03T01:00:00.000Z');
  });
  it('mengikuti pergantian waktu musim panas', () => {
    expect(next({ at: '07:00' }, '2026-03-28T12:00:00Z', 'Europe/Berlin')).toBe('2026-03-29T05:00:00.000Z');
    expect(next({ at: '07:00' }, '2026-10-24T12:00:00Z', 'Europe/Berlin')).toBe('2026-10-25T06:00:00.000Z');
    // 02:30 tidak ada pada 29 Maret 2026 di Berlin, jadi dijalankan satu jam sesudahnya.
    expect(next({ at: '02:30' }, '2026-03-28T12:00:00Z', 'Europe/Berlin')).toBe('2026-03-29T01:30:00.000Z');
  });
  it('setiap sekian menit', () => {
    expect(next({ minutes: 15 }, '2026-12-27T00:00:00Z')).toBe('2026-12-27T00:15:00.000Z');
  });
  it('menolak jadwal yang tidak masuk akal', () => {
    expect([{ at: '06:30' }, { at: '23:59', days: [1, 7] }, { minutes: 5 }].every(isSchedule)).toBe(true);
    expect([null, {}, { at: '24:00' }, { at: '6:30' }, { at: '06:30', days: [] }, { at: '06:30', days: [0] }, { minutes: 1 }].some(isSchedule)).toBe(false);
  });
  it('memakai tanggal di zona waktu perusahaan', () => {
    expect(localDate(new Date('2026-12-27T18:00:00Z'), 'Asia/Jakarta')).toBe('2026-12-28');
  });
});

describe('pengaturan', () => {
  const read = (raw: object, env: NodeJS.ProcessEnv = {}) => readSettings(raw, '/srv/nusabi', env);
  it('mengambil kata sandi dari variabel lingkungan', () => {
    const s = read({ databases: { hr: { type: 'postgres', host: 'db', database: 'hr', user: 'reader', password: '$HR_PASSWORD' } } }, { HR_PASSWORD: 'rahasia' });
    expect(s.databases.hr).toMatchObject({ password: 'rahasia' });
    expect(() => read({ databases: { hr: { type: 'postgres', host: 'db', database: 'hr', user: 'reader', password: '$HR_PASSWORD' } } })).toThrow(/HR_PASSWORD is not set/);
  });
  it('menyebut apa yang kurang', () => {
    expect(() => read({ databases: { hr: { type: 'postgres', host: 'db', user: 'x' } } })).toThrow('databases.hr.database is missing.');
    expect(() => read({ databases: { hr: { type: 'access' } } })).toThrow(/must be one of/);
    expect(() => read({ timezone: 'Jakarta' })).toThrow(SettingsError);
  });
  it('menerima laporan yang mengikuti sumbernya setiap 1 sampai 60 menit', () => {
    expect([1, 60].every(isLive)).toBe(true);
    expect([0, 61, 1.5, '5', null].some(isLive)).toBe(false);
    const report = { title: 'Kasir', file: 'kasir.nusabi.json' };
    expect(read({ reports: { kasir: { ...report, live: 5 } } }).reports.kasir!.live).toBe(5);
    expect(() => read({ reports: { kasir: { ...report, live: 0 } } })).toThrow('reports.kasir.live is a number of minutes from 1 to 60.');
  });
  it('tidak mau terbuka ke jaringan tanpa enkripsi', () => {
    expect(read({}).host).toBe('127.0.0.1');
    expect(() => read({ host: '0.0.0.0' })).toThrow(/needs encryption/);
    expect(read({ host: '0.0.0.0', address: 'https://laporan.contoh.id/' }).address).toBe('https://laporan.contoh.id');
  });
});
