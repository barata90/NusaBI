import { afterEach, describe, expect, it, vi } from 'vitest';
import { again, fetchAgain } from './again';

const answers = (...list: Array<number | 'putus'>) => {
  const asked = vi.fn(async () => {
    const next = list.length > 1 ? list.shift()! : list[0]!;
    if (next === 'putus') throw new TypeError('Failed to fetch');
    return new Response('isi', { status: next });
  });
  vi.stubGlobal('fetch', asked);
  return asked;
};

describe('mencoba lagi saat jaringannya gagal', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('mengulang sampai berhasil, dan meneruskan galat yang terakhir', async () => {
    let left = 2;
    await expect(again(async () => (left-- ? Promise.reject(new Error('belum')) : 'sampai'), [0, 0])).resolves.toBe('sampai');
    const never = vi.fn(async () => Promise.reject(new Error('tidak sampai')));
    await expect(again(never, [0, 0])).rejects.toThrow('tidak sampai');
    expect(never).toHaveBeenCalledTimes(3);
  });

  it('menunggu server yang sibuk atau menolak sebentar', async () => {
    const asked = answers(403, 'putus', 200);
    expect((await fetchAgain('/a', [0, 0, 0])).status).toBe(200);
    expect(asked).toHaveBeenCalledTimes(3);
  });

  it('langsung menerima alamat yang memang tidak ada', async () => {
    const asked = answers(404);
    expect((await fetchAgain('/a', [0, 0, 0])).status).toBe(404);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('mengembalikan penolakan yang terakhir, dan meneruskan jaringan yang tetap putus', async () => {
    answers(403);
    expect((await fetchAgain('/a', [0])).status).toBe(403);
    answers(503, 'putus');
    await expect(fetchAgain('/a', [0])).rejects.toThrow('Failed to fetch');
  });
});
